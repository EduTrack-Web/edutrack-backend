import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { notesRealtimeHub } from '@/modules/notes/realtime/notes.realtime.js'
import { noteFolderAccessRepository } from '@/modules/notes/repositories/note-folder-access.repository.js'
import { noteFolderSharingService } from '@/modules/notes/services/note-folder-sharing.service.js'
import { noteOrganizerService } from '@/modules/notes/services/note-organizer.service.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const idFrom = (value: string | string[] | undefined): string => (typeof value === 'string' ? value : '')

export const getNoteFolders: RequestHandler = async (_request, response) => {
  const userId = userIdFrom(response.locals)
  const [folders, sharedFolders] = await Promise.all([
    noteOrganizerService.listFolders(userId),
    noteFolderSharingService.listSharedFolders(userId),
  ])
  const sharedIds = await noteFolderAccessRepository.findSharedFolderIds(folders.map((folder) => folder.id))
  response.json({
    success: true,
    data: { folders: folders.map((folder) => ({ ...folder, isShared: sharedIds.has(folder.id) })), sharedFolders },
  })
}

export const createNoteFolder: RequestHandler = async (request, response) => {
  const folder = await noteOrganizerService.createFolder(userIdFrom(response.locals), request.body)
  response.status(201).json({ success: true, data: { folder }, message: 'Đã tạo danh mục.' })
}

export const updateNoteFolder: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const folder = await noteOrganizerService.updateFolder(userId, idFrom(request.params.folderId), request.body)
  if (typeof request.body === 'object' && request.body !== null && 'parentId' in request.body) {
    const folderIds = await noteFolderSharingService.subtreeIds(userId, folder.id)
    const noteIds = await noteFolderSharingService.findNoteIds(folderIds)
    await noteFolderSharingService.dropLostContributions(userId, folderIds)
    notesRealtimeHub.recheckAccess(noteIds)
  }
  response.json({ success: true, data: { folder }, message: 'Đã cập nhật danh mục.' })
}

export const deleteNoteFolder: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const folderId = idFrom(request.params.folderId)
  const folder = (await noteOrganizerService.listFolders(userId)).find((item) => item.id === folderId)
  const folderIds = folder ? await noteFolderSharingService.subtreeIds(userId, folderId) : []
  const noteIds = await noteFolderSharingService.findNoteIds(folderIds)
  if (folder) await noteFolderAccessRepository.deleteSharing([folderId])
  await noteOrganizerService.deleteFolder(userId, folderId)
  await noteFolderSharingService.dropLostContributions(userId, [
    ...folderIds.filter((id) => id !== folderId),
    ...(folder?.parentId ? [folder.parentId] : []),
  ])
  notesRealtimeHub.recheckAccess(noteIds)
  response.json({ success: true, data: {}, message: 'Đã xóa danh mục.' })
}

export const updateNotePlacement: RequestHandler = async (request, response) => {
  const placement = await noteOrganizerService.updatePlacement(
    userIdFrom(response.locals),
    idFrom(request.params.noteId),
    request.body,
  )
  notesRealtimeHub.recheckAccess([idFrom(request.params.noteId)])
  response.json({ success: true, data: { placement }, message: 'Đã cập nhật ghi chú.' })
}

export const moveNotes: RequestHandler = async (request, response) => {
  const result = await noteOrganizerService.moveNotes(userIdFrom(response.locals), request.body)
  notesRealtimeHub.recheckAccess(result.noteIds)
  response.json({ success: true, data: result, message: 'Đã chuyển ghi chú.' })
}

export const updateNotePreferences: RequestHandler = async (request, response) => {
  const defaultView = await noteOrganizerService.setDefaultView(userIdFrom(response.locals), request.body)
  response.json({ success: true, data: { defaultView }, message: 'Đã đặt kiểu xem mặc định.' })
}
