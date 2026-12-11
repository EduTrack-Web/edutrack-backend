import { Types } from 'mongoose'

import type {
  MaintenanceDetailItem,
  MaintenanceDetailResult,
  MaintenanceDetailTarget,
  MaintenanceSummary,
  MaintenanceSummaryQuery,
} from '@/modules/admin/types/admin-maintenance.types.js'
import { OtpModel } from '@/modules/auth/models/otp.model.js'
import { SessionModel } from '@/modules/auth/models/session.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

const DAY_MS = 24 * 60 * 60 * 1000

const getPendingCutoff = (days: number): Date => new Date(Date.now() - days * DAY_MS)
const getNotificationCutoff = (days: number): Date => new Date(Date.now() - days * DAY_MS)

export const adminMaintenanceRepository = {
  getSummary: async (query: MaintenanceSummaryQuery): Promise<MaintenanceSummary> => {
    const now = new Date()
    const pendingCutoff = getPendingCutoff(query.pendingDays)
    const notificationCutoff = getNotificationCutoff(query.notificationDays)

    const [
      pendingUsers,
      expiredSessions,
      expiredOtps,
      expiredTrashedNotes,
      oldReadNotifications,
    ] = await Promise.all([
      UserModel.countDocuments({
        status: 'pending',
        emailVerified: false,
        role: 'user',
        createdAt: { $lt: pendingCutoff },
      }),
      SessionModel.countDocuments({
        $or: [{ revokedAt: { $exists: true } }, { expiresAt: { $lte: now } }],
      }),
      OtpModel.countDocuments({
        $or: [{ usedAt: { $exists: true } }, { expiresAt: { $lte: now } }],
      }),
      NoteModel.countDocuments({
        deletedAt: { $ne: null },
        purgeAt: { $lte: now },
      }),
      NotificationModel.countDocuments({
        isRead: true,
        updatedAt: { $lt: notificationCutoff },
      }),
    ])

    const totalCleanableItems =
      pendingUsers +
      expiredSessions +
      expiredOtps +
      expiredTrashedNotes +
      oldReadNotifications

    return {
      pendingDays: query.pendingDays,
      notificationDays: query.notificationDays,
      counts: {
        pendingUsers,
        expiredSessions,
        expiredOtps,
        expiredTrashedNotes,
        oldReadNotifications,
      },
      totalCleanableItems,
    }
  },

  deleteStalePendingUsers: async (pendingDays: number): Promise<number> => {
    const pendingCutoff = getPendingCutoff(pendingDays)
    const BATCH_SIZE = 500
    let totalDeleted = 0

    while (true) {
      const candidates = await UserModel.find({
        status: 'pending',
        emailVerified: false,
        role: 'user',
        createdAt: { $lt: pendingCutoff },
      })
        .select('_id')
        .limit(BATCH_SIZE)
        .lean<Array<{ _id: Types.ObjectId }>>()

      if (candidates.length === 0) break

      const userIds = candidates.map((item) => item._id)
      await OtpModel.deleteMany({ userId: { $in: userIds } })
      const result = await UserModel.deleteMany({ _id: { $in: userIds } })
      totalDeleted += result.deletedCount ?? 0

      if (candidates.length < BATCH_SIZE) break
    }

    return totalDeleted
  },

  deleteExpiredSessionsAndOtps: async (): Promise<{ sessions: number; otps: number }> => {
    const now = new Date()
    const [sessionRes, otpRes] = await Promise.all([
      SessionModel.deleteMany({
        $or: [{ revokedAt: { $exists: true } }, { expiresAt: { $lte: now } }],
      }),
      OtpModel.deleteMany({
        $or: [{ usedAt: { $exists: true } }, { expiresAt: { $lte: now } }],
      }),
    ])
    return {
      sessions: sessionRes.deletedCount ?? 0,
      otps: otpRes.deletedCount ?? 0,
    }
  },

  deleteOldReadNotifications: async (notificationDays: number): Promise<number> => {
    const notificationCutoff = getNotificationCutoff(notificationDays)
    const result = await NotificationModel.deleteMany({
      isRead: true,
      updatedAt: { $lt: notificationCutoff },
    })
    return result.deletedCount ?? 0
  },

  listCleanableItems: async (
    target: MaintenanceDetailTarget,
    query: MaintenanceSummaryQuery,
  ): Promise<MaintenanceDetailResult> => {
    const now = new Date()
    const LIMIT = 50

    if (target === 'pending_users') {
      const filter = {
        status: 'pending' as const,
        emailVerified: false,
        role: 'user' as const,
        createdAt: { $lt: getPendingCutoff(query.pendingDays) },
      }
      const [rows, totalCount] = await Promise.all([
        UserModel.find(filter)
          .sort({ createdAt: 1 })
          .limit(LIMIT)
          .select('fullName username email createdAt')
          .lean<Array<{ _id: Types.ObjectId; fullName: string; username: string; email: string; createdAt: Date }>>(),
        UserModel.countDocuments(filter),
      ])
      return {
        target,
        totalCount,
        items: rows.map((row) => ({
          id: String(row._id),
          primaryText: `${row.fullName} (@${row.username})`,
          secondaryText: row.email,
          badgeText: 'Chưa kích hoạt',
          timestamp: row.createdAt.toISOString(),
        })),
      }
    }

    if (target === 'expired_sessions_otps') {
      const sessionFilter = {
        $or: [{ revokedAt: { $exists: true } }, { expiresAt: { $lte: now } }],
      }
      const otpFilter = {
        $or: [{ usedAt: { $exists: true } }, { expiresAt: { $lte: now } }],
      }
      const [sessions, sessionCount, otps, otpCount] = await Promise.all([
        SessionModel.find(sessionFilter)
          .sort({ updatedAt: -1 })
          .limit(25)
          .select('userId userAgent revokedAt expiresAt createdAt')
          .lean<Array<{ _id: Types.ObjectId; userId: Types.ObjectId; userAgent?: string; revokedAt?: Date; expiresAt: Date; createdAt: Date }>>(),
        SessionModel.countDocuments(sessionFilter),
        OtpModel.find(otpFilter)
          .sort({ createdAt: -1 })
          .limit(25)
          .select('userId purpose usedAt expiresAt createdAt')
          .lean<Array<{ _id: Types.ObjectId; userId: Types.ObjectId; purpose: string; usedAt?: Date; expiresAt: Date; createdAt: Date }>>(),
        OtpModel.countDocuments(otpFilter),
      ])

      const userIds = Array.from(
        new Set([...sessions.map((s) => String(s.userId)), ...otps.map((o) => String(o.userId))]),
      )
      const users = userIds.length
        ? await UserModel.find({ _id: { $in: userIds } })
            .select('username email')
            .lean<Array<{ _id: Types.ObjectId; username: string; email: string }>>()
        : []
      const userMap = new Map(users.map((u) => [String(u._id), `${u.email} (@${u.username})`]))

      const items: MaintenanceDetailItem[] = [
        ...sessions.map((s) => ({
          id: `session-${String(s._id)}`,
          primaryText: `Phiên đăng nhập · ${userMap.get(String(s.userId)) ?? 'Người dùng không tồn tại'}`,
          secondaryText: s.userAgent ? s.userAgent.slice(0, 80) : 'Thiết bị không xác định',
          badgeText: s.revokedAt ? 'Đã thu hồi' : 'Hết hạn',
          timestamp: (s.revokedAt ?? s.expiresAt ?? s.createdAt).toISOString(),
        })),
        ...otps.map((o) => ({
          id: `otp-${String(o._id)}`,
          primaryText: `Mã xác nhận (${o.purpose}) · ${userMap.get(String(o.userId)) ?? 'Người dùng không tồn tại'}`,
          secondaryText: o.usedAt ? 'Đã sử dụng' : 'Đã hết hạn',
          badgeText: o.usedAt ? 'Đã dùng' : 'Quá hạn',
          timestamp: (o.usedAt ?? o.expiresAt ?? o.createdAt).toISOString(),
        })),
      ]

      return {
        target,
        totalCount: sessionCount + otpCount,
        items,
      }
    }

    if (target === 'expired_notes') {
      const filter = { deletedAt: { $ne: null }, purgeAt: { $lte: now } }
      const [notes, totalCount] = await Promise.all([
        NoteModel.find(filter)
          .sort({ purgeAt: 1 })
          .limit(LIMIT)
          .select('ownerId title deletedAt purgeAt')
          .lean<Array<{ _id: Types.ObjectId; ownerId: Types.ObjectId; title: string; deletedAt?: Date | null; purgeAt?: Date | null }>>(),
        NoteModel.countDocuments(filter),
      ])

      const ownerIds = Array.from(new Set(notes.map((n) => String(n.ownerId))))
      const owners = ownerIds.length
        ? await UserModel.find({ _id: { $in: ownerIds } })
            .select('fullName username')
            .lean<Array<{ _id: Types.ObjectId; fullName: string; username: string }>>()
        : []
      const ownerMap = new Map(owners.map((u) => [String(u._id), `${u.fullName} (@${u.username})`]))

      return {
        target,
        totalCount,
        items: notes.map((note) => ({
          id: String(note._id),
          primaryText: note.title || 'Ghi chú không tiêu đề',
          secondaryText: `Chủ sở hữu: ${ownerMap.get(String(note.ownerId)) ?? 'Không rõ'}`,
          badgeText: 'Hết hạn thùng rác',
          timestamp: (note.purgeAt ?? note.deletedAt ?? now).toISOString(),
        })),
      }
    }

    const notifFilter = {
      isRead: true,
      updatedAt: { $lt: getNotificationCutoff(query.notificationDays) },
    }
    const [notifications, totalCount] = await Promise.all([
      NotificationModel.find(notifFilter)
        .sort({ updatedAt: 1 })
        .limit(LIMIT)
        .select('userId title type updatedAt')
        .lean<Array<{ _id: Types.ObjectId; userId: Types.ObjectId; title: string; type: string; updatedAt: Date }>>(),
      NotificationModel.countDocuments(notifFilter),
    ])

    const recipientIds = Array.from(new Set(notifications.map((n) => String(n.userId))))
    const recipients = recipientIds.length
      ? await UserModel.find({ _id: { $in: recipientIds } })
          .select('fullName username')
          .lean<Array<{ _id: Types.ObjectId; fullName: string; username: string }>>()
      : []
    const recipientMap = new Map(
      recipients.map((u) => [String(u._id), `${u.fullName} (@${u.username})`]),
    )

    return {
      target,
      totalCount,
      items: notifications.map((n) => ({
        id: String(n._id),
        primaryText: n.title,
        secondaryText: `Người nhận: ${recipientMap.get(String(n.userId)) ?? 'Không rõ'}`,
        badgeText: 'Đã đọc',
        timestamp: n.updatedAt.toISOString(),
      })),
    }
  },
}
