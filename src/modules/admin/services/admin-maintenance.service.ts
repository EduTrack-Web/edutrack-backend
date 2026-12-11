import { adminMaintenanceRepository } from '@/modules/admin/repositories/admin-maintenance.repository.js'
import type {
  CleanupExecutionInput,
  CleanupExecutionResult,
  MaintenanceDetailResult,
  MaintenanceDetailTarget,
  MaintenanceSummary,
  MaintenanceSummaryQuery,
} from '@/modules/admin/types/admin-maintenance.types.js'
import { ensureActiveAdminActor } from '@/modules/admin/services/admin.service.js'
import { notesService } from '@/modules/notes/services/notes.service.js'

export const adminMaintenanceService = {
  getSummary: (query: MaintenanceSummaryQuery): Promise<MaintenanceSummary> =>
    adminMaintenanceRepository.getSummary(query),

  getCleanableItems: (
    target: MaintenanceDetailTarget,
    query: MaintenanceSummaryQuery,
  ): Promise<MaintenanceDetailResult> =>
    adminMaintenanceRepository.listCleanableItems(target, query),

  runCleanup: async (
    actorId: string,
    input: CleanupExecutionInput,
  ): Promise<CleanupExecutionResult> => {
    await ensureActiveAdminActor(actorId)
    const deleted = {
      pendingUsers: 0,
      expiredSessions: 0,
      expiredOtps: 0,
      expiredTrashedNotes: 0,
      oldReadNotifications: 0,
      total: 0,
    }

    if (input.target === 'pending_users' || input.target === 'all') {
      deleted.pendingUsers = await adminMaintenanceRepository.deleteStalePendingUsers(
        input.pendingDays,
      )
    }

    if (input.target === 'expired_sessions_otps' || input.target === 'all') {
      const cleaned = await adminMaintenanceRepository.deleteExpiredSessionsAndOtps()
      deleted.expiredSessions = cleaned.sessions
      deleted.expiredOtps = cleaned.otps
    }

    if (input.target === 'expired_notes' || input.target === 'all') {
      const notesResult = await notesService.purgeExpiredNotes()
      deleted.expiredTrashedNotes = notesResult.deleted
    }

    if (input.target === 'old_notifications' || input.target === 'all') {
      deleted.oldReadNotifications = await adminMaintenanceRepository.deleteOldReadNotifications(
        input.notificationDays,
      )
    }

    deleted.total =
      deleted.pendingUsers +
      deleted.expiredSessions +
      deleted.expiredOtps +
      deleted.expiredTrashedNotes +
      deleted.oldReadNotifications

    const summary = await adminMaintenanceRepository.getSummary({
      pendingDays: input.pendingDays,
      notificationDays: input.notificationDays,
    })

    return {
      target: input.target,
      deleted,
      summary,
    }
  },
}
