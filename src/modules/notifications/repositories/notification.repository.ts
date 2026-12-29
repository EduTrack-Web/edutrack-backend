import { Types } from 'mongoose'
import { NotificationModel } from '../models/notification.model.js'
import type { CreateNotificationInput, NotificationType } from '../types/notification.types.js'

const isValidObjectId = (id: string): boolean => Types.ObjectId.isValid(id)

export const notificationRepository = {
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
