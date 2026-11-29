import { Types } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'

export type ReportTargetType = 'group_message' | 'direct_message'
export type ReportReasonCategory = 'spam' | 'harassment' | 'inappropriate' | 'other'

export interface CreateMessageReportInput {
  targetType: ReportTargetType
  messageId: string
  reasonCategory: ReportReasonCategory
  description?: string
}

const VALID_TARGET_TYPES = new Set<ReportTargetType>(['group_message', 'direct_message'])
const VALID_REASON_CATEGORIES = new Set<ReportReasonCategory>([
  'spam',
  'harassment',
  'inappropriate',
  'other',
])

export const parseCreateMessageReportBody = (body: unknown): CreateMessageReportInput => {
  const payload = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const fieldErrors: Record<string, string> = {}

  const rawTargetType = typeof payload.targetType === 'string' ? payload.targetType.trim() : ''
  if (!VALID_TARGET_TYPES.has(rawTargetType as ReportTargetType)) {
    fieldErrors.targetType = 'Loại tin nhắn báo cáo không hợp lệ.'
  }

  const rawMessageId = typeof payload.messageId === 'string' ? payload.messageId.trim() : ''
  if (!rawMessageId || !Types.ObjectId.isValid(rawMessageId)) {
    fieldErrors.messageId = 'Mã tin nhắn không hợp lệ.'
  }

  const rawReason = typeof payload.reasonCategory === 'string' ? payload.reasonCategory.trim() : ''
  if (!VALID_REASON_CATEGORIES.has(rawReason as ReportReasonCategory)) {
    fieldErrors.reasonCategory = 'Vui lòng chọn lý do báo cáo hợp lệ.'
  }

  const rawDescription = typeof payload.description === 'string' ? payload.description.trim() : ''
  if (rawDescription.length > 500) {
    fieldErrors.description = 'Mô tả chi tiết không được vượt quá 500 ký tự.'
  }

  if (rawReason === 'other' && rawDescription.length < 5) {
    fieldErrors.description = 'Vui lòng nhập mô tả ngắn gọn (ít nhất 5 ký tự) cho lý do khác.'
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Thông tin báo cáo chưa hợp lệ.', fieldErrors)
  }

  return {
    targetType: rawTargetType as ReportTargetType,
    messageId: rawMessageId,
    reasonCategory: rawReason as ReportReasonCategory,
    ...(rawDescription ? { description: rawDescription } : {}),
  }
}
