import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { env } from '@/config/env.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { calendarRepository, TASK_DEFAULT_CATEGORY_NAME } from '@/modules/calendar/repositories/calendar.repository.js'
import { aiCalendarParserService } from '@/modules/calendar/services/ai-calendar-parser.service.js'
import { calendarCategoryService } from '@/modules/calendar/services/calendar-category.service.js'
import { calendarShareService } from '@/modules/calendar/services/calendar-share.service.js'
import {
  getCategoryRole,
  mapCategoryResponse,
  mapEventResponse,
  notifyInvitedGuests,
  notifyNewCategoryMembers,
  toDateKey,
  type RawCategoryDoc,
  type RawEventDoc,
} from '@/modules/calendar/services/calendar.helpers.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const selectLeanStub = <T>(val: T) => ({ select: () => ({ lean: async () => val }) })

type CategoryDoc = NonNullable<Awaited<ReturnType<typeof calendarRepository.findCategoryDocById>>>
type CategoriesList = Awaited<ReturnType<typeof calendarRepository.findCategoriesByUserId>>
type CreatedEventDoc = Awaited<ReturnType<typeof calendarRepository.createEvent>>

test('aiCalendarParserService.parseNaturalLanguageEvent validates prompt, matches editable category, and handles invalid JSON', async (t) => {
  const mutableEnv = env as { geminiApiKey?: string; geminiModel?: string }
  const prevKey = mutableEnv.geminiApiKey
  const userId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()

  t.after(() => {
    mutableEnv.geminiApiKey = prevKey
  })

  mutableEnv.geminiApiKey = ''
  await assert.rejects(
    aiCalendarParserService.parseNaturalLanguage(userId, 'viewer@edu.vn', { text: 'Họp lúc 9h sáng mai' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 503 && err.code === 'AI_NOT_CONFIGURED',
  )

  mutableEnv.geminiApiKey = 'gemini-test-key'
  await assert.rejects(
    aiCalendarParserService.parseNaturalLanguage(userId, 'viewer@edu.vn', { text: 'ab' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 422 && err.code === 'INVALID_AI_PROMPT',
  )

  t.mock.method(calendarRepository, 'findCategoriesByUserId', async () =>
    [
      {
        _id: catId,
        userId: new Types.ObjectId(),
        name: 'Đồ án',
        color: '#2563EB',
        sharedWith: [{ email: 'editor@edu.vn', role: 'editor' }],
      },
    ] as unknown as CategoriesList,
  )

  t.mock.method(globalThis, 'fetch', async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    entryType: 'task',
                    title: 'Nộp báo cáo chương 6',
                    description: 'Đính kèm coverage',
                    startDate: '2026-12-25T08:00:00+07:00',
                    endDate: '2026-12-25T10:00:00+07:00',
                    deadline: '2026-12-25T17:00:00+07:00',
                    isAllDay: false,
                    priority: 'high',
                    suggestedCategoryName: 'Đồ án',
                    recurrence: { frequency: 'none', interval: 1 },
                    reminders: [{ method: 'in-app', minutesBefore: 30 }],
                    checklist: ['Xuất HTML', 'Xuất HTML', 'Chụp ảnh'],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 },
    ),
  )

  const draft = await aiCalendarParserService.parseNaturalLanguage(userId, 'editor@edu.vn', {
    text: 'Thứ 6 nộp báo cáo chương 6 ưu tiên cao thuộc lịch Đồ án',
    preferredEntryType: 'task',
  })
  assert.equal(draft.entryType, 'task')
  assert.equal(draft.title, 'Nộp báo cáo chương 6')
  assert.equal(draft.calendarId, catId)
  assert.equal(draft.checklist.length, 2)

  // Malformed JSON from Gemini triggers 502 AI_PARSE_FAILED.
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{bad json' }] } }] }), { status: 200 }),
  )
  await assert.rejects(
    aiCalendarParserService.parseNaturalLanguage(userId, 'editor@edu.vn', { text: 'Họp nhóm sáng mai' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 502 && err.code === 'AI_PARSE_FAILED',
  )
})

test('calendarShareService handles guest resolution, invitation response/leave, join requests, and public subscriptions', async (t) => {
  const ownerId = new Types.ObjectId().toString()
  const userId = new Types.ObjectId().toString()
  const eventId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()

  t.mock.method(UserModel, 'findById', () => selectLeanStub({ email: 'me@edu.vn', fullName: 'Minh' }) as never)
  await assert.rejects(
    calendarShareService.resolveGuestCandidate(userId, ''),
    (err: unknown) => err instanceof AppError && err.code === 'GUEST_IDENTIFIER_REQUIRED',
  )
  await assert.rejects(
    calendarShareService.resolveGuestCandidate(userId, 'bad user!'),
    (err: unknown) => err instanceof AppError && err.code === 'GUEST_IDENTIFIER_INVALID',
  )
  t.mock.method(UserModel, 'findOne', () =>
    selectLeanStub({ _id: new Types.ObjectId(userId), email: 'me@edu.vn', fullName: 'Minh', status: 'active' }) as never,
  )
  await assert.rejects(
    calendarShareService.resolveGuestCandidate(userId, 'me@edu.vn'),
    (err: unknown) => err instanceof AppError && err.code === 'CANNOT_INVITE_SELF',
  )

  t.mock.method(NotificationModel, 'updateMany', async () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }))
  t.mock.method(notificationService, 'createNotification', async () => null)

  // respondEventInvitation & leaveEvent succeed cleanly.
  t.mock.method(calendarRepository, 'respondEventInvitation', async () =>
    ({
      _id: eventId,
      userId: ownerId,
      title: 'Hội thảo',
      priority: 'medium',
      startDate: new Date('2026-12-26T02:00:00.000Z'),
      endDate: new Date('2026-12-26T03:00:00.000Z'),
    }) as unknown as CreatedEventDoc,
  )
  const accepted = await calendarShareService.respondEventInvitation(userId, eventId, 'accepted')
  assert.equal(accepted.title, 'Hội thảo')

  t.mock.method(calendarRepository, 'leaveEvent', async () => ({ _id: eventId, userId: ownerId, title: 'Hội thảo' } as never))
  await assert.doesNotReject(() => calendarShareService.leaveEvent(userId, eventId))

  // Join request flow: create -> approve -> adds guest & notifies.
  const reqObjId = new Types.ObjectId()
  const sharedDoc = {
    _id: eventId,
    userId: ownerId,
    title: 'Workshop',
    entryType: 'event',
    guests: [] as Array<Record<string, unknown>>,
    joinRequests: [] as Array<Record<string, unknown>>,
    markModified: () => undefined,
    save: async () => undefined,
  }
  t.mock.method(EventModel, 'findOne', async () => sharedDoc as never)
  const { requestId } = await calendarShareService.requestJoinSharedEvent(userId, 'tok-123', 'Cho em tham gia với')
  assert.ok(requestId !== undefined)
  assert.equal(sharedDoc.joinRequests.length, 1)

  sharedDoc.joinRequests[0]!._id = reqObjId
  t.mock.method(EventModel, 'findById', async () => sharedDoc as never)
  t.mock.method(calendarRepository, 'findEventById', async () =>
    ({
      _id: eventId,
      userId: ownerId,
      title: 'Workshop',
      priority: 'medium',
      startDate: new Date('2026-12-26T02:00:00.000Z'),
      endDate: new Date('2026-12-26T03:00:00.000Z'),
    }) as unknown as Awaited<ReturnType<typeof calendarRepository.findEventById>>,
  )
  await calendarShareService.respondJoinRequest(ownerId, eventId, reqObjId.toString(), 'approved')
  assert.equal(sharedDoc.guests.length, 1)
  assert.equal(sharedDoc.joinRequests[0]?.status, 'approved')

  // Public category subscribe blocks own calendar and loads public calendar events/ICS.
  t.mock.method(calendarRepository, 'findPublicCategoryByToken', async () =>
    ({ _id: catId, userId: { _id: new Types.ObjectId(ownerId), fullName: 'Minh' }, name: 'Lịch khoa', color: '#2563EB', settings: { privacy: 'public' } }) as never,
  )
  await assert.rejects(
    calendarCategoryService.subscribePublicCalendar(ownerId, 'pub-tok'),
    (err: unknown) => err instanceof AppError && err.code === 'CANNOT_SUBSCRIBE_OWN_CALENDAR',
  )
  t.mock.method(calendarRepository, 'findEventsByCategoryId', async () => [
    { _id: eventId, userId: ownerId, entryType: 'event', visibility: 'default', title: 'Public Event', priority: 'medium', startDate: new Date('2026-12-26T02:00:00.000Z'), endDate: new Date('2026-12-26T03:00:00.000Z') },
    { _id: new Types.ObjectId(), userId: ownerId, entryType: 'event', visibility: 'private', title: 'Secret Event', priority: 'medium', startDate: new Date('2026-12-26T04:00:00.000Z'), endDate: new Date('2026-12-26T05:00:00.000Z') },
  ] as never)
  const pubView = await calendarCategoryService.getPublicCalendarByToken('pub-tok')
  assert.equal(pubView.events.length, 1)
  assert.equal(pubView.events[0]?.title, 'Public Event')
  const pubIcs = await calendarCategoryService.exportPublicCalendarIcs('pub-tok')
  assert.ok(pubIcs.icsContent.includes('BEGIN:VCALENDAR'))
})

test('calendarCategoryService updates, deletes, toggles visibility, and calendar.helpers formats and notifies accurately', async (t) => {
  const ownerId = new Types.ObjectId().toString()
  const memberId = new Types.ObjectId().toString()
  const catId = new Types.ObjectId().toString()

  t.mock.method(UserModel, 'findById', () => selectLeanStub({ email: 'viewer@edu.vn', fullName: 'Viewer' }) as never)
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({
      _id: catId,
      userId: new Types.ObjectId(ownerId),
      name: 'Lịch khoa',
      color: '#2563EB',
      sharedWith: [{ email: 'viewer@edu.vn', role: 'viewer' }],
      settings: { privacy: 'private', timeZone: 'Asia/Ho_Chi_Minh' },
    }) as unknown as CategoryDoc,
  )
  await assert.rejects(
    calendarCategoryService.updateCategory(memberId, catId, { name: 'Đổi tên' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
  )
  await assert.rejects(
    calendarCategoryService.deleteCategory(memberId, catId),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN',
  )

  t.mock.method(calendarRepository, 'findCategoryById', async () => ({ _id: catId } as unknown as Awaited<ReturnType<typeof calendarRepository.findCategoryById>>))
  t.mock.method(calendarRepository, 'setCategoryVisibility', async () => ({ _id: catId, userId: ownerId, name: 'Lịch khoa', color: '#2563EB', isVisible: false } as never))
  const toggled = await calendarCategoryService.toggleCategoryVisibility(ownerId, catId, false)
  assert.equal(toggled.isVisible, false)

  // Task category cannot be deleted.
  t.mock.method(calendarRepository, 'findCategoryDocById', async () =>
    ({ _id: catId, userId: new Types.ObjectId(ownerId), name: TASK_DEFAULT_CATEGORY_NAME, sharedWith: [] }) as unknown as CategoryDoc,
  )
  await assert.rejects(
    calendarCategoryService.deleteCategory(ownerId, catId),
    (err: unknown) => err instanceof AppError && err.code === 'CANNOT_DELETE_TASK_CATEGORY',
  )

  // Helper pure & notification checks.
  assert.equal(toDateKey('2026-12-23T18:00:00.000Z', 'Asia/Ho_Chi_Minh'), '2026-12-24')
  const rawCat: RawCategoryDoc = {
    _id: catId,
    userId: ownerId,
    name: 'Học tập',
    color: '#2563EB',
    sharedWith: [{ email: 'editor@edu.vn', role: 'editor' }],
  }
  assert.equal(getCategoryRole(rawCat, ownerId), 'owner')
  assert.equal(getCategoryRole(rawCat, memberId, 'EDITOR@edu.vn'), 'editor')
  assert.equal(mapCategoryResponse(rawCat, memberId, 'editor@edu.vn').myRole, 'editor')

  const mappedEvent = mapEventResponse({
    _id: new Types.ObjectId(),
    userId: ownerId,
    entryType: 'event',
    title: 'Google Meeting',
    priority: 'medium',
    startDate: new Date('2026-12-23T09:00:00.000Z'),
    endDate: new Date('2026-12-23T10:00:00.000Z'),
    googleSource: { accountEmail: 'a@gmail.com', calendarColor: '#123456', accessRole: 'reader' },
    isGoogleReadOnly: true,
  } as RawEventDoc)
  assert.equal(mappedEvent.isGoogleReadOnly, true)
  assert.equal(mappedEvent.inheritsCalendarColor, true)

  t.mock.method(UserModel, 'findOne', () => ({ lean: async () => ({ _id: new Types.ObjectId(memberId), status: 'active' }) }) as never)
  t.mock.method(notificationService, 'createNotification', async () => null)
  t.mock.method(NotificationModel, 'deleteMany', async () => ({ acknowledged: true, deletedCount: 0 }))
  await assert.doesNotReject(() =>
    notifyNewCategoryMembers([{ email: 'new@edu.vn', role: 'viewer' }], new Set(), 'Lịch chung', 'Owner'),
  )
  await assert.doesNotReject(() =>
    notifyInvitedGuests({
      guests: [{ email: 'guest@edu.vn' }],
      previousGuests: [],
      event: mappedEvent,
      inviterName: 'Owner',
      inviterEmail: 'owner@edu.vn',
      creatorEmail: 'owner@edu.vn',
      sendInviteEmails: false,
    }),
  )
})
