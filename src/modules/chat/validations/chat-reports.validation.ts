import { Types } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'

export type ReportMessageTargetType = 'group_message' | 'direct_message'
export type ReportSubjectTargetType = 'user' | 'group'
export type ReportTargetType = ReportMessageTargetType | ReportSubjectTargetType
export type ReportReasonCategory = 'spam' | 'harassment' | 'inappropriate' | 'other'

export interface CreateMessageReportInput {
  targetType: ReportMessageTargetType
  messageId: string
  reasonCategory: ReportReasonCategory
  description?: string
}

export interface CreateSubjectReportInput {
  targetType: ReportSubjectTargetType
  targetId: string
  reasonCategory: ReportReasonCategory
  description?: string
}

export const isMessageReport = (targetType: ReportTargetType): targetType is ReportMessageTargetType =>
  targetType === 'group_message' || targetType === 'direct_message'

const SUBJECT_TARGET_TYPES = new Set<ReportSubjectTargetType>(['user', 'group'])
const VALID_REASON_CATEGORIES = new Set<ReportReasonCategory>([
  'spam',
  'harassment',
  'inappropriate',
  'other',
])

const toPayload = (body: unknown): Record<string, unknown> =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}

const parseReason = (payload: Record<string, unknown>, fieldErrors: Record<string, string>) => {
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

  return {
    reasonCategory: rawReason as ReportReasonCategory,
    ...(rawDescription ? { description: rawDescription } : {}),
  }
}

const throwIfInvalid = (fieldErrors: Record<string, string>): void => {
  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Thông tin báo cáo chưa hợp lệ.', fieldErrors)
  }
}

export const parseCreateMessageReportBody = (body: unknown): CreateMessageReportInput => {
  const payload = toPayload(body)
  const fieldErrors: Record<string, string> = {}

  const rawTargetType = typeof payload.targetType === 'string' ? payload.targetType.trim() : ''
  if (!isMessageReport(rawTargetType as ReportTargetType)) {
    fieldErrors.targetType = 'Loại tin nhắn báo cáo không hợp lệ.'
  }

  const rawMessageId = typeof payload.messageId === 'string' ? payload.messageId.trim() : ''
  if (!rawMessageId || !Types.ObjectId.isValid(rawMessageId)) {
    fieldErrors.messageId = 'Mã tin nhắn không hợp lệ.'
  }

  const reason = parseReason(payload, fieldErrors)
  throwIfInvalid(fieldErrors)

  return {
    targetType: rawTargetType as ReportMessageTargetType,
    messageId: rawMessageId,
    ...reason,
  }
}

export const parseCreateSubjectReportBody = (body: unknown): CreateSubjectReportInput => {
  const payload = toPayload(body)
  const fieldErrors: Record<string, string> = {}

  const rawTargetType = typeof payload.targetType === 'string' ? payload.targetType.trim() : ''
  if (!SUBJECT_TARGET_TYPES.has(rawTargetType as ReportSubjectTargetType)) {
    fieldErrors.targetType = 'Đối tượng báo cáo không hợp lệ.'
  }

  const rawTargetId = typeof payload.targetId === 'string' ? payload.targetId.trim() : ''
  if (!rawTargetId || !Types.ObjectId.isValid(rawTargetId)) {
    fieldErrors.targetId = 'Đối tượng báo cáo không hợp lệ.'
  }

  const reason = parseReason(payload, fieldErrors)
  throwIfInvalid(fieldErrors)

  return {
    targetType: rawTargetType as ReportSubjectTargetType,
    targetId: rawTargetId,
    ...reason,
  }
}
