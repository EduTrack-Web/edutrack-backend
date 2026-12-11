import type { CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'

const MAX_RECURRENCE_ITERATIONS = 5000

const isSameUtcDay = (a: Date, b: Date): boolean =>
  a.getUTCFullYear() === b.getUTCFullYear() &&
  a.getUTCMonth() === b.getUTCMonth() &&
  a.getUTCDate() === b.getUTCDate()

const isExceptionDate = (date: Date, exceptionDates?: readonly string[]): boolean => {
  if (!exceptionDates || exceptionDates.length === 0) return false
  return exceptionDates.some((raw) => {
    const parsed = new Date(raw)
    return !Number.isNaN(parsed.getTime()) && isSameUtcDay(parsed, date)
  })
}

const advanceByFrequency = (
  current: Date,
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly',
  interval: number,
  anchorDay: number,
): Date => {
  const next = new Date(current)
  if (frequency === 'daily') {
    next.setUTCDate(next.getUTCDate() + interval)
  } else if (frequency === 'weekly') {
    next.setUTCDate(next.getUTCDate() + interval * 7)
  } else if (frequency === 'monthly') {
    const targetMonth = next.getUTCMonth() + interval
    next.setUTCDate(1)
    next.setUTCMonth(targetMonth)
    const daysInMonth = new Date(
      Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
    ).getUTCDate()
    next.setUTCDate(Math.min(anchorDay, daysInMonth))
  } else {
    next.setUTCFullYear(next.getUTCFullYear() + interval)
  }
  return next
}

export interface ExpandedEventOccurrence {
  event: CalendarEventResponse
  occurrenceId: string
  startDate: Date
  endDate: Date
}

/**
 * Expands a CalendarEventResponse (non-recurring or recurring) into all occurrences
 * intersecting [windowStart, windowEnd].
 */
export const expandEventOccurrencesInRange = (
  event: CalendarEventResponse,
  windowStart: Date,
  windowEnd: Date,
): ExpandedEventOccurrence[] => {
  const baseStart = new Date(event.startDate)
  const baseEnd = new Date(event.endDate)
  if (Number.isNaN(baseStart.getTime()) || Number.isNaN(baseEnd.getTime())) {
    return []
  }
  const durationMs = Math.max(0, baseEnd.getTime() - baseStart.getTime())
  const results: ExpandedEventOccurrence[] = []

  const overlapsWindow = (occStart: Date, occEnd: Date): boolean =>
    occStart <= windowEnd && occEnd >= windowStart

  const rec = event.recurrence
  if (!rec || rec.frequency === 'none') {
    if (overlapsWindow(baseStart, baseEnd) && !isExceptionDate(baseStart, event.exceptionDates)) {
      results.push({
        event,
        occurrenceId: event.id,
        startDate: baseStart,
        endDate: baseEnd,
      })
    }
    return results
  }

  const untilDate = rec.until ? new Date(rec.until) : null
  const effectiveEnd = untilDate && untilDate < windowEnd ? untilDate : windowEnd
  const maxCount = rec.count ?? null
  const interval = Number.isInteger(rec.interval) && rec.interval > 0 ? rec.interval : 1

  let totalOccurrences = 0
  const pushIfVisible = (occStart: Date): boolean => {
    totalOccurrences += 1
    if (maxCount !== null && totalOccurrences > maxCount) return false
    if (untilDate && occStart > untilDate) return false
    const occEnd = new Date(occStart.getTime() + durationMs)
    if (overlapsWindow(occStart, occEnd) && !isExceptionDate(occStart, event.exceptionDates)) {
      results.push({
        event,
        occurrenceId: totalOccurrences === 1 ? event.id : `${event.id}::${occStart.toISOString()}`,
        startDate: occStart,
        endDate: occEnd,
      })
    }
    return true
  }

  if (rec.frequency === 'weekdays') {
    let current = new Date(baseStart)
    for (let i = 0; i < MAX_RECURRENCE_ITERATIONS && current <= effectiveEnd; i += 1) {
      const dow = current.getUTCDay()
      if (i === 0 || (dow >= 1 && dow <= 5)) {
        if (!pushIfVisible(current)) break
      }
      current = new Date(current)
      current.setUTCDate(current.getUTCDate() + 1)
    }
    return results
  }

  if (rec.frequency === 'custom') {
    const days = new Set(rec.daysOfWeek ?? [])
    if (days.size === 0) {
      if (overlapsWindow(baseStart, baseEnd)) {
        results.push({ event, occurrenceId: event.id, startDate: baseStart, endDate: baseEnd })
      }
      return results
    }
    let current = new Date(baseStart)
    for (let i = 0; i < MAX_RECURRENCE_ITERATIONS && current <= effectiveEnd; i += 1) {
      const weeksSinceStart = Math.floor(
        (current.getTime() - baseStart.getTime()) / (7 * 24 * 60 * 60 * 1000),
      )
      if (i === 0 || (weeksSinceStart % interval === 0 && days.has(current.getUTCDay()))) {
        if (!pushIfVisible(current)) break
      }
      current = new Date(current)
      current.setUTCDate(current.getUTCDate() + 1)
    }
    return results
  }

  const anchorDay = baseStart.getUTCDate()
  let current = new Date(baseStart)
  for (let i = 0; i < MAX_RECURRENCE_ITERATIONS && current <= effectiveEnd; i += 1) {
    if (!pushIfVisible(current)) break
    current = advanceByFrequency(current, rec.frequency, interval, anchorDay)
  }
  return results
}
