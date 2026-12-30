import { isValidObjectId } from 'mongoose'

import { noteAccessRequestsRepository } from '@/modules/notes/repositories/note-access-requests.repository.js'
import { noteSharesRepository } from '@/modules/notes/repositories/note-shares.repository.js'
import { notesRepository } from '@/modules/notes/repositories/notes.repository.js'
import { noteSharesService, type ResolvedNoteAccess } from '@/modules/notes/services/note-shares.service.js'
import type { NoteAccessRequestItem, NotePermission } from '@/modules/notes/types/notes.types.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const MAX_REQUEST_MESSAGE_LENGTH = 300
const PERMISSION_RANK: Record<'owner' | NotePermission, number> = {
  view: 1,
  comment: 2,
  edit: 3,
  owner: 4,
}

const PERMISSION_LABELS: Record<NotePermission, string> = {
  view: 'xem',
  comment: 'nhận xét',
  edit: 'chỉnh sửa',
}

interface PersistedNoteSummary {
  _id: unknown
  ownerId: unknown
  title: string
}

interface PopulatedUser {
  _id: unknown
  fullName: string
  username: string
  avatarUrl?: string | null
}

interface PersistedAccessRequest {
  _id: unknown
  noteId: unknown
  requesterId: unknown
  requestedPermission: NotePermission
  message: string
  status: 'pending' | 'approved' | 'rejected'
  createdAt: Date
}

export interface NoteAccessRequestsRepositoryContract {
  findPendingByNoteId: (noteId: string) => PromiseLike<unknown[]>
  findByIdInNote: (noteId: string, requestId: string) => PromiseLike<unknown | null>
  upsertPending: (
    noteId: string,
    requesterId: string,
    requestedPermission: NotePermission,
    message: string,
  ) => PromiseLike<unknown>
  updateStatus: (
    noteId: string,
    requestId: string,
    status: 'approved' | 'rejected',
    respondedBy: string,
  ) => PromiseLike<unknown | null>
  deleteByNoteId: (noteId: string) => PromiseLike<unknown>
  countPendingByNoteIds?: (noteIds: readonly string[]) => PromiseLike<Record<string, number>>
  countUnseenByOwner?: (ownerId: string) => PromiseLike<number>
  markSeenByOwner?: (ownerId: string, noteId?: string) => PromiseLike<unknown>
}

interface Dependencies {
  requests: NoteAccessRequestsRepositoryContract
  findActiveNote: (noteId: string) => PromiseLike<unknown | null>
  getNoteAccess: (userId: string, noteId: string) => PromiseLike<ResolvedNoteAccess | null>
  findUserById: (userId: string) => PromiseLike<unknown | null>
  upsertShare: (noteId: string, userId: string, permission: NotePermission, grantedBy: string) => PromiseLike<unknown>
  notify: (input: { userId: string; title: string; message: string; link: string }) => PromiseLike<unknown>
}

const requireValidObjectId = (id: string, code: string, message: string): void => {
  if (!isValidObjectId(id)) {
    throw new AppError(404, code, message)
  }
}

const normalizeCreateInput = (
  input: unknown,
  hasCurrentAccess: boolean,
): { requestedPermission: NotePermission; message: string } => {
  const defaultPermission: NotePermission = hasCurrentAccess ? 'edit' : 'view'
  if (input === undefined || input === null) {
    return { requestedPermission: defaultPermission, message: '' }
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Yêu cầu quyền truy cập không hợp lệ.')
  }
  const payload = input as Record<string, unknown>
  const fieldErrors: Record<string, string> = {}

  let requestedPermission: NotePermission = defaultPermission
  if (payload.requestedPermission !== undefined) {
    if (
      payload.requestedPermission !== 'view' &&
      payload.requestedPermission !== 'comment' &&
      payload.requestedPermission !== 'edit'
    ) {
      fieldErrors.requestedPermission = 'Mức quyền yêu cầu không hợp lệ.'
    } else {
      requestedPermission = payload.requestedPermission
    }
  }

  let message = ''
  if (payload.message !== undefined) {
    if (typeof payload.message !== 'string') {
      fieldErrors.message = 'Lời nhắn không hợp lệ.'
    } else {
      message = payload.message.trim()
      if (message.length > MAX_REQUEST_MESSAGE_LENGTH) {
        fieldErrors.message = `Lời nhắn không được vượt quá ${MAX_REQUEST_MESSAGE_LENGTH} ký tự.`
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Yêu cầu quyền truy cập không hợp lệ.', fieldErrors)
  }

  return { requestedPermission, message }
}

const normalizeDecisionInput = (
  input: unknown,
): { decision: 'approved' | 'rejected'; permission?: NotePermission } => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu phản hồi không hợp lệ.')
  }
  const payload = input as Record<string, unknown>
  const fieldErrors: Record<string, string> = {}

  if (payload.decision !== 'approved' && payload.decision !== 'rejected') {
    fieldErrors.decision = 'Quyết định phải là chấp nhận hoặc từ chối.'
  }

  let permission: NotePermission | undefined
  if (payload.permission !== undefined) {
    if (payload.permission !== 'view' && payload.permission !== 'comment' && payload.permission !== 'edit') {
      fieldErrors.permission = 'Quyền cấp phải là chỉ xem, nhận xét hoặc chỉnh sửa.'
    } else {
      permission = payload.permission
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu phản hồi không hợp lệ.', fieldErrors)
  }

  return {
    decision: payload.decision as 'approved' | 'rejected',
    ...(permission ? { permission } : {}),
  }
}

const toRequestItem = (raw: PersistedAccessRequest): NoteAccessRequestItem => {
  const populated = typeof raw.requesterId === 'object' && raw.requesterId !== null && '_id' in raw.requesterId
    ? (raw.requesterId as PopulatedUser)
    : null
  return {
    id: String(raw._id),
    noteId: String(raw.noteId),
    requestedPermission: raw.requestedPermission,
    message: raw.message ?? '',
    status: raw.status,
    createdAt: raw.createdAt instanceof Date ? raw.createdAt.toISOString() : new Date(raw.createdAt).toISOString(),
    requester: {
      id: populated ? String(populated._id) : String(raw.requesterId),
      fullName: populated?.fullName ?? 'Tài khoản đã xóa',
      username: populated?.username ?? 'user',
      ...(populated?.avatarUrl ? { avatarUrl: populated.avatarUrl } : {}),
    },
  }
}

export const createNoteAccessRequestsService = ({
  requests,
  findActiveNote,
  getNoteAccess,
  findUserById,
  upsertShare,
  notify,
}: Dependencies) => ({
  async createRequest(userId: string, noteId: string, input: unknown): Promise<NoteAccessRequestItem> {
    requireValidObjectId(noteId, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    const activeNote = await findActiveNote(noteId)
    if (!activeNote) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    }
    const persistedNote = activeNote as PersistedNoteSummary
    const currentAccess = await getNoteAccess(userId, noteId)
    const { requestedPermission, message } = normalizeCreateInput(input, Boolean(currentAccess))

    if (currentAccess && PERMISSION_RANK[currentAccess.access.role] >= PERMISSION_RANK[requestedPermission]) {
      throw new AppError(409, 'NOTE_ACCESS_ALREADY_GRANTED', 'Bạn đã có quyền truy cập mức này hoặc cao hơn.')
    }

    const saved = await requests.upsertPending(noteId, userId, requestedPermission, message)
    const item = toRequestItem(saved as PersistedAccessRequest)
    const requester = (await findUserById(userId)) as PopulatedUser | null
    const requesterName = requester?.fullName || item.requester.fullName

    try {
      await notify({
        userId: String(persistedNote.ownerId),
        title: `Yêu cầu quyền ${PERMISSION_LABELS[requestedPermission]} ghi chú`,
        message: `${requesterName} yêu cầu quyền ${PERMISSION_LABELS[requestedPermission]} cho ghi chú "${persistedNote.title}".`,
        link: `/notes/${noteId}?share=1`,
      })
    } catch {
      return item
    }

    return item
  },

  async listPendingRequests(userId: string, noteId: string): Promise<NoteAccessRequestItem[]> {
    requireValidObjectId(noteId, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    const resolved = await getNoteAccess(userId, noteId)
    if (!resolved) {
      throw new AppError(403, 'NOTE_ACCESS_DENIED', 'Bạn chưa có quyền truy cập ghi chú này')
    }
    if (!resolved.access.canManageAccess) {
      throw new AppError(403, 'NOTE_SHARE_FORBIDDEN', 'Bạn không có quyền quản lý yêu cầu truy cập của ghi chú này.')
    }
    const pending = await requests.findPendingByNoteId(noteId)
    return pending.map((entry) => toRequestItem(entry as PersistedAccessRequest))
  },

  async withPendingCounts<T extends { id: string; access: { canManageAccess: boolean } }>(
    notes: readonly T[],
  ): Promise<(T & { pendingAccessRequestCount?: number })[]> {
    const manageableIds = notes.filter((note) => note.access.canManageAccess).map((note) => note.id)
    const counts = await requests.countPendingByNoteIds?.(manageableIds) ?? {}
    return notes.map((note) => {
      const count = counts[note.id]
      return count ? { ...note, pendingAccessRequestCount: count } : note
    })
  },

  async countUnseen(userId: string): Promise<number> {
    return await requests.countUnseenByOwner?.(userId) ?? 0
  },

  async markSeen(userId: string, input: unknown): Promise<number> {
    const noteId = typeof input === 'object' && input !== null && 'noteId' in input ? input.noteId : undefined
    if (noteId !== undefined && (typeof noteId !== 'string' || !isValidObjectId(noteId))) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    }
    await requests.markSeenByOwner?.(userId, noteId)
    return this.countUnseen(userId)
  },

  async respondToRequest(
    userId: string,
    noteId: string,
    requestId: string,
    input: unknown,
  ): Promise<NoteAccessRequestItem> {
    requireValidObjectId(noteId, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    requireValidObjectId(requestId, 'NOTE_ACCESS_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu truy cập.')
    const resolved = await getNoteAccess(userId, noteId)
    if (!resolved) {
      throw new AppError(403, 'NOTE_ACCESS_DENIED', 'Bạn chưa có quyền truy cập ghi chú này')
    }
    if (!resolved.access.canManageAccess) {
      throw new AppError(403, 'NOTE_SHARE_FORBIDDEN', 'Bạn không có quyền xử lý yêu cầu truy cập này.')
    }

    const existing = await requests.findByIdInNote(noteId, requestId)
    if (!existing) {
      throw new AppError(404, 'NOTE_ACCESS_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu truy cập.')
    }
    const persistedRequest = existing as PersistedAccessRequest
    if (persistedRequest.status !== 'pending') {
      throw new AppError(409, 'NOTE_ACCESS_REQUEST_ALREADY_HANDLED', 'Yêu cầu truy cập này đã được xử lý.')
    }

    const { decision, permission } = normalizeDecisionInput(input)
    const grantedPermission = permission ?? persistedRequest.requestedPermission
    const requesterId = typeof persistedRequest.requesterId === 'object' &&
      persistedRequest.requesterId !== null &&
      '_id' in persistedRequest.requesterId
      ? String((persistedRequest.requesterId as PopulatedUser)._id)
      : String(persistedRequest.requesterId)

    if (decision === 'approved') {
      await upsertShare(noteId, requesterId, grantedPermission, userId)
    }

    const updated = await requests.updateStatus(noteId, requestId, decision, userId)
    if (!updated) {
      throw new AppError(409, 'NOTE_ACCESS_REQUEST_ALREADY_HANDLED', 'Yêu cầu truy cập này đã được xử lý.')
    }

    const item = toRequestItem(updated as PersistedAccessRequest)
    const noteTitle = (resolved.note as PersistedNoteSummary).title
    try {
      await notify({
        userId: requesterId,
        title: decision === 'approved' ? 'Yêu cầu truy cập ghi chú đã được chấp nhận' : 'Yêu cầu truy cập ghi chú bị từ chối',
        message: decision === 'approved'
          ? `Bạn đã được cấp quyền ${PERMISSION_LABELS[grantedPermission]} cho ghi chú "${noteTitle}".`
          : `Yêu cầu quyền truy cập ghi chú "${noteTitle}" đã bị từ chối.`,
        link: `/notes/${noteId}`,
      })
    } catch {
      return item
    }

    return item
  },
})

export const noteAccessRequestsService = createNoteAccessRequestsService({
  requests: noteAccessRequestsRepository,
  findActiveNote: (noteId) => notesRepository.findActiveNoteById(noteId),
  getNoteAccess: (userId, noteId) => noteSharesService.getNoteAccess(userId, noteId),
  findUserById: (userId) => noteSharesRepository.findUserById(userId),
  upsertShare: (noteId, userId, permission, grantedBy) =>
    noteSharesRepository.upsertShare(noteId, userId, permission, grantedBy),
  notify: ({ userId, title, message, link }) =>
    notificationService.createNotification({ userId, type: 'system', title, message, link }),
})
