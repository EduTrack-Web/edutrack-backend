import assert from 'node:assert/strict'
import test from 'node:test'

import type { CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'
import { expandEventOccurrencesInRange } from '@/modules/dashboard/services/dashboard-recurrence.js'

const makeEvent = (overrides: Partial<CalendarEventResponse> = {}): CalendarEventResponse => ({
  id: 'evt-1',
  userId: 'user-1',
  entryType: 'event',
  title: 'Sự kiện mẫu',
  description: '',
  priority: 'medium',
  startDate: '2026-01-31T09:00:00.000Z',
  endDate: '2026-01-31T10:30:00.000Z',
  isAllDay: false,
  location: '',
  onlineMeetingUrl: '',
  submissionUrl: '',
  color: '#2563EB',
  inheritsCalendarColor: false,
  availability: 'busy',
  visibility: 'default',
  isCompleted: false,
  checklist: [],
  reminders: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

test('expandEventOccurrencesInRange returns single occurrence inside window and skips invalid dates or exceptionDates', () => {
  const windowStart = new Date('2026-01-30T00:00:00.000Z')
  const windowEnd = new Date('2026-02-02T23:59:59.000Z')

  const valid = expandEventOccurrencesInRange(makeEvent(), windowStart, windowEnd)
  assert.equal(valid.length, 1)
  assert.equal(valid[0]?.occurrenceId, 'evt-1')

  const excluded = expandEventOccurrencesInRange(
    makeEvent({ exceptionDates: ['2026-01-31T00:00:00.000Z'] }),
    windowStart,
    windowEnd,
  )
  assert.equal(excluded.length, 0)

  const invalidDate = expandEventOccurrencesInRange(
    makeEvent({ startDate: 'not-a-date' }),
    windowStart,
    windowEnd,
  )
  assert.deepEqual(invalidDate, [])
})

test('expandEventOccurrencesInRange clamps monthly recurrence to end of shorter months and preserves duration', () => {
  const results = expandEventOccurrencesInRange(
    makeEvent({
      recurrence: { frequency: 'monthly', interval: 1, count: 3 },
    }),
    new Date('2026-01-01T00:00:00.000Z'),
    new Date('2026-04-30T23:59:59.000Z'),
  )

  assert.equal(results.length, 3)
  assert.deepEqual(
    results.map((item) => item.startDate.toISOString()),
    [
      '2026-01-31T09:00:00.000Z',
      '2026-02-28T09:00:00.000Z',
      '2026-03-31T09:00:00.000Z',
    ],
  )
  assert.equal(results[1]?.occurrenceId, 'evt-1::2026-02-28T09:00:00.000Z')
  assert.equal(results[1]?.endDate.toISOString(), '2026-02-28T10:30:00.000Z')
})

test('expandEventOccurrencesInRange handles weekdays and custom weekday filters with exceptionDates', () => {
  // Friday 2026-12-25 -> Monday 2026-12-28 -> Tuesday 2026-12-29 (skips Sat 26, Sun 27)
  const weekdays = expandEventOccurrencesInRange(
    makeEvent({
      id: 'evt-wd',
      startDate: '2026-12-25T08:00:00.000Z',
      endDate: '2026-12-25T09:00:00.000Z',
      recurrence: { frequency: 'weekdays', interval: 1, count: 3 },
      exceptionDates: ['2026-12-28T08:00:00.000Z'],
    }),
    new Date('2026-12-25T00:00:00.000Z'),
    new Date('2026-12-31T23:59:59.000Z'),
  )
  assert.deepEqual(
    weekdays.map((item) => item.startDate.toISOString().slice(0, 10)),
    ['2026-12-25', '2026-12-29'],
  )

  const customEmptyDays = expandEventOccurrencesInRange(
    makeEvent({
      startDate: '2026-12-25T08:00:00.000Z',
      endDate: '2026-12-25T09:00:00.000Z',
      recurrence: { frequency: 'custom', interval: 1, daysOfWeek: [] },
    }),
    new Date('2026-12-25T00:00:00.000Z'),
    new Date('2026-12-31T23:59:59.000Z'),
  )
  assert.equal(customEmptyDays.length, 1)
})

test('expandEventOccurrencesInRange respects until boundary on daily recurrence', () => {
  const daily = expandEventOccurrencesInRange(
    makeEvent({
      id: 'evt-daily',
      startDate: '2026-12-01T07:00:00.000Z',
      endDate: '2026-12-01T08:00:00.000Z',
      recurrence: {
        frequency: 'daily',
        interval: 2,
        until: '2026-12-05T07:00:00.000Z',
      },
    }),
    new Date('2026-12-01T00:00:00.000Z'),
    new Date('2026-12-10T23:59:59.000Z'),
  )
  assert.deepEqual(
    daily.map((item) => item.startDate.toISOString().slice(0, 10)),
    ['2026-12-01', '2026-12-03', '2026-12-05'],
  )
})
