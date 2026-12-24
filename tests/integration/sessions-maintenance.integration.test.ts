import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { adminMaintenanceService } from '@/modules/admin/services/admin-maintenance.service.js'
import { OtpModel } from '@/modules/auth/models/otp.model.js'
import { SessionModel } from '@/modules/auth/models/session.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { authService, issueOtp, verifyOtp } from '@/modules/auth/services/auth.service.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { dashboardService } from '@/modules/dashboard/services/dashboard.service.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import { connectTestDatabase, dropTestDatabase, latestOtpFor, seedUser, VALID_PASSWORD } from '../support/test-context.js'

const DAY = 86_400_000

describe('Tích hợp phiên, OTP, bảo trì và tổng quan: service + MongoDB thật', { skip: skipWithoutMongo }, () => {
  before(connectTestDatabase)
  after(dropTestDatabase)

  it('[NFR-03][US-08.AC1] đăng nhập thứ 11 chỉ giữ 10 phiên mới nhất', async () => {
    const user = await seedUser()
    for (let index = 0; index < 11; index += 1) {
      await authService.login(user.email, VALID_PASSWORD, { userAgent: `Thiết bị ${index}` })
    }
    const active = await SessionModel.find({ userId: user.id, revokedAt: { $exists: false } }).lean()
    assert.equal(active.length, 10)
    assert.ok(!active.some((session) => session.userAgent === 'Thiết bị 0'))
  })

  it('[NFR-04][NFR-01] OTP: cách nhau 10 giây, tối đa 15 lần/60 phút, vô hiệu sau 5 lần sai', async () => {
    const user = await seedUser()
    const otpId = await issueOtp(user.id, user.email, 'login-2fa')
    await assert.rejects(issueOtp(user.id, user.email, 'login-2fa'), { code: 'OTP_RESEND_TOO_SOON' })
    const correct = latestOtpFor(user.email)
    const wrong = correct === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 5; attempt += 1) await assert.rejects(verifyOtp(otpId, wrong, 'login-2fa'), { code: 'OTP_INCORRECT' })
    await assert.rejects(verifyOtp(otpId, correct, 'login-2fa'), { code: 'OTP_ATTEMPTS_EXCEEDED' })
    await OtpModel.collection.updateMany({}, { $set: { createdAt: new Date(Date.now() - 11_000) } })
    const template = await OtpModel.findById(otpId).select('+codeHash').lean()
    assert.match(template?.codeHash ?? '', /^\$2[aby]\$10\$/)
    const { _id, ...copy } = template!
    await OtpModel.collection.insertMany(Array.from({ length: 14 }, () => ({ ...copy, createdAt: new Date(Date.now() - 11_000) })) as never)
    await assert.rejects(issueOtp(user.id, user.email, 'login-2fa'), { code: 'OTP_RATE_LIMITED' })
  })

  it('[NFR-04] OTP hết hạn bị từ chối dù mã đúng', async () => {
    const user = await seedUser()
    const otpId = await issueOtp(user.id, user.email, 'login-2fa')
    await OtpModel.updateOne({ _id: otpId }, { expiresAt: new Date(Date.now() - 1) })
    await assert.rejects(verifyOtp(otpId, latestOtpFor(user.email), 'login-2fa'), { code: 'OTP_EXPIRED' })
  })

  it('[US-79.AC1][US-79.AC2][US-79.AC3] dọn dẹp chỉ xóa bản ghi quá hạn đủ điều kiện', async () => {
    const admin = await seedUser({ role: 'admin' })
    const [oldPending, newPending] = [await seedUser({ status: 'pending', emailVerified: false }), await seedUser({ status: 'pending', emailVerified: false })]
    const age = (days: number) => new Date(Date.now() - days * DAY)
    await UserModel.collection.updateOne({ email: oldPending.email }, { $set: { createdAt: age(8) } })
    const [oldRead, oldUnread] = await NotificationModel.create([
      { userId: admin.id, title: 'cũ đã đọc', message: 'm', isRead: true }, { userId: admin.id, title: 'cũ chưa đọc', message: 'm' },
    ])
    await NotificationModel.collection.updateMany({}, { $set: { updatedAt: age(31) } })
    const query = { pendingDays: 7, notificationDays: 30 }
    const summary = await adminMaintenanceService.getSummary(query)
    assert.deepEqual([summary.counts.pendingUsers, summary.counts.oldReadNotifications], [1, 1])
    assert.equal((await adminMaintenanceService.getCleanableItems('pending_users', query)).items.length, 1)
    const result = await adminMaintenanceService.runCleanup(admin.id, { target: 'all', ...query })
    assert.deepEqual([result.deleted.pendingUsers, result.deleted.oldReadNotifications], [1, 1])
    assert.equal(await UserModel.exists({ _id: oldPending.id }), null)
    assert.ok(await UserModel.exists({ _id: newPending.id }))
    assert.equal(await NotificationModel.exists({ _id: oldRead?._id }), null)
    assert.ok(await NotificationModel.exists({ _id: oldUnread?._id }))
    assert.equal((await adminMaintenanceService.getSummary(query)).totalCleanableItems, 0)
  })

  it('[US-71.AC1] tổng quan chỉ lấy dữ liệu của người dùng, sắp theo thời gian (giới hạn 6/4 mục nằm ở giao diện)', async () => {
    const [me, other] = [await seedUser(), await seedUser()]
    const event = (userId: string, offset: number, extra: Record<string, unknown> = {}) => ({
      userId, title: 'S', entryType: 'event', startDate: new Date(Date.now() + offset), endDate: new Date(Date.now() + offset + 3_600_000),
      recurrence: { frequency: 'none' }, ...extra,
    })
    await EventModel.insertMany([
      ...Array.from({ length: 7 }, (_, index) => event(me.id, (index + 1) * 3_600_000)),
      ...Array.from({ length: 5 }, (_, index) => event(me.id, -(index + 2) * DAY, { entryType: 'task', deadline: new Date(Date.now() - (index + 1) * DAY) })),
      event(other.id, 3_600_000, { title: 'Của người khác' }),
    ])
    const upcoming = await dashboardService.getUpcomingEvents(me.id, { startDate: new Date(), endDate: new Date(Date.now() + 7 * DAY) })
    const mine = upcoming.filter((item) => item.entryType !== 'holiday')
    assert.equal(mine.length, 7)
    assert.ok(mine.every((item) => item.title === 'S'))
    const times = upcoming.map((item) => Date.parse(item.startAt))
    assert.deepEqual(times, [...times].sort((a, b) => a - b))
    const overdue = await dashboardService.getOverdueTasks(me.id)
    assert.equal(overdue.length, 5)
  })
})
