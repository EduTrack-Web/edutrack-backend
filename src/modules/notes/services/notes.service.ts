import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  NOTE_BACKGROUND_VALUES,
  NOTE_CONTENT_FORMAT,
  NOTE_DEFAULT_TITLE,
  NOTE_PURGE_BATCH_SIZE,
  NOTE_SEARCH_QUERY_MAX_LENGTH,
  NOTE_TITLE_MAX_LENGTH,
  NOTE_TRASH_RETENTION_MS,
  type NoteBackground,
} from '@/modules/notes/config/notes.config.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import { notesRepository } from '@/modules/notes/repositories/notes.repository.js'
import { noteOrganizerRepository } from '@/modules/notes/repositories/note-organizer.repository.js'
import { noteTagsRepository } from '@/modules/notes/repositories/note-tags.repository.js'
import { noteEventLinksRepository } from '@/modules/notes/repositories/note-event-links.repository.js'
import { noteCommentsRepository } from '@/modules/notes/repositories/note-comments.repository.js'
import { noteAccessRequestsRepository } from '@/modules/notes/repositories/note-access-requests.repository.js'
import { notesRealtimeHub } from '@/modules/notes/realtime/notes.realtime.js'
import { noteFilesCleanup } from '@/modules/notes/services/note-files.service.js'
import { noteFolderTrashService } from '@/modules/notes/services/note-folder-trash.service.js'
import { noteImageService } from '@/modules/notes/services/note-image.service.js'
import { noteSharesService, type ResolvedNoteAccess } from '@/modules/notes/services/note-shares.service.js'
import type { NoteAccess, NoteContentNode, NoteDetail, NoteRealtimeUpdatePayload, NoteShareUser, NoteSummary, TrashedNoteSummary } from '@/modules/notes/types/notes.types.js'
import {
  createNoteContentPreview,
  extractNoteFileIds,
  extractNoteImagePublicIds,
  extractPlainText,
  isBlankNoteContent,
  replaceNoteFileIds,
  usesExtendedFormat,
  validateNoteContent,
  validateNoteImageReferences,
} from '@/modules/notes/validation/note-content.validation.js'
import { requireNoteIds } from '@/modules/notes/validation/note-ids.validation.js'

const emptyDocument: NoteContentNode = { type: 'doc', content: [{ type: 'paragraph' }] }

export interface PersistedNote {
  _id: unknown
  ownerId: unknown
  title: string
  content: unknown
  plainText: string
  background: NoteBackground
  version: number
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date | null
  deletedBy?: unknown
  purgeAt?: Date | null
}

export interface NotesRepositoryContract {
  findNotesByUserId: (userId: string) => PromiseLike<unknown[]>
  findUntitledNotesWithoutText: (userId: string) => PromiseLike<unknown[]>
  findAccessibleNotes: (
    userId: string,
    sharedNoteIds: readonly string[],
    searchQuery: string,
    tagFilteredNoteIds?: readonly string[],
  ) => PromiseLike<unknown[]>
  findTrashedNotesByUserId: (userId: string) => PromiseLike<unknown[]>
  findOwnedNoteById: (userId: string, noteId: string) => PromiseLike<unknown | null>
  findActiveNoteById: (noteId: string) => PromiseLike<unknown | null>
  findOwnedTrashedNoteById: (userId: string, noteId: string) => PromiseLike<unknown | null>
  createNote: (
    userId: string,
    title: string,
    content: NoteContentNode,
    plainText: string,
    background: NoteBackground,
  ) => PromiseLike<unknown>
  deleteOwnedActiveNote: (userId: string, noteId: string) => PromiseLike<unknown | null>
  updateOwnedNote: (
    userId: string,
    noteId: string,
    update: { title: string; content: NoteContentNode; plainText: string; background?: NoteBackground },
  ) => PromiseLike<unknown | null>
  updateActiveNoteById: (
    noteId: string,
    update: { title: string; content: NoteContentNode; plainText: string; background?: NoteBackground },
  ) => PromiseLike<unknown | null>
  moveOwnedNoteToTrash: (userId: string, noteId: string, deletedAt: Date, purgeAt: Date) => PromiseLike<unknown | null>
  moveOwnedNotesToTrash: (
    userId: string,
    noteIds: readonly string[],
    deletedAt: Date,
    purgeAt: Date,
  ) => PromiseLike<string[]>
  restoreOwnedNote: (userId: string, noteId: string) => PromiseLike<unknown | null>
  deleteOwnedTrashedNote: (userId: string, noteId: string) => PromiseLike<unknown | null>
  findExpiredTrashedNotes: (now: Date, limit: number) => PromiseLike<unknown[]>
  deleteExpiredTrashedNote: (noteId: string, now: Date) => PromiseLike<unknown | null>
}

export interface NoteImageCleanupContract {
  destroyMany: (publicIds: readonly string[]) => PromiseLike<void>
  duplicateContent: (content: NoteContentNode, userId: string) => PromiseLike<{
    content: NoteContentNode
    createdPublicIds: string[]
  }>
}

export interface NoteTagAssignmentContract {
  copyTagAssignments: (userId: string, sourceNoteId: string, targetNoteId: string) => PromiseLike<void>
  deleteAssignmentsForNote: (noteId: string) => PromiseLike<unknown>
}

export interface NoteEventLinkCleanupContract {
  deleteByNote: (noteId: string) => PromiseLike<unknown>
}

export interface NoteCollaborationHooksContract {
  deleteCommentsByNote?: (noteId: string) => PromiseLike<unknown>
  deleteAccessRequestsByNote?: (noteId: string) => PromiseLike<unknown>
  deletePlacementsByNote?: (noteId: string) => PromiseLike<unknown>
  emitNoteUpdated?: (payload: NoteRealtimeUpdatePayload) => void
}

export interface NoteSharedTrashContract {
  findTrashed: (userId: string) => PromiseLike<unknown[]>
  moveToTrash: (userId: string, noteIds: readonly string[], deletedAt: Date, purgeAt: Date) => PromiseLike<PersistedNote[]>
  restore: (userId: string, noteId: string) => PromiseLike<PersistedNote | null>
}

export interface NoteFilesContract {
  hasAll: (noteId: string, fileIds: readonly string[]) => PromiseLike<boolean>
  copy: (
    sourceNoteId: string,
    targetNoteId: string,
    ownerId: string,
    ids: ReadonlyMap<string, string>,
  ) => PromiseLike<void>
  newId: () => string
  deleteByNote: (noteId: string) => PromiseLike<void>
}

export interface NoteAccessContract {
  getNoteAccess: (userId: string, noteId: string) => PromiseLike<ResolvedNoteAccess | null>
  getSharedNoteIds: (userId: string) => PromiseLike<string[]>
  getSharedAccessByNoteId: (userId: string) => PromiseLike<Record<string, NoteAccess>>
  deleteSharesForNote: (noteId: string) => PromiseLike<unknown>
  getUserSummary?: (userId: string) => PromiseLike<NoteShareUser | null>
  hasPendingAccessRequest?: (noteId: string, userId: string) => PromiseLike<boolean>
}

const ownerAccess: NoteAccess = {
  role: 'owner',
  canEdit: true,
  canComment: true,
  canManageAccess: true,
  isSharedWithMe: false,
}

const sharedTrashAccess: NoteAccess = {
  role: 'edit',
  canEdit: true,
  canComment: true,
  canManageAccess: false,
  isSharedWithMe: true,
  canTrash: true,
}

const toSummary = (
  note: PersistedNote,
  access: NoteAccess = ownerAccess,
  owner?: NoteShareUser | null,
): NoteSummary => {
  const content = validateNoteContent(note.content)
  return {
    id: String(note._id),
    title: note.title,
    preview: note.plainText.slice(0, 180),
    contentPreview: createNoteContentPreview(content),
    background: note.background ?? 'default',
    version: note.version,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    access,
    ...(owner ? { owner } : {}),
  }
}

const toDetail = (
  note: PersistedNote,
  access: NoteAccess = ownerAccess,
  owner?: NoteShareUser | null,
  hasPendingAccessRequest?: boolean,
): NoteDetail => ({
  ...toSummary(note, access, owner),
  content: validateNoteContent(note.content),
  ...(hasPendingAccessRequest ? { hasPendingAccessRequest: true } : {}),
})

const toTrashedSummary = (
  note: PersistedNote,
  access: NoteAccess = ownerAccess,
  owner?: NoteShareUser | null,
  deletedBy?: NoteShareUser | null,
): TrashedNoteSummary => {
  if (!note.deletedAt || !note.purgeAt) {
    throw new AppError(500, 'INVALID_TRASH_STATE', 'Trạng thái thùng rác của ghi chú không hợp lệ.')
  }
  return {
    ...toSummary(note, access, owner),
    deletedAt: note.deletedAt.toISOString(),
    purgeAt: note.purgeAt.toISOString(),
    ...(deletedBy ? { deletedBy } : {}),
  }
}

const requireValidId = (noteId: string): void => {
  if (!isValidObjectId(noteId)) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
}

const normalizeTitle = (value: unknown): string => {
  if (typeof value !== 'string') {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', { title: 'Tiêu đề không hợp lệ.' })
  }
  const title = value.trim() || NOTE_DEFAULT_TITLE
  if (title.length > NOTE_TITLE_MAX_LENGTH) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      title: `Tiêu đề không được vượt quá ${NOTE_TITLE_MAX_LENGTH} ký tự.`,
    })
  }
  return title
}

const normalizeBackground = (value: unknown): NoteBackground | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !NOTE_BACKGROUND_VALUES.includes(value as NoteBackground)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      background: 'Màu nền ghi chú không hợp lệ.',
    })
  }
  return value as NoteBackground
}

const fileReferenceError = (): AppError =>
  new AppError(422, 'INVALID_NOTE_CONTENT', 'Nội dung ghi chú không hợp lệ.', {
    content: 'Ghi chú có tệp không thuộc ghi chú này.',
  })

const imagePublicIdsFrom = (note: PersistedNote): string[] =>
  extractNoteImagePublicIds(validateNoteContent(note.content))

const parseNoteInput = (
  payload: Record<string, unknown>,
  userId: string,
  trustedPublicIds: ReadonlySet<string>,
): { title: string; content: NoteContentNode; background: NoteBackground | undefined } => {
  const fieldErrors: Record<string, string> = {}
  const read = <T>(field: string, parse: () => T): T | undefined => {
    try {
      return parse()
    } catch (error) {
      if (!(error instanceof AppError) || !error.fieldErrors?.[field]) throw error
      fieldErrors[field] = error.fieldErrors[field]
      return undefined
    }
  }
  const title = read('title', () => normalizeTitle(payload.title))
  const content = read('content', () => {
    const validated = validateNoteContent(payload.content)
    validateNoteImageReferences(validated, userId, trustedPublicIds)
    return validated
  })
  const background = read('background', () => normalizeBackground(payload.background))
  if (Object.keys(fieldErrors).length > 0 || title === undefined || !content) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', fieldErrors)
  }
  return { title, content, background }
}

const normalizeSearchQuery = (value: unknown): string => {
  if (value === undefined) return ''
  if (typeof value !== 'string') {
    throw new AppError(422, 'VALIDATION_ERROR', 'Từ khóa tìm kiếm không hợp lệ.', {
      query: 'Từ khóa tìm kiếm không hợp lệ.',
    })
  }
  const query = value.trim().replace(/\s+/gu, ' ')
  if (query.length > NOTE_SEARCH_QUERY_MAX_LENGTH) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Từ khóa tìm kiếm không hợp lệ.', {
      query: `Từ khóa không được vượt quá ${NOTE_SEARCH_QUERY_MAX_LENGTH} ký tự.`,
    })
  }
  return query
}

const searchRelevance = (note: PersistedNote, query: string): number => {
  if (!query) return 0
  const normalizedQuery = query.toLocaleLowerCase('vi-VN')
  const title = note.title.toLocaleLowerCase('vi-VN')
  const plainText = note.plainText.toLocaleLowerCase('vi-VN')
  let score = title === normalizedQuery ? 400 : title.startsWith(normalizedQuery) ? 300 : title.includes(normalizedQuery) ? 200 : 0
  for (const term of normalizedQuery.split(' ').filter(Boolean)) {
    if (title.startsWith(term)) score += 30
    else if (title.includes(term)) score += 20
    else if (plainText.includes(term)) score += 10
  }
  return score
}

export const sortNotesBySearchRelevance = (
  notes: readonly PersistedNote[],
  query: string,
): PersistedNote[] => [...notes].sort((left, right) => {
  const relevanceDifference = searchRelevance(right, query) - searchRelevance(left, query)
  return relevanceDifference || right.updatedAt.getTime() - left.updatedAt.getTime()
})

export const createNotesService = (
  repository: NotesRepositoryContract,
  imageCleanup: NoteImageCleanupContract = noteImageService,
  tagAssignments: NoteTagAssignmentContract = noteTagsRepository,
  accessControl: NoteAccessContract = noteSharesService,
  linkCleanup?: NoteEventLinkCleanupContract,
  collaborationHooks?: NoteCollaborationHooksContract,
  sharedTrash?: NoteSharedTrashContract,
  files?: NoteFilesContract,
) => ({
  async getUserNotes(
    userId: string,
    rawQuery?: unknown,
    tagFilteredNoteIds?: readonly string[],
  ): Promise<NoteSummary[]> {
    const searchQuery = normalizeSearchQuery(rawQuery)
    const sharedAccessByNoteId = await accessControl.getSharedAccessByNoteId(userId)
    const sharedNoteIds = Object.keys(sharedAccessByNoteId)
    if (tagFilteredNoteIds && tagFilteredNoteIds.length === 0) return []
    const rawNotes = await repository.findAccessibleNotes(userId, sharedNoteIds, searchQuery, tagFilteredNoteIds)
    const notes = sortNotesBySearchRelevance(rawNotes.map((note) => note as PersistedNote), searchQuery)
    const ownerById = new Map<string, NoteShareUser | null>()
    const getUserSummary = accessControl.getUserSummary
    if (getUserSummary) {
      const uniqueOwnerIds = [...new Set(notes.map((note) => String(note.ownerId)))]
      const owners = await Promise.all(
        uniqueOwnerIds.map(async (id) => [id, await getUserSummary(id)] as const),
      )
      for (const [id, owner] of owners) {
        ownerById.set(id, owner)
      }
    }
    return notes.map((note) => {
      const access = String(note.ownerId) === userId
        ? ownerAccess
        : sharedAccessByNoteId[String(note._id)] ?? {
          role: 'view',
          canEdit: false,
          canComment: false,
          canManageAccess: false,
          isSharedWithMe: true,
        }
      return toSummary(note, access, ownerById.get(String(note.ownerId)))
    })
  },

  async getBlankNotes(userId: string): Promise<{ id: string; title: string }[]> {
    const candidates = await repository.findUntitledNotesWithoutText(userId)
    return candidates.map((note) => note as PersistedNote)
      .filter((note) => isBlankNoteContent(validateNoteContent(note.content)))
      .map((note) => ({ id: String(note._id), title: note.title }))
  },

  async createNote(userId: string, input?: unknown): Promise<NoteDetail> {
    const payload = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {}
    const { title, content, background } = parseNoteInput(
      { title: payload.title ?? '', content: payload.content ?? emptyDocument, background: payload.background },
      userId,
      new Set(),
    )
    if (extractNoteFileIds(content).length > 0) throw fileReferenceError()
    const note = await repository.createNote(userId, title, content, extractPlainText(content), background ?? 'default')
    const detail = toDetail(note as PersistedNote)
    dashboardRealtimeHub.emitToUser(userId, 'dashboard:note-changed', {
      action: 'created',
      noteId: detail.id,
      title: detail.title,
      updatedAt: detail.updatedAt,
    })
    return detail
  },

  async duplicateNote(userId: string, noteId: string, input: unknown): Promise<NoteDetail> {
    requireValidId(noteId)
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
    }
    const payload = input as Record<string, unknown>
    if (!Object.keys(payload).every((key) => key === 'language') || !['vi', 'en'].includes(String(payload.language))) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', { language: 'Ngôn ngữ không hợp lệ.' })
    }
    const resolved = await accessControl.getNoteAccess(userId, noteId)
    if (!resolved) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    const sourceNote = resolved.note as PersistedNote
    const sourceContent = validateNoteContent(sourceNote.content)
    const fileIds = new Map(files ? extractNoteFileIds(sourceContent).map((id) => [id, files.newId()]) : [])
    const duplicatedImages = await imageCleanup.duplicateContent(replaceNoteFileIds(sourceContent, fileIds), userId)
    const prefix = payload.language === 'en' ? 'Copy of ' : 'Bản sao của '
    const title = `${prefix}${sourceNote.title}`.slice(0, NOTE_TITLE_MAX_LENGTH)
    let duplicated: unknown | null = null
    try {
      duplicated = await repository.createNote(
        userId,
        title,
        duplicatedImages.content,
        extractPlainText(duplicatedImages.content),
        sourceNote.background ?? 'default',
      )
      const duplicatedId = String((duplicated as PersistedNote)._id)
      if (fileIds.size > 0) await files?.copy(noteId, duplicatedId, userId, fileIds)
      await tagAssignments.copyTagAssignments(userId, noteId, duplicatedId)
      return toDetail(duplicated as PersistedNote)
    } catch (error) {
      if (duplicated) {
        await files?.deleteByNote(String((duplicated as PersistedNote)._id))
        await repository.deleteOwnedActiveNote(userId, String((duplicated as PersistedNote)._id))
      }
      await imageCleanup.destroyMany(duplicatedImages.createdPublicIds)
      throw error
    }
  },

  async getTrashedNotes(userId: string): Promise<TrashedNoteSummary[]> {
    const [owned, shared] = await Promise.all([
      repository.findTrashedNotesByUserId(userId),
      sharedTrash?.findTrashed(userId) ?? [],
    ])
    const notes = [...owned, ...shared].map((note) => note as PersistedNote)
      .sort((left, right) => (right.deletedAt?.getTime() ?? 0) - (left.deletedAt?.getTime() ?? 0))
    const otherIds = new Set(notes.flatMap((note) => [note.ownerId, note.deletedBy])
      .flatMap((id) => id && String(id) !== userId ? [String(id)] : []))
    const users = new Map(await Promise.all([...otherIds].map(async (id) =>
      [id, await accessControl.getUserSummary?.(id)] as const)))
    return notes.map((note) => toTrashedSummary(
      note,
      String(note.ownerId) === userId ? ownerAccess : sharedTrashAccess,
      users.get(String(note.ownerId)),
      users.get(String(note.deletedBy)),
    ))
  },

  async getNote(userId: string, noteId: string): Promise<NoteDetail> {
    requireValidId(noteId)
    const resolved = await accessControl.getNoteAccess(userId, noteId)
    if (!resolved) {
      const existingActiveNote = await repository.findActiveNoteById(noteId)
      if (existingActiveNote) {
        const pending = Boolean(await accessControl.hasPendingAccessRequest?.(noteId, userId))
        if (pending) {
          throw new AppError(
            403,
            'NOTE_ACCESS_REQUEST_PENDING',
            'Bạn đã gửi yêu cầu quyền truy cập cho ghi chú này. Vui lòng chờ chủ sở hữu phản hồi.',
          )
        }
        throw new AppError(403, 'NOTE_ACCESS_DENIED', 'Bạn chưa có quyền truy cập ghi chú này')
      }
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    }
    const persistedNote = resolved.note as PersistedNote
    const [owner, pending] = await Promise.all([
      accessControl.getUserSummary ? accessControl.getUserSummary(String(persistedNote.ownerId)) : null,
      !resolved.access.canEdit && accessControl.hasPendingAccessRequest
        ? accessControl.hasPendingAccessRequest(noteId, userId)
        : false,
    ])
    return toDetail(persistedNote, resolved.access, owner, Boolean(pending))
  },

  async updateNote(userId: string, noteId: string, input: unknown): Promise<NoteDetail> {
    requireValidId(noteId)
    const resolved = await accessControl.getNoteAccess(userId, noteId)
    if (!resolved) {
      const existingActiveNote = await repository.findActiveNoteById(noteId)
      if (existingActiveNote) {
        throw new AppError(403, 'NOTE_ACCESS_DENIED', 'Bạn chưa có quyền truy cập ghi chú này')
      }
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    }
    if (!resolved.access.canEdit) {
      throw new AppError(403, 'NOTE_EDIT_FORBIDDEN', 'Bạn chỉ có quyền xem ghi chú này.')
    }
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
    }
    const payload = input as Record<string, unknown>
    if (!Object.keys(payload).every((key) => ['title', 'content', 'background', 'contentFormat'].includes(key))) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
    }
    if (payload.contentFormat !== NOTE_CONTENT_FORMAT
      && usesExtendedFormat(validateNoteContent((resolved.note as PersistedNote).content))) {
      throw new AppError(
        409,
        'NOTE_CLIENT_OUTDATED',
        'Ghi chú có nội dung mà trang đang mở chưa hỗ trợ. Vui lòng tải lại trang rồi sửa tiếp.',
      )
    }

    const { title, content, background } = parseNoteInput(
      payload,
      userId,
      new Set(imagePublicIdsFrom(resolved.note as PersistedNote)),
    )
    const fileIds = extractNoteFileIds(content)
    if (fileIds.length > 0 && !await files?.hasAll(noteId, fileIds)) throw fileReferenceError()
    const note = await repository.updateActiveNoteById(noteId, {
      title,
      content,
      plainText: extractPlainText(content),
      ...(background ? { background } : {}),
    })
    if (!note) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    const persistedNote = note as PersistedNote
    const owner = await accessControl.getUserSummary?.(String(persistedNote.ownerId))
    const detail = toDetail(persistedNote, resolved.access, owner)
    collaborationHooks?.emitNoteUpdated?.({
      noteId: detail.id,
      updatedBy: userId,
      note: {
        id: detail.id,
        title: detail.title,
        content: detail.content,
        background: detail.background,
        version: detail.version,
        updatedAt: detail.updatedAt,
      },
    })
    dashboardRealtimeHub.emitToUsers(
      [String(persistedNote.ownerId), userId],
      'dashboard:note-changed',
      {
        action: 'updated',
        noteId: detail.id,
        title: detail.title,
        updatedAt: detail.updatedAt,
      },
    )
    return detail
  },

  async moveNoteToTrash(userId: string, noteId: string, now = new Date()): Promise<TrashedNoteSummary> {
    requireValidId(noteId)
    const purgeAt = new Date(now.getTime() + NOTE_TRASH_RETENTION_MS)
    const note = await repository.moveOwnedNoteToTrash(userId, noteId, now, purgeAt)
    if (!note) {
      const [shared] = await sharedTrash?.moveToTrash(userId, [noteId], now, purgeAt) ?? []
      if (!shared) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
      dashboardRealtimeHub.emitToUsers([String(shared.ownerId), userId], 'dashboard:note-changed', { action: 'trashed', noteId })
      return toTrashedSummary(shared, sharedTrashAccess)
    }
    dashboardRealtimeHub.emitToUser(userId, 'dashboard:note-changed', {
      action: 'trashed',
      noteId,
    })
    return toTrashedSummary(note as PersistedNote)
  },

  async moveNotesToTrash(userId: string, input: unknown, now = new Date()): Promise<{ noteIds: string[] }> {
    const requestedIds = requireNoteIds(typeof input === 'object' && input !== null && 'noteIds' in input ? input.noteIds : null)
    const purgeAt = new Date(now.getTime() + NOTE_TRASH_RETENTION_MS)
    const ownedIds = await repository.moveOwnedNotesToTrash(userId, requestedIds, now, purgeAt)
    const otherIds = requestedIds.filter((noteId) => !ownedIds.includes(noteId))
    const shared = otherIds.length > 0 ? await sharedTrash?.moveToTrash(userId, otherIds, now, purgeAt) ?? [] : []
    const noteIds = [...ownedIds, ...shared.map((note) => String(note._id))]
    if (noteIds[0]) {
      dashboardRealtimeHub.emitToUsers(
        [...new Set([userId, ...shared.map((note) => String(note.ownerId))])],
        'dashboard:note-changed',
        { action: 'trashed', noteId: noteIds[0] },
      )
    }
    return { noteIds }
  },

  async restoreNote(userId: string, noteId: string): Promise<NoteDetail> {
    requireValidId(noteId)
    const owned = await repository.restoreOwnedNote(userId, noteId) as PersistedNote | null
    const note = owned ?? await sharedTrash?.restore(userId, noteId)
    if (!note) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú trong thùng rác.')
    const detail = toDetail(note, owned ? ownerAccess : sharedTrashAccess)
    dashboardRealtimeHub.emitToUsers([...new Set([String(note.ownerId), userId])], 'dashboard:note-changed', {
      action: 'restored',
      noteId: detail.id,
      title: detail.title,
      updatedAt: detail.updatedAt,
    })
    return detail
  },

  async deleteNotePermanently(userId: string, noteId: string): Promise<void> {
    requireValidId(noteId)
    const note = await repository.findOwnedTrashedNoteById(userId, noteId)
    if (!note) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú trong thùng rác.')
    await imageCleanup.destroyMany(imagePublicIdsFrom(note as PersistedNote))
    const deleted = await repository.deleteOwnedTrashedNote(userId, noteId)
    if (!deleted) throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú trong thùng rác.')
    await files?.deleteByNote(noteId)
    await tagAssignments.deleteAssignmentsForNote(noteId)
    await accessControl.deleteSharesForNote(noteId)
    await linkCleanup?.deleteByNote(noteId)
    await collaborationHooks?.deleteCommentsByNote?.(noteId)
    await collaborationHooks?.deleteAccessRequestsByNote?.(noteId)
    await collaborationHooks?.deletePlacementsByNote?.(noteId)
    dashboardRealtimeHub.emitToUser(userId, 'dashboard:note-changed', {
      action: 'deleted',
      noteId,
    })
  },

  async purgeExpiredNotes(now = new Date()): Promise<{ deleted: number; failed: number }> {
    const expiredNotes = await repository.findExpiredTrashedNotes(now, NOTE_PURGE_BATCH_SIZE)
    let deleted = 0
    let failed = 0
    for (const rawNote of expiredNotes) {
      const note = rawNote as PersistedNote
      try {
        await imageCleanup.destroyMany(imagePublicIdsFrom(note))
        const removed = await repository.deleteExpiredTrashedNote(String(note._id), now)
        if (removed) {
          await files?.deleteByNote(String(note._id))
          await tagAssignments.deleteAssignmentsForNote(String(note._id))
          await accessControl.deleteSharesForNote(String(note._id))
          await linkCleanup?.deleteByNote(String(note._id))
          await collaborationHooks?.deleteCommentsByNote?.(String(note._id))
          await collaborationHooks?.deleteAccessRequestsByNote?.(String(note._id))
          await collaborationHooks?.deletePlacementsByNote?.(String(note._id))
          deleted += 1
        }
      } catch {
        failed += 1
      }
    }
    return { deleted, failed }
  },
})

export const notesService = createNotesService(
  notesRepository,
  noteImageService,
  noteTagsRepository,
  {
    getNoteAccess: (userId, noteId) => noteSharesService.getNoteAccess(userId, noteId),
    getSharedNoteIds: (userId) => noteSharesService.getSharedNoteIds(userId),
    getSharedAccessByNoteId: (userId) => noteSharesService.getSharedAccessByNoteId(userId),
    deleteSharesForNote: (noteId) => noteSharesService.deleteSharesForNote(noteId),
    getUserSummary: (userId) => noteSharesService.getUserSummary(userId),
    hasPendingAccessRequest: async (noteId, userId) =>
      Boolean(await noteAccessRequestsRepository.findPendingByNoteAndRequester(noteId, userId)),
  },
  noteEventLinksRepository,
  {
    deleteCommentsByNote: (noteId) => noteCommentsRepository.deleteByNoteId(noteId),
    deleteAccessRequestsByNote: (noteId) => noteAccessRequestsRepository.deleteByNoteId(noteId),
    deletePlacementsByNote: (noteId) => noteOrganizerRepository.deletePlacementsByNote(noteId),
    emitNoteUpdated: (payload) => notesRealtimeHub.emitNoteUpdated(payload),
  },
  noteFolderTrashService,
  noteFilesCleanup,
)

