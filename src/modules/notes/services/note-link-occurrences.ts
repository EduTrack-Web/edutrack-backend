import { toDateKey } from '@/modules/calendar/services/calendar.helpers.js'
import type { CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'
import { expandEventOccurrencesInRange } from '@/modules/dashboard/services/dashboard-recurrence.js'
import type { NoteLinkDayRange } from '@/modules/notes/types/notes.types.js'
import { AppError } from '@/shared/errors/app-error.js'

type RecurringEvent = Pick<CalendarEventResponse, 'startDate' | 'recurrence' | 'timeZone'>

const DAY_MS = 86_400_000
const SEARCH_WINDOW_DAYS = 800
const FIRST_DAY = '0000-00-00'
const LAST_DAY = '9999-99-99'

// Danh sách rỗng nghĩa là áp dụng cho mọi buổi của chuỗi
export const readRanges = (value: unknown): NoteLinkDayRange[] =>
  Array.isArray(value)
    ? (value as Partial<NoteLinkDayRange>[]).map(({ from, to }) => ({ from: from ?? null, to: to ?? null }))
    : []

export const shiftDay = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10)

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS)

export const shiftRanges = (ranges: readonly NoteLinkDayRange[], days: number): NoteLinkDayRange[] =>
  ranges.map(({ from, to }) => ({ from: from && shiftDay(from, days), to: to && shiftDay(to, days) }))

export const coversDay = (ranges: readonly NoteLinkDayRange[], day: string): boolean =>
  ranges.length === 0 || ranges.some(({ from, to }) => (from ?? FIRST_DAY) <= day && day <= (to ?? LAST_DAY))

export const mergeRanges = (ranges: readonly NoteLinkDayRange[], firstDay: string): NoteLinkDayRange[] => {
  const merged: NoteLinkDayRange[] = []
  for (const range of [...ranges].sort((left, right) => (left.from ?? FIRST_DAY) < (right.from ?? FIRST_DAY) ? -1 : 1)) {
    const last = merged.at(-1)
    if (last && (last.to === null || (range.from ?? FIRST_DAY) <= shiftDay(last.to, 1))) {
      if (last.to !== null && (range.to === null || range.to > last.to)) last.to = range.to
    } else merged.push({ ...range })
  }
  const [only] = merged
  return merged.length === 1 && only?.to === null && (only.from ?? FIRST_DAY) <= firstDay ? [] : merged
}

export const addRange = (
  ranges: readonly NoteLinkDayRange[],
  range: NoteLinkDayRange | null,
  firstDay: string,
): NoteLinkDayRange[] => (range && ranges.length > 0 ? mergeRanges([...ranges, range], firstDay) : [])

export const subtractRange = (
  ranges: readonly NoteLinkDayRange[],
  range: NoteLinkDayRange | null,
  firstDay: string,
): NoteLinkDayRange[] | null => {
  if (!range) return null
  const cutFrom = range.from ?? FIRST_DAY
  const cutTo = range.to ?? LAST_DAY
  const source = ranges.length > 0 ? ranges : [{ from: null, to: null }]
  const left = source.flatMap(({ from, to }): NoteLinkDayRange[] => {
    if ((to ?? LAST_DAY) < cutFrom || (from ?? FIRST_DAY) > cutTo) return [{ from, to }]
    return [
      ...(range.from && (from ?? FIRST_DAY) < cutFrom ? [{ from, to: shiftDay(range.from, -1) }] : []),
      ...(range.to && (to ?? LAST_DAY) > cutTo ? [{ from: shiftDay(range.to, 1), to }] : []),
    ]
  }).filter(({ to }) => (to ?? LAST_DAY) >= firstDay)
  return left.length > 0 ? left : null
}

export const isRecurring = (event: Pick<CalendarEventResponse, 'recurrence'>): boolean =>
  Boolean(event.recurrence && event.recurrence.frequency !== 'none')

export const firstDayOf = (event: Pick<CalendarEventResponse, 'startDate' | 'timeZone'>): string =>
  toDateKey(event.startDate, event.timeZone)

const invalid = (field: string, message: string): AppError =>
  new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', { [field]: message })

export const readOccurrenceDay = (event: RecurringEvent, rawOccurrence: unknown): string | null => {
  if (rawOccurrence === undefined || rawOccurrence === null || rawOccurrence === '') return null
  if (typeof rawOccurrence !== 'string' || Number.isNaN(Date.parse(rawOccurrence))) {
    throw invalid('occurrence', 'Ngày của sự kiện không hợp lệ.')
  }
  return toDateKey(rawOccurrence, event.timeZone)
}

export const readLinkRange = (
  event: RecurringEvent,
  rawScope: unknown,
  rawOccurrence: unknown,
): NoteLinkDayRange | null => {
  if (rawScope === undefined || rawScope === 'all') return null
  if (rawScope !== 'this' && rawScope !== 'following') {
    throw invalid('scope', 'Phạm vi áp dụng của sự kiện lặp lại không hợp lệ.')
  }
  if (!isRecurring(event)) return null
  const day = readOccurrenceDay(event, rawOccurrence)
  const firstDay = firstDayOf(event)
  if (!day || (rawScope === 'this' && day < firstDay)) throw invalid('occurrence', 'Ngày của sự kiện không hợp lệ.')
  if (rawScope === 'this') return { from: day, to: day }
  return day <= firstDay ? null : { from: day, to: null }
}

export const describeLinkedOccurrence = (event: CalendarEventResponse, rawRanges: unknown) => {
  if (!isRecurring(event)) return { startDate: event.startDate, endDate: event.endDate }
  const occurrences = readRanges(rawRanges)
  const from = occurrences[0]?.from
  if (!from) return { startDate: event.startDate, endDate: event.endDate, occurrences }
  const windowStart = new Date(Date.parse(`${from}T00:00:00.000Z`) - DAY_MS)
  const windowEnd = new Date(windowStart.getTime() + SEARCH_WINDOW_DAYS * DAY_MS)
  const found = expandEventOccurrencesInRange(event, windowStart, windowEnd)
    .find(({ startDate }) => coversDay(occurrences, toDateKey(startDate, event.timeZone)))
  return found
    ? { startDate: found.startDate.toISOString(), endDate: found.endDate.toISOString(), occurrences, occurrenceDate: found.startDate.toISOString() }
    : { startDate: event.startDate, endDate: event.endDate, occurrences }
}
