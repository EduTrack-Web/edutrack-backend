import type { RequestHandler } from 'express'

import { noteAccessRequestsService } from '@/modules/notes/services/note-access-requests.service.js'
import { noteCommentsService } from '@/modules/notes/services/note-comments.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

const readRouteParam = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

const readUserId = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

export const getNoteComments: RequestHandler = async (request, response) => {
  const comments = await noteCommentsService.listComments(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
  )
  response.json({ success: true, data: { comments } })
}

export const createNoteComment: RequestHandler = async (request, response) => {
  const comment = await noteCommentsService.createComment(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    request.body,
  )
  response.status(201).json({ success: true, data: { comment }, message: 'Đã thêm nhận xét.' })
}

export const deleteNoteComment: RequestHandler = async (request, response) => {
  await noteCommentsService.deleteComment(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    readRouteParam(request.params.commentId),
  )
  response.json({ success: true, data: {}, message: 'Đã xóa nhận xét.' })
}

export const createNoteAccessRequest: RequestHandler = async (request, response) => {
  const accessRequest = await noteAccessRequestsService.createRequest(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    request.body,
  )
  response.status(201).json({
    success: true,
    data: { request: accessRequest },
    message: 'Đã gửi yêu cầu quyền truy cập',
  })
}

export const getUnseenNoteAccessRequestCount: RequestHandler = async (_request, response) => {
  const unseenCount = await noteAccessRequestsService.countUnseen(readUserId(response.locals))
  response.json({ success: true, data: { unseenCount } })
}

export const markNoteAccessRequestsSeen: RequestHandler = async (request, response) => {
  const unseenCount = await noteAccessRequestsService.markSeen(readUserId(response.locals), request.body)
  response.json({ success: true, data: { unseenCount } })
}

export const getNoteAccessRequests: RequestHandler = async (request, response) => {
  const requests = await noteAccessRequestsService.listPendingRequests(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
  )
  response.json({ success: true, data: { requests } })
}

export const respondNoteAccessRequest: RequestHandler = async (request, response) => {
  const accessRequest = await noteAccessRequestsService.respondToRequest(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    readRouteParam(request.params.requestId),
    request.body,
  )
  response.json({
    success: true,
    data: { request: accessRequest },
    message: accessRequest.status === 'approved' ? 'Đã cấp quyền truy cập.' : 'Đã từ chối yêu cầu truy cập.',
  })
}
