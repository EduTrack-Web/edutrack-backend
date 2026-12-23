import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import type { CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'
import { vietnameseHolidaysService } from '@/modules/calendar/services/vietnamese-holidays.service.js'
import { chatGroupsService } from '@/modules/chat/services/chat-groups.service.js'
import { chatService } from '@/modules/chat/services/chat.service.js'
import { dashboardRepository } from '@/modules/dashboard/repositories/dashboard.repository.js'
import { expandEventOccurrencesInRange } from '@/modules/dashboard/services/dashboard-recurrence.js'
import type { DashboardDateRange } from '@/modules/dashboard/validation/dashboard.validation.js'
import { AppError } from '@/shared/errors/app-error.js'

export interface DashboardEventItem {
  id: string
  eventId?: string
  title: string
  startAt: string
  endAt: string
  allDay: boolean
  entryType: 'event' | 'task' | 'holiday'
  location?: string
  isCompleted?: boolean
  isGuest?: boolean
}

export interface DashboardNoteItem {
  id: string
  title: string
  updatedAt: string
}

export interface DashboardUnreadConversation {
  id: string
  type: 'direct' | 'group'
  name: string
  unreadCount: number
  lastMessage: string
  lastMessageAt: string
}

export interface DashboardUnreadMessagesResult {
  totalUnread: number
  conversations: DashboardUnreadConversation[]
}

export interface DashboardStatMetric {
  value: number | null
  error: string | null
}

export interface DashboardConnectionRequestItem {
  id: string
  direction: 'incoming' | 'outgoing'
  fullName: string
  username: string
  avatarUrl?: string
  createdAt: string
}

export interface DashboardConnectionsSummaryResult {
  friendsCount: number
  groupsCount: number
  incomingRequestsCount: number
  outgoingRequestsCount: number
  incomingRequests: DashboardConnectionRequestItem[]
  outgoingRequests: DashboardConnectionRequestItem[]
}

export interface DashboardStatsResult {
  upcomingEvents: DashboardStatMetric
  deadlines: DashboardStatMetric
  overdueTasks: DashboardStatMetric
  recentNotes: DashboardStatMetric
  connections: DashboardStatMetric
}

export type DashboardWeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface DashboardDailyActivityItem {
  dayKey: DashboardWeekdayKey
  eventHours: number
  taskHours: number
  groupMessages: number
  directMessages: number
}

export interface DashboardCategoryBreakdownItem {
  id: string
  name: string | null
  isOther?: boolean
  color: string
  hours: number
  percent: number
}

export interface DashboardChannelActivityItem {
  id: string
  type: 'direct' | 'group'
  name: string
  messageCount: number
}

export interface DashboardHeatmapCell {
  date: string
  dayNumber: number
  completedTasks: number
  editedNotes: number
  count: number
  level: 0 | 1 | 2 | 3
}

export interface DashboardActivityLogCell {
  date: string
  dayNumber: number
  completedTasks: number
  editedNotes: number
  count: number
  level: 0 | 1 | 2 | 3
}

export interface DashboardActivityMonthSummary {
  month: number
  completedTasks: number
  editedNotes: number
  count: number
  level: 0 | 1 | 2 | 3
}

export interface DashboardActivityLogResult {
  mode: 'month' | 'year'
  year: number
  month: number | null
  leadingEmptyDays: number
  days: DashboardActivityLogCell[]
  months: DashboardActivityMonthSummary[]
}

export interface DashboardAnalyticsResult {
  totalEvents: number
  totalHours: number
  completionRate: {
    completed: number
    total: number
    percent: number
  }
  dailyActivity: DashboardDailyActivityItem[]
  categoryBreakdown: DashboardCategoryBreakdownItem[]
  notesSummary: {
    totalNotes: number
    linkedNotesCount: number
    unlinkedNotesCount: number
  }
  messagingSummary: {
    totalMessages: number
    groupMessages: number
    directMessages: number
    topChannels: DashboardChannelActivityItem[]
  }
  heatmap: DashboardHeatmapCell[]
}

export interface DashboardServiceDependencies {
  findUserStatusById: (userId: string) => PromiseLike<{ status?: string } | null>
  getCalendarEvents: (userId: string) => Promise<CalendarEventResponse[]>
  getHolidays: (
    from: string,
    to: string,
  ) => Promise<Array<{ id: string; name: string; solarDate: string }>>
  findOverdueTasks: (
    userId: string,
    now: Date,
    limit?: number,
  ) => PromiseLike<
    Array<{
      _id: unknown
      title: string
      startDate: Date
      endDate: Date
      isAllDay?: boolean
      location?: string
      isCompleted?: boolean
    }>
  >
  countOverdueTasks: (userId: string, now: Date) => PromiseLike<number>
  findRecentNotes: (
    userId: string,
    limit?: number,
  ) => PromiseLike<Array<{ _id: unknown; title?: string; updatedAt: Date | string }>>
  findUnreadMessagesSummary: (userId: string) => Promise<DashboardUnreadMessagesResult>
  getConnectionsData?: (userId: string) => Promise<DashboardConnectionsSummaryResult>
  findAnalyticsSources?: (
    userId: string,
    rangeStart: Date,
    rangeEnd: Date,
    heatmapStart: Date,
    heatmapEnd: Date,
  ) => Promise<{
    totalNotes: number
    linkedNotesCount: number
    noteUpdatedDates: Date[]
    completedEventDates: Date[]
    directMessages: Array<{ conversationId: string; name: string; createdAt: Date }>
    groupMessages: Array<{ groupId: string; name: string; createdAt: Date }>
  }>
  findActivitySourcesInRange?: (
    userId: string,
    startDate: Date,
    endDate: Date,
  ) => Promise<{
    completedTaskDates: Date[]
    noteUpdatedDates: Date[]
  }>
}

const toVietnamDateKey = (date: Date): string => {
  // Shift UTC timestamp by +7 hours to format YYYY-MM-DD in Asia/Ho_Chi_Minh
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000)
  return shifted.toISOString().slice(0, 10)
}

const fetchHolidaysInRange = async (
  getHolidays: DashboardServiceDependencies['getHolidays'],
  startDate: Date,
  endDate: Date,
): Promise<Array<{ id: string; name: string; solarDate: string }>> => {
  const MAX_CHUNK_MS = 360 * 24 * 60 * 60 * 1000
  const collected: Array<{ id: string; name: string; solarDate: string }> = []
  let cursor = startDate.getTime()
  const endMs = endDate.getTime()

  while (cursor <= endMs) {
    const chunkEndMs = Math.min(endMs, cursor + MAX_CHUNK_MS)
    const fromKey = toVietnamDateKey(new Date(cursor))
    const toKey = toVietnamDateKey(new Date(chunkEndMs))
    const items = await getHolidays(fromKey, toKey)
    collected.push(...items)
    if (chunkEndMs >= endMs) break
    cursor = chunkEndMs + 24 * 60 * 60 * 1000
  }

  return collected
}

const defaultDeps: DashboardServiceDependencies = {
  findUserStatusById: dashboardRepository.findUserStatusById,
  // ponytail: reusing calendarService.getEvents preserves all category/guest/privacy rules;
  // upgrade path is adding recurrence-aware overlap query directly in calendarRepository.findEvents.
  getCalendarEvents: (userId: string) => calendarService.getEvents(userId, {}),
  getHolidays: (from: string, to: string) => vietnameseHolidaysService.getHolidays(from, to),
  findOverdueTasks: dashboardRepository.findOverdueTasks,
  countOverdueTasks: dashboardRepository.countOverdueTasks,
  findRecentNotes: dashboardRepository.findRecentNotes,
  findUnreadMessagesSummary: dashboardRepository.findUnreadMessagesSummary,
  getConnectionsData: async (userId: string): Promise<DashboardConnectionsSummaryResult> => {
    const [friends, requests, groups] = await Promise.all([
      chatService.getFriends(userId),
      chatService.getFriendRequests(userId),
      chatGroupsService.getGroups(userId),
    ])
    const mappedRequests: DashboardConnectionRequestItem[] = requests.map((req) => ({
      id: req.id,
      direction: req.direction,
      fullName: req.user.fullName,
      username: req.user.username,
      avatarUrl: req.user.avatarUrl ?? undefined,
      createdAt: req.createdAt,
    }))
    const incomingRequests = mappedRequests.filter((r) => r.direction === 'incoming')
    const outgoingRequests = mappedRequests.filter((r) => r.direction === 'outgoing')
    return {
      friendsCount: friends.length,
      groupsCount: groups.length,
      incomingRequestsCount: incomingRequests.length,
      outgoingRequestsCount: outgoingRequests.length,
      incomingRequests: incomingRequests.slice(0, 5),
      outgoingRequests: outgoingRequests.slice(0, 5),
    }
  },
  findAnalyticsSources: dashboardRepository.findAnalyticsSources,
  findActivitySourcesInRange: dashboardRepository.findActivitySourcesInRange,
}

const CHART_PALETTE = ['#052659', '#D97706', '#548383', '#0D9488', '#7DA0CA', '#6366F1']

const resolveCategoryInfo = (
  ev: CalendarEventResponse,
  userId: string,
): { id: string; name: string | null; color: string } => {
  if (ev.googleSource) {
    let rawName = ev.googleSource.calendarName?.trim() || ''
    if (!rawName || rawName.includes('@')) {
      rawName =
        ev.googleSource.organizer?.displayName?.trim() ||
        ev.googleSource.creator?.displayName?.trim() ||
        rawName ||
        'Google'
    }
    const formattedName = /^(lịch|calendar)\b/i.test(rawName) ? rawName : `Lịch ${rawName}`
    return {
      id: `google:${formattedName.toLowerCase()}`,
      name: formattedName,
      color: ev.googleSource.calendarColor || ev.googleSource.eventColor || ev.color || '#052659',
    }
  }

  if (ev.userId !== userId) {
    return {
      id: 'shared',
      name: 'Lịch chia sẻ',
      color: ev.calendar?.color || ev.color || '#0D9488',
    }
  }

  const ownName = ev.calendar?.name?.trim()
  if (ownName) {
    return {
      id: `own:${ownName.toLowerCase()}`,
      name: ownName,
      color: ev.calendar?.color || ev.color || '#052659',
    }
  }

  if (ev.entryType === 'task') {
    return {
      id: 'tasks',
      name: 'Nhiệm vụ',
      color: ev.color || '#D97706',
    }
  }

  return {
    id: 'personal',
    name: null,
    color: ev.color || '#052659',
  }
}

const getActivityLevel = (count: number): 0 | 1 | 2 | 3 =>
  count === 0 ? 0 : count <= 2 ? 1 : count <= 4 ? 2 : 3

const WEEKDAY_ORDER: Array<{ dow: number; key: DashboardWeekdayKey }> = [
  { dow: 1, key: 'mon' },
  { dow: 2, key: 'tue' },
  { dow: 3, key: 'wed' },
  { dow: 4, key: 'thu' },
  { dow: 5, key: 'fri' },
  { dow: 6, key: 'sat' },
  { dow: 0, key: 'sun' },
]

const getVietnamWeekday = (date: Date): number => {
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000)
  return shifted.getUTCDay()
}

const roundOneDecimal = (val: number): number => Math.round(val * 10) / 10

const toSettledMetric = (
  result: PromiseSettledResult<number>,
  fallbackError: string,
): DashboardStatMetric => {
  if (result.status === 'fulfilled') {
    return { value: result.value, error: null }
  }
  return { value: null, error: fallbackError }
}

/**
 * Dữ liệu dùng chung trong một lần gọi `getStats`: tải danh sách sự kiện một lần và chỉ kiểm tra tài khoản một lần
 * (trước đây mỗi chỉ số tự tải lại, 30 truy vấn/yêu cầu khi đo NFR-07).
 */
interface SharedLoad {
  events?: Promise<CalendarEventResponse[]>
  userChecked?: boolean
}

export const createDashboardService = (deps: DashboardServiceDependencies = defaultDeps) => {
  const requireActiveUser = async (userId: string): Promise<void> => {
    const user = await deps.findUserStatusById(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_INACTIVE', 'Tài khoản không ở trạng thái hoạt động.')
    }
  }

  return {
    async getUpcomingEvents(
      userId: string,
      range: DashboardDateRange,
      shared: SharedLoad = {},
    ): Promise<DashboardEventItem[]> {
      if (!shared.userChecked) await requireActiveUser(userId)
      const [events, holidays] = await Promise.all([
        shared.events ?? deps.getCalendarEvents(userId),
        fetchHolidaysInRange(deps.getHolidays, range.startDate, range.endDate),
      ])

      const mappedEvents: DashboardEventItem[] = []
      for (const ev of events) {
        const occurrences = expandEventOccurrencesInRange(ev, range.startDate, range.endDate)
        for (const occ of occurrences) {
          mappedEvents.push({
            id: occ.occurrenceId,
            eventId: ev.id,
            title: ev.title,
            startAt: occ.startDate.toISOString(),
            endAt: occ.endDate.toISOString(),
            allDay: Boolean(ev.isAllDay),
            entryType: ev.entryType === 'task' ? 'task' : 'event',
            location: ev.location || undefined,
            isCompleted: ev.isCompleted,
            isGuest: ev.userId !== userId,
          })
        }
      }

      const holidayItems: DashboardEventItem[] = holidays.map((holiday) => ({
        id: `holiday-${holiday.id}`,
        title: holiday.name,
        startAt: `${holiday.solarDate}T00:00:00.000+07:00`,
        endAt: `${holiday.solarDate}T23:59:59.999+07:00`,
        allDay: true,
        entryType: 'holiday',
      }))

      return [...mappedEvents, ...holidayItems].sort(
        (a, b) => Date.parse(a.startAt) - Date.parse(b.startAt),
      )
    },

    async getDeadlines(userId: string, range: DashboardDateRange, shared: SharedLoad = {}): Promise<DashboardEventItem[]> {
      if (!shared.userChecked) await requireActiveUser(userId)
      const events = await (shared.events ?? deps.getCalendarEvents(userId))

      const deadlineItems: DashboardEventItem[] = []
      for (const ev of events) {
        if (ev.isCompleted) continue
        const occurrences = expandEventOccurrencesInRange(ev, range.startDate, range.endDate)
        for (const occ of occurrences) {
          deadlineItems.push({
            id: occ.occurrenceId,
            eventId: ev.id,
            title: ev.title,
            startAt: occ.startDate.toISOString(),
            endAt: occ.endDate.toISOString(),
            allDay: Boolean(ev.isAllDay),
            entryType: ev.entryType === 'task' ? 'task' : 'event',
            location: ev.location || undefined,
            isCompleted: false,
            isGuest: ev.userId !== userId,
          })
        }
      }

      return deadlineItems.sort((a, b) => Date.parse(a.endAt) - Date.parse(b.endAt))
    },

    async getOverdueTasks(userId: string, now = new Date()): Promise<DashboardEventItem[]> {
      await requireActiveUser(userId)
      const overdueDocs = await deps.findOverdueTasks(userId, now, 20)
      return overdueDocs.map((doc) => ({
        id: String(doc._id),
        eventId: String(doc._id),
        title: doc.title,
        startAt: doc.startDate.toISOString(),
        endAt: doc.endDate.toISOString(),
        allDay: Boolean(doc.isAllDay),
        entryType: 'task',
        location: doc.location || undefined,
        isCompleted: Boolean(doc.isCompleted),
      }))
    },

    async getRecentNotes(userId: string, shared: SharedLoad = {}): Promise<DashboardNoteItem[]> {
      if (!shared.userChecked) await requireActiveUser(userId)
      const notes = await deps.findRecentNotes(userId, 5)
      return notes.map((note) => ({
        id: String(note._id),
        title: note.title || 'Ghi chú không tiêu đề',
        updatedAt:
          note.updatedAt instanceof Date
            ? note.updatedAt.toISOString()
            : String(note.updatedAt),
      }))
    },

    async getUnreadMessages(userId: string): Promise<DashboardUnreadMessagesResult> {
      await requireActiveUser(userId)
      return deps.findUnreadMessagesSummary(userId)
    },

    async getConnectionsSummary(userId: string, shared: SharedLoad = {}): Promise<DashboardConnectionsSummaryResult> {
      if (!shared.userChecked) await requireActiveUser(userId)
      const loader = deps.getConnectionsData ?? defaultDeps.getConnectionsData
      if (!loader) {
        return {
          friendsCount: 0,
          groupsCount: 0,
          incomingRequestsCount: 0,
          outgoingRequestsCount: 0,
          incomingRequests: [],
          outgoingRequests: [],
        }
      }
      return loader(userId)
    },

    async getStats(
      userId: string,
      range: DashboardDateRange,
      now = new Date(),
    ): Promise<DashboardStatsResult> {
      await requireActiveUser(userId)
      const events = deps.getCalendarEvents(userId)
      events.catch(() => undefined) // lỗi được báo qua từng chỉ số bên dưới
      const shared: SharedLoad = { events, userChecked: true }
      const results = await Promise.allSettled([
        this.getUpcomingEvents(userId, range, shared).then((items) => items.length),
        this.getDeadlines(userId, range, shared).then((items) => items.length),
        Promise.resolve(deps.countOverdueTasks(userId, now)),
        this.getRecentNotes(userId, shared).then((items) => items.length),
        this.getConnectionsSummary(userId, shared).then((res) => res.friendsCount),
      ])

      if (results.every((r) => r.status === 'rejected')) {
        throw new AppError(500, 'DASHBOARD_STATS_FAILED', 'Không thể tải thống kê')
      }

      return {
        upcomingEvents: toSettledMetric(results[0], 'Không thể tải số sự kiện sắp tới'),
        deadlines: toSettledMetric(results[1], 'Không thể tải số thời hạn hoàn thành'),
        overdueTasks: toSettledMetric(results[2], 'Không thể tải số nhiệm vụ quá hạn'),
        recentNotes: toSettledMetric(results[3], 'Không thể tải số ghi chú gần đây'),
        connections: toSettledMetric(results[4], 'Không thể tải số kết nối'),
      }
    },

    async getAnalytics(
      userId: string,
      range: DashboardDateRange,
      now = new Date(),
    ): Promise<DashboardAnalyticsResult> {
      await requireActiveUser(userId)

      const heatmapEnd = new Date(now)
      const heatmapStart = new Date(now.getTime() - 27 * 24 * 60 * 60 * 1000)
      const fetchSources = deps.findAnalyticsSources ?? dashboardRepository.findAnalyticsSources

      const [events, sources] = await Promise.all([
        deps.getCalendarEvents(userId),
        fetchSources(userId, range.startDate, range.endDate, heatmapStart, heatmapEnd),
      ])

      const weekdayBuckets = new Map<number, DashboardDailyActivityItem>(
        WEEKDAY_ORDER.map(({ dow, key }) => [
          dow,
          { dayKey: key, eventHours: 0, taskHours: 0, groupMessages: 0, directMessages: 0 },
        ]),
      )

      const categoryTotals = new Map<
        string,
        { id: string; name: string | null; color: string; hours: number }
      >()

      let totalEvents = 0
      let totalHours = 0
      let completedCount = 0

      for (const ev of events) {
        const occurrences = expandEventOccurrencesInRange(ev, range.startDate, range.endDate)
        for (const occ of occurrences) {
          totalEvents += 1
          if (ev.isCompleted) completedCount += 1

          const rawHours = Math.max(
            0.5,
            (occ.endDate.getTime() - occ.startDate.getTime()) / (60 * 60 * 1000),
          )
          const durationHours = ev.isAllDay ? Math.min(rawHours, 8) : Math.min(rawHours, 24)
          totalHours += durationHours

          const bucket = weekdayBuckets.get(getVietnamWeekday(occ.startDate))
          if (bucket) {
            if (ev.entryType === 'task') {
              bucket.taskHours += durationHours
            } else {
              bucket.eventHours += durationHours
            }
          }

          const resolvedCat = resolveCategoryInfo(ev, userId)
          const existingCat = categoryTotals.get(resolvedCat.id)
          if (existingCat) {
            existingCat.hours += durationHours
          } else {
            categoryTotals.set(resolvedCat.id, {
              id: resolvedCat.id,
              name: resolvedCat.name,
              color: resolvedCat.color,
              hours: durationHours,
            })
          }
        }
      }

      const channelCounts = new Map<string, DashboardChannelActivityItem>()
      for (const msg of sources.groupMessages) {
        const bucket = weekdayBuckets.get(getVietnamWeekday(msg.createdAt))
        if (bucket) bucket.groupMessages += 1
        const key = `group:${msg.groupId}`
        const current = channelCounts.get(key)
        if (current) {
          current.messageCount += 1
        } else {
          channelCounts.set(key, {
            id: msg.groupId,
            type: 'group',
            name: msg.name,
            messageCount: 1,
          })
        }
      }

      for (const msg of sources.directMessages) {
        const bucket = weekdayBuckets.get(getVietnamWeekday(msg.createdAt))
        if (bucket) bucket.directMessages += 1
        const key = `direct:${msg.conversationId}`
        const current = channelCounts.get(key)
        if (current) {
          current.messageCount += 1
        } else {
          channelCounts.set(key, {
            id: msg.conversationId,
            type: 'direct',
            name: msg.name,
            messageCount: 1,
          })
        }
      }

      const dailyActivity = WEEKDAY_ORDER.map(({ dow, key }) => {
        const row = weekdayBuckets.get(dow) ?? {
          dayKey: key,
          eventHours: 0,
          taskHours: 0,
          groupMessages: 0,
          directMessages: 0,
        }
        return {
          ...row,
          eventHours: roundOneDecimal(row.eventHours),
          taskHours: roundOneDecimal(row.taskHours),
        }
      })

      const sortedCategories = Array.from(categoryTotals.values()).sort(
        (a, b) => b.hours - a.hours,
      )
      const topCategories = sortedCategories.slice(0, 4)
      const remainingHours = sortedCategories
        .slice(4)
        .reduce((sum, cat) => sum + cat.hours, 0)
      if (remainingHours > 0) {
        topCategories.push({
          id: 'other',
          name: null,
          color: '#7DA0CA',
          hours: remainingHours,
        })
      }

      const usedColors = new Set<string>()
      const safeTotalHours = totalHours > 0 ? totalHours : 1
      const categoryBreakdown: DashboardCategoryBreakdownItem[] = topCategories.map((cat) => {
        let color = cat.color
        if (usedColors.has(color.toLowerCase())) {
          color =
            CHART_PALETTE.find((candidate) => !usedColors.has(candidate.toLowerCase())) ?? color
        }
        usedColors.add(color.toLowerCase())
        return {
          id: cat.id,
          name: cat.name,
          isOther: cat.id === 'other',
          color,
          hours: roundOneDecimal(cat.hours),
          percent: Math.round((cat.hours / safeTotalHours) * 100),
        }
      })

      const topChannels = Array.from(channelCounts.values())
        .sort((a, b) => b.messageCount - a.messageCount)
        .slice(0, 3)

      const heatmapCounts = new Map<string, { tasks: number; notes: number }>()
      for (const d of sources.completedEventDates) {
        const key = toVietnamDateKey(d)
        const cur = heatmapCounts.get(key) ?? { tasks: 0, notes: 0 }
        cur.tasks += 1
        heatmapCounts.set(key, cur)
      }
      for (const d of sources.noteUpdatedDates) {
        const key = toVietnamDateKey(d)
        const cur = heatmapCounts.get(key) ?? { tasks: 0, notes: 0 }
        cur.notes += 1
        heatmapCounts.set(key, cur)
      }

      const heatmap: DashboardHeatmapCell[] = []
      for (let offset = 27; offset >= 0; offset -= 1) {
        const dayDate = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000)
        const key = toVietnamDateKey(dayDate)
        const entry = heatmapCounts.get(key) ?? { tasks: 0, notes: 0 }
        const count = entry.tasks + entry.notes
        heatmap.push({
          date: key,
          dayNumber: Number(key.slice(8, 10)),
          completedTasks: entry.tasks,
          editedNotes: entry.notes,
          count,
          level: getActivityLevel(count),
        })
      }

      return {
        totalEvents,
        totalHours: roundOneDecimal(totalHours),
        completionRate: {
          completed: completedCount,
          total: totalEvents,
          percent: totalEvents > 0 ? Math.round((completedCount / totalEvents) * 100) : 0,
        },
        dailyActivity,
        categoryBreakdown,
        notesSummary: {
          totalNotes: sources.totalNotes,
          linkedNotesCount: sources.linkedNotesCount,
          unlinkedNotesCount: Math.max(0, sources.totalNotes - sources.linkedNotesCount),
        },
        messagingSummary: {
          totalMessages: sources.groupMessages.length + sources.directMessages.length,
          groupMessages: sources.groupMessages.length,
          directMessages: sources.directMessages.length,
          topChannels,
        },
        heatmap,
      }
    },

    async getActivityLog(
      userId: string,
      options: { year: number; month?: number },
    ): Promise<DashboardActivityLogResult> {
      await requireActiveUser(userId)

      const { year, month } = options
      const pad2 = (n: number) => String(n).padStart(2, '0')
      const daysInTargetMonth =
        typeof month === 'number' ? new Date(Date.UTC(year, month, 0)).getUTCDate() : 31

      const startIso =
        typeof month === 'number'
          ? `${year}-${pad2(month)}-01T00:00:00.000+07:00`
          : `${year}-01-01T00:00:00.000+07:00`

      const endIso =
        typeof month === 'number'
          ? `${year}-${pad2(month)}-${pad2(daysInTargetMonth)}T23:59:59.999+07:00`
          : `${year}-12-31T23:59:59.999+07:00`

      const fetchActivity =
        deps.findActivitySourcesInRange ?? dashboardRepository.findActivitySourcesInRange
      const sources = await fetchActivity(userId, new Date(startIso), new Date(endIso))

      const dailyMap = new Map<string, { tasks: number; notes: number }>()
      for (const d of sources.completedTaskDates) {
        const key = toVietnamDateKey(d)
        const cur = dailyMap.get(key) ?? { tasks: 0, notes: 0 }
        cur.tasks += 1
        dailyMap.set(key, cur)
      }
      for (const d of sources.noteUpdatedDates) {
        const key = toVietnamDateKey(d)
        const cur = dailyMap.get(key) ?? { tasks: 0, notes: 0 }
        cur.notes += 1
        dailyMap.set(key, cur)
      }

      if (typeof month === 'number') {
        const firstDayDow = new Date(`${year}-${pad2(month)}-01T12:00:00.000Z`).getUTCDay()
        const leadingEmptyDays = firstDayDow === 0 ? 6 : firstDayDow - 1
        const days: DashboardActivityLogCell[] = []
        for (let day = 1; day <= daysInTargetMonth; day += 1) {
          const key = `${year}-${pad2(month)}-${pad2(day)}`
          const entry = dailyMap.get(key) ?? { tasks: 0, notes: 0 }
          const count = entry.tasks + entry.notes
          days.push({
            date: key,
            dayNumber: day,
            completedTasks: entry.tasks,
            editedNotes: entry.notes,
            count,
            level: getActivityLevel(count),
          })
        }
        return {
          mode: 'month',
          year,
          month,
          leadingEmptyDays,
          days,
          months: [],
        }
      }

      const monthBuckets = Array.from({ length: 12 }, (_, idx) => ({
        month: idx + 1,
        tasks: 0,
        notes: 0,
      }))
      for (const [dateKey, entry] of dailyMap.entries()) {
        if (!dateKey.startsWith(`${year}-`)) continue
        const mIdx = Number(dateKey.slice(5, 7)) - 1
        const bucket = monthBuckets[mIdx]
        if (bucket) {
          bucket.tasks += entry.tasks
          bucket.notes += entry.notes
        }
      }

      const months: DashboardActivityMonthSummary[] = monthBuckets.map((b) => {
        const count = b.tasks + b.notes
        const level: 0 | 1 | 2 | 3 = count === 0 ? 0 : count <= 5 ? 1 : count <= 15 ? 2 : 3
        return {
          month: b.month,
          completedTasks: b.tasks,
          editedNotes: b.notes,
          count,
          level,
        }
      })

      return {
        mode: 'year',
        year,
        month: null,
        leadingEmptyDays: 0,
        days: [],
        months,
      }
    },
  }
}

export const dashboardService = createDashboardService()
