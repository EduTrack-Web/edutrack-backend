import type { RequestHandler } from 'express'

import { noteFilesService } from '@/modules/notes/services/note-files.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { sendRemoteFile } from '@/shared/utils/send-file.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string => (typeof value === 'string' ? value : '')

export const requireNoteFileAccess: RequestHandler = async (request, response, next) => {
  await noteFilesService.requireEditAccess(userIdFrom(response.locals), pathValue(request.params.noteId))
  next()
}

export const addNoteFile: RequestHandler = async (request, response) => {
  const file = await noteFilesService.upload(userIdFrom(response.locals), pathValue(request.params.noteId), request.file)
  response.status(201).json({ success: true, data: { file }, message: 'Đã tải tệp lên.' })
}

export const getNoteFile: RequestHandler = async (request, response) => {
  const file = await noteFilesService.open(
    userIdFrom(response.locals),
    pathValue(request.params.noteId),
    pathValue(request.params.fileId),
  )
  await sendRemoteFile(response, file, file.mimeType.startsWith('video/') ? 'inline' : 'attachment')
}
