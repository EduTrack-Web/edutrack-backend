import { AppError } from '../../../shared/errors/app-error.js'
import { EventModel } from '../models/event.model.js'
import { calendarRepository, TASK_DEFAULT_CATEGORY_NAME } from '../repositories/calendar.repository.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import type { RecurrenceConfig } from '../types/calendar.types.js'
import { fromGoogleRecurrenceWithExceptions } from './google-calendar-mapper.js'
import {
  buildCategoryIcsPayload,
  getCategoryRole,
  mapEventResponse,
  type RawCategoryDoc,
  type RawEventDoc,
} from './calendar.helpers.js'

const MAX_ICS_BYTES = 1_048_576

export const calendarIcsService = {
  exportCategoryIcs: async (userId: string, categoryId: string): Promise<{ icsContent: string; filename: string }> => {
    const user = await UserModel.findById(userId).select('email').lean()
    const category = await calendarRepository.findCategoryDocById(categoryId)
    if (!category) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
    if (category.name === TASK_DEFAULT_CATEGORY_NAME) {
      throw new AppError(400, 'TASK_CATEGORY_ICS_NOT_SUPPORTED', 'Lịch Nhiệm vụ & Deadline không hỗ trợ xuất tệp .ics')
    }
    const role = getCategoryRole(category as unknown as RawCategoryDoc, userId, user?.email)
    const isPublicSubscriber =
      category.settings?.privacy === 'public' &&
      Array.isArray((category as unknown as { subscribers?: unknown[] }).subscribers) &&
      (category as unknown as { subscribers: unknown[] }).subscribers.some(
        (subscriberId) => String(subscriberId) === userId,
      )
    if (!role && !isPublicSubscriber) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    const events = await calendarRepository.findEventsByCategoryId(categoryId)
    const mappedEvents = events.map((item) => mapEventResponse(item as unknown as RawEventDoc))

    return buildCategoryIcsPayload(
      {
        name: category.name,
        description: category.description,
        timeZone: category.settings?.timeZone,
      },
      mappedEvents,
    )
  },

  importCategoryIcs: async (
    userId: string,
    categoryId: string,
    rawIcsContent: string,
  ): Promise<{ importedCount: number }> => {
    const user = await UserModel.findById(userId).select('email').lean()
    const category = await calendarRepository.findCategoryDocById(categoryId)
    if (!category) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
    if (category.name === TASK_DEFAULT_CATEGORY_NAME) {
      throw new AppError(400, 'TASK_CATEGORY_ICS_NOT_SUPPORTED', 'Lịch Nhiệm vụ & Deadline không hỗ trợ nhập tệp .ics')
    }
    const role = getCategoryRole(category as unknown as RawCategoryDoc, userId, user?.email)
    if (!role) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
    if (role === 'viewer') {
      throw new AppError(403, 'FORBIDDEN', 'Bạn chỉ có quyền xem lịch này, không thể nhập sự kiện từ file .ics')
    }

    if (!rawIcsContent || typeof rawIcsContent !== 'string') {
      throw new AppError(400, 'INVALID_ICS_CONTENT', 'Nội dung file .ics không hợp lệ hoặc rỗng')
    }

    if (Buffer.byteLength(rawIcsContent, 'utf8') > MAX_ICS_BYTES) {
      throw new AppError(413, 'ICS_TOO_LARGE', 'Tệp .ics không được vượt quá 1 MB.')
    }

    const unfolded = rawIcsContent.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '')
    const lines = unfolded.split(/\r?\n/)
    const parsedEvents: Array<{
      title: string
      description: string
      startDate: Date
      endDate: Date
      location: string
      isAllDay: boolean
      recurrence: RecurrenceConfig
      exceptionDates: Date[]
    }> = []

    let inEvent = false
    let currentEvent: Record<string, string> = {}
    let currentRules: string[] = []

    const unescapeIcs = (str: string) =>
      str.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\')

    const parseIcsDate = (val: string): { date: Date; isAllDay: boolean } | null => {
      const clean = val.trim()
      const dateMatch = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
      if (!dateMatch) {
        const d = new Date(clean)
        if (!Number.isNaN(d.getTime())) {
          return { date: d, isAllDay: false }
        }
        return null
      }
      const [, y, m, d, h, min, s, z] = dateMatch
      if (h !== undefined) {
        if (z) {
          return {
            date: new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), Number(s || 0))),
            isAllDay: false,
          }
        }
        return {
          date: new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), Number(s || 0)),
          isAllDay: false,
        }
      }
      return {
        date: new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 0, 0, 0)),
        isAllDay: true,
      }
    }

    for (const line of lines) {
      const trimmed = line.trim()
      if (trimmed === 'BEGIN:VEVENT') {
        inEvent = true
        currentEvent = {}
        currentRules = []
        continue
      }
      if (trimmed === 'END:VEVENT') {
        if (inEvent && (currentEvent.SUMMARY || currentEvent.DTSTART)) {
          const startInfo = currentEvent.DTSTART ? parseIcsDate(currentEvent.DTSTART) : null
          let endInfo = currentEvent.DTEND ? parseIcsDate(currentEvent.DTEND) : null
          if (startInfo) {
            if (!endInfo) {
              endInfo = {
                date: new Date(startInfo.date.getTime() + 60 * 60 * 1000),
                isAllDay: startInfo.isAllDay,
              }
            }
            const rawTitle = currentEvent.SUMMARY ? unescapeIcs(currentEvent.SUMMARY).trim() : ''
            const { recurrence, exceptionDates } = fromGoogleRecurrenceWithExceptions(
              currentRules,
              category.settings?.timeZone || 'Asia/Ho_Chi_Minh',
            )
            parsedEvents.push({
              title: (rawTitle || 'Không có tiêu đề').slice(0, 150),
              description: currentEvent.DESCRIPTION ? unescapeIcs(currentEvent.DESCRIPTION).slice(0, 2000) : '',
              startDate: startInfo.date,
              endDate: endInfo.date,
              location: currentEvent.LOCATION ? unescapeIcs(currentEvent.LOCATION).slice(0, 200) : '',
              isAllDay: startInfo.isAllDay,
              recurrence,
              exceptionDates,
            })
          }
        }
        inEvent = false
        currentEvent = {}
        currentRules = []
        continue
      }
      if (inEvent) {
        const colonIndex = trimmed.indexOf(':')
        if (colonIndex > 0) {
          const propFull = trimmed.slice(0, colonIndex)
          const propValue = trimmed.slice(colonIndex + 1)
          const propName = propFull.split(';')[0]?.toUpperCase() ?? ''
          if (propName === 'RRULE' || propName === 'EXDATE') {
            currentRules.push(trimmed)
          } else if (propName) {
            currentEvent[propName] = propValue
          }
        }
      }
    }

    if (parsedEvents.length === 0) {
      throw new AppError(400, 'NO_EVENTS_FOUND', 'Không tìm thấy sự kiện nào trong file .ics')
    }

    const docsToInsert = parsedEvents.map((pe) => ({
      userId,
      calendarId: category._id,
      entryType: 'event' as const,
      title: pe.title,
      description: pe.description,
      priority: 'medium' as const,
      startDate: pe.startDate,
      endDate: pe.endDate,
      isAllDay: pe.isAllDay,
      location: pe.location,
      color: '',
      availability: 'busy' as const,
      visibility: 'default' as const,
      isCompleted: false,
      recurrence: {
        ...pe.recurrence,
        until: pe.recurrence.until ? new Date(pe.recurrence.until) : null,
      },
      exceptionDates: pe.exceptionDates,
    }))

    await EventModel.insertMany(docsToInsert)
    return { importedCount: docsToInsert.length }
  },
}
