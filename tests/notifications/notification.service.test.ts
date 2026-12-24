import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { notificationRepository } from '@/modules/notifications/repositories/notification.repository.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { AppError } from '@/shared/errors/app-error.js'

type NotificationListItem = Awaited<ReturnType<typeof notificationRepository.findByUserId>>[number]
type NotificationDoc = Awaited<ReturnType<typeof notificationRepository.create>>

const makeNotificationDoc = (overrides: Record<string, unknown> = {}): NotificationListItem =>
  ({
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    type: 'event_reminder',
    title: 'Nhắc nhở lịch',
    message: 'Sự kiện bắt đầu sau 15 phút',
    link: '/calendar',
    isRead: false,
    eventId: new Types.ObjectId(),
    metadata: { minutesBefore: 15 },
    createdAt: new Date('2026-12-20T08:00:00.000Z'),
    updatedAt: new Date('2026-12-20T08:00:00.000Z'),
    ...overrides,
  }) as unknown as NotificationListItem

test('getNotifications maps notification records and returns unread count', async (t) => {
  const userId = new Types.ObjectId().toString()
  t.mock.method(notificationRepository, 'findByUserId', async () => [
    makeNotificationDoc({ userId, isRead: false }),
    makeNotificationDoc({ userId, isRead: true, eventId: null }),
  ])
  t.mock.method(notificationRepository, 'countUnreadByUserId', async () => 1)

  const result = await notificationService.getNotifications(userId)
  assert.equal(result.unreadCount, 1)
  assert.equal(result.notifications.length, 2)
  assert.equal(result.notifications[0]?.isRead, false)
  assert.equal(result.notifications[1]?.eventId, null)
})

test('markAsRead and deleteNotification throw 404 when missing and succeed when found', async (t) => {
  const userId = new Types.ObjectId().toString()
  const notifId = new Types.ObjectId().toString()

  t.mock.method(notificationRepository, 'markAsRead', async () => null)
  await assert.rejects(
    notificationService.markAsRead(userId, notifId),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'NOTIFICATION_NOT_FOUND',
  )

  t.mock.method(notificationRepository, 'markAsRead', async () => makeNotificationDoc({ _id: notifId, userId, isRead: true }))
  const marked = await notificationService.markAsRead(userId, notifId)
  assert.equal(marked.id, notifId)
  assert.equal(marked.isRead, true)

  let markedAllUserId = ''
  t.mock.method(notificationRepository, 'markAllAsRead', async (uid: string) => {
    markedAllUserId = uid
    return { acknowledged: true, matchedCount: 2, modifiedCount: 2, upsertedCount: 0, upsertedId: null }
  })
  await notificationService.markAllAsRead(userId)
  assert.equal(markedAllUserId, userId)

  t.mock.method(notificationRepository, 'deleteNotification', async () => null)
  await assert.rejects(
    notificationService.deleteNotification(userId, notifId),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'NOTIFICATION_NOT_FOUND',
  )

  t.mock.method(notificationRepository, 'deleteNotification', async () => makeNotificationDoc({ _id: notifId, userId }))
  await assert.doesNotReject(() => notificationService.deleteNotification(userId, notifId))
})

test('createNotification returns mapped notification on success and returns null cleanly on DB failure', async (t) => {
  const userId = new Types.ObjectId().toString()
  t.mock.method(notificationRepository, 'create', async () =>
    makeNotificationDoc({ userId, type: 'system', title: 'Cảnh báo' }) as unknown as NotificationDoc,
  )

  const created = await notificationService.createNotification({
    userId,
    type: 'system',
    title: 'Cảnh báo',
    message: 'Nội dung',
  })
  assert.equal(created?.title, 'Cảnh báo')

  t.mock.method(console, 'error', () => undefined)
  t.mock.method(notificationRepository, 'create', async () => {
    throw new Error('Mongo write failed')
  })
  const failed = await notificationService.createNotification({
    userId,
    type: 'system',
    title: 'Cảnh báo',
    message: 'Nội dung',
  })
  assert.equal(failed, null)
})
