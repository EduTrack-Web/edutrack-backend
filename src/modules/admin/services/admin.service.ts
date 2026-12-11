import { adminRepository } from '@/modules/admin/repositories/admin.repository.js'
import type {
  AdminUserListItem,
  AdminUsersListResult,
  AdminUsersQuery,
} from '@/modules/admin/types/admin.types.js'
import { sendAccountLockedEmail } from '@/modules/auth/services/email.service.js'
import type { UserRole } from '@/modules/auth/types/auth.types.js'
import { disconnectChatUserSockets } from '@/modules/chat/realtime/chat.realtime.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { AppError } from '@/shared/errors/app-error.js'

let roleDemotionQueue: Promise<void> = Promise.resolve()

const withRoleDemotionLock = async <T>(task: () => Promise<T>): Promise<T> => {
  const prev = roleDemotionQueue
  let release!: () => void
  roleDemotionQueue = new Promise<void>((resolve) => {
    release = resolve
  })
  await prev
  try {
    return await task()
  } finally {
    release()
  }
}

export const ensureActiveAdminActor = async (actorId: string): Promise<void> => {
  const actor = await adminRepository.findActorById(actorId)
  if (!actor || actor.role !== 'admin' || actor.status !== 'active') {
    throw new AppError(403, 'ADMIN_ACCESS_REQUIRED', 'Tài khoản quản trị không hợp lệ hoặc đã bị khóa.')
  }
}

export const adminService = {
  listUsers: async (query: AdminUsersQuery): Promise<AdminUsersListResult> => {
    const { items, totalItems, summary } = await adminRepository.listUsers(query)
    const totalPages = Math.max(1, Math.ceil(totalItems / query.limit))

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages,
      },
      summary,
    }
  },

  getUserDetail: async (userId: string): Promise<AdminUserListItem> => {
    const user = await adminRepository.findUserByIdForAdmin(userId)
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }
    return user
  },

  lockUser: async (
    actorId: string,
    targetUserId: string,
    reason: string,
  ): Promise<AdminUserListItem> => {
    await ensureActiveAdminActor(actorId)

    if (actorId === targetUserId) {
      throw new AppError(
        403,
        'FORBIDDEN_USER_ACTION',
        'Không thể tự khóa tài khoản quản trị của chính bạn.',
      )
    }

    const target = await adminRepository.findUserByIdForAdmin(targetUserId)
    if (!target) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }

    if (target.role === 'admin') {
      throw new AppError(
        403,
        'FORBIDDEN_USER_ACTION',
        'Không thể khóa tài khoản quản trị viên khác.',
      )
    }

    if (target.status === 'locked') {
      throw new AppError(
        409,
        'INVALID_USER_STATUS_TRANSITION',
        'Tài khoản này đã ở trạng thái bị khóa.',
      )
    }

    if (target.status === 'pending') {
      throw new AppError(
        409,
        'INVALID_USER_STATUS_TRANSITION',
        'Không thể khóa tài khoản chưa xác minh email.',
      )
    }

    const updated = await adminRepository.lockUserAndRevokeSessions(targetUserId, actorId, reason)
    if (!updated) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }

    disconnectChatUserSockets(targetUserId)

    // Gửi email thông báo best-effort để không làm fail thao tác khóa nếu chưa cấu hình mail.
    void sendAccountLockedEmail(updated.email, updated.fullName, reason).catch((error: unknown) => {
      console.warn(
        '[Admin] Could not send account locked email:',
        error instanceof Error ? error.message : 'Unknown error',
      )
    })

    return updated
  },

  unlockUser: async (actorId: string, targetUserId: string): Promise<AdminUserListItem> => {
    await ensureActiveAdminActor(actorId)

    const target = await adminRepository.findUserByIdForAdmin(targetUserId)
    if (!target) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }

    if (target.status !== 'locked') {
      throw new AppError(
        409,
        'INVALID_USER_STATUS_TRANSITION',
        'Chỉ có thể mở khóa tài khoản đang ở trạng thái bị khóa.',
      )
    }

    const updated = await adminRepository.unlockUser(targetUserId)
    if (!updated) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }

    return updated
  },

  updateUserRole: async (
    actorId: string,
    targetUserId: string,
    nextRole: UserRole,
  ): Promise<AdminUserListItem> => {
    await ensureActiveAdminActor(actorId)

    if (actorId === targetUserId) {
      throw new AppError(
        403,
        'FORBIDDEN_USER_ACTION',
        'Không thể tự thay đổi vai trò quản trị của chính bạn.',
      )
    }

    const target = await adminRepository.findUserByIdForAdmin(targetUserId)
    if (!target) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }

    if (target.role === nextRole) {
      throw new AppError(409, 'ROLE_UNCHANGED', 'Tài khoản đã ở vai trò này.')
    }

    if (nextRole === 'admin' && (target.status !== 'active' || !target.emailVerified)) {
      throw new AppError(
        409,
        'INVALID_USER_STATUS_TRANSITION',
        'Chỉ có thể cấp quyền quản trị cho tài khoản đang hoạt động và đã xác minh email.',
      )
    }

    let updated: AdminUserListItem | null = null
    if (target.role === 'admin' && nextRole === 'user') {
      updated = await withRoleDemotionLock(async () => {
        const activeAdminsCount = await adminRepository.countActiveAdmins()
        if (activeAdminsCount <= 1) {
          throw new AppError(
            409,
            'LAST_ADMIN_PROTECTED',
            'Không thể thu hồi quyền của quản trị viên duy nhất còn hoạt động.',
          )
        }

        const demoted = await adminRepository.updateUserRoleAndRevokeSessions(targetUserId, nextRole)
        if (!demoted) {
          return null
        }

        const remainingAdmins = await adminRepository.countActiveAdmins()
        if (remainingAdmins < 1) {
          await adminRepository.restoreAdminRole(targetUserId)
          throw new AppError(
            409,
            'LAST_ADMIN_PROTECTED',
            'Không thể thu hồi quyền của quản trị viên duy nhất còn hoạt động.',
          )
        }
        return demoted
      })
    } else {
      updated = await adminRepository.updateUserRoleAndRevokeSessions(targetUserId, nextRole)
    }

    if (!updated) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }

    disconnectChatUserSockets(targetUserId)

    await notificationService.createNotification({
      userId: targetUserId,
      type: 'system',
      title:
        nextRole === 'admin'
          ? 'Bạn đã được cấp quyền Quản trị viên'
          : 'Quyền Quản trị viên đã được thu hồi',
      message:
        nextRole === 'admin'
          ? 'Quản trị viên hệ thống đã cấp quyền Quản trị viên cho tài khoản của bạn. Vui lòng đăng nhập lại để áp dụng quyền mới.'
          : 'Quyền Quản trị viên của tài khoản đã được chuyển về người dùng tiêu chuẩn.',
      metadata: { nextRole },
    })

    return updated
  },

  revokeUserSessions: async (
    actorId: string,
    targetUserId: string,
  ): Promise<{ user: AdminUserListItem; revokedCount: number }> => {
    await ensureActiveAdminActor(actorId)

    if (actorId === targetUserId) {
      throw new AppError(
        403,
        'FORBIDDEN_USER_ACTION',
        'Vui lòng quản lý phiên của chính bạn tại trang Tài khoản.',
      )
    }

    const target = await adminRepository.findUserByIdForAdmin(targetUserId)
    if (!target) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.')
    }

    const revokedCount = await adminRepository.revokeAllUserSessions(targetUserId)
    disconnectChatUserSockets(targetUserId)
    if (revokedCount > 0) {
      await notificationService.createNotification({
        userId: targetUserId,
        type: 'system',
        title: 'Phiên đăng nhập đã được đăng xuất bởi Quản trị viên',
        message:
          'Toàn bộ phiên đăng nhập trên các thiết bị của bạn đã được quản trị viên thu hồi vì lý do bảo mật.',
        metadata: { revokedCount },
      })
    }

    const updated = await adminRepository.findUserByIdForAdmin(targetUserId)
    return {
      user: updated ?? { ...target, activeSessionsCount: 0 },
      revokedCount,
    }
  },
}
