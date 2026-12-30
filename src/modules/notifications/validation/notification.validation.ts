import { isValidObjectId } from 'mongoose'

import { NOTIFICATION_GROUPS, type NotificationCursor, type NotificationGroup } from '@/modules/notifications/types/notification.types.js'
import { AppError } from '@/shared/errors/app-error.js'

export const NOTIFICATION_BULK_MAX_COUNT = 200
export const NOTIFICATION_PAGE_MAX_SIZE = 200
const NOTIFICATION_PAGE_SIZE = 30

const invalid = (field: string, message: string): AppError =>
  new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', { [field]: message })

export const readNotificationGroup = (value: unknown): NotificationGroup | undefined => {
  if (value === undefined || value === null || value === '') return undefined
  if (!NOTIFICATION_GROUPS.includes(value as NotificationGroup)) throw invalid('group', 'Nhóm thông báo không hợp lệ.')
  return value as NotificationGroup
}

export const readNotificationIds = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0 || value.length > NOTIFICATION_BULK_MAX_COUNT
    || !value.every((id): id is string => typeof id === 'string' && isValidObjectId(id))) {
    throw invalid('notificationIds', `Chỉ chọn được từ 1 đến ${NOTIFICATION_BULK_MAX_COUNT} thông báo mỗi lần.`)
  }
  return [...new Set(value)]
}

const readCursor = (value: unknown): NotificationCursor | undefined => {
  if (value === undefined || value === '') return undefined
  const [time = '', id = ''] = typeof value === 'string' ? value.split('_') : []
  const createdAt = new Date(time)
  if (Number.isNaN(createdAt.getTime()) || !isValidObjectId(id)) throw invalid('before', 'Vị trí tải tiếp không hợp lệ.')
  return { createdAt, id }
}

const readPageSize = (value: unknown): number => {
  if (value === undefined || value === '') return NOTIFICATION_PAGE_SIZE
  const size = Number(value)
  if (!Number.isInteger(size) || size < 1 || size > NOTIFICATION_PAGE_MAX_SIZE) {
    throw invalid('limit', `Số thông báo mỗi lần tải phải từ 1 đến ${NOTIFICATION_PAGE_MAX_SIZE}.`)
  }
  return size
}

export const readHistoryQuery = (query: Record<string, unknown>) => ({
  group: readNotificationGroup(query.group),
  unreadOnly: query.unread === 'true',
  before: readCursor(query.before),
  limit: readPageSize(query.limit),
})
