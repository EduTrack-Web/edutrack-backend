import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import {
  parseCleanupBody,
  parseMaintenanceDetailQuery,
  parseMaintenanceSummaryQuery,
} from '@/modules/admin/validations/admin-maintenance.validation.js'
import {
  parseAdminReportId,
  parseAdminReportsQuery,
  parseBulkResolveReportsBody,
  parseResolveReportBody,
} from '@/modules/admin/validations/admin-reports.validation.js'
import { parseAdminStatsQuery } from '@/modules/admin/validations/admin-stats.validation.js'
import {
  parseAdminUserId,
  parseAdminUsersQuery,
  parseLockUserBody,
  parseUpdateUserRoleBody,
} from '@/modules/admin/validations/admin.validation.js'
import { AppError } from '@/shared/errors/app-error.js'

test('admin user validations sanitize queries, clamp limit 50, and enforce lock/role rules', () => {
  assert.throws(
    () => parseAdminUserId('bad-id'),
    (err: unknown) => err instanceof AppError && err.code === 'INVALID_USER_ID',
  )
  const validId = new Types.ObjectId().toString()
  assert.equal(parseAdminUserId(validId), validId)

  const query = parseAdminUsersQuery({
    page: '-5',
    limit: '200',
    search: `  ${'x'.repeat(120)}  `,
    status: 'invalid',
    role: 'admin',
    sortBy: 'fullName',
    sortOrder: 'bad',
  })
  assert.equal(query.page, 1)
  assert.equal(query.limit, 50)
  assert.equal(query.search.length, 100)
  assert.equal(query.status, 'all')
  assert.equal(query.role, 'admin')
  assert.equal(query.sortBy, 'fullName')
  assert.equal(query.sortOrder, 'desc')

  assert.throws(() => parseLockUserBody({ reason: '' }), (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.reason))
  assert.throws(() => parseLockUserBody({ reason: '1234' }), (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.reason))
  assert.equal(parseLockUserBody({ reason: '  Vi phạm spam  ' }).reason, 'Vi phạm spam')

  assert.throws(() => parseUpdateUserRoleBody({ role: 'superadmin' }), (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.role))
  assert.equal(parseUpdateUserRoleBody({ role: 'admin' }).role, 'admin')
})

test('admin reports validations enforce resolve rules and bulk 50-item cap', () => {
  assert.throws(() => parseAdminReportId('not-oid'), (e: unknown) => e instanceof AppError && e.code === 'INVALID_REPORT_ID')
  const q = parseAdminReportsQuery({ page: '2', limit: '99', status: 'resolved', reasonCategory: 'spam' })
  assert.deepEqual(q, { page: 2, limit: 50, status: 'resolved', reasonCategory: 'spam' })

  assert.throws(
    () => parseResolveReportBody({ action: 'warn_user', resolutionNote: 'abc' }),
    (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.resolutionNote),
  )
  assert.throws(
    () => parseResolveReportBody({ action: 'lock_user', lockReason: '123' }),
    (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.lockReason),
  )
  const resolved = parseResolveReportBody({ action: 'delete_content', resolutionNote: 'Đã gỡ' })
  assert.equal(resolved.deleteContent, true)

  const fiftyOneIds = Array.from({ length: 51 }, () => new Types.ObjectId().toString())
  assert.throws(
    () => parseBulkResolveReportsBody({ reportIds: fiftyOneIds, action: 'dismiss' }),
    (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.reportIds),
  )
  const dupId = new Types.ObjectId().toString()
  const bulk = parseBulkResolveReportsBody({
    reportIds: [dupId, dupId, 'bad-id'],
    action: 'warn_user',
    resolutionNote: 'Cảnh báo vi phạm nội quy',
    deleteContent: true,
  })
  assert.deepEqual(bulk.reportIds, [dupId])
  assert.equal(bulk.deleteContent, true)
})

test('admin stats & maintenance validations enforce 365-day ceiling and integer day bounds', () => {
  const shortStats = parseAdminStatsQuery({ preset: '30d' })
  assert.equal(shortStats.granularity, 'day')
  assert.equal(shortStats.days, 30)

  const longStats = parseAdminStatsQuery({ preset: '90d' })
  assert.equal(longStats.granularity, 'month')

  assert.throws(
    () => parseAdminStatsQuery({ preset: 'custom', from: '2026-12-10', to: '2026-12-01' }),
    (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.from) && Boolean(e.fieldErrors?.to),
  )
  assert.throws(
    () => parseAdminStatsQuery({ preset: 'custom', from: '2025-01-01', to: '2026-12-31' }),
    (e: unknown) => e instanceof AppError && Boolean(e.fieldErrors?.to),
  )

  assert.deepEqual(parseMaintenanceSummaryQuery({}), { pendingDays: 7, notificationDays: 30 })
  assert.throws(() => parseMaintenanceSummaryQuery({ pendingDays: '0' }), AppError)
  assert.throws(() => parseMaintenanceSummaryQuery({ notificationDays: '5' }), AppError)
  assert.throws(() => parseCleanupBody({ target: 'unknown' }), AppError)
  assert.equal(parseCleanupBody({ target: 'all', pendingDays: 14, notificationDays: 60 }).pendingDays, 14)
  assert.throws(() => parseMaintenanceDetailQuery({ target: 'all' }), AppError)
  assert.equal(parseMaintenanceDetailQuery({ target: 'expired_notes' }).target, 'expired_notes')
})
