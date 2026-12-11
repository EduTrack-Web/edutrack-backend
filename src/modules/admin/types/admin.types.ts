import type { UserRole, UserStatus, UserType } from '@/modules/auth/types/auth.types.js'

export type AdminUserStatusFilter = 'all' | UserStatus
export type AdminUserRoleFilter = 'all' | UserRole
export type AdminAuthProvider = 'local' | 'google'
export type AdminUserSortBy = 'createdAt' | 'fullName' | 'status' | 'role'
export type AdminUserSortOrder = 'asc' | 'desc'

export interface AdminUsersQuery {
  page: number
  limit: number
  search: string
  status: AdminUserStatusFilter
  role: AdminUserRoleFilter
  sortBy: AdminUserSortBy
  sortOrder: AdminUserSortOrder
}

export interface AdminUserListItem {
  id: string
  fullName: string
  username: string
  email: string
  avatarUrl?: string
  role: UserRole
  status: UserStatus
  userType?: UserType
  organization?: string
  fieldOfStudy?: string
  emailVerified: boolean
  twoFactorEnabled: boolean
  authProvider: AdminAuthProvider
  activeSessionsCount: number
  lockReason?: string
  lockedAt?: string
  lastLoginAt?: string
  lastActiveAt?: string
  createdAt: string
}

export interface AdminUsersSummary {
  total: number
  active: number
  pending: number
  locked: number
}

export interface AdminUsersPagination {
  page: number
  limit: number
  totalItems: number
  totalPages: number
}

export interface AdminUsersListResult {
  items: AdminUserListItem[]
  pagination: AdminUsersPagination
  summary: AdminUsersSummary
}

export interface LockUserInput {
  reason: string
}
