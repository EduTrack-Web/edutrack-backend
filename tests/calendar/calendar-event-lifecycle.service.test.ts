import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Types } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { calendarRepository } from '@/modules/calendar/repositories/calendar.repository.js'
import { googleCalendarRepository } from '@/modules/calendar/repositories/google-calendar.repository.js'
import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import { googleCalendarSyncService } from '@/modules/calendar/services/google-calendar-sync.service.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { noteEventLinksService } from '@/modules/notes/services/note-event-links.service.js'
import { noteLinkSeriesService } from '@/modules/notes/services/note-link-series.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const trackSeriesLinks = (t: TestContext): string[] => {
  const calls: string[] = []
  for (const name of ['detachOccurrence', 'splitFollowing', 'copyAll', 'moveDays'] as const) {
    t.mock.method(noteLinkSeriesService, name, async () => { calls.push(name) })
  }
  return calls
}
const selectLeanStub = <T>(val: T) => ({ select: () => ({ lean: async () => val }) })
const userFindOneStub = <T>(val: T) => ({ select: () => ({ lean: async () => val }), lean: async () => val })
type EventDocItem = NonNullable<Awaited<ReturnType<typeof calendarRepository.findEventById>>>
type CategoryDoc = NonNullable<Awaited<ReturnType<typeof calendarRepository.findCategoryDocById>>>
type MappingDoc = Awaited<ReturnType<typeof googleCalendarRepository.findMappingsByEventId>>[number]

const makeEventDoc = (overrides: Record<string, unknown> = {}): EventDocItem =>
  ({
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    calendarId: new Types.ObjectId(),
    entryType: 'event',
    title: 'Họp tuần',
    description: 'Chi tiết',
    priority: 'medium',
    startDate: new Date('2026-12-21T02:00:00.000Z'),
    endDate: new Date('2026-12-21T03:00:00.000Z'),
    isAllDay: false,
    location: '',
    onlineMeetingUrl: '',
    submissionUrl: '',
    color: '#2563EB',
    availability: 'busy',
    visibility: 'default',
    timeZone: 'Asia/Ho_Chi_Minh',
    guests: [],
    checklist: [],
    reminders: [{ method: 'in-app', minutesBefore: 15 }],
    isCompleted: false,
    recurrence: { frequency: 'daily', interval: 1, daysOfWeek: [], until: null, count: null },
    exceptionDates: [],
    ...overrides,
  }) as unknown as EventDocItem

test('calendarService.updateEvent enforces permissions and handles recurring modes (this, following, all_this_weekday)', async (t) => {
  const ownerId = new Types.ObjectId().toString()
  const guestId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()
  const eventId = new Types.ObjectId().toString()
  const seriesLinks = trackSeriesLinks(t)

  t.mock.method(dashboardRealtimeHub, 'emitToUsers', () => undefined)
  t.mock.method(notificationService, 'createNotification', async () => null)
  t.mock.method(NotificationModel, 'deleteMany', async () => ({ acknowledged: true, deletedCount: 0 }))
  t.mock.method(googleCalendarSyncService, 'enqueueLocalEventPush', async () => undefined)
  t.mock.method(googleCalendarSyncService, 'enqueueDetachedGoogleEventPush', async () => undefined)

  t.mock.method(UserModel, 'findById', () => selectLeanStub({ email: 'owner@edu.vn', fullName: 'Owner' }) as never)
  t.mock.method(calendarRepository, 'findEventById', async () =>
    makeEventDoc({ _id: eventId, userId: ownerId, calendarId: catId, isGoogleReadOnly: true }),
  )
  await assert.rejects(
    calendarService.updateEvent(ownerId, eventId, { title: 'Sửa' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'EVENT_READ_ONLY',
  )

  let capturedGuestUpdate: Record<string, unknown> | undefined
  t.mock.method(UserModel, 'findById', (id: unknown) =>
    selectLeanStub(
      String(id) === ownerId
        ? { email: 'owner@edu.vn', fullName: 'Owner' }
        : { email: 'guest@edu.vn', fullName: 'Guest' },
    ) as never,
  )
  t.mock.method(UserModel, 'findOne', () =>
    userFindOneStub({ _id: new Types.ObjectId(), email: 'new@edu.vn', fullName: 'New Guest', status: 'active' }) as never,
  )
  t.mock.method(calendarRepository, 'findCategoryDocById', async () => null)
  t.mock.method(calendarRepository, 'findEventById', async () =>
    makeEventDoc({
      _id: eventId,
      userId: ownerId,
      calendarId: catId,
      guests: [{ email: 'guest@edu.vn', canModify: false, canInviteOthers: true, status: 'accepted' }],
    }),
  )
  t.mock.method(calendarRepository, 'updateEvent', async (_uid: string, _eid: string, data: Record<string, unknown>) => {
    capturedGuestUpdate = data
    return makeEventDoc({ _id: eventId, userId: ownerId, title: 'Họp tuần', guests: data.guests })
  })
  await calendarService.updateEvent(guestId, eventId, {
    title: 'Đổi lậu',
    guests: [{ email: 'guest@edu.vn', canModify: false, canInviteOthers: true }, { email: 'new@edu.vn' }],
  })
  assert.equal(capturedGuestUpdate?.title, undefined)
  assert.equal(Array.isArray(capturedGuestUpdate?.guests), true)

  let createdStandalone: Record<string, unknown> | undefined
  t.mock.method(UserModel, 'findById', () => selectLeanStub({ email: 'owner@edu.vn', fullName: 'Owner' }) as never)
  t.mock.method(calendarRepository, 'findCategoryDocById', async () => ({ _id: catId, userId: ownerId, sharedWith: [] }) as unknown as CategoryDoc)
  t.mock.method(EventModel, 'updateOne', async () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }))
  t.mock.method(EventModel, 'updateMany', async () => ({ acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null }))
  t.mock.method(EventModel, 'create', async (doc: Record<string, unknown>) => {
    createdStandalone = { _id: new Types.ObjectId(), ...doc }
    return createdStandalone as never
  })

  t.mock.method(calendarRepository, 'findEventById', async (_uid: string, eid: string) =>
    (eid !== eventId && createdStandalone ? createdStandalone : makeEventDoc({ _id: eventId, userId: ownerId, calendarId: catId })) as never,
  )
  const splitThis = await calendarService.updateEvent(ownerId, eventId, {
    title: 'Buổi riêng lẻ',
    mode: 'this',
    targetDate: '2026-12-22T02:00:00.000Z',
  })
  assert.equal(splitThis.recurrence, undefined)

  const splitFollowing = await calendarService.updateEvent(ownerId, eventId, {
    title: 'Chuỗi sau',
    mode: 'following',
    targetDate: '2026-12-23T02:00:00.000Z',
  })
  assert.equal(splitFollowing.title, 'Chuỗi sau')

  t.mock.method(calendarRepository, 'findEventById', async (_uid: string, eid: string) =>
    (eid !== eventId && createdStandalone
      ? createdStandalone
      : makeEventDoc({
          _id: eventId,
          userId: ownerId,
          calendarId: catId,
          recurrence: { frequency: 'custom', interval: 1, daysOfWeek: [1, 3], until: null, count: null },
        })) as never,
  )
  const splitWeekday = await calendarService.updateEvent(ownerId, eventId, {
    title: 'Chỉ thứ 2',
    mode: 'all_this_weekday',
    targetDate: '2026-12-21T02:00:00.000Z',
    startDate: '2026-12-21T04:00:00.000Z',
    endDate: '2026-12-21T05:00:00.000Z',
  })
  assert.deepEqual(splitWeekday.recurrence?.daysOfWeek, [1])
  assert.deepEqual(seriesLinks, ['detachOccurrence', 'splitFollowing', 'copyAll'])
})

test('calendarService.deleteEvent and toggleTaskComplete handle recurring modes and cleanup note links', async (t) => {
  const ownerId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()
  const eventId = new Types.ObjectId().toString()
  const seriesLinks = trackSeriesLinks(t)

  t.mock.method(UserModel, 'findById', () => selectLeanStub({ email: 'owner@edu.vn', fullName: 'Owner' }) as never)
  t.mock.method(calendarRepository, 'findCategoryDocById', async () => ({ _id: catId, userId: ownerId, sharedWith: [] }) as unknown as CategoryDoc)
  t.mock.method(dashboardRealtimeHub, 'emitToUsers', () => undefined)
  t.mock.method(notificationService, 'createNotification', async () => null)
  t.mock.method(NotificationModel, 'deleteMany', async () => ({ acknowledged: true, deletedCount: 0 }))
  t.mock.method(googleCalendarRepository, 'findMappingsByEventId', async () => [{ status: 'synced' } as unknown as MappingDoc])
  t.mock.method(googleCalendarSyncService, 'enqueueLocalEventPush', async () => undefined)
  t.mock.method(googleCalendarSyncService, 'enqueueLocalEventDelete', async () => undefined)

  let updateSet: Record<string, unknown> | undefined
  t.mock.method(calendarRepository, 'findEventById', async () =>
    makeEventDoc({ _id: eventId, userId: ownerId, calendarId: catId }),
  )
  t.mock.method(EventModel, 'updateOne', async (_filter: unknown, update: Record<string, unknown>) => {
    updateSet = update
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }
  })
  await calendarService.deleteEvent(ownerId, eventId, 'this', '2026-12-22T02:00:00.000Z', 'local_only')
  assert.ok(updateSet && '$addToSet' in updateSet)

  let unlinkedIds: string[] = []
  t.mock.method(EventModel, 'find', () => selectLeanStub([{ _id: new Types.ObjectId() }]) as never)
  t.mock.method(EventModel, 'deleteMany', async () => ({ acknowledged: true, deletedCount: 1 }))
  t.mock.method(calendarRepository, 'deleteEvent', async () => makeEventDoc({ _id: eventId }))
  t.mock.method(noteEventLinksService, 'deleteLinksForEvents', async (ids: string[]) => {
    unlinkedIds = ids
  })
  await calendarService.deleteEvent(ownerId, eventId, 'all', undefined, 'local_only')
  assert.equal(unlinkedIds.length, 2)

  t.mock.method(EventModel, 'create', async (doc: Record<string, unknown>) => ({ _id: new Types.ObjectId(), ...doc }) as never)
  const completedOcc = await calendarService.toggleTaskComplete(
    ownerId,
    eventId,
    true,
    'this',
    '2026-12-22T02:00:00.000Z',
  )
  assert.equal(completedOcc.isCompleted, true)
  assert.equal(completedOcc.recurrence, undefined)
  assert.deepEqual(seriesLinks, ['detachOccurrence', 'detachOccurrence'])
})
