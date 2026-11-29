import type { RequestHandler } from 'express'

import { AppError } from '@/shared/errors/app-error.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

export const requireAdmin: RequestHandler = (_request, response, next) => {
  const auth = response.locals.auth as AuthenticatedRequestLocals | undefined
  if (!auth) {
    next(new AppError(401, 'AUTHENTICATION_REQUIRED', 'Vui lòng đăng nhập để tiếp tục.'))
    return
  }

  if (auth.role !== 'admin') {
    next(new AppError(403, 'ADMIN_ACCESS_REQUIRED', 'Bạn không có quyền truy cập khu vực quản trị.'))
    return
  }

  next()
}
