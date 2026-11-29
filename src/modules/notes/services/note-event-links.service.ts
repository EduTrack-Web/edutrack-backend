import { isValidObjectId } from 'mongoose'

import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import type { CalendarEventResponse, EventQueryFilters } from '@/modules/calendar/types/calendar.types.js'
import { noteEventLinksRepository } from '@/modules/notes/repositories/note-event-links.repository.js'
import { notesRepository } from '@/modules/notes/repositories/notes.repository.js'
import { notesService } from '@/modules/notes/services/notes.service.js'
import { noteSharesService, type ResolvedNoteAccess } from '@/modules/notes/services/note-shares.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const MAX_SEARCH_QUERY_LENGTH = 120

const requireId = (id: string): void => {
  if (!isValidObjectId(id)) {
    throw new AppError(404, 'OBJECT_NOT_FOUND', 'Ghi chú hoặc sự kiện không còn tồn tại.')
  }
}

const parseDateOnly = (raw: unknown, boundary: 'start' | 'end'): { date: Date | null; invalid: boolean } => {
  if (raw === undefined || raw === null || raw === '') {
    return { date: null, invalid: false }
  }
  if (typeof raw !== 'string' || !DATE_ONLY_PATTERN.test(raw)) {
    return { date: null, invalid: true }
  }
  const suffix = boundary === 'start' ? 'T00:00:00.000Z' : 'T23:59:59.999Z'
  const parsed = new Date(`${raw}${suffix}`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    return { date: null, invalid: true }
  }
  return { date: parsed, invalid: false }
}

const toLinkedEventSummary = (event: CalendarEventResponse) => ({
  id: event.id,
  title: event.title,
  startDate: event.startDate,
  endDate: event.endDate,
})

interface Dependencies {
  links: {
    findByNote: (noteId: string) => PromiseLike<Array<{ eventId: unknown }>>
    findByEvent: (eventId: string) => PromiseLike<Array<{ noteId: unknown }>>
    findOne: (noteId: string, eventId: string) => PromiseLike<unknown | null>
    create: (noteId: string, eventId: string, createdBy: string) => PromiseLike<unknown>
    delete: (noteId: string, eventId: string) => PromiseLike<{ deletedCount: number }>
    deleteByEvent: (eventId: string) => PromiseLike<unknown>
  }
  getNoteAccess: (userId: string, noteId: string) => PromiseLike<ResolvedNoteAccess | null>
  findActiveNote: (noteId: string) => PromiseLike<unknown | null>
  getEvents: (userId: string, filters?: EventQueryFilters) => PromiseLike<CalendarEventResponse[]>
  findAccessibleEvent: (userId: string, eventId: string) => PromiseLike<CalendarEventResponse | null>
  eventExists: (eventId: string) => PromiseLike<unknown | null>
  canModifyEvent: (userId: string, eventId: string) => PromiseLike<boolean>
  createNote: (userId: string) => PromiseLike<{ id: string }>
  deleteCreatedNote: (userId: string, noteId: string) => PromiseLike<unknown>
}

export const createNoteEventLinksService = ({
  links,
  getNoteAccess,
  findActiveNote,
  getEvents,
  findAccessibleEvent,
  eventExists,
  canModifyEvent,
  createNote,
  deleteCreatedNote,
}: Dependencies) => {
  const requireNote = async (userId: string, noteId: string, requireEdit = false) => {
    requireId(noteId)
    const resolved = await getNoteAccess(userId, noteId)
    if (!resolved) {
      const exists = await findActiveNote(noteId)
      if (requireEdit && exists) {
        throw new AppError(403, 'NOTE_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa ghi chú này')
      }
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Ghi chú hoặc sự kiện không còn tồn tại.')
    }
    if (requireEdit && !resolved.access.canEdit) {
      throw new AppError(403, 'NOTE_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa ghi chú này')
    }
    return resolved.note as { _id: unknown; title: string }
  }

  const requireEvent = async (userId: string, eventId: string) => {
    requireId(eventId)
    const event = await findAccessibleEvent(userId, eventId)
    if (event && event.entryType === 'event') {
      return event
    }
    if (await eventExists(eventId)) {
      throw new AppError(403, 'EVENT_ACCESS_FORBIDDEN', 'Bạn không có quyền truy cập sự kiện này')
    }
    throw new AppError(404, 'EVENT_NOT_FOUND', 'Ghi chú hoặc sự kiện không còn tồn tại.')
  }

  return {
    async searchEvents(userId: string, query: unknown, from: unknown, to: unknown) {
      const fieldErrors: Record<string, string> = {}
      const keyword = typeof query === 'string' ? query.trim() : ''
      if (keyword.length > MAX_SEARCH_QUERY_LENGTH) {
        fieldErrors.q = 'Từ khóa tìm kiếm không được vượt quá 120 ký tự.'
      }

      const parsedFrom = parseDateOnly(from, 'start')
      if (parsedFrom.invalid) {
        fieldErrors.from = 'Ngày bắt đầu không hợp lệ.'
      }

      const parsedTo = parseDateOnly(to, 'end')
      if (parsedTo.invalid) {
        fieldErrors.to = 'Ngày kết thúc không hợp lệ.'
      }

      if (parsedFrom.date && parsedTo.date && parsedFrom.date > parsedTo.date) {
        fieldErrors.to = 'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.'
      }

      if (Object.keys(fieldErrors).length > 0) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu tìm kiếm không hợp lệ.', fieldErrors)
      }

      const normalizedKeyword = keyword.toLocaleLowerCase()
      const events = await getEvents(userId, {
        entryType: 'event',
        ...(keyword ? { q: keyword } : {}),
      })

      return events
        .filter((event) =>
          event.entryType === 'event' &&
          (!normalizedKeyword || event.title.toLocaleLowerCase().includes(normalizedKeyword)) &&
          (!parsedFrom.date || new Date(event.endDate) >= parsedFrom.date) &&
          (!parsedTo.date || new Date(event.startDate) <= parsedTo.date),
        )
        .map(toLinkedEventSummary)
    },

    async getForNote(userId: string, noteId: string) {
      await requireNote(userId, noteId)
      const noteLinks = await links.findByNote(noteId)
      if (noteLinks.length === 0) {
        return []
      }

      const resolvedEvents = await Promise.all(
        noteLinks.map((link) => findAccessibleEvent(userId, String(link.eventId))),
      )

      return resolvedEvents
        .filter((event): event is CalendarEventResponse => Boolean(event && event.entryType === 'event'))
        .sort((left, right) => new Date(left.startDate).getTime() - new Date(right.startDate).getTime())
        .map(toLinkedEventSummary)
    },

    async getForEvent(userId: string, eventId: string) {
      await requireEvent(userId, eventId)
      const eventLinks = await links.findByEvent(eventId)
      if (eventLinks.length === 0) {
        return []
      }

      const notes = await Promise.all(
        eventLinks.map(async (link) => {
          const noteId = String(link.noteId)
          const access = await getNoteAccess(userId, noteId)
          if (!access) return null
          const note = access.note as { title: string }
          return { id: noteId, title: note.title, canEdit: access.access.canEdit }
        }),
      )
      return notes.filter((note): note is { id: string; title: string; canEdit: boolean } => note !== null)
    },

    async createLinkedNote(userId: string, eventId: string) {
      await requireEvent(userId, eventId)
      if (!await canModifyEvent(userId, eventId)) {
        throw new AppError(403, 'EVENT_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa sự kiện này')
      }
      const note = await createNote(userId)
      try {
        await links.create(note.id, eventId, userId)
      } catch (error) {
        await deleteCreatedNote(userId, note.id)
        throw error
      }
      return note
    },

    async link(userId: string, noteId: string, eventId: string) {
      await requireNote(userId, noteId, true)
      if (!eventId) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng chọn sự kiện cần liên kết.', {
          eventId: 'Vui lòng chọn sự kiện cần liên kết.',
        })
      }
      const event = await requireEvent(userId, eventId)
      if (await links.findOne(noteId, eventId)) {
        throw new AppError(409, 'NOTE_EVENT_ALREADY_LINKED', 'Ghi chú đã được liên kết với sự kiện này.')
      }
      try {
        await links.create(noteId, eventId, userId)
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
          throw new AppError(409, 'NOTE_EVENT_ALREADY_LINKED', 'Ghi chú đã được liên kết với sự kiện này.')
        }
        throw error
      }
      return toLinkedEventSummary(event)
    },

    async unlink(userId: string, noteId: string, eventId: string) {
      await requireNote(userId, noteId, true)
      requireId(eventId)
      const result = await links.delete(noteId, eventId)
      if (!result.deletedCount) {
        throw new AppError(404, 'NOTE_EVENT_LINK_NOT_FOUND', 'Liên kết không còn tồn tại.')
      }
    },

    async deleteLinksForEvent(eventId: string) {
      if (!isValidObjectId(eventId)) return
      await links.deleteByEvent(eventId)
    },
  }
}

export const noteEventLinksService = createNoteEventLinksService({
  links: noteEventLinksRepository,
  getNoteAccess: (userId, noteId) => noteSharesService.getNoteAccess(userId, noteId),
  findActiveNote: (noteId) => notesRepository.findActiveNoteById(noteId),
  getEvents: (userId, filters) => calendarService.getEvents(userId, filters),
  findAccessibleEvent: (userId, eventId) => calendarService.findAccessibleEventById(userId, eventId),
  eventExists: (eventId) => calendarService.eventExists(eventId),
  canModifyEvent: (userId, eventId) => calendarService.canModifyEventById(userId, eventId),
  createNote: (userId) => notesService.createNote(userId),
  deleteCreatedNote: (userId, noteId) => notesRepository.deleteOwnedActiveNote(userId, noteId),
})
