import { Types } from 'mongoose'

import type {
  AdminReportsQuery,
  ResolveViolationReportInput,
  ViolationReportReasonFilter,
  ViolationReportStatusFilter,
  ViolationResolutionAction,
} from '@/modules/admin/types/admin-reports.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const VALID_STATUS_FILTERS = new Set<ViolationReportStatusFilter>([
  'all',
  'pending',
  'resolved',
  'dismissed',
])
const VALID_REASON_FILTERS = new Set<ViolationReportReasonFilter>([
  'all',
  'spam',
  'harassment',
  'inappropriate',
  'other',
])
const VALID_ACTIONS = new Set<ViolationResolutionAction>([
  'dismiss',
  'delete_content',
  'warn_user',
  'lock_user',
])

const parsePositiveInt = (rawValue: unknown, fallback: number, max?: number): number => {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return fallback
  }
  const parsed = Number(rawValue)
  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback
  }
  return max ? Math.min(parsed, max) : parsed
}

export const parseAdminReportId = (rawReportId: unknown): string => {
  if (typeof rawReportId !== 'string' || !Types.ObjectId.isValid(rawReportId)) {
    throw new AppError(400, 'INVALID_REPORT_ID', 'Mã báo cáo vi phạm không hợp lệ.')
  }
  return rawReportId
}

export const parseAdminReportsQuery = (query: Record<string, unknown>): AdminReportsQuery => {
  const page = parsePositiveInt(query.page, 1)
  const limit = parsePositiveInt(query.limit, 15, 50)

  const rawStatus = typeof query.status === 'string' ? query.status.trim() : 'all'
  const status: ViolationReportStatusFilter = VALID_STATUS_FILTERS.has(
    rawStatus as ViolationReportStatusFilter,
  )
    ? (rawStatus as ViolationReportStatusFilter)
    : 'all'

  const rawReason = typeof query.reasonCategory === 'string' ? query.reasonCategory.trim() : 'all'
  const reasonCategory: ViolationReportReasonFilter = VALID_REASON_FILTERS.has(
    rawReason as ViolationReportReasonFilter,
  )
    ? (rawReason as ViolationReportReasonFilter)
    : 'all'

  return { page, limit, status, reasonCategory }
}

export const parseResolveReportBody = (body: unknown): ResolveViolationReportInput => {
  const payload = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const fieldErrors: Record<string, string> = {}

  const rawAction = typeof payload.action === 'string' ? payload.action.trim() : ''
  if (!VALID_ACTIONS.has(rawAction as ViolationResolutionAction)) {
    fieldErrors.action = 'Hành động xử lý không hợp lệ.'
  }

  const resolutionNote =
    typeof payload.resolutionNote === 'string' ? payload.resolutionNote.trim() : ''
  if (resolutionNote.length > 500) {
    fieldErrors.resolutionNote = 'Ghi chú xử lý không được vượt quá 500 ký tự.'
  }

  if (rawAction === 'warn_user' && resolutionNote.length < 5) {
    fieldErrors.resolutionNote = 'Vui lòng nhập nội dung cảnh báo (từ 5 đến 500 ký tự).'
  }

  const lockReason = typeof payload.lockReason === 'string' ? payload.lockReason.trim() : ''
  if (rawAction === 'lock_user' && (lockReason.length < 5 || lockReason.length > 500)) {
    fieldErrors.lockReason = 'Lý do khóa tài khoản phải từ 5 đến 500 ký tự.'
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Thông tin xử lý báo cáo chưa hợp lệ.', fieldErrors)
  }

  const deleteContent =
    rawAction === 'delete_content' || Boolean(payload.deleteContent === true)

  return {
    action: rawAction as ViolationResolutionAction,
    ...(resolutionNote ? { resolutionNote } : {}),
    deleteContent,
    ...(lockReason ? { lockReason } : {}),
  }
}
