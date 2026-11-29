export type CleanupTarget =
  | 'pending_users'
  | 'expired_sessions_otps'
  | 'expired_notes'
  | 'old_notifications'
  | 'all'

export interface MaintenanceSummaryQuery {
  pendingDays: number
  notificationDays: number
}

export interface MaintenanceSummary {
  pendingDays: number
  notificationDays: number
  counts: {
    pendingUsers: number
    expiredSessions: number
    expiredOtps: number
    expiredTrashedNotes: number
    oldReadNotifications: number
  }
  totalCleanableItems: number
}

export interface CleanupExecutionInput extends MaintenanceSummaryQuery {
  target: CleanupTarget
}

export interface CleanupExecutionResult {
  target: CleanupTarget
  deleted: {
    pendingUsers: number
    expiredSessions: number
    expiredOtps: number
    expiredTrashedNotes: number
    oldReadNotifications: number
    total: number
  }
  summary: MaintenanceSummary
}

export type MaintenanceDetailTarget = Exclude<CleanupTarget, 'all'>

export interface MaintenanceDetailItem {
  id: string
  primaryText: string
  secondaryText: string
  badgeText: string
  timestamp: string
}

export interface MaintenanceDetailResult {
  target: MaintenanceDetailTarget
  totalCount: number
  items: MaintenanceDetailItem[]
}
