import { Router } from 'express'

import { dashboardController } from '@/modules/dashboard/controllers/dashboard.controller.js'
import { authenticate } from '@/shared/middleware/authenticate.js'

export const dashboardRouter = Router()

dashboardRouter.use(authenticate)

dashboardRouter.get('/stats', dashboardController.getStats)
dashboardRouter.get('/upcoming-events', dashboardController.getUpcomingEvents)
dashboardRouter.get('/deadlines', dashboardController.getDeadlines)
dashboardRouter.get('/overdue-tasks', dashboardController.getOverdueTasks)
dashboardRouter.get('/recent-notes', dashboardController.getRecentNotes)
dashboardRouter.get('/unread-messages', dashboardController.getUnreadMessages)
dashboardRouter.get('/connections', dashboardController.getConnections)
dashboardRouter.get('/analytics', dashboardController.getAnalytics)
dashboardRouter.get('/activity-log', dashboardController.getActivityLog)
