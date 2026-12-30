import type { RequestHandler } from 'express'
import { AppError } from '@/shared/errors/app-error.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { notificationService } from '../services/notification.service.js'
import { readHistoryQuery, readNotificationGroup, readNotificationIds } from '../validation/notification.validation.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

export const getNotifications: RequestHandler = async (_request, response) => {
  const userId = userIdFrom(response.locals)
  const result = await notificationService.getNotifications(userId)
  response.json({
    success: true,
    data: result,
  })
}

export const getNotificationHistory: RequestHandler = async (request, response) => {
  response.json({
    success: true,
    data: await notificationService.getHistory(userIdFrom(response.locals), readHistoryQuery(request.query)),
  })
}

export const deleteNotifications: RequestHandler = async (request, response) => {
  const notificationIds = readNotificationIds((request.body as { notificationIds?: unknown } | undefined)?.notificationIds)
  const deletedCount = await notificationService.deleteMany(userIdFrom(response.locals), notificationIds)
  response.json({ success: true, data: { deletedCount }, message: 'Đã xóa các thông báo đã chọn.' })
}

export const deleteReadNotifications: RequestHandler = async (request, response) => {
  const deletedCount = await notificationService.deleteRead(
    userIdFrom(response.locals),
    readNotificationGroup(request.query.group),
  )
  response.json({ success: true, data: { deletedCount }, message: 'Đã xóa các thông báo đã đọc.' })
}

export const markAsRead: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const { notificationId } = request.params
  const notification = await notificationService.markAsRead(
    userId,
    typeof notificationId === 'string' ? notificationId : '',
  )
  response.json({
    success: true,
    data: { notification },
    message: 'Đã đánh dấu thông báo là đã đọc.',
  })
}

export const markAllAsRead: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  await notificationService.markAllAsRead(userId, readNotificationGroup((request.body as { group?: unknown }).group))
  response.json({
    success: true,
    data: null,
    message: 'Đã đánh dấu tất cả thông báo là đã đọc.',
  })
}

const requireReadState = (body: unknown): void => {
  if (typeof body !== 'object' || body === null || !('isRead' in body) || body.isRead !== true) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Trạng thái thông báo không hợp lệ.', {
      isRead: 'isRead phải có giá trị true.',
    })
  }
}

export const updateNotification: RequestHandler = async (request, response) => {
  requireReadState(request.body)
  await markAsRead(request, response, () => undefined)
}

export const updateNotifications: RequestHandler = async (request, response) => {
  const { isRead, notificationIds } = (request.body ?? {}) as { isRead?: unknown; notificationIds?: unknown }
  if (notificationIds !== undefined) {
    if (typeof isRead !== 'boolean') {
      throw new AppError(422, 'VALIDATION_ERROR', 'Trạng thái thông báo không hợp lệ.', {
        isRead: 'isRead phải có giá trị true hoặc false.',
      })
    }
    await notificationService.setReadState(userIdFrom(response.locals), readNotificationIds(notificationIds), isRead)
    response.json({ success: true, data: null, message: 'Đã cập nhật trạng thái thông báo.' })
    return
  }
  requireReadState(request.body)
  await markAllAsRead(request, response, () => undefined)
}

export const deleteNotification: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const { notificationId } = request.params
  await notificationService.deleteNotification(
    userId,
    typeof notificationId === 'string' ? notificationId : '',
  )
  response.json({
    success: true,
    data: null,
    message: 'Đã xóa thông báo.',
  })
}
