import { Types } from 'mongoose'

import type {
  AdminUserListItem,
  AdminUsersQuery,
  AdminUsersSummary,
} from '@/modules/admin/types/admin.types.js'
import { SessionModel } from '@/modules/auth/models/session.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import type { UserRole, UserStatus, UserType } from '@/modules/auth/types/auth.types.js'

interface RawAdminUserRecord {
  _id: Types.ObjectId
  fullName: string
  username: string
  email: string
  avatarUrl?: string
  googleId?: string
  role: UserRole
  status: UserStatus
  userType?: UserType
  organization?: string
  fieldOfStudy?: string
  emailVerified: boolean
  twoFactorEnabled: boolean
  lockReason?: string
  lockedAt?: Date
  lastLoginAt?: Date
  lastActiveAt?: Date
  createdAt: Date
}

const ADMIN_USER_PROJECTION =
  'fullName username email avatarUrl +googleId role status userType organization fieldOfStudy emailVerified twoFactorEnabled lockReason lockedAt lastLoginAt lastActiveAt createdAt'

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const toAdminUserListItem = (
  record: RawAdminUserRecord,
  activeSessionsCount: number,
): AdminUserListItem => ({
  id: String(record._id),
  fullName: record.fullName,
  username: record.username,
  email: record.email,
  ...(record.avatarUrl ? { avatarUrl: record.avatarUrl } : {}),
  role: record.role,
  status: record.status,
  ...(record.userType ? { userType: record.userType } : {}),
  ...(record.organization ? { organization: record.organization } : {}),
  ...(record.fieldOfStudy ? { fieldOfStudy: record.fieldOfStudy } : {}),
  emailVerified: record.emailVerified,
  twoFactorEnabled: record.twoFactorEnabled,
  authProvider: record.googleId ? 'google' : 'local',
  activeSessionsCount,
  ...(record.lockReason ? { lockReason: record.lockReason } : {}),
  ...(record.lockedAt ? { lockedAt: record.lockedAt.toISOString() } : {}),
  ...(record.lastLoginAt ? { lastLoginAt: record.lastLoginAt.toISOString() } : {}),
  ...(record.lastActiveAt ? { lastActiveAt: record.lastActiveAt.toISOString() } : {}),
  createdAt: record.createdAt.toISOString(),
})

const countActiveSessionsByUsers = async (
  userIds: Types.ObjectId[],
): Promise<Map<string, number>> => {
  if (userIds.length === 0) {
    return new Map()
  }

  const now = new Date()
  const rows = await SessionModel.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        userId: { $in: userIds },
        revokedAt: { $exists: false },
        expiresAt: { $gt: now },
      },
    },
    { $group: { _id: '$userId', count: { $sum: 1 } } },
  ])

  const map = new Map<string, number>()
  for (const row of rows) {
    map.set(String(row._id), row.count)
  }
  return map
}

export const adminRepository = {
  findActorById: (userId: string) =>
    UserModel.findById(userId).select('role status fullName'),

  countActiveAdmins: () =>
    UserModel.countDocuments({ role: 'admin', status: 'active' }),

  findUserByIdForAdmin: async (userId: string): Promise<AdminUserListItem | null> => {
    const user = await UserModel.findById(userId).select(ADMIN_USER_PROJECTION).lean<RawAdminUserRecord | null>()
    if (!user) return null
    const sessionCounts = await countActiveSessionsByUsers([user._id])
    return toAdminUserListItem(user, sessionCounts.get(String(user._id)) ?? 0)
  },

  listUsers: async (
    query: AdminUsersQuery,
  ): Promise<{ items: AdminUserListItem[]; totalItems: number; summary: AdminUsersSummary }> => {
    const filter: Record<string, unknown> = {}
    if (query.status !== 'all') {
      filter.status = query.status
    }
    if (query.role !== 'all') {
      filter.role = query.role
    }
    if (query.search) {
      const pattern = new RegExp(escapeRegex(query.search), 'i')
      filter.$or = [{ fullName: pattern }, { username: pattern }, { email: pattern }]
    }

    const skip = (query.page - 1) * query.limit
    const sortDirection = query.sortOrder === 'asc' ? 1 : -1
    const sortSpec: Record<string, 1 | -1> =
      query.sortBy === 'createdAt'
        ? { createdAt: sortDirection }
        : { [query.sortBy]: sortDirection, createdAt: -1 }
    const [users, totalItems, statusCounts] = await Promise.all([
      UserModel.find(filter)
        .select(ADMIN_USER_PROJECTION)
        .sort(sortSpec)
        .skip(skip)
        .limit(query.limit)
        .lean<RawAdminUserRecord[]>(),
      UserModel.countDocuments(filter),
      UserModel.aggregate<{ _id: UserStatus; count: number }>([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ])

    const summary: AdminUsersSummary = {
      total: 0,
      active: 0,
      pending: 0,
      locked: 0,
    }
    for (const row of statusCounts) {
      summary.total += row.count
      if (row._id === 'active') summary.active = row.count
      if (row._id === 'pending') summary.pending = row.count
      if (row._id === 'locked') summary.locked = row.count
    }

    const sessionCounts = await countActiveSessionsByUsers(users.map((item) => item._id))
    const items = users.map((user) =>
      toAdminUserListItem(user, sessionCounts.get(String(user._id)) ?? 0),
    )

    return { items, totalItems, summary }
  },

  lockUserAndRevokeSessions: async (
    userId: string,
    actorId: string,
    reason: string,
  ): Promise<AdminUserListItem | null> => {
    const now = new Date()
    const updated = await UserModel.findByIdAndUpdate(
      userId,
      {
        $set: {
          status: 'locked',
          lockReason: reason,
          lockedAt: now,
          lockedBy: new Types.ObjectId(actorId),
        },
      },
      { returnDocument: 'after' },
    )
      .select(ADMIN_USER_PROJECTION)
      .lean<RawAdminUserRecord | null>()

    await SessionModel.updateMany(
      { userId: new Types.ObjectId(userId), revokedAt: { $exists: false } },
      { $set: { revokedAt: now } },
    )

    return updated ? toAdminUserListItem(updated, 0) : null
  },

  unlockUser: async (userId: string): Promise<AdminUserListItem | null> => {
    const updated = await UserModel.findByIdAndUpdate(
      userId,
      {
        $set: { status: 'active', failedLoginAttempts: 0 },
        $unset: { lockReason: '', lockedAt: '', lockedBy: '', lockUntil: '' },
      },
      { returnDocument: 'after' },
    )
      .select(ADMIN_USER_PROJECTION)
      .lean<RawAdminUserRecord | null>()

    if (!updated) return null
    const sessionCounts = await countActiveSessionsByUsers([updated._id])
    return toAdminUserListItem(updated, sessionCounts.get(String(updated._id)) ?? 0)
  },

  updateUserRoleAndRevokeSessions: async (
    userId: string,
    role: UserRole,
  ): Promise<AdminUserListItem | null> => {
    const now = new Date()
    const updated = await UserModel.findOneAndUpdate(
      { _id: userId, role: { $ne: role } },
      { $set: { role } },
      { returnDocument: 'after' },
    )
      .select(ADMIN_USER_PROJECTION)
      .lean<RawAdminUserRecord | null>()

    if (!updated) return null

    await SessionModel.updateMany(
      { userId: new Types.ObjectId(userId), revokedAt: { $exists: false } },
      { $set: { revokedAt: now } },
    )

    return toAdminUserListItem(updated, 0)
  },

  restoreAdminRole: async (userId: string): Promise<void> => {
    await UserModel.updateOne({ _id: userId }, { $set: { role: 'admin' } })
  },

  revokeAllUserSessions: async (userId: string): Promise<number> => {
    const result = await SessionModel.updateMany(
      { userId: new Types.ObjectId(userId), revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    )
    return result.modifiedCount ?? 0
  },
}
