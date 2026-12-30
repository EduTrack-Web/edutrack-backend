import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { notesRealtimeHub } from '@/modules/notes/realtime/notes.realtime.js'
import { noteFolderSharingService } from '@/modules/notes/services/note-folder-sharing.service.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string => (typeof value === 'string' ? value : '')

const afterAccessReduced = async (ownerId: string, folderId: string): Promise<void> => {
  const folderIds = await noteFolderSharingService.subtreeIds(ownerId, folderId)
  const noteIds = await noteFolderSharingService.findNoteIds(folderIds)
  await noteFolderSharingService.dropLostContributions(ownerId, folderIds)
  notesRealtimeHub.recheckAccess(noteIds)
}

export const getFolderSharing: RequestHandler = async (request, response) => {
  const sharing = await noteFolderSharingService.getSharing(userIdFrom(response.locals), pathValue(request.params.folderId))
  response.json({ success: true, data: sharing })
}

export const searchFolderCandidates: RequestHandler = async (request, response) => {
  const users = await noteFolderSharingService.searchUsers(
    userIdFrom(response.locals),
    pathValue(request.params.folderId),
    request.query.q,
  )
  response.json({ success: true, data: { users } })
}

export const setFolderCollaborator: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const folderId = pathValue(request.params.folderId)
  const collaborator = await noteFolderSharingService.setCollaborator(userId, folderId, request.body)
  await afterAccessReduced(userId, folderId)
  response.json({ success: true, data: { collaborator }, message: 'Đã cập nhật quyền truy cập danh mục.' })
}

export const removeFolderCollaborator: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const folderId = pathValue(request.params.folderId)
  await noteFolderSharingService.removeCollaborator(userId, folderId, pathValue(request.params.userId))
  await afterAccessReduced(userId, folderId)
  response.json({ success: true, data: {}, message: 'Đã thu hồi quyền truy cập danh mục.' })
}

export const linkFolderEvent: RequestHandler = async (request, response) => {
  const event = await noteFolderSharingService.linkEvent(
    userIdFrom(response.locals),
    pathValue(request.params.folderId),
    request.body,
  )
  response.status(201).json({ success: true, data: { event }, message: 'Đã liên kết danh mục với sự kiện.' })
}

export const updateFolderEvent: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const folderId = pathValue(request.params.folderId)
  await noteFolderSharingService.updateEventPermission(
    userId,
    folderId,
    pathValue(request.params.eventId),
    (request.body as { eventPermission?: unknown } | undefined)?.eventPermission,
  )
  await afterAccessReduced(userId, folderId)
  response.json({ success: true, data: {}, message: 'Đã cập nhật quyền của người tham gia sự kiện.' })
}

export const unlinkFolderEvent: RequestHandler = async (request, response) => {
  const folderId = pathValue(request.params.folderId)
  const ownerId = await noteFolderSharingService.unlinkEvent(
    userIdFrom(response.locals),
    folderId,
    pathValue(request.params.eventId),
  )
  await afterAccessReduced(ownerId, folderId)
  response.json({ success: true, data: {}, message: 'Đã gỡ liên kết danh mục với sự kiện.' })
}

export const getEventFolders: RequestHandler = async (request, response) => {
  const folders = await noteFolderSharingService.getFoldersForEvent(
    userIdFrom(response.locals),
    pathValue(request.params.eventId),
  )
  response.json({ success: true, data: { folders } })
}

export const removeNoteFromFolder: RequestHandler = async (request, response) => {
  const noteId = pathValue(request.params.noteId)
  await noteFolderSharingService.removeNote(userIdFrom(response.locals), pathValue(request.params.folderId), noteId)
  notesRealtimeHub.recheckAccess([noteId])
  response.json({ success: true, data: {}, message: 'Đã đưa ghi chú ra khỏi danh mục.' })
}
