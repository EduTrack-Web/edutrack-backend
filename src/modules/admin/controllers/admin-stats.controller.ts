import type { RequestHandler } from 'express'

import { adminStatsService } from '@/modules/admin/services/admin-stats.service.js'
import { parseAdminStatsQuery } from '@/modules/admin/validations/admin-stats.validation.js'

export const getAdminStatsOverview: RequestHandler = async (request, response, next) => {
  try {
    const query = parseAdminStatsQuery(request.query as Record<string, unknown>)
    const data = await adminStatsService.getOverview(query)
    response.json({ success: true, data })
  } catch (error: unknown) {
    next(error)
  }
}

export const exportAdminStatsCsv: RequestHandler = async (request, response, next) => {
  try {
    const query = parseAdminStatsQuery(request.query as Record<string, unknown>)
    const { filename, content } = await adminStatsService.exportCsv(query)
    response.setHeader('Content-Type', 'text/csv; charset=utf-8')
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    response.status(200).send(content)
  } catch (error: unknown) {
    next(error)
  }
}
