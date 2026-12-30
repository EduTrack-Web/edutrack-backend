import { notificationRepository } from '../repositories/notification.repository.js'
import {
  NOTIFICATION_GROUPS,
  type CreateNotificationInput,
  type NotificationGroup,
  type NotificationHistoryQuery,
  type NotificationResponse,
  type NotificationUnreadCounts,
} from '../types/notification.types.js'
import { AppError } from '@/shared/errors/app-error.js'

interface RawNotificationDoc {
  _id: unknown
  userId: unknown
  type: NotificationResponse['type']
  title: string
  message: string
  link?: string
  isRead: boolean
  eventId?: unknown
  metadata?: Record<string, unknown>
  createdAt?: Date
  updatedAt?: Date
}

const mapNotificationResponse = (doc: RawNotificationDoc): NotificationResponse => ({
  id: String(doc._id),
  userId: String(doc.userId),
  type: doc.type,
  title: doc.title,
  message: doc.message,
  link: doc.link || '',
  isRead: Boolean(doc.isRead),
  eventId: doc.eventId ? String(doc.eventId) : null,
  metadata: doc.metadata ?? {},
  createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
  updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : new Date().toISOString(),
})

let notifyRecipient: ((userId: string) => void) | undefined

export const onNotificationCreated = (listener: (userId: string) => void): void => {
  notifyRecipient = listener
}

let notifyChanged: ((userId: string) => void) | undefined

export const onNotificationsChanged = (listener: (userId: string) => void): void => {
  notifyChanged = listener
}

export const notificationService = {
  getHistory: async (
    userId: string,
    query: NotificationHistoryQuery,
  ): Promise<{ notifications: NotificationResponse[]; nextCursor: string | null; unreadCounts: NotificationUnreadCounts }> => {
    const [docs, counts] = await Promise.all([
      notificationRepository.findHistory(userId, query),
      Promise.all(NOTIFICATION_GROUPS.map((group) => notificationRepository.countUnreadByGroup(userId, group))),
    ])
    const notifications = docs
      .slice(0, query.limit)
      .map((doc) => mapNotificationResponse(doc as unknown as RawNotificationDoc))
    const last = docs.length > query.limit ? notifications.at(-1) : undefined
    const [calendar = 0, chat = 0, notes = 0, system = 0] = counts
    return {
      notifications,
      nextCursor: last ? `${last.createdAt}_${last.id}` : null,
      unreadCounts: { all: calendar + chat + notes + system, calendar, chat, notes, system },
    }
  },

  setReadState: async (userId: string, notificationIds: readonly string[], isRead: boolean): Promise<void> => {
    await notificationRepository.setReadState(userId, notificationIds, isRead)
    notifyChanged?.(userId)
  },

  deleteMany: async (userId: string, notificationIds: readonly string[]): Promise<number> => {
    const { deletedCount } = await notificationRepository.deleteMany(userId, notificationIds)
    notifyChanged?.(userId)
    return deletedCount
  },

  deleteRead: async (userId: string, group?: NotificationGroup): Promise<number> => {
    const { deletedCount } = await notificationRepository.deleteRead(userId, group)
    notifyChanged?.(userId)
    return deletedCount
  },

  getNotifications: async (
    userId: string,
  ): Promise<{ notifications: NotificationResponse[]; unreadCount: number }> => {
    const [docs, unreadCount] = await Promise.all([
      notificationRepository.findByUserId(userId),
      notificationRepository.countUnreadByUserId(userId),
    ])

    return {
      notifications: docs.map((doc) => mapNotificationResponse(doc as unknown as RawNotificationDoc)),
      unreadCount,
    }
  },

  markAsRead: async (userId: string, notificationId: string): Promise<NotificationResponse> => {
    const updated = await notificationRepository.markAsRead(userId, notificationId)
    if (!updated) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo yêu cầu.')
    }
    notifyChanged?.(userId)
    return mapNotificationResponse(updated as unknown as RawNotificationDoc)
  },

  markAllAsRead: async (userId: string, group?: NotificationGroup): Promise<void> => {
    await (group ? notificationRepository.markGroupAsRead(userId, group) : notificationRepository.markAllAsRead(userId))
    notifyChanged?.(userId)
  },

  deleteNotification: async (userId: string, notificationId: string): Promise<void> => {
    const deleted = await notificationRepository.deleteNotification(userId, notificationId)
    if (!deleted) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo yêu cầu.')
    }
    notifyChanged?.(userId)
  },

  createNotification: async (data: CreateNotificationInput): Promise<NotificationResponse | null> => {
    try {
      const created = mapNotificationResponse(await notificationRepository.create(data) as unknown as RawNotificationDoc)
      notifyRecipient?.(created.userId)
      return created
    } catch (error) {
      console.error('[NotificationService] Lỗi tạo thông báo:', error)
      return null
    }
  },
}
