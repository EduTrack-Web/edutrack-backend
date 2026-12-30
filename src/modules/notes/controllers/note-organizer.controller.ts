import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { noteOrganizerService } from '@/modules/notes/services/note-organizer.service.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const idFrom = (value: string | string[] | undefined): string => (typeof value === 'string' ? value : '')

export const getNoteFolders: RequestHandler = async (_request, response) => {
  const folders = await noteOrganizerService.listFolders(userIdFrom(response.locals))
  response.json({ success: true, data: { folders } })
}

export const createNoteFolder: RequestHandler = async (request, response) => {
  const folder = await noteOrganizerService.createFolder(userIdFrom(response.locals), request.body)
  response.status(201).json({ success: true, data: { folder }, message: 'Đã tạo danh mục.' })
}

export const updateNoteFolder: RequestHandler = async (request, response) => {
  const folder = await noteOrganizerService.updateFolder(
    userIdFrom(response.locals),
    idFrom(request.params.folderId),
    request.body,
  )
  response.json({ success: true, data: { folder }, message: 'Đã cập nhật danh mục.' })
}

export const deleteNoteFolder: RequestHandler = async (request, response) => {
  await noteOrganizerService.deleteFolder(userIdFrom(response.locals), idFrom(request.params.folderId))
  response.json({ success: true, data: {}, message: 'Đã xóa danh mục.' })
}

export const updateNotePlacement: RequestHandler = async (request, response) => {
  const placement = await noteOrganizerService.updatePlacement(
    userIdFrom(response.locals),
    idFrom(request.params.noteId),
    request.body,
  )
  response.json({ success: true, data: { placement }, message: 'Đã cập nhật ghi chú.' })
}

export const moveNotes: RequestHandler = async (request, response) => {
  const result = await noteOrganizerService.moveNotes(userIdFrom(response.locals), request.body)
  response.json({ success: true, data: result, message: 'Đã chuyển ghi chú.' })
}

export const updateNotePreferences: RequestHandler = async (request, response) => {
  const defaultView = await noteOrganizerService.setDefaultView(userIdFrom(response.locals), request.body)
  response.json({ success: true, data: { defaultView }, message: 'Đã đặt kiểu xem mặc định.' })
}
