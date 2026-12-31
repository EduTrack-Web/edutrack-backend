export type NotificationType =
  | 'event_invitation'
  | 'event_reminder'
  | 'event_update'
  | 'event_response'
  | 'calendar_shared'
  | 'event_join_request'
  | 'event_join_response'
  | 'chat_mention'
  | 'friend_request'
  | 'group_invitation'
  | 'system'

export const NOTIFICATION_GROUPS = ['calendar', 'chat', 'notes', 'system'] as const
export type NotificationGroup = typeof NOTIFICATION_GROUPS[number]

export interface NotificationCursor {
  createdAt: Date
  id: string
}

export interface NotificationHistoryQuery {
  group?: NotificationGroup | undefined
  unreadOnly: boolean
  before?: NotificationCursor | undefined
  limit: number
}

export type NotificationUnreadCounts = Record<NotificationGroup | 'all', number>

export interface NotificationResponse {
  id: string
  userId: string
  type: NotificationType
  title: string
  message: string
  link?: string
  isRead: boolean
  eventId?: string | null
  metadata?: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface CreateNotificationInput {
  userId: string
  type: NotificationType
  title: string
  message: string
  link?: string
  eventId?: string | null
  metadata?: Record<string, unknown>
}
