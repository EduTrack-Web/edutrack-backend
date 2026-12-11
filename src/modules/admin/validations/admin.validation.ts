import { Types } from 'mongoose'

import type {
  AdminUserRoleFilter,
  AdminUserSortBy,
  AdminUserSortOrder,
  AdminUsersQuery,
  AdminUserStatusFilter,
  LockUserInput,
} from '@/modules/admin/types/admin.types.js'

const VALID_SORT_FIELDS = new Set<AdminUserSortBy>(['createdAt', 'fullName', 'status', 'role'])
const VALID_SORT_ORDERS = new Set<AdminUserSortOrder>(['asc', 'desc'])
import type { UserRole } from '@/modules/auth/types/auth.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const VALID_STATUS_FILTERS = new Set<AdminUserStatusFilter>(['all', 'active', 'pending', 'locked'])
const VALID_ROLE_FILTERS = new Set<AdminUserRoleFilter>(['all', 'user', 'admin'])
const DEFAULT_PAGE = 1
const DEFAULT_LIMIT = 15
const MAX_LIMIT = 50
const MIN_LOCK_REASON_LENGTH = 5
const MAX_LOCK_REASON_LENGTH = 500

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

export const parseAdminUserId = (rawUserId: unknown): string => {
  if (typeof rawUserId !== 'string' || !Types.ObjectId.isValid(rawUserId)) {
    throw new AppError(400, 'INVALID_USER_ID', 'Mã người dùng không hợp lệ.')
  }
  return rawUserId
}

export const parseAdminUsersQuery = (query: Record<string, unknown>): AdminUsersQuery => {
  const page = parsePositiveInt(query.page, DEFAULT_PAGE)
  const limit = parsePositiveInt(query.limit, DEFAULT_LIMIT, MAX_LIMIT)
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 100) : ''

  const rawStatus = typeof query.status === 'string' ? query.status.trim() : 'all'
  const status: AdminUserStatusFilter = VALID_STATUS_FILTERS.has(rawStatus as AdminUserStatusFilter)
    ? (rawStatus as AdminUserStatusFilter)
    : 'all'

  const rawRole = typeof query.role === 'string' ? query.role.trim() : 'all'
  const role: AdminUserRoleFilter = VALID_ROLE_FILTERS.has(rawRole as AdminUserRoleFilter)
    ? (rawRole as AdminUserRoleFilter)
    : 'all'

  const rawSortBy = typeof query.sortBy === 'string' ? query.sortBy.trim() : 'createdAt'
  const sortBy: AdminUserSortBy = VALID_SORT_FIELDS.has(rawSortBy as AdminUserSortBy)
    ? (rawSortBy as AdminUserSortBy)
    : 'createdAt'

  const rawSortOrder = typeof query.sortOrder === 'string' ? query.sortOrder.trim() : 'desc'
  const sortOrder: AdminUserSortOrder = VALID_SORT_ORDERS.has(rawSortOrder as AdminUserSortOrder)
    ? (rawSortOrder as AdminUserSortOrder)
    : 'desc'

  return { page, limit, search, status, role, sortBy, sortOrder }
}

export const parseLockUserBody = (body: unknown): LockUserInput => {
  const payload = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const rawReason = payload.reason
  const reason = typeof rawReason === 'string' ? rawReason.trim() : ''

  if (!reason) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Vui lòng nhập lý do khóa tài khoản.', {
      reason: 'Vui lòng nhập lý do khóa tài khoản.',
    })
  }

  if (reason.length < MIN_LOCK_REASON_LENGTH || reason.length > MAX_LOCK_REASON_LENGTH) {
    const message = `Lý do khóa tài khoản phải từ ${MIN_LOCK_REASON_LENGTH} đến ${MAX_LOCK_REASON_LENGTH} ký tự.`
    throw new AppError(400, 'VALIDATION_ERROR', message, { reason: message })
  }

  return { reason }
}

export const parseUpdateUserRoleBody = (body: unknown): { role: UserRole } => {
  const payload = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const rawRole = typeof payload.role === 'string' ? payload.role.trim() : ''
  if (rawRole !== 'user' && rawRole !== 'admin') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Vai trò được chọn không hợp lệ.', {
      role: 'Vai trò chỉ được phép là user hoặc admin.',
    })
  }
  return { role: rawRole }
}
