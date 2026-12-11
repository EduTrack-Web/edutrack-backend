import type { RequestHandler } from 'express'

import { adminMaintenanceService } from '@/modules/admin/services/admin-maintenance.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import {
  parseCleanupBody,
  parseMaintenanceDetailQuery,
  parseMaintenanceSummaryQuery,
} from '@/modules/admin/validations/admin-maintenance.validation.js'

export const getAdminMaintenanceSummary: RequestHandler = async (request, response, next) => {
  try {
    const query = parseMaintenanceSummaryQuery(request.query as Record<string, unknown>)
    const data = await adminMaintenanceService.getSummary(query)
    response.json({ success: true, data })
  } catch (error: unknown) {
    next(error)
  }
}

export const getAdminMaintenanceItems: RequestHandler = async (request, response, next) => {
  try {
    const { target, ...query } = parseMaintenanceDetailQuery(
      request.query as Record<string, unknown>,
    )
    const data = await adminMaintenanceService.getCleanableItems(target, query)
    response.json({ success: true, data })
  } catch (error: unknown) {
    next(error)
  }
}

export const runAdminMaintenanceCleanup: RequestHandler = async (request, response, next) => {
  try {
    const auth = response.locals.auth as AuthenticatedRequestLocals
    const input = parseCleanupBody(request.body)
    const data = await adminMaintenanceService.runCleanup(auth.userId, input)
    response.json({
      success: true,
      message:
        data.deleted.total > 0
          ? `Đã dọn dẹp ${data.deleted.total.toLocaleString('vi-VN')} bản ghi dữ liệu thừa.`
          : 'Không có bản ghi dữ liệu thừa nào cần dọn.',
      data,
    })
  } catch (error: unknown) {
    next(error)
  }
}
