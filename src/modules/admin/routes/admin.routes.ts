import { Router } from 'express'

import {
  getAdminMaintenanceItems,
  getAdminMaintenanceSummary,
  runAdminMaintenanceCleanup,
} from '@/modules/admin/controllers/admin-maintenance.controller.js'
import {
  bulkResolveAdminReports,
  getAdminReportDetail,
  getAdminReports,
  resolveAdminReport,
} from '@/modules/admin/controllers/admin-reports.controller.js'
import {
  exportAdminStatsCsv,
  getAdminStatsOverview,
} from '@/modules/admin/controllers/admin-stats.controller.js'
import {
  getAdminSystemHealth,
  getAdminUserDetail,
  getAdminUsers,
  lockAdminUser,
  revokeAdminUserSessions,
  unlockAdminUser,
  updateAdminUserRole,
} from '@/modules/admin/controllers/admin.controller.js'
import { authenticate } from '@/shared/middleware/authenticate.js'
import { requireAdmin } from '@/shared/middleware/authorize-admin.js'
import { requireCsrf } from '@/shared/middleware/csrf.js'

export const adminRouter = Router()

adminRouter.use(authenticate, requireAdmin)

adminRouter.get('/system-health', getAdminSystemHealth)
adminRouter.get('/users', getAdminUsers)
adminRouter.get('/users/:userId', getAdminUserDetail)
adminRouter.patch('/users/:userId/lock', requireCsrf, lockAdminUser)
adminRouter.patch('/users/:userId/unlock', requireCsrf, unlockAdminUser)
adminRouter.patch('/users/:userId/role', requireCsrf, updateAdminUserRole)
adminRouter.post('/users/:userId/revoke-sessions', requireCsrf, revokeAdminUserSessions)
adminRouter.get('/reports', getAdminReports)
adminRouter.post('/reports/bulk-resolve', requireCsrf, bulkResolveAdminReports)
adminRouter.get('/reports/:reportId', getAdminReportDetail)
adminRouter.post('/reports/:reportId/resolve', requireCsrf, resolveAdminReport)
adminRouter.get('/stats/overview', getAdminStatsOverview)
adminRouter.get('/stats/export', exportAdminStatsCsv)
adminRouter.get('/maintenance/summary', getAdminMaintenanceSummary)
adminRouter.get('/maintenance/items', getAdminMaintenanceItems)
adminRouter.post('/maintenance/cleanup', requireCsrf, runAdminMaintenanceCleanup)
