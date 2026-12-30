import assert from 'node:assert/strict'
import test from 'node:test'

import type { CalendarCategoryResponse, CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'
import { isGoogleSystemCalendar } from '@/modules/calendar/services/calendar.helpers.js'
import { expandEventOccurrencesInRange } from '@/modules/dashboard/services/dashboard-recurrence.js'
import {
  createDashboardService,
  type DashboardServiceDependencies,
} from '@/modules/dashboard/services/dashboard.service.js'
import {
  INVALID_DATE_RANGE_MESSAGE,
  parseActivityLogQuery,
  parseDashboardDateRange,
} from '@/modules/dashboard/validation/dashboard.validation.js'
import { AppError } from '@/shared/errors/app-error.js'

const makeCalendarCategory = (
  id: string,
  name: string,
  color: string,
  userId = 'user-1',
): CalendarCategoryResponse => ({
  id,
  userId,
  name,
  color,
  description: '',
  isVisible: true,
  isDefault: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
})

const makeCalendarEvent = (overrides: Partial<CalendarEventResponse> = {}): CalendarEventResponse => ({
  id: 'ev-1',
  userId: 'user-1',
  creatorEmail: 'user@example.com',
  isGoogleReadOnly: false,
  syncOrigin: 'local',
  hasGoogleMappings: false,
  calendarId: null,
  calendar: null,
  entryType: 'event',
  title: 'Sự kiện mẫu',
  description: '',
  priority: 'medium',
  startDate: '2026-12-10T02:00:00.000Z',
  endDate: '2026-12-10T03:00:00.000Z',
  deadline: null,
  isAllDay: false,
  location: '',
  onlineMeetingUrl: '',
  submissionUrl: '',
  inheritsCalendarColor: false,
  color: '#2563EB',
  availability: 'busy',
  visibility: 'default',
  timeZone: 'Asia/Ho_Chi_Minh',
  guests: [],
  isCompleted: false,
  completedAt: null,
  checklist: [],
  reminders: [],
  exceptionDates: [],
  shareToken: null,
  isShareEnabled: false,
  joinRequests: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
})

test('parseDashboardDateRange returns 7-day default window', () => {
  const now = new Date('2026-12-09T08:00:00.000Z')
  const range = parseDashboardDateRange({}, now)
  assert.equal(range.startDate.toISOString(), now.toISOString())
  assert.equal(range.endDate.getTime() - range.startDate.getTime(), 7 * 24 * 60 * 60 * 1000)
})

test('parseDashboardDateRange validates custom dates and throws AppError with proper code and message', () => {
  const valid = parseDashboardDateRange({ startDate: '2026-12-01', endDate: '2026-12-07' })
  assert.equal(valid.startDate.toISOString(), '2026-11-30T17:00:00.000Z')
  assert.equal(valid.endDate.toISOString(), '2026-12-07T16:59:59.999Z')

  assert.throws(
    () => parseDashboardDateRange({ startDate: '2026-12-10', endDate: '2026-12-05' }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === 'INVALID_DATE_RANGE' &&
      err.message === INVALID_DATE_RANGE_MESSAGE,
  )

  assert.throws(
    () => parseDashboardDateRange({ startDate: '2026-02-30', endDate: '2026-03-01' }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === 'INVALID_DATE_RANGE' &&
      err.message === INVALID_DATE_RANGE_MESSAGE,
  )

  assert.throws(
    () => parseDashboardDateRange({ startDate: '2026-12-01' }),
    (err: unknown) =>
      err instanceof AppError &&
      err.code === 'INVALID_DATE_RANGE' &&
      err.message === INVALID_DATE_RANGE_MESSAGE,
  )
})

test('parseDashboardDateRange supports today, 7days, month, quarter, and year filters', () => {
  const now = new Date('2026-12-09T08:00:00.000Z')
  const todayRange = parseDashboardDateRange({ preset: 'today' }, now)
  assert.equal(todayRange.startDate.toISOString(), '2026-12-08T17:00:00.000Z')
  assert.equal(todayRange.endDate.toISOString(), '2026-12-09T16:59:59.999Z')

  const next7Range = parseDashboardDateRange({ preset: '7days' }, now)
  assert.equal(next7Range.startDate.toISOString(), now.toISOString())
  assert.equal(next7Range.endDate.getTime() - next7Range.startDate.getTime(), 7 * 24 * 60 * 60 * 1000)

  assert.throws(
    () => parseDashboardDateRange({ preset: 'unknown' }, now),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === 'INVALID_DATE_RANGE' &&
      err.message === INVALID_DATE_RANGE_MESSAGE,
  )

  const monthRange = parseDashboardDateRange({ preset: 'month' }, now)
  assert.equal(monthRange.startDate.toISOString(), '2026-11-30T17:00:00.000Z')
  assert.equal(monthRange.endDate.toISOString(), '2026-12-31T16:59:59.999Z')

  const quarterRange = parseDashboardDateRange({ preset: 'quarter' }, now)
  assert.equal(quarterRange.startDate.toISOString(), '2026-09-30T17:00:00.000Z')
  assert.equal(quarterRange.endDate.toISOString(), '2026-12-31T16:59:59.999Z')

  const q1Range = parseDashboardDateRange({ quarter: '1', year: '2026' }, now)
  assert.equal(q1Range.startDate.toISOString(), '2025-12-31T17:00:00.000Z')
  assert.equal(q1Range.endDate.toISOString(), '2026-03-31T16:59:59.999Z')

  const q3DefaultYear = parseDashboardDateRange({ quarter: '3' }, now)
  assert.equal(q3DefaultYear.startDate.toISOString(), '2026-06-30T17:00:00.000Z')
  assert.equal(q3DefaultYear.endDate.toISOString(), '2026-09-30T16:59:59.999Z')

  assert.throws(
    () => parseDashboardDateRange({ quarter: '5', year: '2026' }, now),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === 'INVALID_DATE_RANGE' &&
      err.message === INVALID_DATE_RANGE_MESSAGE,
  )

  const range = parseDashboardDateRange({ year: '2025' })
  assert.equal(range.startDate.toISOString(), '2024-12-31T17:00:00.000Z')
  assert.equal(range.endDate.toISOString(), '2025-12-31T16:59:59.999Z')
})

test('expandEventOccurrencesInRange expands weekly recurring events into target window and skips exceptions', () => {
  const recurring = makeCalendarEvent({
    id: 'rec-1',
    startDate: '2026-11-26T02:00:00.000Z',
    endDate: '2026-11-26T03:00:00.000Z',
    recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [], until: null, count: null },
    exceptionDates: ['2026-12-10T02:00:00.000Z'],
  })

  const occurrences = expandEventOccurrencesInRange(
    recurring,
    new Date('2026-12-09T00:00:00.000Z'),
    new Date('2026-12-20T00:00:00.000Z'),
  )

  assert.equal(occurrences.length, 1)
  assert.equal(occurrences[0]?.startDate.toISOString(), '2026-12-17T02:00:00.000Z')
})

test('dashboardService enforces active user and merges events, guest events, recurring events, and holidays', async () => {
  const deps: DashboardServiceDependencies = {
    findUserStatusById: async (userId) =>
      userId === 'user-1' ? { status: 'active' } : { status: 'locked' },
    getCalendarEvents: async () => [
      makeCalendarEvent({
        id: 'ev-guest',
        userId: 'other-user',
        title: 'Họp nhóm khách',
        startDate: '2026-12-12T05:00:00.000Z',
        endDate: '2026-12-12T06:00:00.000Z',
      }),
      makeCalendarEvent({
        id: 'ev-rec',
        title: 'Học thuật toán',
        startDate: '2026-12-03T01:00:00.000Z',
        endDate: '2026-12-03T02:00:00.000Z',
        recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [], until: null, count: null },
      }),
    ],
    getHolidays: async (from, to) => {
      assert.match(from, /^\d{4}-\d{2}-\d{2}$/)
      assert.match(to, /^\d{4}-\d{2}-\d{2}$/)
      return [{ id: 'h-1', name: 'Ngày lễ mẫu', solarDate: '2026-12-11' }]
    },
    findOverdueTasks: async () => [],
    countOverdueTasks: async () => 3,
    findRecentNotes: async () => [
      { _id: 'n-1', title: 'Ghi chú A', updatedAt: new Date('2026-12-09T04:00:00.000Z') },
    ],
    findUnreadMessagesSummary: async () => ({ totalUnread: 4, conversations: [] }),
    getConnectionsData: async () => ({
      friendsCount: 5,
      groupsCount: 2,
      incomingRequestsCount: 1,
      outgoingRequestsCount: 1,
      incomingRequests: [],
      outgoingRequests: [],
    }),
  }

  const service = createDashboardService(deps)

  await assert.rejects(
    () => service.getRecentNotes('locked-user'),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'ACCOUNT_INACTIVE',
  )

  const upcoming = await service.getUpcomingEvents('user-1', {
    startDate: new Date('2026-12-09T00:00:00.000Z'),
    endDate: new Date('2026-12-16T00:00:00.000Z'),
  })

  assert.equal(upcoming.length, 3)
  assert.equal(upcoming[0]?.id, 'ev-rec::2026-12-10T01:00:00.000Z')
  assert.equal(upcoming[1]?.entryType, 'holiday')
  assert.equal(upcoming[2]?.isGuest, true)

  const notes = await service.getRecentNotes('user-1')
  assert.equal(notes.length, 1)
  assert.equal(notes[0]?.title, 'Ghi chú A')
})

test('dashboard counts leave out holidays and Google system calendars', async () => {
  const googleEvent = (id: string, isSystemCalendar: boolean) =>
    makeCalendarEvent({
      id,
      isAllDay: true,
      googleSource: { accountEmail: 'user@example.com', calendarColor: '#123456', isSystemCalendar },
    })
  const service = createDashboardService({
    findUserStatusById: async () => ({ status: 'active' }),
    getCalendarEvents: async () => [
      makeCalendarEvent({ id: 'own' }),
      googleEvent('google-own', false),
      googleEvent('google-holiday', true),
    ],
    getHolidays: async () => [{ id: 'h-1', name: 'Tết Dương lịch', solarDate: '2026-12-11' }],
    findOverdueTasks: async () => [],
    countOverdueTasks: async () => 0,
    findRecentNotes: async () => [],
    findUnreadMessagesSummary: async () => ({ totalUnread: 0, conversations: [] }),
    findAnalyticsSources: async () => ({
      totalNotes: 0,
      linkedNotesCount: 0,
      noteUpdatedDates: [],
      completedEventDates: [],
      directMessages: [],
      groupMessages: [],
    }),
    getConnectionsData: async () => ({
      friendsCount: 0,
      groupsCount: 0,
      incomingRequestsCount: 0,
      outgoingRequestsCount: 0,
      incomingRequests: [],
      outgoingRequests: [],
    }),
  })
  const range = {
    startDate: new Date('2026-12-09T00:00:00.000Z'),
    endDate: new Date('2026-12-16T00:00:00.000Z'),
  }

  const stats = await service.getStats('user-1', range)
  assert.equal(stats.upcomingEvents.value, 2)
  assert.equal(stats.deadlines.value, 2)
  assert.equal((await service.getAnalytics('user-1', range)).totalEvents, 2)

  const listed = await service.getUpcomingEvents('user-1', range)
  assert.deepEqual(listed.map((item) => item.eventId ?? item.entryType).sort(), ['google-own', 'holiday', 'own'])
})

test('Google system calendars are recognised by their calendar id', () => {
  for (const id of [
    'vi.vietnamese#holiday@group.v.calendar.google.com',
    'addressbook#contacts@group.v.calendar.google.com',
    'ht3jlfaac5lfd6263ulfh4tql8@group.calendar.google.com',
  ]) assert.equal(isGoogleSystemCalendar(id), true, id)
  for (const id of ['minh@gmail.com', 'lophoc123@group.calendar.google.com', '', undefined]) {
    assert.equal(isGoogleSystemCalendar(id), false, String(id))
  }
})

test('dashboardService.getStats isolates single metric failures and throws when all fail', async () => {
  const partialFailDeps: DashboardServiceDependencies = {
    findUserStatusById: async () => ({ status: 'active' }),
    getCalendarEvents: async () => [makeCalendarEvent()],
    getHolidays: async () => [],
    findOverdueTasks: async () => [],
    countOverdueTasks: async () => {
      throw new Error('DB timeout')
    },
    findRecentNotes: async () => [],
    findUnreadMessagesSummary: async () => ({ totalUnread: 2, conversations: [] }),
    getConnectionsData: async () => ({
      friendsCount: 7,
      groupsCount: 2,
      incomingRequestsCount: 1,
      outgoingRequestsCount: 0,
      incomingRequests: [],
      outgoingRequests: [],
    }),
  }

  const partialService = createDashboardService(partialFailDeps)
  const stats = await partialService.getStats('user-1', {
    startDate: new Date('2026-12-09T00:00:00.000Z'),
    endDate: new Date('2026-12-16T00:00:00.000Z'),
  })

  assert.equal(stats.upcomingEvents.value, 1)
  assert.equal(stats.upcomingEvents.error, null)
  assert.equal(stats.overdueTasks.value, null)
  assert.ok(stats.overdueTasks.error)
  assert.equal(stats.connections.value, 7)

  const allFailDeps: DashboardServiceDependencies = {
    findUserStatusById: async () => ({ status: 'active' }),
    getCalendarEvents: async () => {
      throw new Error('fail')
    },
    getHolidays: async () => {
      throw new Error('fail')
    },
    findOverdueTasks: async () => {
      throw new Error('fail')
    },
    countOverdueTasks: async () => {
      throw new Error('fail')
    },
    findRecentNotes: async () => {
      throw new Error('fail')
    },
    findUnreadMessagesSummary: async () => {
      throw new Error('fail')
    },
    getConnectionsData: async () => {
      throw new Error('fail')
    },
  }

  const allFailService = createDashboardService(allFailDeps)
  await assert.rejects(
    () =>
      allFailService.getStats('user-1', {
        startDate: new Date('2026-12-09T00:00:00.000Z'),
        endDate: new Date('2026-12-16T00:00:00.000Z'),
      }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 500 &&
      err.code === 'DASHBOARD_STATS_FAILED' &&
      err.message === 'Không thể tải thống kê',
  )
})

test('dashboardService.getAnalytics computes daily activity, category breakdown, notes link ratio, and 28-day heatmap', async () => {
  const now = new Date('2026-12-09T08:00:00.000Z')
  const analyticsDeps: DashboardServiceDependencies = {
    findUserStatusById: async () => ({ status: 'active' }),
    getCalendarEvents: async () => [
      makeCalendarEvent({
        id: 'ev-a',
        startDate: '2026-12-09T02:00:00.000Z',
        endDate: '2026-12-09T04:00:00.000Z',
        isCompleted: true,
        calendar: makeCalendarCategory('cat-study', 'Học tập', '#1F108E'),
      }),
      makeCalendarEvent({
        id: 'ev-b',
        entryType: 'task',
        startDate: '2026-12-10T01:00:00.000Z',
        endDate: '2026-12-10T02:00:00.000Z',
        isCompleted: false,
      }),
    ],
    getHolidays: async () => [],
    findOverdueTasks: async () => [],
    countOverdueTasks: async () => 0,
    findRecentNotes: async () => [],
    findUnreadMessagesSummary: async () => ({ totalUnread: 0, conversations: [] }),
    findAnalyticsSources: async () => ({
      totalNotes: 5,
      linkedNotesCount: 3,
      noteUpdatedDates: [new Date('2026-12-09T05:00:00.000Z')],
      completedEventDates: [new Date('2026-12-09T04:00:00.000Z')],
      directMessages: [
        { conversationId: 'd-1', name: 'An', createdAt: new Date('2026-12-09T03:00:00.000Z') },
      ],
      groupMessages: [
        { groupId: 'g-1', name: 'Nhóm Đồ án', createdAt: new Date('2026-12-09T04:00:00.000Z') },
        { groupId: 'g-1', name: 'Nhóm Đồ án', createdAt: new Date('2026-12-09T04:30:00.000Z') },
      ],
    }),
  }

  const service = createDashboardService(analyticsDeps)
  const analytics = await service.getAnalytics(
    'user-1',
    {
      startDate: new Date('2026-12-08T00:00:00.000Z'),
      endDate: new Date('2026-12-15T00:00:00.000Z'),
    },
    now,
  )

  assert.equal(analytics.totalEvents, 2)
  assert.equal(analytics.totalHours, 3)
  assert.equal(analytics.completionRate.completed, 1)
  assert.equal(analytics.completionRate.percent, 50)
  assert.equal(analytics.notesSummary.linkedNotesCount, 3)
  assert.equal(analytics.notesSummary.unlinkedNotesCount, 2)
  assert.equal(analytics.messagingSummary.totalMessages, 3)
  assert.equal(analytics.messagingSummary.topChannels[0]?.name, 'Nhóm Đồ án')
  assert.equal(analytics.heatmap.length, 28)
  assert.equal(analytics.heatmap[27]?.count, 2)
})

test('dashboardService.getAnalytics groups shared and Google calendars distinctly without duplicates', async () => {
  const deps: DashboardServiceDependencies = {
    findUserStatusById: async () => ({ status: 'active' }),
    getCalendarEvents: async () => [
      makeCalendarEvent({
        id: 'ev-own-1',
        userId: 'user-1',
        startDate: '2026-12-09T02:00:00.000Z',
        endDate: '2026-12-09T04:00:00.000Z',
        calendar: makeCalendarCategory('cat-1', 'Lịch của tôi', '#F59E0B'),
      }),
      makeCalendarEvent({
        id: 'ev-own-dup',
        userId: 'user-1',
        startDate: '2026-12-10T02:00:00.000Z',
        endDate: '2026-12-10T03:00:00.000Z',
        calendar: makeCalendarCategory('cat-dup', 'Lịch của tôi', '#F59E0B'),
      }),
      makeCalendarEvent({
        id: 'ev-guest',
        userId: 'user-2',
        creator: { id: 'user-2', fullName: 'Pham Thi Tuyet Minh', email: 'minh@example.com' },
        startDate: '2026-12-09T05:00:00.000Z',
        endDate: '2026-12-09T07:00:00.000Z',
        calendar: makeCalendarCategory('cat-2', 'Lịch của tôi', '#F59E0B', 'user-2'),
      }),
      makeCalendarEvent({
        id: 'ev-google',
        userId: 'user-1',
        startDate: '2026-12-11T02:00:00.000Z',
        endDate: '2026-12-11T04:00:00.000Z',
        calendar: null,
        googleSource: {
          accountEmail: 'minh@gmail.com',
          calendarName: 'Tuyết Minh',
          calendarColor: '#F59E0B',
        },
      }),
      makeCalendarEvent({
        id: 'ev-task',
        userId: 'user-1',
        entryType: 'task',
        startDate: '2026-12-12T02:00:00.000Z',
        endDate: '2026-12-12T04:00:00.000Z',
        calendar: null,
      }),
    ],
    getHolidays: async () => [],
    findOverdueTasks: async () => [],
    countOverdueTasks: async () => 0,
    findRecentNotes: async () => [],
    findUnreadMessagesSummary: async () => ({ totalUnread: 0, conversations: [] }),
    findAnalyticsSources: async () => ({
      totalNotes: 0,
      linkedNotesCount: 0,
      noteUpdatedDates: [],
      completedEventDates: [],
      directMessages: [],
      groupMessages: [],
    }),
  }

  const service = createDashboardService(deps)
  const analytics = await service.getAnalytics('user-1', {
    startDate: new Date('2026-12-08T00:00:00.000Z'),
    endDate: new Date('2026-12-15T00:00:00.000Z'),
  })

  assert.equal(analytics.categoryBreakdown.length, 4)
  assert.ok(analytics.categoryBreakdown.some((c) => c.name === 'Lịch của tôi' && c.hours === 3))
  assert.ok(analytics.categoryBreakdown.some((c) => c.name === 'Lịch chia sẻ' && c.hours === 2))
  assert.ok(analytics.categoryBreakdown.some((c) => c.name === 'Tuyết Minh' && c.hours === 2))
  assert.ok(analytics.categoryBreakdown.some((c) => c.id === 'tasks' && c.name === 'Nhiệm vụ' && c.hours === 2))
  const colors = analytics.categoryBreakdown.map((c) => c.color.toLowerCase())
  assert.equal(new Set(colors).size, 4)
})

test('dashboardService.getActivityLog supports month and year modes', async () => {
  const service = createDashboardService({
    findUserStatusById: async () => ({ status: 'active' }),
    getCalendarEvents: async () => [],
    getHolidays: async () => [],
    findOverdueTasks: async () => [],
    countOverdueTasks: async () => 0,
    findRecentNotes: async () => [],
    findUnreadMessagesSummary: async () => ({ totalUnread: 0, conversations: [] }),
    findActivitySourcesInRange: async () => ({
      completedTaskDates: [new Date('2026-12-09T03:00:00.000Z')],
      noteUpdatedDates: [
        new Date('2026-12-09T04:00:00.000Z'),
        new Date('2026-12-09T05:00:00.000Z'),
      ],
    }),
  })

  const decLog = await service.getActivityLog('user-1', { year: 2026, month: 12 })
  assert.equal(decLog.mode, 'month')
  assert.equal(decLog.days.length, 31)
  assert.equal(decLog.days[8]?.date, '2026-12-09')
  assert.equal(decLog.days[8]?.completedTasks, 1)
  assert.equal(decLog.days[8]?.editedNotes, 2)
  assert.equal(decLog.days[8]?.count, 3)

  const yearLog = await service.getActivityLog('user-1', { year: 2026 })
  assert.equal(yearLog.mode, 'year')
  assert.equal(yearLog.months.length, 12)
  assert.equal(yearLog.months[11]?.count, 3)

  assert.deepEqual(
    parseActivityLogQuery({ year: '2026', month: '12' }),
    { year: 2026, month: 12 },
  )
  assert.throws(
    () => parseActivityLogQuery({ year: 'abc' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'INVALID_DATE_RANGE',
  )
  assert.throws(
    () => parseActivityLogQuery({ year: '2026', month: '13' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'INVALID_DATE_RANGE',
  )
})
