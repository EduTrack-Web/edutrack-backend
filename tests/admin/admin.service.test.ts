import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { adminMaintenanceRepository } from '@/modules/admin/repositories/admin-maintenance.repository.js'
import { adminReportsRepository } from '@/modules/admin/repositories/admin-reports.repository.js'
import { adminStatsRepository } from '@/modules/admin/repositories/admin-stats.repository.js'
import { adminRepository } from '@/modules/admin/repositories/admin.repository.js'
import { adminMaintenanceService } from '@/modules/admin/services/admin-maintenance.service.js'
import { adminReportsService } from '@/modules/admin/services/admin-reports.service.js'
import { adminStatsService } from '@/modules/admin/services/admin-stats.service.js'
import { adminService } from '@/modules/admin/services/admin.service.js'
import type { AdminReportDetail } from '@/modules/admin/types/admin-reports.types.js'
import type { AdminUserListItem } from '@/modules/admin/types/admin.types.js'
import { notesService } from '@/modules/notes/services/notes.service.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { AppError } from '@/shared/errors/app-error.js'

type RawViolationReportDoc = NonNullable<Awaited<ReturnType<typeof adminReportsRepository.findRawReportById>>>

const makeAdminUserItem = (overrides: Partial<AdminUserListItem> = {}): AdminUserListItem => ({
  id: new Types.ObjectId().toString(),
  fullName: 'Nguyễn Văn A',
  username: 'nguyenvana',
  email: 'a@example.com',
  avatarUrl: undefined,
  userType: 'student',
  organization: 'HCMUTE',
  role: 'user',
  status: 'active',
  emailVerified: true,
  twoFactorEnabled: false,
  authProvider: 'local',
  activeSessionsCount: 1,
  lastLoginAt: undefined,
  lastActiveAt: undefined,
  lockedAt: undefined,
  lockReason: undefined,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
})

const makeRawReport = (overrides: Partial<RawViolationReportDoc> = {}): RawViolationReportDoc =>
  ({
    _id: new Types.ObjectId(),
    targetType: 'group_message',
    targetId: new Types.ObjectId(),
    conversationId: new Types.ObjectId(),
    reportedUserId: new Types.ObjectId(),
    contentSnapshot: 'Spam content',
    messageCreatedAt: new Date(),
    status: 'pending',
    reporters: [],
    reportCount: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as RawViolationReportDoc

test('adminService enforces actor permissions, protects self/admins/last-admin, and updates lock & role cleanly', async (t) => {
  const adminId = new Types.ObjectId().toString()
  const targetId = new Types.ObjectId().toString()

  // Non-admin actor rejected with 403.
  t.mock.method(adminRepository, 'findActorById', async () => ({ role: 'user', status: 'active' }))
  await assert.rejects(
    adminService.lockUser(adminId, targetId, 'Spam'),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'ADMIN_ACCESS_REQUIRED',
  )

  t.mock.method(adminRepository, 'findActorById', async () => ({ role: 'admin', status: 'active' }))

  // Cannot lock self or another admin or already-locked or pending user.
  await assert.rejects(
    adminService.lockUser(adminId, adminId, 'Self'),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN_USER_ACTION',
  )

  t.mock.method(adminRepository, 'findUserByIdForAdmin', async () => makeAdminUserItem({ id: targetId, role: 'admin' }))
  await assert.rejects(
    adminService.lockUser(adminId, targetId, 'Admin'),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN_USER_ACTION',
  )

  t.mock.method(adminRepository, 'findUserByIdForAdmin', async () => makeAdminUserItem({ id: targetId, status: 'pending' }))
  await assert.rejects(
    adminService.lockUser(adminId, targetId, 'Pending'),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'INVALID_USER_STATUS_TRANSITION',
  )

  // Valid lock succeeds.
  t.mock.method(adminRepository, 'findUserByIdForAdmin', async () => makeAdminUserItem({ id: targetId, status: 'active' }))
  t.mock.method(adminRepository, 'lockUserAndRevokeSessions', async () =>
    makeAdminUserItem({ id: targetId, status: 'locked', lockReason: 'Vi phạm', activeSessionsCount: 0 }),
  )
  t.mock.method(console, 'warn', () => undefined)
  const locked = await adminService.lockUser(adminId, targetId, 'Vi phạm')
  assert.equal(locked.status, 'locked')

  // Last active admin demotion is blocked.
  t.mock.method(adminRepository, 'findUserByIdForAdmin', async () => makeAdminUserItem({ id: targetId, role: 'admin' }))
  t.mock.method(adminRepository, 'countActiveAdmins', async () => 1)
  await assert.rejects(
    adminService.updateUserRole(adminId, targetId, 'user'),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'LAST_ADMIN_PROTECTED',
  )

  // Promoting verified active user to admin creates system notification.
  let createdNotifTitle = ''
  t.mock.method(adminRepository, 'findUserByIdForAdmin', async () => makeAdminUserItem({ id: targetId, role: 'user', status: 'active', emailVerified: true }))
  t.mock.method(adminRepository, 'updateUserRoleAndRevokeSessions', async () => makeAdminUserItem({ id: targetId, role: 'admin' }))
  t.mock.method(notificationService, 'createNotification', async (input: Parameters<typeof notificationService.createNotification>[0]) => {
    createdNotifTitle = input.title
    return null
  })
  const promoted = await adminService.updateUserRole(adminId, targetId, 'admin')
  assert.equal(promoted.role, 'admin')
  assert.ok(createdNotifTitle.includes('Quản trị viên'))

  // Revoking own sessions is forbidden.
  await assert.rejects(
    adminService.revokeUserSessions(adminId, adminId),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN_USER_ACTION',
  )
})

test('adminReportsService resolves reports, rolls back on downstream errors, and counts bulk outcomes', async (t) => {
  const actorId = new Types.ObjectId().toString()
  const report1 = new Types.ObjectId().toString()
  const report2 = new Types.ObjectId().toString()
  const reportedUserId = new Types.ObjectId().toString()

  t.mock.method(adminRepository, 'findActorById', async () => ({ role: 'admin', status: 'active' }))
  t.mock.method(adminReportsRepository, 'getReportDetail', async () => null)
  await assert.rejects(
    adminReportsService.getReportDetail(report1),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'REPORT_NOT_FOUND',
  )

  // Already resolved report throws 409.
  t.mock.method(adminReportsRepository, 'findRawReportById', async () => makeRawReport({ _id: new Types.ObjectId(report1), status: 'resolved' } as Partial<RawViolationReportDoc>))
  await assert.rejects(
    adminReportsService.resolveReport(actorId, report1, { action: 'dismiss', deleteContent: false }),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'REPORT_ALREADY_HANDLED',
  )

  // Rollback claim when downstream lockUser throws.
  let revertedId = ''
  t.mock.method(adminReportsRepository, 'findRawReportById', async () => makeRawReport({ _id: new Types.ObjectId(report1), reportedUserId: new Types.ObjectId(reportedUserId) } as Partial<RawViolationReportDoc>))
  t.mock.method(adminReportsRepository, 'claimPendingReport', async () => makeRawReport({ _id: new Types.ObjectId(report1), reportedUserId: new Types.ObjectId(reportedUserId) } as Partial<RawViolationReportDoc>))
  t.mock.method(adminService, 'lockUser', async () => {
    throw new AppError(403, 'FORBIDDEN_USER_ACTION', 'Không thể khóa')
  })
  t.mock.method(adminReportsRepository, 'revertReportToPending', async (rid: string) => {
    revertedId = rid
  })
  await assert.rejects(
    adminReportsService.resolveReport(actorId, report1, { action: 'lock_user', deleteContent: false }),
    (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN_USER_ACTION',
  )
  assert.equal(revertedId, report1)

  // Bulk resolve summarizes resolved & skipped cleanly.
  t.mock.method(adminReportsRepository, 'findRawReportById', async (id: string) =>
    id === report1
      ? makeRawReport({ _id: new Types.ObjectId(report1), status: 'pending', reportedUserId: new Types.ObjectId(reportedUserId) } as Partial<RawViolationReportDoc>)
      : makeRawReport({ _id: new Types.ObjectId(report2), status: 'dismissed', reportedUserId: new Types.ObjectId(reportedUserId) } as Partial<RawViolationReportDoc>),
  )
  t.mock.method(adminReportsRepository, 'claimPendingReport', async () => makeRawReport({ _id: new Types.ObjectId(report1), reportedUserId: new Types.ObjectId(reportedUserId), status: 'resolved' } as Partial<RawViolationReportDoc>))
  t.mock.method(adminReportsRepository, 'markTargetMessageDeleted', async () => undefined)
  t.mock.method(notificationService, 'createNotification', async () => null)
  t.mock.method(adminReportsRepository, 'getReportDetail', async () => ({ id: report1, status: 'resolved' } as unknown as AdminReportDetail))

  const bulk = await adminReportsService.bulkResolveReports(actorId, {
    reportIds: [report1, report2],
    action: 'warn_user',
    deleteContent: true,
    resolutionNote: 'Nhắc nhở lần đầu',
  })
  assert.deepEqual(bulk, {
    resolvedCount: 1,
    skippedCount: 1,
    failedCount: 0,
    processedIds: [report1],
  })
})

test('adminStatsService.exportCsv escapes formula-injection cells and adminMaintenanceService.runCleanup aggregates counts', async (t) => {
  const actorId = new Types.ObjectId().toString()
  t.mock.method(adminStatsRepository, 'getOverview', async () => ({
    range: { preset: '30d' as const, from: '2026-12-01', to: '2026-12-22', granularity: 'day' as const, days: 30 },
    users: { total: 10, active: 8, pending: 1, locked: 1, newInPeriod: 3, activeInPeriod: 6 },
    features: { eventsCreated: 20, tasksCreated: 12, tasksCompleted: 6, taskCompletionRate: 50, notesCreated: 9, messagesSent: 40 },
    moderation: { totalReportsInPeriod: 2, pendingReportsTotal: 1, resolvedInPeriod: 1, dismissedInPeriod: 0 },
    timeseries: [{ key: '=HYPERLINK("bad")', label: '01/12', newUsers: 1, events: 2, tasks: 1, notes: 3, messages: 4 }],
  }))

  const csv = await adminStatsService.exportCsv({
    preset: '30d',
    from: new Date('2026-12-01T00:00:00.000Z'),
    to: new Date('2026-12-22T23:59:59.999Z'),
    fromDateString: '2026-12-01',
    toDateString: '2026-12-22',
    granularity: 'day',
    days: 30,
  })
  assert.equal(csv.content.startsWith('\uFEFF'), true)
  assert.ok(csv.content.includes(`"'=HYPERLINK(""bad"")"`))

  t.mock.method(adminRepository, 'findActorById', async () => ({ role: 'admin', status: 'active' }))
  t.mock.method(adminMaintenanceRepository, 'deleteStalePendingUsers', async () => 2)
  t.mock.method(adminMaintenanceRepository, 'deleteExpiredSessionsAndOtps', async () => ({ sessions: 5, otps: 3 }))
  t.mock.method(notesService, 'purgeExpiredNotes', async () => ({ deleted: 4, failed: 0 }))
  t.mock.method(adminMaintenanceRepository, 'deleteOldReadNotifications', async () => 6)
  t.mock.method(adminMaintenanceRepository, 'getSummary', async () => ({
    pendingDays: 7,
    notificationDays: 30,
    counts: { pendingUsers: 0, expiredSessions: 0, expiredOtps: 0, expiredTrashedNotes: 0, oldReadNotifications: 0 },
    totalCleanableItems: 0,
  }))

  const cleanup = await adminMaintenanceService.runCleanup(actorId, {
    target: 'all',
    pendingDays: 7,
    notificationDays: 30,
  })
  assert.equal(cleanup.deleted.total, 20)
})
