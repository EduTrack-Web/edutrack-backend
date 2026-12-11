import type { Request, Response } from 'express'

import { dashboardService } from '@/modules/dashboard/services/dashboard.service.js'
import {
  parseActivityLogQuery,
  parseDashboardDateRange,
} from '@/modules/dashboard/validation/dashboard.validation.js'
import { AppError } from '@/shared/errors/app-error.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

const getUserId = (res: Response): string => {
  const auth = res.locals.auth as AuthenticatedRequestLocals | undefined
  const userId = typeof auth?.userId === 'string' ? auth.userId : undefined
  if (!userId) {
    throw new AppError(401, 'UNAUTHORIZED', 'Vui lòng đăng nhập để tiếp tục.')
  }
  return userId
}

export const dashboardController = {
  async getStats(req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const range = parseDashboardDateRange(req.query as Record<string, unknown>)
    const data = await dashboardService.getStats(userId, range)
    res.json({ success: true, data })
  },

  async getUpcomingEvents(req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const range = parseDashboardDateRange(req.query as Record<string, unknown>)
    const data = await dashboardService.getUpcomingEvents(userId, range)
    res.json({ success: true, data })
  },

  async getDeadlines(req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const range = parseDashboardDateRange(req.query as Record<string, unknown>)
    const data = await dashboardService.getDeadlines(userId, range)
    res.json({ success: true, data })
  },

  async getOverdueTasks(_req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const data = await dashboardService.getOverdueTasks(userId)
    res.json({ success: true, data })
  },

  async getRecentNotes(_req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const data = await dashboardService.getRecentNotes(userId)
    res.json({ success: true, data })
  },

  async getUnreadMessages(_req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const data = await dashboardService.getUnreadMessages(userId)
    res.json({ success: true, data })
  },

  async getConnections(_req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const data = await dashboardService.getConnectionsSummary(userId)
    res.json({ success: true, data })
  },

  async getActivityLog(req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const query = parseActivityLogQuery(req.query as Record<string, unknown>)
    const data = await dashboardService.getActivityLog(userId, query)
    res.json({ success: true, data })
  },

  async getAnalytics(req: Request, res: Response): Promise<void> {
    const userId = getUserId(res)
    const range = parseDashboardDateRange(req.query as Record<string, unknown>)
    const data = await dashboardService.getAnalytics(userId, range)
    res.json({ success: true, data })
  },
}
