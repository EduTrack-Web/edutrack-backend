import type {
  CleanupExecutionInput,
  CleanupTarget,
  MaintenanceDetailTarget,
  MaintenanceSummaryQuery,
} from '@/modules/admin/types/admin-maintenance.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const VALID_TARGETS = new Set<CleanupTarget>([
  'pending_users',
  'expired_sessions_otps',
  'expired_notes',
  'old_notifications',
  'all',
])

const VALID_DETAIL_TARGETS = new Set<MaintenanceDetailTarget>([
  'pending_users',
  'expired_sessions_otps',
  'expired_notes',
  'old_notifications',
])

const parseDays = (rawValue: unknown, fallback: number, min: number, max: number): number => {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback
  }
  const num = typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim())
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Số ngày phải là số nguyên từ ${min} đến ${max}.`,
    )
  }
  return num
}

export const parseMaintenanceSummaryQuery = (
  query: Record<string, unknown>,
): MaintenanceSummaryQuery => ({
  pendingDays: parseDays(query.pendingDays, 7, 1, 365),
  notificationDays: parseDays(query.notificationDays, 30, 7, 365),
})

export const parseCleanupBody = (body: unknown): CleanupExecutionInput => {
  const payload = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const rawTarget = typeof payload.target === 'string' ? payload.target.trim() : ''
  if (!VALID_TARGETS.has(rawTarget as CleanupTarget)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Mục dọn dẹp không hợp lệ.', {
      target: 'Vui lòng chọn mục dọn dẹp hợp lệ.',
    })
  }

  return {
    target: rawTarget as CleanupTarget,
    pendingDays: parseDays(payload.pendingDays, 7, 1, 365),
    notificationDays: parseDays(payload.notificationDays, 30, 7, 365),
  }
}

export const parseMaintenanceDetailQuery = (
  query: Record<string, unknown>,
): MaintenanceSummaryQuery & { target: MaintenanceDetailTarget } => {
  const rawTarget = typeof query.target === 'string' ? query.target.trim() : ''
  if (!VALID_DETAIL_TARGETS.has(rawTarget as MaintenanceDetailTarget)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Loại dữ liệu cần xem chi tiết không hợp lệ.', {
      target: 'Vui lòng chọn mục hợp lệ.',
    })
  }

  return {
    target: rawTarget as MaintenanceDetailTarget,
    pendingDays: parseDays(query.pendingDays, 7, 1, 365),
    notificationDays: parseDays(query.notificationDays, 30, 7, 365),
  }
}
