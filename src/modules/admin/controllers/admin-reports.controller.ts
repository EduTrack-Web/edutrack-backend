import type { RequestHandler } from 'express'

import { adminReportsService } from '@/modules/admin/services/admin-reports.service.js'
import {
  parseAdminReportId,
  parseAdminReportsQuery,
  parseBulkResolveReportsBody,
  parseResolveReportBody,
} from '@/modules/admin/validations/admin-reports.validation.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

export const getAdminReports: RequestHandler = async (request, response, next) => {
  try {
    const query = parseAdminReportsQuery(request.query as Record<string, unknown>)
    const data = await adminReportsService.listReports(query)
    response.json({ success: true, data })
  } catch (error: unknown) {
    next(error)
  }
}

export const getAdminReportDetail: RequestHandler = async (request, response, next) => {
  try {
    const reportId = parseAdminReportId(request.params.reportId)
    const report = await adminReportsService.getReportDetail(reportId)
    response.json({ success: true, data: { report } })
  } catch (error: unknown) {
    next(error)
  }
}

export const resolveAdminReport: RequestHandler = async (request, response, next) => {
  try {
    const auth = response.locals.auth as AuthenticatedRequestLocals
    const reportId = parseAdminReportId(request.params.reportId)
    const input = parseResolveReportBody(request.body)
    const report = await adminReportsService.resolveReport(auth.userId, reportId, input)
    response.json({
      success: true,
      message:
        input.action === 'dismiss'
          ? 'Đã đánh dấu báo cáo là không vi phạm.'
          : 'Đã xử lý báo cáo vi phạm thành công.',
      data: { report },
    })
  } catch (error: unknown) {
    next(error)
  }
}

export const bulkResolveAdminReports: RequestHandler = async (request, response, next) => {
  try {
    const auth = response.locals.auth as AuthenticatedRequestLocals
    const input = parseBulkResolveReportsBody(request.body)
    const result = await adminReportsService.bulkResolveReports(auth.userId, input)
    response.json({
      success: true,
      message: `Đã xử lý ${result.resolvedCount} báo cáo vi phạm.`,
      data: result,
    })
  } catch (error: unknown) {
    next(error)
  }
}
