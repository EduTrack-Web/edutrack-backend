import type { RequestHandler } from 'express'

import { noteEventLinksService } from '@/modules/notes/services/note-event-links.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

const readRouteParam = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '')
const readUserId = (locals: Record<string, unknown>) => (locals.auth as AuthenticatedRequestLocals).userId

const readEventIdFromBody = (body: unknown): string => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return ''
  const eventId = (body as Record<string, unknown>).eventId
  return typeof eventId === 'string' ? eventId.trim() : ''
}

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
  const notes = await noteEventLinksService.getForEvent(
    readUserId(response.locals),
    readRouteParam(request.params.eventId),
  )
  response.json({ success: true, data: { notes } })
}

export const createLinkedNote: RequestHandler = async (request, response) => {
  const note = await noteEventLinksService.createLinkedNote(
    readUserId(response.locals),
    readRouteParam(request.params.eventId),
  )
  response.status(201).json({ success: true, data: { note } })
}

export const linkEvent: RequestHandler = async (request, response) => {
  const event = await noteEventLinksService.link(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    readEventIdFromBody(request.body),
  )
  response.status(201).json({ success: true, data: { event }, message: 'Liên kết sự kiện thành công' })
}

export const unlinkEvent: RequestHandler = async (request, response) => {
  await noteEventLinksService.unlink(
    readUserId(response.locals),
    readRouteParam(request.params.noteId),
    readRouteParam(request.params.eventId),
  )
  response.json({ success: true, data: {}, message: 'Hủy liên kết thành công' })
}
