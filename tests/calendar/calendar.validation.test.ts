import assert from 'node:assert/strict'
import test from 'node:test'

import {
  validateCreateCategory,
  validateCreateEvent,
  validateUpdateCategory,
  validateUpdateEvent,
} from '@/modules/calendar/validations/calendar.validation.js'
import { AppError } from '@/shared/errors/app-error.js'

test('validateCreateEvent collects all simultaneous field errors and accepts valid payloads', () => {
  assert.throws(
    () =>
      validateCreateEvent({
        title: '   ',
        entryType: 'event',
        priority: 'wrong',
        startDate: '2026-12-23T12:00:00.000Z',
        endDate: '2026-12-23T10:00:00.000Z',
        deadline: '2026-12-23T11:00:00.000Z',
        description: 'd'.repeat(2001),
        location: 'l'.repeat(201),
        onlineMeetingUrl: 'ftp://bad.example.com',
        submissionUrl: 'javascript:alert(1)',
        color: 'red',
        recurrence: { frequency: 'weekly', interval: 0, count: 400 },
        reminders: [
          { method: 'in-app', minutesBefore: 10 },
          { method: 'in-app', minutesBefore: 10 },
        ],
        checklist: Array.from({ length: 51 }, (_, i) => ({ id: String(i), title: `Step ${i}`, isCompleted: false })),
      }),
    (err: unknown) =>
      err instanceof AppError
      && err.statusCode === 400
      && err.code === 'EVENT_VALIDATION_ERROR'
      && Boolean(err.fieldErrors?.title)
      && Boolean(err.fieldErrors?.endDate)
      && Boolean(err.fieldErrors?.deadline)
      && Boolean(err.fieldErrors?.recurrence)
      && Boolean(err.fieldErrors?.reminders)
      && Boolean(err.fieldErrors?.checklist)
      && Boolean(err.fieldErrors?.onlineMeetingUrl)
      && Boolean(err.fieldErrors?.submissionUrl)
      && Boolean(err.fieldErrors?.color),
  )

  const created = validateCreateEvent({
    title: '  Seminar Chương 6  ',
    entryType: 'task',
    priority: 'high',
    startDate: '2026-12-23T08:00:00.000Z',
    endDate: '2026-12-23T09:30:00.000Z',
    deadline: '2026-12-23T09:30:00.000Z',
    onlineMeetingUrl: 'https://meet.example.com/abc',
    color: '#2563EB',
    reminders: [{ method: 'email', minutesBefore: 30 }],
    checklist: [{ id: '1', title: 'Chuẩn bị slide', isCompleted: false }],
    guests: [{ email: 'Friend@Example.COM', canModify: true }],
  })
  assert.equal(created.title, 'Seminar Chương 6')
  assert.equal(created.entryType, 'task')
  assert.equal(created.guests?.[0]?.email, 'friend@example.com')
  assert.equal(created.guests?.[0]?.canModify, true)
})

test('validateUpdateEvent handles recurrence modes, exceptionDates, and partial updates', () => {
  assert.throws(
    () =>
      validateUpdateEvent({
        title: 'a'.repeat(151),
        priority: 'invalid',
        startDate: '2026-12-23T10:00:00.000Z',
        endDate: '2026-12-23T08:00:00.000Z',
        deadline: '2026-12-24T00:00:00.000Z',
        recurrence: { frequency: 'daily', interval: 1 },
        color: '#12',
      }),
    (err: unknown) =>
      err instanceof AppError
      && Boolean(err.fieldErrors?.title)
      && Boolean(err.fieldErrors?.endDate)
      && Boolean(err.fieldErrors?.deadline)
      && Boolean(err.fieldErrors?.color),
  )

  const updated = validateUpdateEvent({
    title: 'Cập nhật lịch',
    mode: 'following',
    targetDate: '2026-12-24T08:00:00.000Z',
    exceptionDates: ['2026-12-25T08:00:00.000Z', 'bad-date'],
    recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1, 3] },
    isAllDay: true,
    isCompleted: true,
  })
  assert.equal(updated.mode, 'following')
  assert.equal(updated.exceptionDates?.length, 1)
  assert.equal(updated.deadline, null)
})

test('validateCreateCategory and validateUpdateCategory enforce name, hex color, and settings bounds', () => {
  assert.throws(
    () =>
      validateCreateCategory({
        name: '',
        color: 'blue',
        description: 'x'.repeat(501),
        settings: {
          timeZone: 'Invalid/Timezone_Check',
          workingHoursStart: '25:00',
          workingHoursEnd: '17:00',
          defaultDurationMinutes: 2,
          reminders: [{ method: 'in-app', minutesBefore: 99999 }],
        },
      }),
    (err: unknown) =>
      err instanceof AppError
      && err.code === 'CALENDAR_VALIDATION_ERROR'
      && Boolean(err.fieldErrors?.name)
      && Boolean(err.fieldErrors?.color)
      && Boolean(err.fieldErrors?.description),
  )

  const cat = validateCreateCategory({
    name: '  Lịch học  ',
    color: '#10B981',
    sharedWith: [{ email: 'Friend@Edu.vn', role: 'editor' }],
    settings: {
      timeZone: 'Asia/Ho_Chi_Minh',
      weekStartsOn: 1,
      workingHoursStart: '08:00',
      workingHoursEnd: '17:00',
      defaultDurationMinutes: 45,
      reminders: [{ method: 'email', minutesBefore: 15 }],
      privacy: 'public',
      archived: false,
    },
  })
  assert.equal(cat.name, 'Lịch học')
  assert.equal(cat.sharedWith?.[0]?.email, 'friend@edu.vn')

  const updatedCat = validateUpdateCategory({
    isVisible: false,
    sharedWith: [{ email: 'viewer@edu.vn', role: 'viewer' }],
  })
  assert.equal(updatedCat.isVisible, false)
  assert.equal(updatedCat.sharedWith?.length, 1)
})
