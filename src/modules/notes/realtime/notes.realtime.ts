import type { Namespace, Server } from 'socket.io'
import { isValidObjectId } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { verifyAccessToken } from '@/modules/auth/services/token.service.js'
import { noteSharesService } from '@/modules/notes/services/note-shares.service.js'
import type {
  NoteAccessRole,
  NoteCommentItem,
  NotePresenceViewer,
  NoteRealtimeUpdatePayload,
  NoteRemoteCursorPayload,
} from '@/modules/notes/types/notes.types.js'

export const NOTES_SOCKET_NAMESPACE = '/notes'

interface SocketAcknowledgement {
  success: boolean
  code?: string
  message?: string
  viewers?: NotePresenceViewer[]
}

interface ActiveViewerEntry {
  userId: string
  fullName: string
  username: string
  avatarUrl?: string
  role: NoteAccessRole
}

interface NoteSocketData {
  userId: string
  joinedNoteIds: Set<string>
}

const noteRoom = (noteId: string): string => `notes:${noteId}`

const readCookie = (header: string | undefined, name: string): string | undefined => {
  if (!header) return undefined
  for (const pair of header.split(';')) {
    const separatorIndex = pair.indexOf('=')
    if (separatorIndex < 0) continue
    if (pair.slice(0, separatorIndex).trim() !== name) continue
    return decodeURIComponent(pair.slice(separatorIndex + 1).trim())
  }
  return undefined
}

const readNoteId = (payload: unknown): string => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return ''
  const raw = (payload as Record<string, unknown>).noteId
  return typeof raw === 'string' && isValidObjectId(raw) ? raw : ''
}

const MAX_CURSOR_OFFSET = 500_000

const parseCursorPayload = (
  payload: unknown,
): { noteId: string; from: number; to: number } | null => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
  const record = payload as Record<string, unknown>
  const noteId = typeof record.noteId === 'string' && isValidObjectId(record.noteId) ? record.noteId : ''
  const from = record.from
  const to = record.to
  if (
    !noteId ||
    typeof from !== 'number' ||
    typeof to !== 'number' ||
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from > MAX_CURSOR_OFFSET ||
    to > MAX_CURSOR_OFFSET
  ) {
    return null
  }
  return { noteId, from, to }
}

class NotesRealtimeHub {
  private namespace: Namespace | null = null
  private readonly viewersByNoteId = new Map<string, Map<string, ActiveViewerEntry>>()

  register(io: Server): void {
    const notesNamespace = io.of(NOTES_SOCKET_NAMESPACE)
    this.namespace = notesNamespace

    notesNamespace.use(async (socket, next) => {
      try {
        const accessToken = readCookie(socket.handshake.headers.cookie, 'edutrack_access')
        if (!accessToken) {
          next(new Error('UNAUTHORIZED'))
          return
        }
        const payload = verifyAccessToken(accessToken)
        const user = await UserModel.findById(payload.userId).select('status').lean()
        if (!user || user.status !== 'active') {
          next(new Error('UNAUTHORIZED'))
          return
        }
        const data = socket.data as NoteSocketData
        data.userId = String(payload.userId)
        data.joinedNoteIds = new Set<string>()
        next()
      } catch {
        next(new Error('UNAUTHORIZED'))
      }
    })

    notesNamespace.on('connection', (socket) => {
      const data = socket.data as NoteSocketData

      socket.on('notes:join', async (payload: unknown, acknowledge?: (result: SocketAcknowledgement) => void) => {
        const noteId = readNoteId(payload)
        if (!noteId) {
          acknowledge?.({ success: false, code: 'NOTE_NOT_FOUND', message: 'Không tìm thấy ghi chú.' })
          return
        }
        try {
          const resolved = await noteSharesService.getNoteAccess(data.userId, noteId)
          if (!resolved) {
            acknowledge?.({ success: false, code: 'NOTE_ACCESS_DENIED', message: 'Bạn chưa có quyền truy cập ghi chú này' })
            return
          }
          const user = await UserModel.findById(data.userId).select('fullName username avatarUrl').lean()
          if (!user) {
            acknowledge?.({ success: false, code: 'UNAUTHORIZED', message: 'Phiên đăng nhập không hợp lệ.' })
            return
          }
          await socket.join(noteRoom(noteId))
          data.joinedNoteIds.add(noteId)
          const viewers = this.addViewer(noteId, socket.id, {
            userId: data.userId,
            fullName: user.fullName,
            username: user.username,
            ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
            role: resolved.access.role,
          })
          notesNamespace.to(noteRoom(noteId)).emit('notes:presence-updated', { noteId, viewers })
          acknowledge?.({ success: true, viewers })
        } catch {
          acknowledge?.({ success: false, code: 'NOTE_JOIN_FAILED', message: 'Không thể kết nối trạng thái ghi chú.' })
        }
      })

      socket.on('notes:cursor', (payload: unknown) => {
        const parsed = parseCursorPayload(payload)
        if (!parsed || !data.joinedNoteIds.has(parsed.noteId)) return
        const entry = this.viewersByNoteId.get(parsed.noteId)?.get(socket.id)
        if (!entry) return
        const cursorPayload: NoteRemoteCursorPayload = {
          noteId: parsed.noteId,
          userId: data.userId,
          fullName: entry.fullName,
          username: entry.username,
          role: entry.role,
          from: parsed.from,
          to: parsed.to,
        }
        socket.to(noteRoom(parsed.noteId)).emit('notes:cursor-updated', cursorPayload)
      })

      socket.on('notes:leave', (payload: unknown) => {
        const noteId = readNoteId(payload)
        if (!noteId || !data.joinedNoteIds.has(noteId)) return
        void socket.leave(noteRoom(noteId))
        data.joinedNoteIds.delete(noteId)
        const viewers = this.removeViewer(noteId, socket.id)
        notesNamespace.to(noteRoom(noteId)).emit('notes:presence-updated', { noteId, viewers })
        if (!viewers.some((viewer) => viewer.id === data.userId)) {
          notesNamespace.to(noteRoom(noteId)).emit('notes:cursor-removed', { noteId, userId: data.userId })
        }
      })

      socket.on('disconnect', () => {
        for (const noteId of data.joinedNoteIds) {
          const viewers = this.removeViewer(noteId, socket.id)
          notesNamespace.to(noteRoom(noteId)).emit('notes:presence-updated', { noteId, viewers })
          if (!viewers.some((viewer) => viewer.id === data.userId)) {
            notesNamespace.to(noteRoom(noteId)).emit('notes:cursor-removed', { noteId, userId: data.userId })
          }
        }
        data.joinedNoteIds.clear()
      })
    })
  }

  emitNoteUpdated(payload: NoteRealtimeUpdatePayload): void {
    this.namespace?.to(noteRoom(payload.noteId)).emit('notes:updated', payload)
  }

  emitCommentCreated(noteId: string, comment: NoteCommentItem): void {
    this.namespace?.to(noteRoom(noteId)).emit('notes:comment-created', { noteId, comment })
  }

  emitCommentDeleted(noteId: string, commentId: string): void {
    this.namespace?.to(noteRoom(noteId)).emit('notes:comment-deleted', { noteId, commentId })
  }

  updateViewerProfile(profile: { userId: string; fullName: string; username: string; avatarUrl: string | null }): void {
    for (const [noteId, entries] of this.viewersByNoteId) {
      const own = [...entries.values()].filter((entry) => entry.userId === profile.userId)
      if (own.length === 0) continue
      for (const entry of own) {
        entry.fullName = profile.fullName
        entry.username = profile.username
        if (profile.avatarUrl) entry.avatarUrl = profile.avatarUrl
        else delete entry.avatarUrl
      }
      this.namespace?.to(noteRoom(noteId)).emit('notes:presence-updated', { noteId, viewers: this.snapshotViewers(noteId) })
    }
  }

  recheckAccess(noteIds: readonly string[]): void {
    void Promise.all(noteIds.map((noteId) => this.recheckNote(noteId))).catch((error: unknown) => {
      console.error('[NotesRealtime] Không kiểm tra lại được quyền:', error instanceof Error ? error.message : 'Unknown error')
    })
  }

  private async recheckNote(noteId: string): Promise<void> {
    const entries = [...this.viewersByNoteId.get(noteId) ?? []]
    let hasChanged = false
    for (const [socketId, entry] of entries) {
      const resolved = await noteSharesService.getNoteAccess(entry.userId, noteId)
      const role = resolved?.access.role
      if (role === entry.role) continue
      hasChanged = true
      const socket = this.namespace?.sockets.get(socketId)
      if (role) {
        entry.role = role
      } else {
        await socket?.leave(noteRoom(noteId))
        ;(socket?.data as NoteSocketData | undefined)?.joinedNoteIds.delete(noteId)
        this.removeViewer(noteId, socketId)
        this.namespace?.to(noteRoom(noteId)).emit('notes:cursor-removed', { noteId, userId: entry.userId })
      }
      socket?.emit('notes:access-changed', { noteId })
    }
    if (hasChanged) {
      this.namespace?.to(noteRoom(noteId)).emit('notes:presence-updated', { noteId, viewers: this.snapshotViewers(noteId) })
    }
  }

  private addViewer(noteId: string, socketId: string, entry: ActiveViewerEntry): NotePresenceViewer[] {
    const bySocket = this.viewersByNoteId.get(noteId) ?? new Map<string, ActiveViewerEntry>()
    bySocket.set(socketId, entry)
    this.viewersByNoteId.set(noteId, bySocket)
    return this.snapshotViewers(noteId)
  }

  private removeViewer(noteId: string, socketId: string): NotePresenceViewer[] {
    const bySocket = this.viewersByNoteId.get(noteId)
    if (!bySocket) return []
    bySocket.delete(socketId)
    if (bySocket.size === 0) {
      this.viewersByNoteId.delete(noteId)
      return []
    }
    return this.snapshotViewers(noteId)
  }

  private snapshotViewers(noteId: string): NotePresenceViewer[] {
    const bySocket = this.viewersByNoteId.get(noteId)
    if (!bySocket) return []
    const uniqueByUser = new Map<string, NotePresenceViewer>()
    for (const entry of bySocket.values()) {
      uniqueByUser.set(entry.userId, {
        id: entry.userId,
        fullName: entry.fullName,
        username: entry.username,
        ...(entry.avatarUrl ? { avatarUrl: entry.avatarUrl } : {}),
        role: entry.role,
      })
    }
    return [...uniqueByUser.values()]
  }
}

export const notesRealtimeHub = new NotesRealtimeHub()

export const registerNotesRealtime = (io: Server): void => {
  notesRealtimeHub.register(io)
}
