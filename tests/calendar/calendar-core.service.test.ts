import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { CalendarCategoryModel } from '@/modules/calendar/models/calendar-category.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { calendarRepository, TASK_DEFAULT_CATEGORY_NAME } from '@/modules/calendar/repositories/calendar.repository.js'
import { googleCalendarRepository } from '@/modules/calendar/repositories/google-calendar.repository.js'
import { calendarCategoryService } from '@/modules/calendar/services/calendar-category.service.js'
import { calendarIcsService } from '@/modules/calendar/services/calendar-ics.service.js'
import { calendarShareService } from '@/modules/calendar/services/calendar-share.service.js'
import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const stubSelectLean = <T>(result: T) => ({
  select: () => ({ lean: async () => result }),
})

const stubEventFindOneChain = <T>(result: T) => ({
  populate: () => ({
    populate: () => ({
      lean: async () => result,
    }),
  }),
})

type CategoryDoc = NonNullable<Awaited<ReturnType<typeof calendarRepository.findCategoryDocById>>>
type EventListItem = Awaited<ReturnType<typeof calendarRepository.findEventById>>
type CreatedEventDoc = Awaited<ReturnType<typeof calendarRepository.createEvent>>
type CreatedCategoryDoc = Awaited<ReturnType<typeof calendarRepository.createCategory>>
type MappingDoc = Awaited<ReturnType<typeof googleCalendarRepository.findMappingsByEventId>>[number]

test('calendarService validates inputs, enforces category permissions on create/delete, and handles task defaults', async (t) => {
  const userId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()
  const eventId = new Types.ObjectId().toString()

  t.mock.method(UserModel, 'findById', () => stubSelectLean({ email: 'owner@example.com', fullName: 'Chủ lịch' }) as never)

  // Missing event returns 404.
  t.mock.method(calendarRepository, 'findEventById', async () => null)
  await assert.rejects(
    calendarService.getEventById(userId, eventId),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'EVENT_NOT_FOUND',
  )

  // Creating event in a viewer-only shared category is rejected 403.
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(),
      name: 'Lịch nhóm',
      color: '#2563EB',
      sharedWith: [{ email: 'owner@example.com', role: 'viewer' }],
      settings: { privacy: 'private', timeZone: 'Asia/Ho_Chi_Minh' },
    }) as unknown as CategoryDoc,
  )
  await assert.rejects(
    calendarService.createEvent(userId, {
      title: 'Họp nhóm',
      entryType: 'event',
      calendarId: catId,
      startDate: '2026-12-23T09:00:00.000Z',
      endDate: '2026-12-23T10:00:00.000Z',
    }),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
  )

  // Creating task auto-assigns task category and forces private visibility when requested public.
  let capturedPayload: Record<string, unknown> | undefined
  t.mock.method(calendarRepository, 'ensureTaskCategoryForUser', async () => ({ _id: catId } as unknown as CategoryDoc))
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(userId),
      name: TASK_DEFAULT_CATEGORY_NAME,
      color: '#F59E0B',
      sharedWith: [],
      settings: { privacy: 'public', timeZone: 'Asia/Ho_Chi_Minh' },
    }) as unknown as CategoryDoc,
  )
  t.mock.method(calendarRepository, 'createEvent', async (_uid: string, data: Parameters<typeof calendarRepository.createEvent>[1]) => {
    capturedPayload = data as unknown as Record<string, unknown>
    return {
      _id: new Types.ObjectId(eventId),
      userId: new Types.ObjectId(userId),
      calendarId: new Types.ObjectId(catId),
      title: data.title,
      entryType: 'task',
      startDate: new Date(data.startDate),
      endDate: new Date(data.endDate),
      visibility: data.visibility,
      guests: [],
      checklist: [],
      reminders: [],
      exceptionDates: [],
      joinRequests: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as CreatedEventDoc
  })
  t.mock.method(calendarRepository, 'findEventById', async () => null)

  const createdTask = await calendarService.createEvent(userId, {
    title: 'Nộp tiểu luận',
    entryType: 'task',
    visibility: 'public',
    startDate: '2026-12-23T09:00:00.000Z',
    endDate: '2026-12-23T10:00:00.000Z',
  })
  assert.equal(capturedPayload?.visibility, 'private')
  assert.equal(createdTask.entryType, 'task')

  // Delete requires googleDeleteScope when active Google mapping exists and blocks read-only 'both'.
  t.mock.method(calendarRepository, 'findEventById', async () =>
    ({
      _id: eventId,
      userId,
      calendarId: catId,
      entryType: 'event',
      isGoogleReadOnly: true,
    }) as unknown as EventListItem,
  )
  t.mock.method(googleCalendarRepository, 'findMappingsByEventId', async () => [{ status: 'synced' } as unknown as MappingDoc])

  await assert.rejects(
    calendarService.deleteEvent(userId, eventId),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'GOOGLE_DELETE_SCOPE_REQUIRED',
  )
  await assert.rejects(
    calendarService.deleteEvent(userId, eventId, 'all', undefined, 'both'),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'EVENT_READ_ONLY',
  )
})

test('calendarCategoryService enforces uniqueness, locks task category metadata, and blocks owner leaving', async (t) => {
  const userId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()

  t.mock.method(UserModel, 'findById', () => stubSelectLean({ email: 'owner@example.com', fullName: 'Minh' }) as never)
  t.mock.method(calendarRepository, 'findCategoryByName', async () => ({ _id: catId } as unknown as CategoryDoc))

  await assert.rejects(
    calendarCategoryService.createCategory(userId, { name: 'Học tập', color: '#2563EB' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'CATEGORY_EXISTS',
  )

  // Updating locked Task category name throws 400 TASK_CATEGORY_LOCKED.
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(userId),
      name: TASK_DEFAULT_CATEGORY_NAME,
      description: '',
      sharedWith: [],
      settings: { privacy: 'private', timeZone: 'Asia/Ho_Chi_Minh' },
    }) as unknown as CategoryDoc,
  )
  await assert.rejects(
    calendarCategoryService.updateCategory(userId, catId, { name: 'Tên mới' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'TASK_CATEGORY_LOCKED',
  )

  // Owner cannot leave own category.
  await assert.rejects(
    calendarCategoryService.leaveCategory(userId, catId),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'CANNOT_LEAVE_OWN_CATEGORY',
  )

  // Public category token regeneration updates document.
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(userId),
      name: 'Lịch cá nhân',
      sharedWith: [],
    }) as unknown as CategoryDoc,
  )
  t.mock.method(CalendarCategoryModel, 'updateOne', async () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }))
  const tokenRes = await calendarCategoryService.regeneratePublicToken(userId, catId)
  assert.ok(tokenRes.publicToken.length >= 16)

  // Valid category creation without shared members succeeds.
  t.mock.method(calendarRepository, 'findCategoryByName', async () => null)
  t.mock.method(calendarRepository, 'createCategory', async (_uid: string, data: Parameters<typeof calendarRepository.createCategory>[1]) =>
    ({
      _id: new Types.ObjectId(catId),
      userId: new Types.ObjectId(userId),
      name: data.name,
      color: data.color,
      description: '',
      isVisible: true,
      isDefault: false,
      sharedWith: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as unknown as CreatedCategoryDoc,
  )
  const created = await calendarCategoryService.createCategory(userId, { name: 'Đồ án', color: '#2563EB' })
  assert.equal(created.name, 'Đồ án')
})

test('calendarShareService validates ownership, blocks tasks, and returns shared preview viewerStatus', async (t) => {
  const ownerId = new Types.ObjectId().toString()
  const strangerId = new Types.ObjectId().toString()
  const eventId = new Types.ObjectId().toString()

  t.mock.method(EventModel, 'findById', async () =>
    ({
      _id: eventId,
      userId: ownerId,
      entryType: 'task',
      shareToken: null,
      isShareEnabled: false,
      save: async () => undefined,
    }) as never,
  )
  await assert.rejects(
    calendarShareService.enableEventShare(strangerId, eventId),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
  )
  await assert.rejects(
    calendarShareService.enableEventShare(ownerId, eventId),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'INVALID_ENTRY_TYPE',
  )

  const eventDoc = {
    _id: eventId,
    userId: ownerId,
    entryType: 'event',
    shareToken: null as string | null,
    isShareEnabled: false,
    save: async () => undefined,
  }
  t.mock.method(EventModel, 'findById', async () => eventDoc as never)
  const shared = await calendarShareService.enableEventShare(ownerId, eventId)
  assert.equal(shared.isShareEnabled, true)
  assert.ok(shared.shareToken)

  await calendarShareService.revokeEventShare(ownerId, eventId)
  assert.equal(eventDoc.isShareEnabled, false)
  assert.equal(eventDoc.shareToken, null)

  // Shared preview resolves viewerStatus correctly and rejects blank tokens.
  await assert.rejects(
    calendarShareService.getSharedEventByToken(strangerId, '   '),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'SHARED_EVENT_NOT_FOUND',
  )

  t.mock.method(UserModel, 'findById', () => stubSelectLean({ email: 'viewer@example.com' }) as never)
  t.mock.method(EventModel, 'findOne', () =>
    stubEventFindOneChain({
      _id: eventId,
      userId: { _id: ownerId, fullName: 'Minh' },
      calendarId: { color: '#10B981' },
      title: 'Seminar CI/CD',
      description: 'Phòng A1',
      startDate: new Date('2026-12-25T02:00:00.000Z'),
      endDate: new Date('2026-12-25T03:00:00.000Z'),
      isAllDay: false,
      location: 'Online',
      onlineMeetingUrl: '',
      timeZone: 'Asia/Ho_Chi_Minh',
      guests: [],
      joinRequests: [{ _id: 'req-1', userId: strangerId, status: 'pending' }],
    }) as never,
  )
  const preview = await calendarShareService.getSharedEventByToken(strangerId, 'valid-tok')
  assert.equal(preview.viewerStatus, 'pending_request')
  assert.equal(preview.myRequestId, 'req-1')
})

test('calendarIcsService guards task categories and viewer permissions and parses VEVENT entries', async (t) => {
  const userId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()

  t.mock.method(UserModel, 'findById', () => stubSelectLean({ email: 'viewer@example.com' }) as never)
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(),
      name: TASK_DEFAULT_CATEGORY_NAME,
      sharedWith: [],
    }) as unknown as CategoryDoc,
  )
  await assert.rejects(
    calendarIcsService.exportCategoryIcs(userId, catId),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'TASK_CATEGORY_ICS_NOT_SUPPORTED',
  )

  // Viewer cannot import .ics.
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(),
      name: 'Lịch khoa',
      sharedWith: [{ email: 'viewer@example.com', role: 'viewer' }],
    }) as unknown as CategoryDoc,
  )
  await assert.rejects(
    calendarIcsService.importCategoryIcs(userId, catId, 'BEGIN:VCALENDAR\nEND:VCALENDAR'),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
  )

  // Owner importing empty string throws 400 INVALID_ICS_CONTENT.
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(userId),
      name: 'Lịch cá nhân',
      sharedWith: [],
      settings: { timeZone: 'Asia/Ho_Chi_Minh' },
    }) as unknown as CategoryDoc,
  )
  await assert.rejects(
    calendarIcsService.importCategoryIcs(userId, catId, ''),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'INVALID_ICS_CONTENT',
  )

  let insertedDocs: unknown[] = []
  t.mock.method(EventModel, 'insertMany', async (docs: unknown[]) => {
    insertedDocs = docs
    return docs as never
  })
  const sampleIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'SUMMARY:Ôn thi cuối kỳ\\, phòng B2',
    'DTSTART:20261224T010000Z',
    'DTEND:20261224T030000Z',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

  const imported = await calendarIcsService.importCategoryIcs(userId, catId, sampleIcs)
  assert.equal(imported.importedCount, 1)
  assert.equal(insertedDocs.length, 1)
})
