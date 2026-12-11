import type { RequestHandler } from 'express'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { verifyAccessToken } from '@/modules/auth/services/token.service.js'
import { AppError } from '@/shared/errors/app-error.js'

export interface AuthenticatedRequestLocals {
  userId: string
  role: string
}

export const authenticate: RequestHandler = async (request, response, next) => {
  const token = request.cookies.edutrack_access
  if (typeof token !== 'string') {
    next(new AppError(401, 'AUTHENTICATION_REQUIRED', 'Vui lòng đăng nhập để tiếp tục.'))
    return
  }

  let payload: { userId: string; role: string }
  try {
    payload = verifyAccessToken(token)
  } catch {
    next(new AppError(401, 'INVALID_ACCESS_TOKEN', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.'))
    return
  }

  try {
    const user = await UserModel.findById(payload.userId).select('role status').lean()
    if (!user) {
      next(new AppError(401, 'INVALID_ACCESS_TOKEN', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.'))
      return
    }
    if (user.status === 'locked') {
      next(new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản của bạn đã bị khóa.'))
      return
    }
    if (user.status !== 'active') {
      next(new AppError(403, 'ACCOUNT_NOT_ACTIVE', 'Tài khoản chưa được kích hoạt hoặc đang bị khóa.'))
      return
    }

    response.locals.auth = {
      userId: payload.userId,
      role: user.role,
    } satisfies AuthenticatedRequestLocals
    next()
  } catch (error) {
    next(error)
  }
}
