import type { PipelineStage } from 'mongoose'

import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import type {
  AdminStatsOverview,
  AdminStatsQuery,
  StatsGranularity,
  StatsTimeseriesPoint,
} from '@/modules/admin/types/admin-stats.types.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import type { UserStatus } from '@/modules/auth/types/auth.types.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'

const TIMEZONE = 'Asia/Ho_Chi_Minh'
const DAY_MS = 24 * 60 * 60 * 1000

interface BucketCountRow {
  _id: string
  count: number
}

const buildDateBuckets = (
  fromDateString: string,
  toDateString: string,
  granularity: StatsGranularity,
): StatsTimeseriesPoint[] => {
  const buckets: StatsTimeseriesPoint[] = []

  if (granularity === 'day') {
    const start = new Date(`${fromDateString}T00:00:00.000Z`)
    const end = new Date(`${toDateString}T00:00:00.000Z`)
    for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
      const current = new Date(t)
      const yyyy = current.getUTCFullYear()
      const mm = String(current.getUTCMonth() + 1).padStart(2, '0')
      const dd = String(current.getUTCDate()).padStart(2, '0')
      buckets.push({
        key: `${yyyy}-${mm}-${dd}`,
        label: `${dd}/${mm}`,
        newUsers: 0,
        events: 0,
        tasks: 0,
        notes: 0,
        messages: 0,
      })
    }
    return buckets
  }

  const [startYear = 1970, startMonth = 1] = fromDateString.split('-').map(Number)
  const [endYear = 1970, endMonth = 1] = toDateString.split('-').map(Number)
  let y = startYear
  let m = startMonth
  while (y < endYear || (y === endYear && m <= endMonth)) {
    const mm = String(m).padStart(2, '0')
    buckets.push({
      key: `${y}-${mm}`,
      label: `${mm}/${y}`,
      newUsers: 0,
      events: 0,
      tasks: 0,
      notes: 0,
      messages: 0,
    })
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return buckets
}

const aggregateByTimeBucket = (
  model: {
    aggregate: <T>(pipeline: PipelineStage[]) => Promise<T[]>
  },
  matchFilter: Record<string, unknown>,
  granularity: StatsGranularity,
) => {
  const format = granularity === 'day' ? '%Y-%m-%d' : '%Y-%m'
  return model.aggregate<BucketCountRow>([
    { $match: matchFilter },
    {
      $group: {
        _id: { $dateToString: { format, date: '$createdAt', timezone: TIMEZONE } },
        count: { $sum: 1 },
      },
    },
  ])
}

export const adminStatsRepository = {
  getOverview: async (query: AdminStatsQuery): Promise<AdminStatsOverview> => {
    const periodRange = { $gte: query.from, $lte: query.to }

    const [
      userStatusRows,
      newUsersInPeriod,
      activeUsersInPeriod,
      eventsCreated,
      tasksCreated,
      tasksCompleted,
      notesCreated,
      groupMessagesSent,
      directMessagesSent,
      reportStatusInPeriodRows,
      pendingReportsTotal,
      userSeriesRows,
      eventSeriesRows,
      taskSeriesRows,
      noteSeriesRows,
      groupMessageSeriesRows,
      directMessageSeriesRows,
    ] = await Promise.all([
      UserModel.aggregate<{ _id: UserStatus; count: number }>([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      UserModel.countDocuments({ createdAt: periodRange }),
      UserModel.countDocuments({
        $or: [{ lastActiveAt: periodRange }, { lastLoginAt: periodRange }],
      }),
      EventModel.countDocuments({ entryType: 'event', createdAt: periodRange }),
      EventModel.countDocuments({ entryType: 'task', createdAt: periodRange }),
      EventModel.countDocuments({
        entryType: 'task',
        isCompleted: true,
        createdAt: periodRange,
      }),
      NoteModel.countDocuments({ deletedAt: null, createdAt: periodRange }),
      ChatMessageModel.countDocuments({ createdAt: periodRange }),
      DirectChatMessageModel.countDocuments({ createdAt: periodRange }),
      ViolationReportModel.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: periodRange } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      ViolationReportModel.countDocuments({ status: 'pending' }),
      aggregateByTimeBucket(UserModel, { createdAt: periodRange }, query.granularity),
      aggregateByTimeBucket(
        EventModel,
        { entryType: 'event', createdAt: periodRange },
        query.granularity,
      ),
      aggregateByTimeBucket(
        EventModel,
        { entryType: 'task', createdAt: periodRange },
        query.granularity,
      ),
      aggregateByTimeBucket(
        NoteModel,
        { deletedAt: null, createdAt: periodRange },
        query.granularity,
      ),
      aggregateByTimeBucket(ChatMessageModel, { createdAt: periodRange }, query.granularity),
      aggregateByTimeBucket(DirectChatMessageModel, { createdAt: periodRange }, query.granularity),
    ])

    const users = {
      total: 0,
      active: 0,
      pending: 0,
      locked: 0,
      newInPeriod: newUsersInPeriod,
      activeInPeriod: activeUsersInPeriod,
    }
    for (const row of userStatusRows) {
      users.total += row.count
      if (row._id === 'active') users.active = row.count
      if (row._id === 'pending') users.pending = row.count
      if (row._id === 'locked') users.locked = row.count
    }

    const moderation = {
      totalReportsInPeriod: 0,
      pendingReportsTotal,
      resolvedInPeriod: 0,
      dismissedInPeriod: 0,
    }
    for (const row of reportStatusInPeriodRows) {
      moderation.totalReportsInPeriod += row.count
      if (row._id === 'resolved') moderation.resolvedInPeriod = row.count
      if (row._id === 'dismissed') moderation.dismissedInPeriod = row.count
    }

    const taskCompletionRate =
      tasksCreated > 0 ? Math.round((tasksCompleted / tasksCreated) * 100) : 0

    const buckets = buildDateBuckets(
      query.fromDateString,
      query.toDateString,
      query.granularity,
    )
    const bucketMap = new Map<string, StatsTimeseriesPoint>(
      buckets.map((bucket) => [bucket.key, bucket]),
    )

    for (const row of userSeriesRows) {
      const target = bucketMap.get(row._id)
      if (target) target.newUsers += row.count
    }
    for (const row of eventSeriesRows) {
      const target = bucketMap.get(row._id)
      if (target) target.events += row.count
    }
    for (const row of taskSeriesRows) {
      const target = bucketMap.get(row._id)
      if (target) target.tasks += row.count
    }
    for (const row of noteSeriesRows) {
      const target = bucketMap.get(row._id)
      if (target) target.notes += row.count
    }
    for (const row of [...groupMessageSeriesRows, ...directMessageSeriesRows]) {
      const target = bucketMap.get(row._id)
      if (target) target.messages += row.count
    }

    return {
      range: {
        preset: query.preset,
        from: query.fromDateString,
        to: query.toDateString,
        granularity: query.granularity,
        days: query.days,
      },
      users,
      features: {
        eventsCreated,
        tasksCreated,
        tasksCompleted,
        taskCompletionRate,
        notesCreated,
        messagesSent: groupMessagesSent + directMessagesSent,
      },
      moderation,
      timeseries: buckets,
    }
  },
}
