import { isValidObjectId } from 'mongoose'

import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import {
  NOTE_SEARCH_QUERY_MAX_LENGTH,
  NOTE_SHARE_SEARCH_LIMIT,
  NOTE_SHARE_SEARCH_MIN_LENGTH,
} from '@/modules/notes/config/notes.config.js'
import { noteFolderAccessRepository, type FolderRecord } from '@/modules/notes/repositories/note-folder-access.repository.js'
import { noteSharesRepository } from '@/modules/notes/repositories/note-shares.repository.js'
import { notesRepository } from '@/modules/notes/repositories/notes.repository.js'
import { noteFolderAccessService } from '@/modules/notes/services/note-folder-access.service.js'
import {
  addRange,
  coversDay,
  describeLinkedOccurrence,
  firstDayOf,
  isRecurring,
  readLinkRange,
  readOccurrenceDay,
  readRanges,
  subtractRange,
} from '@/modules/notes/services/note-link-occurrences.js'
import type {
  NoteCollaborator,
  NoteEventSharePermission,
  NoteFolderEvent,
  NoteFolderSharing,
  NoteLinkedFolder,
  NoteShareUser,
  SharedNoteFolder,
} from '@/modules/notes/types/notes.types.js'
import { isEventSharePermission, isNotePermission } from '@/modules/notes/validation/note-permission.validation.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { AppError } from '@/shared/errors/app-error.js'

interface PersistedUser {
  _id: unknown
  fullName: string
  username: string
  avatarUrl?: string | null
  status?: string
}

const toUser = (user: PersistedUser): NoteShareUser => ({
  id: String(user._id),
  fullName: user.fullName,
  username: user.username,
  ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
})

const folderNotFound = (): AppError => new AppError(404, 'NOTE_FOLDER_NOT_FOUND', 'Danh mục không còn tồn tại.')
const linkNotFound = (): AppError => new AppError(404, 'NOTE_EVENT_LINK_NOT_FOUND', 'Liên kết không còn tồn tại.')
const invalid = (field: string, message: string): AppError =>
  new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', { [field]: message })

const bodyOf = (input: unknown): Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : {}

const readEventPermission = (value: unknown): NoteEventSharePermission => {
  if (!isEventSharePermission(value)) throw invalid('eventPermission', 'Quyền của người tham gia sự kiện không hợp lệ.')
  return value
}

const requireOwnedFolder = async (userId: string, folderId: string): Promise<FolderRecord[]> => {
  const chain = await noteFolderAccessRepository.findFolderWithAncestors(folderId)
  const [folder] = chain
  if (!folder) throw folderNotFound()
  if (folder.ownerId !== userId) {
    if (!await noteFolderAccessService.getFolderRole(userId, folderId)) throw folderNotFound()
    throw new AppError(403, 'NOTE_FOLDER_OWNER_ONLY', 'Chỉ chủ danh mục mới được thay đổi chia sẻ.')
  }
  return chain
}

const subtreeIds = async (ownerId: string, folderId: string): Promise<string[]> => {
  const folders = await noteFolderAccessRepository.findFoldersByOwners([ownerId])
  const ids = new Set([folderId])
  for (let size = 0; size !== ids.size;) {
    size = ids.size
    for (const folder of folders) if (folder.parentId && ids.has(folder.parentId)) ids.add(folder.id)
  }
  return [...ids]
}

const toFolderEvent = (
  event: NonNullable<Awaited<ReturnType<typeof calendarService.findAccessibleEventById>>>,
  eventPermission: NoteEventSharePermission,
  occurrences?: unknown,
): NoteFolderEvent => ({
  id: event.id,
  title: event.title,
  entryType: event.entryType,
  ...describeLinkedOccurrence(event, occurrences),
  eventPermission,
})

export const noteFolderSharingService = {
  subtreeIds,

  findNoteIds: async (folderIds: readonly string[]): Promise<string[]> =>
    [...new Set((await noteFolderAccessRepository.findOwnerPlacements(folderIds)).map((item) => item.noteId))],

  // Ghi chú của người đã mất quyền phải rời danh mục, tránh tự chia sẻ lại về sau
  async dropLostContributions(ownerId: string, folderIds: readonly string[]): Promise<void> {
    const contributorIds = await noteFolderAccessRepository.findContributorIds(folderIds, ownerId)
    await Promise.all(contributorIds.map(async (contributorId) => {
      const roles = await Promise.all(folderIds.map((folderId) => noteFolderAccessService.getFolderRole(contributorId, folderId)))
      const lostIds = folderIds.filter((_, index) => !roles[index])
      if (lostIds.length > 0) await noteFolderAccessRepository.clearPlacementsInFolders(contributorId, lostIds)
    }))
  },

  async listSharedFolders(userId: string): Promise<SharedNoteFolder[]> {
    const folders = await noteFolderAccessService.getSharedFolders(userId)
    const ownerIds = [...new Set(folders.map((folder) => folder.ownerId))]
    const owners = new Map(await Promise.all(ownerIds.map(async (id) => {
      const owner = await noteSharesRepository.findUserById(id)
      return [id, owner ? toUser(owner as PersistedUser) : null] as const
    })))
    return folders.map(({ id, name, parentId, permission, ownerId }) => {
      const owner = owners.get(ownerId)
      return { id, name, parentId, permission, ...(owner ? { owner } : {}) }
    })
  },

  async getSharing(userId: string, folderId: string): Promise<NoteFolderSharing> {
    const [, ...ancestors] = await requireOwnedFolder(userId, folderId)
    const [shares, links, sharedAncestorIds] = await Promise.all([
      noteFolderAccessRepository.findShares(folderId),
      noteFolderAccessRepository.findEventLinks(folderId),
      noteFolderAccessRepository.findSharedFolderIds(ancestors.map((folder) => folder.id)),
    ])
    const collaborators = shares.flatMap((share): NoteCollaborator[] => {
      const user = share.userId as unknown as PersistedUser | null
      if (!user || (user.status && user.status !== 'active')) return []
      return [{ ...toUser(user), permission: share.permission, isCurrentUser: false }]
    })
    const events = await Promise.all(links.map(async (link) => {
      const event = await calendarService.findAccessibleEventById(userId, String(link.eventId))
      return event ? toFolderEvent(event, link.eventPermission, link.occurrences) : null
    }))
    return {
      collaborators,
      events: events.filter((event): event is NoteFolderEvent => event !== null)
        .sort((left, right) => new Date(left.startDate).getTime() - new Date(right.startDate).getTime()),
      inheritedFrom: ancestors.filter((folder) => sharedAncestorIds.has(folder.id)).map(({ id, name }) => ({ id, name })),
    }
  },

  async searchUsers(userId: string, folderId: string, rawQuery: unknown): Promise<NoteShareUser[]> {
    await requireOwnedFolder(userId, folderId)
    const query = typeof rawQuery === 'string' ? rawQuery.trim().replace(/\s+/gu, ' ') : ''
    if (query.length < NOTE_SHARE_SEARCH_MIN_LENGTH) return []
    if (query.length > NOTE_SEARCH_QUERY_MAX_LENGTH) {
      throw invalid('query', `Từ khóa không được vượt quá ${NOTE_SEARCH_QUERY_MAX_LENGTH} ký tự.`)
    }
    return (await noteSharesRepository.searchActiveUsers(query, userId, NOTE_SHARE_SEARCH_LIMIT))
      .map((user) => toUser(user as PersistedUser))
  },

  async setCollaborator(userId: string, folderId: string, input: unknown): Promise<NoteCollaborator> {
    const [folder] = await requireOwnedFolder(userId, folderId)
    const { userId: targetId, permission } = bodyOf(input)
    if (typeof targetId !== 'string' || !isValidObjectId(targetId)) throw invalid('userId', 'Người được chia sẻ không hợp lệ.')
    if (!isNotePermission(permission)) throw invalid('permission', 'Quyền truy cập phải là chỉ xem, nhận xét hoặc chỉnh sửa.')
    if (targetId === userId) {
      throw new AppError(422, 'NOTE_OWNER_PERMISSION_IMMUTABLE', 'Không thể thay đổi quyền của chủ sở hữu.')
    }
    const target = await noteSharesRepository.findActiveUserById(targetId)
    if (!target) throw new AppError(404, 'SHARE_USER_NOT_FOUND', 'Không tìm thấy người dùng phù hợp.')
    const previous = await noteFolderAccessRepository.saveShare(folderId, targetId, permission, userId)
    if (!previous) {
      const owner = await noteSharesRepository.findUserById(userId)
      await notificationService.createNotification({
        userId: targetId,
        type: 'system',
        title: `Chia sẻ danh mục: ${folder?.name}`,
        message: `${owner?.fullName ?? 'Một người dùng'} đã chia sẻ danh mục "${folder?.name}" với bạn.`,
        link: `/notes?view=folders&folder=${folderId}`,
        metadata: { folderId },
      })
    }
    return { ...toUser(target as PersistedUser), permission, isCurrentUser: false }
  },

  async removeCollaborator(userId: string, folderId: string, targetId: string): Promise<void> {
    await requireOwnedFolder(userId, folderId)
    if (!isValidObjectId(targetId)) throw new AppError(404, 'SHARE_USER_NOT_FOUND', 'Không tìm thấy người dùng phù hợp.')
    await noteFolderAccessRepository.deleteShare(folderId, targetId)
  },

  async linkEvent(userId: string, folderId: string, input: unknown): Promise<NoteFolderEvent> {
    await requireOwnedFolder(userId, folderId)
    const { eventId, eventPermission: rawPermission = 'view', scope, occurrence } = bodyOf(input)
    const eventPermission = readEventPermission(rawPermission)
    if (typeof eventId !== 'string' || !isValidObjectId(eventId)) {
      throw invalid('eventId', 'Vui lòng chọn sự kiện cần liên kết.')
    }
    const event = await calendarService.findAccessibleEventById(userId, eventId)
    if (!event) throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    const range = readLinkRange(event, scope, occurrence)
    const existing = isRecurring(event) ? await noteFolderAccessRepository.findEventLink(folderId, eventId) : null
    if (existing) {
      const current = readRanges(existing.occurrences)
      const next = addRange(current, range, firstDayOf(event))
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        await noteFolderAccessRepository.setLinkOccurrences(folderId, eventId, next)
        return toFolderEvent(event, existing.eventPermission, next)
      }
    }
    const occurrences = range ? [range] : []
    try {
      await noteFolderAccessRepository.createEventLink(folderId, eventId, userId, eventPermission, occurrences)
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        throw new AppError(409, 'NOTE_FOLDER_EVENT_ALREADY_LINKED', 'Danh mục đã được liên kết với sự kiện này.')
      }
      throw error
    }
    return toFolderEvent(event, eventPermission, occurrences)
  },

  async updateEventPermission(userId: string, folderId: string, eventId: string, rawPermission: unknown): Promise<void> {
    await requireOwnedFolder(userId, folderId)
    const eventPermission = readEventPermission(rawPermission)
    if (!isValidObjectId(eventId)
      || !await noteFolderAccessRepository.updateEventLink(folderId, eventId, eventPermission)) throw linkNotFound()
  },

  async unlinkEvent(userId: string, folderId: string, eventId: string, target: unknown = {}): Promise<string> {
    const [folder] = await noteFolderAccessRepository.findFolderWithAncestors(folderId)
    if (!folder || !isValidObjectId(eventId)) throw linkNotFound()
    if (folder.ownerId !== userId && !await calendarService.canModifyEventById(userId, eventId)) {
      throw new AppError(403, 'NOTE_FOLDER_OWNER_ONLY', 'Chỉ chủ danh mục mới được thay đổi chia sẻ.')
    }
    const { scope, occurrence } = bodyOf(target)
    if (scope !== undefined && scope !== 'all') {
      const event = await calendarService.findAccessibleEventById(userId, eventId)
      const existing = await noteFolderAccessRepository.findEventLink(folderId, eventId)
      if (!event || !existing) throw linkNotFound()
      const range = readLinkRange(event, scope, occurrence)
      const next = range && subtractRange(readRanges(existing.occurrences), range, firstDayOf(event))
      if (next) {
        await noteFolderAccessRepository.setLinkOccurrences(folderId, eventId, next)
        return folder.ownerId
      }
    }
    const { deletedCount } = await noteFolderAccessRepository.deleteEventLink(folderId, eventId)
    if (!deletedCount) throw linkNotFound()
    return folder.ownerId
  },

  async getFoldersForEvent(
    userId: string,
    eventId: string,
    rawOccurrence?: unknown,
  ): Promise<{ folders: NoteLinkedFolder[]; canScope: boolean }> {
    const event = isValidObjectId(eventId) ? await calendarService.findAccessibleEventById(userId, eventId) : null
    if (!event) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }
    const canScope = isRecurring(event)
    const day = canScope ? readOccurrenceDay(event, rawOccurrence) : null
    const links = (await noteFolderAccessRepository.findLinksByEvent(eventId))
      .filter((link) => !day || coversDay(readRanges(link.occurrences), day))
    const folders = new Map((await noteFolderAccessRepository.findFoldersByIds(links.map((link) => String(link.folderId))))
      .map((folder) => [folder.id, folder]))
    const items = await Promise.all(links.map(async (link): Promise<NoteLinkedFolder | null> => {
      const folder = folders.get(String(link.folderId))
      if (!folder) return null
      const role = await noteFolderAccessService.getFolderRole(userId, folder.id)
      return role
        ? {
            id: folder.id,
            name: folder.name,
            role,
            eventPermission: link.eventPermission,
            ...(canScope ? { occurrences: readRanges(link.occurrences) } : {}),
          }
        : null
    }))
    return { folders: items.filter((item): item is NoteLinkedFolder => item !== null), canScope }
  },

  async getSharedFolderOfNote(userId: string, noteId: string): Promise<{ id: string; name: string } | null> {
    const note = await notesRepository.findActiveNoteById(noteId) as { ownerId: unknown } | null
    const folderId = note ? await noteFolderAccessRepository.findPlacementFolderId(String(note.ownerId), noteId) : null
    if (!note || !folderId) return null
    const chain = await noteFolderAccessRepository.findFolderWithAncestors(folderId)
    const [folder] = chain
    if (!folder || !await noteFolderAccessService.getFolderRole(userId, folderId)) return null
    const isShared = folder.ownerId !== String(note.ownerId)
      || (await noteFolderAccessRepository.findSharedFolderIds(chain.map((item) => item.id))).size > 0
    return isShared ? { id: folder.id, name: folder.name } : null
  },
}
