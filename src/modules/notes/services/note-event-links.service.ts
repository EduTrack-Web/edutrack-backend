import { isValidObjectId } from 'mongoose'

import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import type { CalendarEventResponse, EventQueryFilters } from '@/modules/calendar/types/calendar.types.js'
import { noteEventLinksRepository } from '@/modules/notes/repositories/note-event-links.repository.js'
import { notesRepository } from '@/modules/notes/repositories/notes.repository.js'
import { notesService } from '@/modules/notes/services/notes.service.js'
import { noteSharesService, type ResolvedNoteAccess } from '@/modules/notes/services/note-shares.service.js'
import {
  addRange,
  coversDay,
  describeLinkedOccurrence,
  firstDayOf,
  isRecurring,
  readLinkRange,
  readOccurrenceDay,
  readRanges,
  subtractRange,
} from '@/modules/notes/services/note-link-occurrences.js'
import type { NoteEventSharePermission, NoteLinkDayRange } from '@/modules/notes/types/notes.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const MAX_SEARCH_QUERY_LENGTH = 120
const VALID_EVENT_PERMISSIONS = new Set<NoteEventSharePermission>(['none', 'view', 'comment', 'edit'])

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

const parseEventPermission = (
  raw: unknown,
  defaultValue?: NoteEventSharePermission,
): NoteEventSharePermission => {
  if (raw === undefined && defaultValue !== undefined) {
    return defaultValue
  }
  if (typeof raw !== 'string' || !VALID_EVENT_PERMISSIONS.has(raw as NoteEventSharePermission)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      eventPermission: 'Quyền ghi chú trong sự kiện không hợp lệ.',
    })
  }
  return raw as NoteEventSharePermission
}

const normalizeEventPermission = (raw: unknown): NoteEventSharePermission =>
  typeof raw === 'string' && VALID_EVENT_PERMISSIONS.has(raw as NoteEventSharePermission)
    ? (raw as NoteEventSharePermission)
    : 'none'

const toLinkedEventSummary = (event: CalendarEventResponse) => ({
  id: event.id,
  entryType: event.entryType,
  title: event.title,
  startDate: event.startDate,
  endDate: event.endDate,
})

interface LinkTarget {
  scope?: unknown
  occurrence?: unknown
}

interface Dependencies {
  links: {
    findByNote: (noteId: string) => PromiseLike<Array<{ eventId: unknown; eventPermission?: NoteEventSharePermission; occurrences?: unknown }>>
    findByEvent: (eventId: string) => PromiseLike<Array<{ noteId: unknown; eventPermission?: NoteEventSharePermission; occurrences?: unknown }>>
    findOne: (
      noteId: string,
      eventId: string,
    ) => PromiseLike<{ eventPermission?: NoteEventSharePermission; occurrences?: unknown } | null>
    create: (
      noteId: string,
      eventId: string,
      createdBy: string,
      eventPermission?: NoteEventSharePermission,
      occurrences?: NoteLinkDayRange[],
    ) => PromiseLike<unknown>
    setOccurrences: (noteId: string, eventId: string, occurrences: NoteLinkDayRange[]) => PromiseLike<unknown>
    updateEventPermission?: (
      noteId: string,
      eventId: string,
      eventPermission: NoteEventSharePermission,
    ) => PromiseLike<unknown | null>
    delete: (noteId: string, eventId: string) => PromiseLike<{ deletedCount: number }>
    deleteByEvent: (eventId: string) => PromiseLike<unknown>
    deleteByEvents?: (eventIds: readonly string[]) => PromiseLike<unknown>
  }
  getNoteAccess: (userId: string, noteId: string) => PromiseLike<ResolvedNoteAccess | null>
  findActiveNote: (noteId: string) => PromiseLike<unknown | null>
  getEvents: (userId: string, filters?: EventQueryFilters) => PromiseLike<CalendarEventResponse[]>
  findAccessibleEvent: (userId: string, eventId: string) => PromiseLike<CalendarEventResponse | null>
  eventExists: (eventId: string) => PromiseLike<unknown | null>
  canModifyEvent: (userId: string, eventId: string) => PromiseLike<boolean>
  createNote: (userId: string, input: unknown) => PromiseLike<{ id: string }>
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
  const requireNote = async (
    userId: string,
    noteId: string,
    requireEdit = false,
    requireManageShare = false,
  ) => {
    requireId(noteId)
    const resolved = await getNoteAccess(userId, noteId)
    if (!resolved) {
      const exists = await findActiveNote(noteId)
      if ((requireEdit || requireManageShare) && exists) {
        throw new AppError(403, 'NOTE_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa ghi chú này')
      }
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Ghi chú hoặc sự kiện không còn tồn tại.')
    }
    if (requireEdit && !resolved.access.canEdit) {
      throw new AppError(403, 'NOTE_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa ghi chú này')
    }
    if (requireManageShare && !resolved.access.canManageAccess) {
      throw new AppError(403, 'NOTE_SHARE_FORBIDDEN', 'Bạn không có quyền thay đổi chia sẻ ghi chú này')
    }
    return resolved
  }

  const requireEvent = async (userId: string, eventId: string) => {
    requireId(eventId)
    const event = await findAccessibleEvent(userId, eventId)
    if (event) {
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
        ...(keyword ? { q: keyword } : {}),
      })

      return events
        .filter((event) =>
          (!normalizedKeyword || event.title.toLocaleLowerCase().includes(normalizedKeyword)) &&
          (!parsedFrom.date || new Date(event.endDate) >= parsedFrom.date) &&
          (!parsedTo.date || new Date(event.startDate) <= parsedTo.date),
        )
        .map(toLinkedEventSummary)
    },

    async getForNote(userId: string, noteId: string) {
      const resolved = await requireNote(userId, noteId)
      const noteLinks = await links.findByNote(noteId)
      if (noteLinks.length === 0) {
        return []
      }

      const resolvedEvents = await Promise.all(
        noteLinks.map(async (link) => ({
          event: await findAccessibleEvent(userId, String(link.eventId)),
          eventPermission: normalizeEventPermission(link.eventPermission),
          occurrences: link.occurrences,
        })),
      )

      return resolvedEvents
        .filter((item): item is { event: CalendarEventResponse; eventPermission: NoteEventSharePermission; occurrences: unknown } =>
          Boolean(item.event),
        )
        .map((item) => ({
          ...toLinkedEventSummary(item.event),
          ...describeLinkedOccurrence(item.event, item.occurrences),
          eventPermission: item.eventPermission,
          canManageEventPermission: resolved.access.canManageAccess,
        }))
        .sort((left, right) => new Date(left.startDate).getTime() - new Date(right.startDate).getTime())
    },

    async getForEvent(userId: string, eventId: string, rawOccurrence?: unknown) {
      const event = await requireEvent(userId, eventId)
      const canScope = isRecurring(event)
      const day = canScope ? readOccurrenceDay(event, rawOccurrence) : null
      const eventLinks = (await links.findByEvent(eventId))
        .filter((link) => !day || coversDay(readRanges(link.occurrences), day))

      const notes = await Promise.all(
        eventLinks.map(async (link) => {
          const noteId = String(link.noteId)
          const resolved = await getNoteAccess(userId, noteId)
          if (!resolved) return null
          const note = resolved.note as { title: string }
          return {
            id: noteId,
            title: note.title,
            canEdit: resolved.access.canEdit,
            eventPermission: normalizeEventPermission(link.eventPermission),
            canManageEventPermission: resolved.access.canEdit && resolved.access.canManageAccess,
            ...(canScope ? { occurrences: readRanges(link.occurrences) } : {}),
          }
        }),
      )
      const visibleNotes = notes.filter((note): note is {
        id: string
        title: string
        canEdit: boolean
        eventPermission: NoteEventSharePermission
        canManageEventPermission: boolean
        occurrences?: NoteLinkDayRange[]
      } => note !== null)
      return { notes: visibleNotes, canScope }
    },

    async createLinkedNote(
      userId: string,
      eventId: string,
      rawEventPermission?: unknown,
      input?: unknown,
      target: LinkTarget = {},
    ) {
      const eventPermission = parseEventPermission(rawEventPermission, 'view')
      const event = await requireEvent(userId, eventId)
      const range = readLinkRange(event, target.scope, target.occurrence)
      if (!await canModifyEvent(userId, eventId)) {
        throw new AppError(403, 'EVENT_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa sự kiện này')
      }
      const note = await createNote(userId, input)
      try {
        await links.create(note.id, eventId, userId, eventPermission, range ? [range] : [])
      } catch (error) {
        await deleteCreatedNote(userId, note.id)
        throw error
      }
      return { ...note, eventPermission }
    },

    async link(
      userId: string,
      noteId: string,
      eventId: string,
      rawEventPermission?: unknown,
      target: LinkTarget = {},
    ) {
      const eventPermission = parseEventPermission(rawEventPermission, 'none')
      await requireNote(userId, noteId, true, eventPermission !== 'none')
      if (!eventId) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng chọn sự kiện cần liên kết.', {
          eventId: 'Vui lòng chọn sự kiện cần liên kết.',
        })
      }
      const event = await requireEvent(userId, eventId)
      const range = readLinkRange(event, target.scope, target.occurrence)
      const existing = await links.findOne(noteId, eventId)
      if (existing) {
        const current = readRanges(existing.occurrences)
        const next = addRange(current, range, firstDayOf(event))
        if (!isRecurring(event) || JSON.stringify(next) === JSON.stringify(current)) {
          throw new AppError(409, 'NOTE_EVENT_ALREADY_LINKED', 'Ghi chú đã được liên kết với sự kiện này.')
        }
        await links.setOccurrences(noteId, eventId, next)
        return { ...toLinkedEventSummary(event), eventPermission: normalizeEventPermission(existing.eventPermission) }
      }
      try {
        await links.create(noteId, eventId, userId, eventPermission, range ? [range] : [])
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
          throw new AppError(409, 'NOTE_EVENT_ALREADY_LINKED', 'Ghi chú đã được liên kết với sự kiện này.')
        }
        throw error
      }
      return { ...toLinkedEventSummary(event), eventPermission }
    },

    async updateEventPermission(
      userId: string,
      noteId: string,
      eventId: string,
      rawEventPermission: unknown,
    ) {
      const eventPermission = parseEventPermission(rawEventPermission)
      await requireNote(userId, noteId, true, true)
      await requireEvent(userId, eventId)
      const updated = links.updateEventPermission
        ? await links.updateEventPermission(noteId, eventId, eventPermission)
        : null
      if (!updated) {
        throw new AppError(404, 'NOTE_EVENT_LINK_NOT_FOUND', 'Liên kết không còn tồn tại.')
      }
      return { noteId, eventId, eventPermission }
    },

    async unlink(userId: string, noteId: string, eventId: string, target: LinkTarget = {}) {
      requireId(noteId)
      requireId(eventId)
      const resolved = await getNoteAccess(userId, noteId)
      const canEditNote = Boolean(resolved?.access.canEdit)
      const canEditEvent = await canModifyEvent(userId, eventId)
      if (!canEditNote && !canEditEvent) {
        const noteExists = resolved ? true : Boolean(await findActiveNote(noteId))
        if (!noteExists) {
          throw new AppError(404, 'NOTE_NOT_FOUND', 'Ghi chú hoặc sự kiện không còn tồn tại.')
        }
        throw new AppError(403, 'NOTE_EDIT_FORBIDDEN', 'Bạn không có quyền chỉnh sửa ghi chú này')
      }
      if (target.scope !== undefined && target.scope !== 'all') {
        const event = await requireEvent(userId, eventId)
        const range = readLinkRange(event, target.scope, target.occurrence)
        const existing = await links.findOne(noteId, eventId)
        if (range && existing) {
          const next = subtractRange(readRanges(existing.occurrences), range, firstDayOf(event))
          if (next) {
            await links.setOccurrences(noteId, eventId, next)
            return
          }
        }
      }
      const result = await links.delete(noteId, eventId)
      if (!result.deletedCount) {
        throw new AppError(404, 'NOTE_EVENT_LINK_NOT_FOUND', 'Liên kết không còn tồn tại.')
      }
    },

    async deleteLinksForEvent(eventId: string) {
      if (!isValidObjectId(eventId)) return
      await links.deleteByEvent(eventId)
    },

    async deleteLinksForEvents(eventIds: readonly string[]) {
      const validIds = eventIds.filter((id) => isValidObjectId(id))
      if (validIds.length === 0) return
      if (links.deleteByEvents) {
        await links.deleteByEvents(validIds)
        return
      }
      await Promise.all(validIds.map((id) => links.deleteByEvent(id)))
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
  createNote: (userId, input) => notesService.createNote(userId, input),
  deleteCreatedNote: (userId, noteId) => notesRepository.deleteOwnedActiveNote(userId, noteId),
})
