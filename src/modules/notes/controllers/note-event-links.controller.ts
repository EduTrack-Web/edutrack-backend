import type { RequestHandler } from 'express'

import { noteEventLinksService } from '@/modules/notes/services/note-event-links.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

const readRouteParam = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '')
const readUserId = (locals: Record<string, unknown>) => (locals.auth as AuthenticatedRequestLocals).userId

const readBodyObject = (body: unknown): Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {}

const readEventIdFromBody = (body: unknown): string => {
  const eventId = readBodyObject(body).eventId
  return typeof eventId === 'string' ? eventId.trim() : ''
}

const readTarget = (source: unknown) => {
  const { scope, occurrence } = readBodyObject(source)
  return { scope, occurrence }
}

const readEventPermissionFromBody = (body: unknown): unknown => readBodyObject(body).eventPermission

export const searchLinkableEvents: RequestHandler = async (request, response) => {
  const events = await noteEventLinksService.searchEvents(
    readUserId(response.locals),
    request.query.q,
    request.query.from,
    request.query.to,
  )
  response.json({ success: true, data: { events } })
}

export const getLinkedEvents: RequestHandler = async (request, response) => {
  const events = await noteEventLinksService.getForNote(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
  )
  response.json({ success: true, data: { events } })
}

export const getLinkedNotes: RequestHandler = async (request, response) => {
  const linked = await noteEventLinksService.getForEvent(
    readUserId(response.locals),
    readRouteParam(request.params.eventId),
    request.query.occurrence,
  )
  response.json({ success: true, data: linked })
}

export const createLinkedNote: RequestHandler = async (request, response) => {
  const note = await noteEventLinksService.createLinkedNote(
    readUserId(response.locals),
    readRouteParam(request.params.eventId),
    readEventPermissionFromBody(request.body),
    request.body,
    readTarget(request.body),
  )
  response.status(201).json({ success: true, data: { note } })
}

export const linkEvent: RequestHandler = async (request, response) => {
  const event = await noteEventLinksService.link(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    readEventIdFromBody(request.body),
    readEventPermissionFromBody(request.body),
    readTarget(request.body),
  )
  response.status(201).json({ success: true, data: { event }, message: 'Liên kết sự kiện thành công' })
}

export const updateLinkedEventPermission: RequestHandler = async (request, response) => {
  const link = await noteEventLinksService.updateEventPermission(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    readRouteParam(request.params.eventId),
    readEventPermissionFromBody(request.body),
  )
  response.json({ success: true, data: { link }, message: 'Cập nhật quyền chia sẻ ghi chú thành công' })
}

export const unlinkEvent: RequestHandler = async (request, response) => {
  await noteEventLinksService.unlink(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    readRouteParam(request.params.eventId),
    readTarget({ ...request.query }),
  )
  response.json({ success: true, data: {}, message: 'Hủy liên kết thành công' })
}
