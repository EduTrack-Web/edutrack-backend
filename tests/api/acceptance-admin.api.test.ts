import { skipWithoutMongo, sentEmails } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Types } from 'mongoose'

import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import { OtpModel } from '@/modules/auth/models/otp.model.js'
import { SessionModel } from '@/modules/auth/models/session.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, ApiClient as Client, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer, VALID_PASSWORD,
} from '../support/test-context.js'
import { waitFor } from '../support/fixtures.js'

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY)

describe('Nghiệm thu Quản trị (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let admin: SeededUser
  let asAdmin: ApiClient

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    admin = await seedUser({ role: 'admin' })
    asAdmin = clientFor(server.baseUrl, admin)
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const signedIn = async (user: SeededUser) => {
    const client = new Client(server.baseUrl)
    assert.equal((await client.post('/auth/sessions', { identifier: user.email, password: VALID_PASSWORD })).status, 200)
    return client
  }
  const liveSessions = (userId: string) => SessionModel.countDocuments({ userId, revokedAt: { $exists: false } })
  const newReport = async (reportedUserId: string) => {
    const groupId = new Types.ObjectId()
    const message = await ChatMessageModel.create({ groupId, senderId: reportedUserId, clientMessageId: String(new Types.ObjectId()), content: 'Vi phạm' })
    const report = await ViolationReportModel.create({
      targetType: 'group_message', targetId: message._id, conversationId: groupId, reportedUserId, contentSnapshot: 'Vi phạm',
      messageCreatedAt: new Date(), reporters: [{ userId: admin.id, reasonCategory: 'spam' }],
    })
    return String(report._id)
  }

  it('[US-75.AC3][US-75.AC4] hạ quyền và thu hồi phiên vô hiệu mọi phiên trong CSDL, người dùng được báo', async () => {
    const target = await seedUser()
    assert.equal((await asAdmin.patch(`/admin/users/${target.id}/role`, { role: 'admin' })).status, 200)
    const session = await signedIn(target)
    assert.equal((await asAdmin.patch(`/admin/users/${target.id}/role`, { role: 'user' })).status, 200)
    assert.equal(await liveSessions(target.id), 0)
    assert.ok((await session.patch('/auth/sessions/current')).status >= 401)

    const again = await signedIn(target)
    assert.equal(await liveSessions(target.id), 1)
    const revoked = await asAdmin.post(`/admin/users/${target.id}/revoke-sessions`)
    assert.equal(revoked.status, 200, revoked.text)
    assert.equal(await liveSessions(target.id), 0)
    assert.ok((await again.patch('/auth/sessions/current')).status >= 401)
    await waitFor(async () => Boolean(await NotificationModel.exists({ userId: target.id, 'metadata.revokedCount': 1 })))
  })

  it('[US-76.AC2] bỏ qua, cảnh cáo và khóa tài khoản từ báo cáo đều chuyển trạng thái đúng', async () => {
    const resolve = async (body: Record<string, unknown>) => {
      const user = await seedUser()
      const id = await newReport(user.id)
      const result = await asAdmin.post(`/admin/reports/${id}/resolve`, body)
      assert.equal(result.status, 200, result.text)
      return { user, report: await ViolationReportModel.findById(id).lean() }
    }
    assert.equal((await resolve({ action: 'dismiss' })).report?.status, 'dismissed')
    const warned = await resolve({ action: 'warn_user', resolutionNote: 'Nhắc lần một' })
    assert.equal(warned.report?.status, 'resolved')
    await waitFor(async () => Boolean(await NotificationModel.exists({ userId: warned.user.id })))
    const locked = await resolve({ action: 'lock_user', lockReason: 'Vi phạm nhiều lần' })
    assert.equal(locked.report?.status, 'resolved')
    assert.equal((await UserModel.findById(locked.user.id).lean())?.status, 'locked')
    await waitFor(() => sentEmails.some((mail) => mail.to === locked.user.email))
    const own = await newReport(admin.id)
    assert.ok((await asAdmin.post(`/admin/reports/${own}/resolve`, { action: 'lock_user', lockReason: 'Tự khóa mình' })).status >= 400)
  })

  it('[US-76.AC3] xử lý hàng loạt đếm riêng mục đã xử lý, bị bỏ qua', async () => {
    const user = await seedUser()
    const [fresh, handled] = [await newReport(user.id), await newReport(user.id)]
    await asAdmin.post(`/admin/reports/${handled}/resolve`, { action: 'dismiss' })
    const result = await asAdmin.post('/admin/reports/bulk-resolve', {
      reportIds: [fresh, handled, String(new Types.ObjectId())], action: 'dismiss',
    })
    assert.equal(result.status, 200, result.text)
    const { resolvedCount, skippedCount, failedCount } = result.body.data
    assert.deepEqual([resolvedCount, skippedCount, failedCount], [1, 2, 0])
  })

  it('[US-77.AC1] số liệu người dùng và tính năng khớp dữ liệu thật; chia theo ngày hoặc tháng', async () => {
    const user = await seedUser()
    await EventModel.create([
      { userId: user.id, title: 'Sự kiện', entryType: 'event', startDate: ago(1), endDate: ago(1) },
      { userId: user.id, title: 'Xong', entryType: 'task', startDate: ago(1), endDate: ago(1), isCompleted: true },
      { userId: user.id, title: 'Chưa', entryType: 'task', startDate: ago(1), endDate: ago(1) },
    ])
    await NoteModel.create({ ownerId: user.id, title: 'Ghi chú' })
    const result = await asAdmin.get('/admin/stats/overview?preset=30d')
    assert.equal(result.status, 200, result.text)
    const { users, features, range, timeseries } = result.body.data
    const count = (filter: Record<string, unknown>) => UserModel.countDocuments(filter)
    assert.deepEqual(
      [users.total, users.active, users.pending, users.locked],
      [await count({}), await count({ status: 'active' }), await count({ status: 'pending' }), await count({ status: 'locked' })],
    )
    assert.deepEqual(
      [features.eventsCreated, features.tasksCreated, features.tasksCompleted, features.taskCompletionRate, features.notesCreated],
      [await EventModel.countDocuments({ entryType: 'event' }), 2, 1, 50, await NoteModel.countDocuments({})],
    )
    assert.equal(features.messagesSent, await ChatMessageModel.countDocuments({}))
    assert.deepEqual([range.granularity, timeseries.length >= 30], ['day', true])
    const wide = await asAdmin.get('/admin/stats/overview?preset=90d')
    assert.equal(wide.body.data.range.granularity, 'month')
  })

  it('[US-79.AC1] đếm đúng bản ghi đủ điều kiện theo từng ngưỡng ngày', async () => {
    const summary = async (query: string) => {
      const result = await asAdmin.get(`/admin/maintenance/summary?${query}`)
      assert.equal(result.status, 200, result.text)
      return result.body.data.counts as Record<string, number>
    }
    const owner = await seedUser()
    const before = await summary('')
    for (const days of [8, 15, 31]) {
      const pending = await seedUser({ status: 'pending', emailVerified: false })
      await UserModel.collection.updateOne({ _id: new Types.ObjectId(pending.id) }, { $set: { createdAt: ago(days) } })
    }
    for (const days of [31, 61, 91]) {
      await NotificationModel.collection.insertOne({ userId: new Types.ObjectId(owner.id), title: 't', message: 'm', isRead: true, updatedAt: ago(days) })
    }
    const base = { userId: new Types.ObjectId(owner.id) }
    await SessionModel.collection.insertMany([
      { ...base, tokenHash: 'a', expiresAt: ago(1) }, { ...base, tokenHash: 'b', expiresAt: ago(-1), revokedAt: new Date() },
    ])
    await OtpModel.collection.insertOne({ ...base, purpose: 'registration', codeHash: 'x', expiresAt: ago(1) })
    await NoteModel.create({ ownerId: base.userId, title: 'rác', deletedAt: ago(31), purgeAt: ago(1) })
    const after = await summary('')
    const added = Object.fromEntries(Object.entries(after).map(([key, value]) => [key, value - (before[key] ?? 0)]))
    assert.deepEqual(added, { pendingUsers: 3, expiredSessions: 2, expiredOtps: 1, expiredTrashedNotes: 1, oldReadNotifications: 3 })
    for (const [days, expected] of [[14, 2], [30, 1]] as const) assert.equal((await summary(`pendingDays=${days}`)).pendingUsers, expected)
    for (const [days, expected] of [[60, 2], [90, 1]] as const) {
      assert.equal((await summary(`notificationDays=${days}`)).oldReadNotifications, expected)
    }
  })

  it('[US-79.AC3] dọn riêng từng mục, mỗi lượt tối đa 50 ghi chú thùng rác', async () => {
    const owner = new Types.ObjectId((await seedUser()).id)
    await NoteModel.insertMany(Array.from({ length: 55 }, () => ({ ownerId: owner, title: 'rác', deletedAt: ago(31), purgeAt: ago(1) })))
    const eligible = await NoteModel.countDocuments({ deletedAt: { $ne: null }, purgeAt: { $lte: new Date() } })
    const oldNotices = await NotificationModel.countDocuments({ isRead: true, updatedAt: { $lt: ago(30) } })
    const clean = async (target: string) => {
      const result = await asAdmin.post('/admin/maintenance/cleanup', { target })
      assert.equal(result.status, 200, result.text)
      return result.body.data.deleted as Record<string, number>
    }
    const notes = await clean('expired_notes')
    assert.deepEqual([notes.expiredTrashedNotes, notes.total], [50, 50])
    assert.equal(await NoteModel.countDocuments({ deletedAt: { $ne: null }, purgeAt: { $lte: new Date() } }), eligible - 50)
    assert.equal(await NotificationModel.countDocuments({ isRead: true, updatedAt: { $lt: ago(30) } }), oldNotices)
    assert.equal((await clean('old_notifications')).oldReadNotifications, oldNotices)
  })
})
