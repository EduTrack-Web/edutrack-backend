import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { notesRealtimeHub } from '@/modules/notes/realtime/notes.realtime.js'
import { noteFolderSharingService } from '@/modules/notes/services/note-folder-sharing.service.js'
import { noteSharesService } from '@/modules/notes/services/note-shares.service.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

export const searchShareUsers: RequestHandler = async (request, response) => {
  const users = await noteSharesService.searchUsers(
    userIdFrom(response.locals),
    pathValue(request.params.noteId),
    request.query.q,
  )
  response.json({ success: true, data: { users } })
}

export const getNoteCollaborators: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const noteId = pathValue(request.params.noteId)
  const result = await noteSharesService.getCollaborators(userId, noteId)
  const sharedFolder = await noteFolderSharingService.getSharedFolderOfNote(userId, noteId)
  response.json({ success: true, data: { ...result, sharedFolder } })
}

export const setNoteCollaborator: RequestHandler = async (request, response) => {
  const collaborator = await noteSharesService.setCollaborator(
    userIdFrom(response.locals),
    pathValue(request.params.noteId),
    request.body,
  )
  notesRealtimeHub.recheckAccess([pathValue(request.params.noteId)])
  response.json({ success: true, data: { collaborator }, message: 'Đã cập nhật quyền truy cập ghi chú.' })
}

export const removeNoteCollaborator: RequestHandler = async (request, response) => {
  await noteSharesService.removeCollaborator(
    userIdFrom(response.locals),
    pathValue(request.params.noteId),
    pathValue(request.params.userId),
  )
  notesRealtimeHub.recheckAccess([pathValue(request.params.noteId)])
  response.json({ success: true, data: {}, message: 'Đã thu hồi quyền truy cập ghi chú.' })
}
