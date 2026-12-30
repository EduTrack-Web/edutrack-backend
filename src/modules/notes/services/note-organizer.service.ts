import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  NOTE_FOLDER_MAX_COUNT,
  NOTE_FOLDER_MAX_DEPTH,
  NOTE_FOLDER_NAME_MAX_LENGTH,
  NOTE_LIST_VIEW_VALUES,
  type NoteListView,
} from '@/modules/notes/config/notes.config.js'
import { noteOrganizerRepository } from '@/modules/notes/repositories/note-organizer.repository.js'
import { noteFolderAccessService } from '@/modules/notes/services/note-folder-access.service.js'
import { noteSharesService } from '@/modules/notes/services/note-shares.service.js'
import type { NoteFolder, NotePlacement } from '@/modules/notes/types/notes.types.js'
import { requireNoteIds } from '@/modules/notes/validation/note-ids.validation.js'

interface PersistedFolder {
  _id: unknown
  name: string
  parentId?: unknown
}

interface PersistedPlacement {
  noteId: unknown
  isPinned?: boolean | null
  folderId?: unknown
}

export interface NoteOrganizerRepositoryContract {
  findFolders: (userId: string) => PromiseLike<unknown[]>
  createFolder: (userId: string, name: string, parentId: string | null) => PromiseLike<unknown>
  updateFolder: (
    userId: string,
    folderId: string,
    update: { name?: string; parentId?: string | null },
  ) => PromiseLike<unknown | null>
  moveFolderContents: (userId: string, folderId: string, parentId: string | null) => PromiseLike<void>
  deleteFolder: (userId: string, folderId: string) => PromiseLike<unknown | null>
  findPlacements: (userId: string) => PromiseLike<unknown[]>
  findPlacement: (userId: string, noteId: string) => PromiseLike<unknown | null>
  savePlacement: (
    userId: string,
    noteId: string,
    update: { isPinned?: boolean; folderId?: string | null },
  ) => PromiseLike<unknown>
  saveFolderForNotes: (userId: string, noteIds: readonly string[], folderId: string | null) => PromiseLike<unknown>
  findOwnedActiveNoteIds: (userId: string, noteIds: readonly string[]) => PromiseLike<string[]>
  deletePlacements: (userId: string, noteIds: readonly string[]) => PromiseLike<unknown>
  findOwnedOrTrashedNoteIds: (userId: string, noteIds: readonly string[]) => PromiseLike<string[]>
  findDefaultView: (userId: string) => PromiseLike<NoteListView | undefined>
  saveDefaultView: (userId: string, defaultView: NoteListView) => PromiseLike<unknown>
}

export interface NoteOrganizerAccessContract {
  getNoteAccess: (userId: string, noteId: string) => PromiseLike<{ access?: { role: string } } | null>
}

export interface NoteOrganizerFolderAccessContract {
  getFolderRole: (userId: string, folderId: string) => PromiseLike<string | null>
}

const idOrNull = (value: unknown): string | null => (value ? String(value) : null)

const toFolder = (raw: unknown): NoteFolder => {
  const folder = raw as PersistedFolder
  return { id: String(folder._id), name: folder.name, parentId: idOrNull(folder.parentId) }
}

const toPlacement = (raw: unknown): NotePlacement => {
  const placement = raw as PersistedPlacement | null
  return { isPinned: Boolean(placement?.isPinned), folderId: idOrNull(placement?.folderId) }
}

const invalid = (fieldErrors?: Record<string, string>): AppError =>
  new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', fieldErrors)

const invalidParent = (message: string): AppError =>
  new AppError(422, 'NOTE_FOLDER_PARENT_INVALID', message, { parentId: message })

const DEPTH_MESSAGE = `Danh mục chỉ được lồng tối đa ${NOTE_FOLDER_MAX_DEPTH} cấp.`

const folderNotFound = (): AppError =>
  new AppError(404, 'NOTE_FOLDER_NOT_FOUND', 'Danh mục không còn tồn tại.')

const ownNotesOnly = (): AppError =>
  new AppError(403, 'NOTE_FOLDER_OWN_NOTES_ONLY', 'Bạn chỉ thêm được ghi chú của mình vào danh mục được chia sẻ.')

const payloadFrom = (input: unknown, allowedKeys: readonly string[]): Record<string, unknown> => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw invalid()
  const payload = input as Record<string, unknown>
  if (!Object.keys(payload).every((key) => allowedKeys.includes(key))) throw invalid()
  return payload
}

const normalizeFolderName = (value: unknown): string => {
  if (typeof value !== 'string') throw invalid({ name: 'Tên danh mục không hợp lệ.' })
  const name = value.trim().replace(/\s+/gu, ' ')
  if (!name) throw invalid({ name: 'Vui lòng nhập tên danh mục.' })
  if (name.length > NOTE_FOLDER_NAME_MAX_LENGTH) {
    throw invalid({ name: `Tên danh mục không được vượt quá ${NOTE_FOLDER_NAME_MAX_LENGTH} ký tự.` })
  }
  return name
}

const depthOf = (folders: readonly NoteFolder[], folderId: string | null): number => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const visited = new Set<string>()
  let current = folderId ? byId.get(folderId) : undefined
  while (current && !visited.has(current.id)) {
    visited.add(current.id)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return visited.size
}

const subtreeOf = (folders: readonly NoteFolder[], rootId: string): { ids: Set<string>; height: number } => {
  const ids = new Set([rootId])
  let level = [rootId]
  let height = 0
  while (level.length > 0) {
    height += 1
    const next = folders.filter((folder) => folder.parentId && level.includes(folder.parentId) && !ids.has(folder.id))
    level = next.map((folder) => folder.id)
    for (const id of level) ids.add(id)
  }
  return { ids, height }
}

const requireDestination = (folders: readonly NoteFolder[], value: unknown): string | null => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || !folders.some((folder) => folder.id === value)) throw folderNotFound()
  return value
}

export const createNoteOrganizerService = (
  repository: NoteOrganizerRepositoryContract,
  noteAccess: NoteOrganizerAccessContract,
  folderAccess?: NoteOrganizerFolderAccessContract,
) => {
  const listFolders = async (userId: string): Promise<NoteFolder[]> =>
    (await repository.findFolders(userId)).map(toFolder)

  const resolvePlacementFolder = async (
    userId: string,
    value: unknown,
  ): Promise<{ folderId: string | null; isSharedWithMe: boolean }> => {
    const folders = await listFolders(userId)
    if (typeof value !== 'string' || !folderAccess || folders.some((folder) => folder.id === value)) {
      return { folderId: requireDestination(folders, value), isSharedWithMe: false }
    }
    const role = await folderAccess.getFolderRole(userId, value)
    if (!role) throw folderNotFound()
    if (role !== 'edit') {
      throw new AppError(403, 'NOTE_FOLDER_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa danh mục này.')
    }
    return { folderId: value, isSharedWithMe: true }
  }

  const savePlacement = async (
    userId: string,
    noteId: string,
    update: { isPinned?: boolean; folderId?: string | null },
  ): Promise<NotePlacement> => {
    try {
      return toPlacement(await repository.savePlacement(userId, noteId, update))
    } catch (error) {
      const isDuplicate = typeof error === 'object' && error !== null && 'code' in error && error.code === 11000
      if (!isDuplicate) throw error
      return toPlacement(await repository.savePlacement(userId, noteId, update))
    }
  }

  return {
    listFolders,

    async createFolder(userId: string, input: unknown): Promise<NoteFolder> {
      const payload = payloadFrom(input, ['name', 'parentId'])
      const name = normalizeFolderName(payload.name)
      const folders = await listFolders(userId)
      const parentId = requireDestination(folders, payload.parentId)
      if (folders.length >= NOTE_FOLDER_MAX_COUNT) {
        const message = `Mỗi tài khoản chỉ được tạo tối đa ${NOTE_FOLDER_MAX_COUNT} danh mục.`
        throw new AppError(422, 'NOTE_FOLDER_LIMIT_REACHED', message, { name: message })
      }
      if (depthOf(folders, parentId) >= NOTE_FOLDER_MAX_DEPTH) {
        throw invalidParent(DEPTH_MESSAGE)
      }
      return toFolder(await repository.createFolder(userId, name, parentId))
    },

    async updateFolder(userId: string, folderId: string, input: unknown): Promise<NoteFolder> {
      const payload = payloadFrom(input, ['name', 'parentId'])
      if (!('name' in payload) && !('parentId' in payload)) throw invalid()
      const folders = await listFolders(userId)
      if (!folders.some((folder) => folder.id === folderId)) throw folderNotFound()
      const update: { name?: string; parentId?: string | null } = {}
      if ('name' in payload) update.name = normalizeFolderName(payload.name)
      if ('parentId' in payload) {
        const parentId = requireDestination(folders, payload.parentId)
        const subtree = subtreeOf(folders, folderId)
        if (parentId && subtree.ids.has(parentId)) {
          throw invalidParent('Không thể chuyển danh mục vào chính nó hoặc danh mục con của nó.')
        }
        if (depthOf(folders, parentId) + subtree.height > NOTE_FOLDER_MAX_DEPTH) {
          throw invalidParent(DEPTH_MESSAGE)
        }
        update.parentId = parentId
      }
      const updated = await repository.updateFolder(userId, folderId, update)
      if (!updated) throw folderNotFound()
      return toFolder(updated)
    },

    async deleteFolder(userId: string, folderId: string): Promise<void> {
      const folder = (await listFolders(userId)).find((item) => item.id === folderId)
      if (!folder) throw folderNotFound()
      await repository.moveFolderContents(userId, folderId, folder.parentId)
      await repository.deleteFolder(userId, folderId)
    },

    async getPlacement(userId: string, noteId: string): Promise<NotePlacement> {
      return toPlacement(await repository.findPlacement(userId, noteId))
    },

    async getPlacementsForNotes(
      userId: string,
      noteIds: readonly string[],
      isFullList: boolean,
    ): Promise<Record<string, NotePlacement>> {
      const placements = await repository.findPlacements(userId)
      const visibleIds = new Set(noteIds)
      const byNoteId: Record<string, NotePlacement> = {}
      const hiddenIds: string[] = []
      for (const raw of placements) {
        const noteId = String((raw as PersistedPlacement).noteId)
        if (visibleIds.has(noteId)) byNoteId[noteId] = toPlacement(raw)
        else hiddenIds.push(noteId)
      }
      if (isFullList && hiddenIds.length > 0) {
        const keptIds = new Set(await repository.findOwnedOrTrashedNoteIds(userId, hiddenIds))
        const lostIds: string[] = []
        for (const noteId of hiddenIds) {
          if (!keptIds.has(noteId) && !await noteAccess.getNoteAccess(userId, noteId)) lostIds.push(noteId)
        }
        if (lostIds.length > 0) await repository.deletePlacements(userId, lostIds)
      }
      return byNoteId
    },

    async updatePlacement(userId: string, noteId: string, input: unknown): Promise<NotePlacement> {
      const resolved = isValidObjectId(noteId) ? await noteAccess.getNoteAccess(userId, noteId) : null
      if (!resolved) {
        throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
      }
      const payload = payloadFrom(input, ['isPinned', 'folderId'])
      const update: { isPinned?: boolean; folderId?: string | null } = {}
      if ('isPinned' in payload) {
        if (typeof payload.isPinned !== 'boolean') throw invalid({ isPinned: 'Trạng thái ghim không hợp lệ.' })
        update.isPinned = payload.isPinned
      }
      if ('folderId' in payload) {
        const destination = await resolvePlacementFolder(userId, payload.folderId)
        if (destination.isSharedWithMe && resolved.access?.role !== 'owner') throw ownNotesOnly()
        update.folderId = destination.folderId
      }
      if (Object.keys(update).length === 0) throw invalid()
      return savePlacement(userId, noteId, update)
    },

    async moveNotes(userId: string, input: unknown): Promise<{ noteIds: string[]; folderId: string | null }> {
      const { noteIds: rawIds, folderId: rawFolderId } = payloadFrom(input, ['noteIds', 'folderId'])
      if (rawFolderId === undefined) throw invalid({ folderId: 'Vui lòng chọn danh mục.' })
      const requestedIds = requireNoteIds(rawIds)
      const { folderId, isSharedWithMe } = await resolvePlacementFolder(userId, rawFolderId)
      const allowedIds = new Set(await repository.findOwnedActiveNoteIds(userId, requestedIds))
      if (isSharedWithMe && allowedIds.size === 0) throw ownNotesOnly()
      for (const noteId of requestedIds) {
        if (!isSharedWithMe && !allowedIds.has(noteId) && await noteAccess.getNoteAccess(userId, noteId)) allowedIds.add(noteId)
      }
      const noteIds = requestedIds.filter((noteId) => allowedIds.has(noteId))
      if (noteIds.length > 0) await repository.saveFolderForNotes(userId, noteIds, folderId)
      return { noteIds, folderId }
    },

    async resolveFolderForNewNote(userId: string, input: unknown): Promise<string | null> {
      const folderId = typeof input === 'object' && input !== null && 'folderId' in input ? input.folderId : null
      return folderId ? (await resolvePlacementFolder(userId, folderId)).folderId : null
    },

    async placeInFolder(userId: string, noteId: string, folderId: string | null): Promise<NotePlacement> {
      return folderId ? savePlacement(userId, noteId, { folderId }) : { isPinned: false, folderId: null }
    },

    async getDefaultView(userId: string): Promise<NoteListView> {
      return await repository.findDefaultView(userId) ?? 'all'
    },

    async setDefaultView(userId: string, input: unknown): Promise<NoteListView> {
      const { defaultView } = payloadFrom(input, ['defaultView'])
      if (!NOTE_LIST_VIEW_VALUES.includes(defaultView as NoteListView)) {
        throw invalid({ defaultView: 'Kiểu xem không hợp lệ.' })
      }
      await repository.saveDefaultView(userId, defaultView as NoteListView)
      return defaultView as NoteListView
    },
  }
}

export const noteOrganizerService = createNoteOrganizerService(
  noteOrganizerRepository,
  noteSharesService,
  noteFolderAccessService,
)
