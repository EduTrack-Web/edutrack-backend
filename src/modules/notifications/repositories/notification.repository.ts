import { Types } from 'mongoose'
import { NotificationModel } from '../models/notification.model.js'
import type {
  CreateNotificationInput,
  NotificationGroup,
  NotificationHistoryQuery,
  NotificationType,
} from '../types/notification.types.js'

const isValidObjectId = (id: string): boolean => Types.ObjectId.isValid(id)

const CHAT_TYPES: readonly NotificationType[] = ['chat_mention', 'friend_request', 'group_invitation']
const NOTE_LINK = /^\/notes(?:[/?#]|$)/u

const groupFilter = (group: NotificationGroup | undefined): Record<string, unknown> => {
  switch (group) {
    case undefined: return {}
    case 'chat': return { type: { $in: CHAT_TYPES } }
    case 'notes': return { type: 'system', link: NOTE_LINK }
    case 'system': return { type: 'system', link: { $not: NOTE_LINK } }
    case 'calendar': return { type: { $nin: [...CHAT_TYPES, 'system'] } }
  }
}

export const notificationRepository = {
  findHistory: (userId: string, { group, unreadOnly, before, limit }: NotificationHistoryQuery) =>
    NotificationModel.find({
      userId,
      ...groupFilter(group),
      ...(unreadOnly ? { isRead: false } : {}),
      ...(before
        ? { $or: [{ createdAt: { $lt: before.createdAt } }, { createdAt: before.createdAt, _id: { $lt: before.id } }] }
        : {}),
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean(),

  countUnreadByGroup: (userId: string, group: NotificationGroup) =>
    NotificationModel.countDocuments({ userId, isRead: false, ...groupFilter(group) }),

  setReadState: (userId: string, notificationIds: readonly string[], isRead: boolean) =>
    NotificationModel.updateMany({ userId, _id: { $in: notificationIds } }, { $set: { isRead } }),

  markGroupAsRead: (userId: string, group: NotificationGroup) =>
    NotificationModel.updateMany({ userId, isRead: false, ...groupFilter(group) }, { $set: { isRead: true } }),

  deleteMany: (userId: string, notificationIds: readonly string[]) =>
    NotificationModel.deleteMany({ userId, _id: { $in: notificationIds } }),

  deleteRead: (userId: string, group: NotificationGroup | undefined) =>
    NotificationModel.deleteMany({
      userId,
      isRead: true,
      'metadata.status': { $ne: 'pending' },
      ...groupFilter(group),
    }),

  findByUserId: (userId: string, limit = 50) => {
    const userObjectId = isValidObjectId(userId) ? new Types.ObjectId(userId) : userId
    return NotificationModel.find({ $or: [{ userId: userObjectId }, { userId }] })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean()
  },

  countUnreadByUserId: (userId: string) => {
    const userObjectId = isValidObjectId(userId) ? new Types.ObjectId(userId) : userId
    return NotificationModel.countDocuments({
      $or: [{ userId: userObjectId }, { userId }],
      isRead: false,
    })
  },

  markAsRead: (userId: string, notificationId: string) => {
    if (!isValidObjectId(notificationId)) return null
    const userObjectId = isValidObjectId(userId) ? new Types.ObjectId(userId) : userId
    return NotificationModel.findOneAndUpdate(
      { _id: notificationId, $or: [{ userId: userObjectId }, { userId }] },
      { $set: { isRead: true } },
      { returnDocument: 'after' },
    ).lean()
  },

  markAllAsRead: (userId: string) => {
    const userObjectId = isValidObjectId(userId) ? new Types.ObjectId(userId) : userId
    return NotificationModel.updateMany(
      { $or: [{ userId: userObjectId }, { userId }], isRead: false },
      { $set: { isRead: true } },
    )
  },

  deleteNotification: (userId: string, notificationId: string) => {
    if (!isValidObjectId(notificationId)) return null
    const userObjectId = isValidObjectId(userId) ? new Types.ObjectId(userId) : userId
    return NotificationModel.findOneAndDelete({
      _id: notificationId,
      $or: [{ userId: userObjectId }, { userId }],
    }).lean()
  },

  markTypesAsRead: (userId: string, types: readonly NotificationType[]) =>
    NotificationModel.updateMany(
      { userId, type: { $in: types }, isRead: false },
      { $set: { isRead: true } },
    ),

  markRequestAsRead: (userId: string, type: NotificationType, requestId: string) =>
    NotificationModel.updateMany(
      { userId, type, 'metadata.requestId': requestId, isRead: false },
      { $set: { isRead: true } },
    ),

  markSenderAsRead: (userId: string, type: NotificationType, senderId: string) =>
    NotificationModel.updateMany(
      { userId, type, 'metadata.senderId': senderId, isRead: false },
      { $set: { isRead: true } },
    ),

  deleteBySender: (userId: string, type: NotificationType, senderId: string) =>
    NotificationModel.deleteMany({ userId, type, 'metadata.senderId': senderId }),

  deleteByRequest: (userId: string, type: NotificationType, requestId: string) =>
    NotificationModel.deleteMany({ userId, type, 'metadata.requestId': requestId }),

  create: (data: CreateNotificationInput) => {
    let rawUserId: unknown = data.userId
    if (rawUserId && typeof rawUserId === 'object' && '_id' in (rawUserId as Record<string, unknown>)) {
      rawUserId = (rawUserId as { _id: unknown })._id
    }
    const cleanUserId = String(rawUserId ?? '')
    const userObjectId = isValidObjectId(cleanUserId) ? new Types.ObjectId(cleanUserId) : cleanUserId
    return NotificationModel.create({
      userId: userObjectId,
      type: data.type,
      title: data.title,
      message: data.message,
      link: data.link ?? '',
      eventId: data.eventId && isValidObjectId(data.eventId) ? new Types.ObjectId(data.eventId) : null,
      metadata: data.metadata ?? {},
      isRead: false,
    })
  },
}
