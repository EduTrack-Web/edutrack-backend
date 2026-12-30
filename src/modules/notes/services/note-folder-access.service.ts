import { noteFolderAccessRepository, type FolderRecord } from '@/modules/notes/repositories/note-folder-access.repository.js'
import type { NotePermission } from '@/modules/notes/types/notes.types.js'
import { maxPermission } from '@/modules/notes/validation/note-permission.validation.js'

export type FolderRole = 'owner' | NotePermission

export interface SharedFolder extends FolderRecord {
  permission: NotePermission
}

export interface FolderNoteAccess {
  permission: NotePermission
  folderId: string
}

const inheritPermissions = (
  folders: readonly FolderRecord[],
  granted: ReadonlyMap<string, NotePermission>,
): Map<string, NotePermission> => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const result = new Map<string, NotePermission>()
  for (const folder of folders) {
    const visited = new Set<string>()
    let permission: NotePermission | null = null
    let current: FolderRecord | undefined = folder
    while (current && !visited.has(current.id)) {
      visited.add(current.id)
      permission = maxPermission(permission, granted.get(current.id))
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    if (permission) result.set(folder.id, permission)
  }
  return result
}

const loadSharedFolders = async (userId: string): Promise<SharedFolder[]> => {
  const granted = new Map<string, NotePermission>()
  for (const grant of await noteFolderAccessRepository.findGrantsForUser(userId)) {
    const permission = maxPermission(granted.get(grant.folderId), grant.permission)
    if (permission) granted.set(grant.folderId, permission)
  }
  if (granted.size === 0) return []
  const grantedFolders = await noteFolderAccessRepository.findFoldersByIds([...granted.keys()])
  const ownerIds = [...new Set(grantedFolders.map((folder) => folder.ownerId))].filter((id) => id !== userId)
  const folders = await noteFolderAccessRepository.findFoldersByOwners(ownerIds)
  const permissions = inheritPermissions(folders, granted)
  return folders.flatMap((folder) => {
    const permission = permissions.get(folder.id)
    if (!permission) return []
    const parentId = folder.parentId && permissions.has(folder.parentId) ? folder.parentId : null
    return [{ ...folder, parentId, permission }]
  })
}

const pendingSharedFolders = new Map<string, Promise<SharedFolder[]>>()

const getFolderRole = async (userId: string, folderId: string): Promise<FolderRole | null> => {
  const chain = await noteFolderAccessRepository.findFolderWithAncestors(folderId)
  const [folder] = chain
  if (!folder) return null
  if (folder.ownerId === userId) return 'owner'
  const grants = await noteFolderAccessRepository.findGrantsForUserOnFolders(userId, chain.map((item) => item.id))
  return grants.reduce<NotePermission | null>((best, grant) => maxPermission(best, grant), null)
}

export const noteFolderAccessService = {
  getFolderRole,

  // Gộp các lần gọi cùng lúc trong một yêu cầu, không lưu lại kết quả
  getSharedFolders(userId: string): Promise<SharedFolder[]> {
    const pending = pendingSharedFolders.get(userId)
      ?? loadSharedFolders(userId).finally(() => pendingSharedFolders.delete(userId))
    pendingSharedFolders.set(userId, pending)
    return pending
  },

  async getNoteAccessByFolder(userId: string, isTrashed = false): Promise<Record<string, FolderNoteAccess>> {
    const loadPlacements = async (loading: Promise<FolderRecord[]>) => noteFolderAccessRepository
      .findOwnerPlacements((await loading).map((folder) => folder.id), userId, isTrashed)
    const loadingOwn = noteFolderAccessRepository.findFoldersByOwners([userId])
    const loadingShared = noteFolderAccessService.getSharedFolders(userId)
    const [ownFolders, sharedFolders, ...placementGroups] = await Promise.all([
      loadingOwn,
      loadingShared,
      loadPlacements(loadingOwn),
      loadPlacements(loadingShared),
    ])
    const folders = new Map<string, { ownerId: string; permission: NotePermission }>([
      ...ownFolders.map((folder) => [folder.id, { ownerId: userId, permission: 'edit' }] as const),
      ...sharedFolders.map((folder) => [folder.id, folder] as const),
    ])
    const placements = placementGroups.flat()
    const contributorIds = [...new Set(placements
      .filter((item) => folders.get(item.folderId)?.ownerId !== item.userId)
      .map((item) => item.userId))]
    const contributorFolders = new Map(await Promise.all(contributorIds.map(async (id) =>
      [id, new Set((await noteFolderAccessService.getSharedFolders(id)).map((folder) => folder.id))] as const)))
    const result: Record<string, FolderNoteAccess> = {}
    for (const { noteId, userId: noteOwnerId, folderId } of placements) {
      const folder = folders.get(folderId)
      if (!folder) continue
      if (folder.ownerId !== noteOwnerId && !contributorFolders.get(noteOwnerId)?.has(folderId)) continue
      result[noteId] = { permission: folder.permission, folderId }
    }
    return result
  },

  async getNoteAccess(userId: string, noteId: string, noteOwnerId: string): Promise<FolderNoteAccess | null> {
    const folderId = await noteFolderAccessRepository.findPlacementFolderId(noteOwnerId, noteId)
    if (!folderId) return null
    const [role, noteOwnerRole] = await Promise.all([getFolderRole(userId, folderId), getFolderRole(noteOwnerId, folderId)])
    if (!role || !noteOwnerRole) return null
    return { permission: role === 'owner' ? 'edit' : role, folderId }
  },
}
