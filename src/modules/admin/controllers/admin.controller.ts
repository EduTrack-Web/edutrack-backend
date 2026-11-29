import type { RequestHandler } from 'express'

import { adminService } from '@/modules/admin/services/admin.service.js'
import {
  parseAdminUserId,
  parseAdminUsersQuery,
  parseLockUserBody,
  parseUpdateUserRoleBody,
} from '@/modules/admin/validations/admin.validation.js'
import { getSystemHealthReport } from '@/modules/health/services/system-health.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

const getActorId = (locals: Record<string, unknown>): string => {
  const auth = locals.auth as AuthenticatedRequestLocals
  return auth.userId
}

export const getAdminSystemHealth: RequestHandler = async (request, response, next) => {
  try {
    const report = await getSystemHealthReport(request.app)
    response.json({ success: true, data: report })
  } catch (error: unknown) {
    next(error)
  }
}

export const getAdminUsers: RequestHandler = async (request, response, next) => {
  try {
    const query = parseAdminUsersQuery(request.query as Record<string, unknown>)
    const data = await adminService.listUsers(query)
    response.json({ success: true, data })
  } catch (error: unknown) {
    next(error)
  }
}

export const getAdminUserDetail: RequestHandler = async (request, response, next) => {
  try {
    const userId = parseAdminUserId(request.params.userId)
    const user = await adminService.getUserDetail(userId)
    response.json({ success: true, data: { user } })
  } catch (error: unknown) {
    next(error)
  }
}

export const lockAdminUser: RequestHandler = async (request, response, next) => {
  try {
    const actorId = getActorId(response.locals)
    const userId = parseAdminUserId(request.params.userId)
    const { reason } = parseLockUserBody(request.body)
    const user = await adminService.lockUser(actorId, userId, reason)
    response.json({
      success: true,
      message: 'Đã khóa tài khoản và thu hồi toàn bộ phiên đăng nhập.',
      data: { user },
    })
  } catch (error: unknown) {
    next(error)
  }
}

export const unlockAdminUser: RequestHandler = async (request, response, next) => {
  try {
    const actorId = getActorId(response.locals)
    const userId = parseAdminUserId(request.params.userId)
    const user = await adminService.unlockUser(actorId, userId)
    response.json({
      success: true,
      message: 'Đã mở khóa tài khoản thành công.',
      data: { user },
    })
  } catch (error: unknown) {
    next(error)
  }
}

export const updateAdminUserRole: RequestHandler = async (request, response, next) => {
  try {
    const actorId = getActorId(response.locals)
    const userId = parseAdminUserId(request.params.userId)
    const { role } = parseUpdateUserRoleBody(request.body)
    const user = await adminService.updateUserRole(actorId, userId, role)
    response.json({
      success: true,
      message:
        role === 'admin'
          ? 'Đã cấp quyền quản trị viên cho tài khoản.'
          : 'Đã chuyển tài khoản về vai trò người dùng.',
      data: { user },
    })
  } catch (error: unknown) {
    next(error)
  }
}

export const revokeAdminUserSessions: RequestHandler = async (request, response, next) => {
  try {
    const actorId = getActorId(response.locals)
    const userId = parseAdminUserId(request.params.userId)
    const result = await adminService.revokeUserSessions(actorId, userId)
    response.json({
      success: true,
      message:
        result.revokedCount > 0
          ? `Đã đăng xuất ${result.revokedCount} phiên hoạt động của người dùng.`
          : 'Tài khoản này hiện không có phiên đăng nhập nào đang mở.',
      data: result,
    })
  } catch (error: unknown) {
    next(error)
  }
}
