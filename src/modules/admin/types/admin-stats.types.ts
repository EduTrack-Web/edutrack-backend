export type StatsPreset = '7d' | '30d' | '90d' | '365d' | 'custom'
export type StatsGranularity = 'day' | 'month'

export interface AdminStatsQuery {
  preset: StatsPreset
  from: Date
  to: Date
  fromDateString: string
  toDateString: string
  granularity: StatsGranularity
  days: number
}

export interface StatsTimeseriesPoint {
  key: string
  label: string
  newUsers: number
  events: number
  tasks: number
  notes: number
  messages: number
}

export interface AdminStatsOverview {
  range: {
    preset: StatsPreset
    from: string
    to: string
    granularity: StatsGranularity
    days: number
  }
  users: {
    total: number
    active: number
    pending: number
    locked: number
    newInPeriod: number
    activeInPeriod: number
  }
  features: {
    eventsCreated: number
    tasksCreated: number
    tasksCompleted: number
    taskCompletionRate: number
    notesCreated: number
    messagesSent: number
  }
  moderation: {
    totalReportsInPeriod: number
    pendingReportsTotal: number
    resolvedInPeriod: number
    dismissedInPeriod: number
  }
  timeseries: StatsTimeseriesPoint[]
}
