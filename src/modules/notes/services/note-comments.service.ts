import { isValidObjectId } from 'mongoose'

import { noteCommentsRepository } from '@/modules/notes/repositories/note-comments.repository.js'
import { notesRealtimeHub } from '@/modules/notes/realtime/notes.realtime.js'
import { noteSharesService, type ResolvedNoteAccess } from '@/modules/notes/services/note-shares.service.js'
import type { NoteCommentAnchor, NoteCommentItem } from '@/modules/notes/types/notes.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const NOTE_COMMENT_MAX_LENGTH = 1000
const NOTE_COMMENT_QUOTE_MAX_LENGTH = 300
const NOTE_COMMENT_CONTEXT_MAX_LENGTH = 60

interface PopulatedAuthor {
  _id: unknown
  fullName: string
  username: string
  avatarUrl?: string | null
}

interface PersistedComment {
  _id: unknown
  noteId: unknown
  authorId: unknown
  content: string
  quote?: string | null
  anchor?: NoteCommentAnchor | null
  createdAt: Date
}

export interface NoteCommentsRepositoryContract {
  findByNoteId: (noteId: string) => PromiseLike<unknown[]>
  findByIdInNote: (noteId: string, commentId: string) => PromiseLike<unknown | null>
  create: (noteId: string, authorId: string, content: string, quote?: string, anchor?: NoteCommentAnchor) => PromiseLike<unknown>
  deleteById: (noteId: string, commentId: string) => PromiseLike<{ deletedCount: number }>
  deleteByNoteId: (noteId: string) => PromiseLike<unknown>
}

interface Dependencies {
  comments: NoteCommentsRepositoryContract
  getNoteAccess: (userId: string, noteId: string) => PromiseLike<ResolvedNoteAccess | null>
  emitCreated: (noteId: string, comment: NoteCommentItem) => void
  emitDeleted: (noteId: string, commentId: string) => void
}

const requireValidObjectId = (id: string, code: string, message: string): void => {
  if (!isValidObjectId(id)) {
    throw new AppError(404, code, message)
  }
}

const readAnchor = (value: unknown): NoteCommentAnchor | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { before, after, start } = value as Record<string, unknown>
  const isContext = (text: unknown): text is string => typeof text === 'string' && text.length <= NOTE_COMMENT_CONTEXT_MAX_LENGTH
  return isContext(before) && isContext(after) && Number.isSafeInteger(start) && Number(start) >= 0
    ? { before, after, start: Number(start) }
    : null
}

const normalizeCommentInput = (input: unknown): { content: string; quote: string; anchor?: NoteCommentAnchor } => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Nội dung nhận xét không hợp lệ.', {
      content: 'Vui lòng nhập nội dung nhận xét.',
    })
  }
  const record = input as Record<string, unknown>
  const fieldErrors: Record<string, string> = {}

  const rawContent = record.content
  let content = ''
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    fieldErrors.content = 'Vui lòng nhập nội dung nhận xét.'
  } else {
    content = rawContent.trim()
    if (content.length > NOTE_COMMENT_MAX_LENGTH) {
      fieldErrors.content = `Nhận xét không được vượt quá ${NOTE_COMMENT_MAX_LENGTH} ký tự.`
    }
  }

  const rawQuote = record.quote
  let quote = ''
  if (rawQuote !== undefined && rawQuote !== null) {
    if (typeof rawQuote !== 'string') {
      fieldErrors.quote = 'Đoạn trích dẫn không hợp lệ.'
    } else {
      quote = rawQuote.replace(/\s+/gu, ' ').trim()
      if (quote.length > NOTE_COMMENT_QUOTE_MAX_LENGTH) {
        fieldErrors.quote = `Đoạn trích dẫn không được vượt quá ${NOTE_COMMENT_QUOTE_MAX_LENGTH} ký tự.`
      }
    }
  }

  const anchor = record.anchor === undefined || record.anchor === null ? null : readAnchor(record.anchor)
  if (record.anchor && !anchor) fieldErrors.quote ??= 'Đoạn trích dẫn không hợp lệ.'

  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Nội dung nhận xét không hợp lệ.', fieldErrors)
  }

  return { content, quote, ...(quote && anchor ? { anchor } : {}) }
}

const toCommentItem = (raw: PersistedComment, viewerId: string, isNoteOwner: boolean): NoteCommentItem => {
  const populated = typeof raw.authorId === 'object' && raw.authorId !== null && '_id' in raw.authorId
    ? (raw.authorId as PopulatedAuthor)
    : null
  const authorId = populated ? String(populated._id) : String(raw.authorId)
  const quote = typeof raw.quote === 'string' ? raw.quote.trim() : ''
  return {
    id: String(raw._id),
    noteId: String(raw.noteId),
    content: raw.content,
    ...(quote ? { quote } : {}),
    ...(quote && raw.anchor ? { anchor: { before: raw.anchor.before, after: raw.anchor.after, start: raw.anchor.start } } : {}),
    createdAt: raw.createdAt instanceof Date ? raw.createdAt.toISOString() : new Date(raw.createdAt).toISOString(),
    author: {
      id: authorId,
      fullName: populated?.fullName ?? 'Tài khoản đã xóa',
      username: populated?.username ?? 'user',
      ...(populated?.avatarUrl ? { avatarUrl: populated.avatarUrl } : {}),
    },
    canDelete: isNoteOwner || authorId === viewerId,
  }
}

export const createNoteCommentsService = ({
  comments,
  getNoteAccess,
  emitCreated,
  emitDeleted,
}: Dependencies) => ({
  async listComments(userId: string, noteId: string): Promise<NoteCommentItem[]> {
    requireValidObjectId(noteId, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    const resolved = await getNoteAccess(userId, noteId)
    if (!resolved) {
      throw new AppError(403, 'NOTE_ACCESS_DENIED', 'Bạn chưa có quyền truy cập ghi chú này')
    }
    const isOwner = resolved.access.role === 'owner'
    const persisted = await comments.findByNoteId(noteId)
    return persisted.map((item) => toCommentItem(item as PersistedComment, userId, isOwner))
  },

  async createComment(userId: string, noteId: string, input: unknown): Promise<NoteCommentItem> {
    requireValidObjectId(noteId, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    const resolved = await getNoteAccess(userId, noteId)
    if (!resolved) {
      throw new AppError(403, 'NOTE_ACCESS_DENIED', 'Bạn chưa có quyền truy cập ghi chú này')
    }
    if (!resolved.access.canComment) {
      throw new AppError(403, 'NOTE_COMMENT_FORBIDDEN', 'Bạn không có quyền nhận xét trên ghi chú này.')
    }
    const { content, quote, anchor } = normalizeCommentInput(input)
    const created = await comments.create(noteId, userId, content, quote, anchor)
    const item = toCommentItem(created as PersistedComment, userId, resolved.access.role === 'owner')
    emitCreated(noteId, { ...item, canDelete: false })
    return item
  },

  async deleteComment(userId: string, noteId: string, commentId: string): Promise<void> {
    requireValidObjectId(noteId, 'NOTE_NOT_FOUND', 'Không tìm thấy ghi chú.')
    requireValidObjectId(commentId, 'NOTE_COMMENT_NOT_FOUND', 'Không tìm thấy nhận xét.')
    const resolved = await getNoteAccess(userId, noteId)
    if (!resolved) {
      throw new AppError(403, 'NOTE_ACCESS_DENIED', 'Bạn chưa có quyền truy cập ghi chú này')
    }
    const existing = await comments.findByIdInNote(noteId, commentId)
    if (!existing) {
      throw new AppError(404, 'NOTE_COMMENT_NOT_FOUND', 'Không tìm thấy nhận xét.')
    }
    const authorId = String((existing as PersistedComment).authorId)
    if (resolved.access.role !== 'owner' && authorId !== userId) {
      throw new AppError(403, 'NOTE_COMMENT_DELETE_FORBIDDEN', 'Bạn không có quyền xóa nhận xét này.')
    }
    await comments.deleteById(noteId, commentId)
    emitDeleted(noteId, commentId)
  },
})

export const noteCommentsService = createNoteCommentsService({
  comments: noteCommentsRepository,
  getNoteAccess: (userId, noteId) => noteSharesService.getNoteAccess(userId, noteId),
  emitCreated: (noteId, comment) => notesRealtimeHub.emitCommentCreated(noteId, comment),
  emitDeleted: (noteId, commentId) => notesRealtimeHub.emitCommentDeleted(noteId, commentId),
})
