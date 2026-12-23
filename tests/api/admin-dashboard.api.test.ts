import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import mongoose from 'mongoose'

import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, ApiClient as Client, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer, VALID_PASSWORD,
} from '../support/test-context.js'
import { sentEmails } from '../support/isolated-env.js'
import { waitFor } from '../support/fixtures.js'

describe('API quản trị, tổng quan và thông báo (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let admin: SeededUser
  let user: SeededUser
  let asAdmin: ApiClient
  let asUser: ApiClient

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    ;[admin, user] = [await seedUser({ role: 'admin' }), await seedUser()]
    ;[asAdmin, asUser] = [clientFor(server.baseUrl, admin), clientFor(server.baseUrl, user)]
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const newReport = async (content = 'Vi phạm'): Promise<{ id: string; messageId: string }> => {
    const groupId = new mongoose.Types.ObjectId()
    const message = await ChatMessageModel.create({ groupId, senderId: user.id, clientMessageId: String(new mongoose.Types.ObjectId()), content })
    const report = await ViolationReportModel.create({
      targetType: 'group_message', targetId: message._id, conversationId: groupId, reportedUserId: user.id, contentSnapshot: content,
      messageCreatedAt: new Date(), reporters: [{ userId: admin.id, reasonCategory: 'spam' }],
    })
    return { id: String(report._id), messageId: String(message._id) }
  }

  it('[US-76.AC5][US-78.AC3][US-79.AC4] mọi route quản trị từ chối người dùng thường bằng 403', async () => {
    for (const path of ['/admin/users', '/admin/reports', '/admin/system-health', '/admin/stats/overview', '/admin/stats/export', '/admin/maintenance/summary', '/admin/maintenance/items?target=pending_users']) {
      assert.equal((await asUser.get(path)).status, 403, path)
      assert.equal((await new Client(server.baseUrl).get(path)).status, 401, path)
    }
    assert.equal((await asUser.post('/admin/maintenance/cleanup', { target: 'all' })).status, 403)
  })

  it('[US-75.AC1] tìm kiếm, lọc và phân trang người dùng theo dữ liệu thật', async () => {
    await seedUser({ status: 'locked', fullName: 'Khóa Sẵn' })
    const locked = await asAdmin.get('/admin/users?status=locked')
    assert.equal(locked.status, 200)
    assert.deepEqual(locked.body.data.items.map((item: { fullName: string }) => item.fullName), ['Khóa Sẵn'])
    const found = await asAdmin.get(`/admin/users?search=${encodeURIComponent(user.email)}`)
    assert.equal(found.body.data.items.length, 1)
    assert.ok(!found.text.includes('passwordHash'))
    assert.equal((await asAdmin.get('/admin/users?limit=1&page=2')).body.data.items.length, 1)
  })

  it('[US-75.AC2][US-02.AC8] khóa: biên lý do 4/5/500/501, thu hồi phiên, gửi email, chặn đăng nhập rồi mở lại', async () => {
    const target = await seedUser()
    const session = new Client(server.baseUrl)
    const login = (client: ApiClient) => client.post('/auth/sessions', { identifier: target.email, password: VALID_PASSWORD })
    assert.equal((await login(session)).status, 200)
    const lock = (reason: string) => asAdmin.patch(`/admin/users/${target.id}/lock`, { reason })
    assert.equal((await lock('abcd')).status, 400)
    assert.equal((await lock('a'.repeat(501))).status, 400)
    assert.equal((await lock('abcde')).status, 200)
    assert.equal((await UserModel.findById(target.id).lean())?.status, 'locked')
    assert.ok((await session.patch('/auth/sessions/current')).status >= 401)
    await waitFor(() => sentEmails.some((mail) => mail.to === target.email))
    assert.ok((await login(new Client(server.baseUrl))).status >= 400)
    assert.equal((await asAdmin.patch(`/admin/users/${target.id}/unlock`)).status, 200)
    assert.equal((await login(new Client(server.baseUrl))).status, 200)
  })

  it('[US-75.AC3][US-75.AC4][US-75.AC5] đổi vai trò, thu hồi phiên và các thao tác tự áp dụng bị từ chối', async () => {
    const target = await seedUser()
    const role = (id: string, value: string) => asAdmin.patch(`/admin/users/${id}/role`, { role: value })
    assert.equal((await role(target.id, 'user')).status >= 400, true)
    assert.equal((await role(target.id, 'admin')).status, 200)
    assert.ok((await asAdmin.patch(`/admin/users/${target.id}/lock`, { reason: 'Khóa quản trị viên' })).status >= 400)
    assert.equal((await role(target.id, 'user')).status, 200)
    assert.equal((await UserModel.findById(target.id).lean())?.role, 'user')
    for (const attempt of [role(admin.id, 'user'), asAdmin.patch(`/admin/users/${admin.id}/lock`, { reason: 'Tự khóa mình' }), asAdmin.post(`/admin/users/${admin.id}/revoke-sessions`)]) {
      assert.ok((await attempt).status >= 400)
    }
    const pending = await seedUser({ status: 'pending', emailVerified: false })
    assert.ok((await role(pending.id, 'admin')).status >= 400)
    assert.equal((await asAdmin.post(`/admin/users/${target.id}/revoke-sessions`)).status, 200)
  })

  it('[US-76.AC1][US-76.AC2][US-76.AC4] xử lý đơn lẻ: chi tiết, bắt ghi chú, gỡ nội dung và chống xử lý lặp', async () => {
    const report = await newReport()
    const detail = await asAdmin.get(`/admin/reports/${report.id}`)
    assert.equal(detail.status, 200, detail.text)
    assert.ok(detail.text.includes('Vi phạm'))
    const resolve = (body: Record<string, unknown>) => asAdmin.post(`/admin/reports/${report.id}/resolve`, body)
    assert.equal((await resolve({ action: 'warn_user', resolutionNote: 'ngắn' })).status, 400)
    assert.equal((await resolve({ action: 'delete_content' })).status, 200)
    assert.equal((await ChatMessageModel.findById(report.messageId).lean())?.isDeletedByAdmin, true)
    assert.equal((await ViolationReportModel.findById(report.id).lean())?.status, 'resolved')
    assert.ok((await resolve({ action: 'dismiss' })).status >= 400)
  })

  it('[US-76.AC3] xử lý hàng loạt: tối đa 50, không cho khóa, báo đúng số lượng', async () => {
    const reports = [await newReport('A'), await newReport('B')]
    const bulk = (reportIds: string[], action: string) => asAdmin.post('/admin/reports/bulk-resolve', { reportIds, action })
    assert.equal((await bulk(reports.map((item) => item.id), 'lock_user')).status, 400)
    assert.equal((await bulk(Array.from({ length: 51 }, () => String(new mongoose.Types.ObjectId())), 'dismiss')).status, 400)
    const result = await bulk(reports.map((item) => item.id), 'dismiss')
    assert.equal(result.status, 200, result.text)
    assert.equal(await ViolationReportModel.countDocuments({ _id: { $in: reports.map((item) => item.id) }, status: 'dismissed' }), 2)
  })

  it('[US-77.AC1][US-77.AC2][US-77.AC3] thống kê: khoảng hợp lệ, khoảng sai bị từ chối, CSV tải được', async () => {
    assert.equal((await asAdmin.get('/admin/stats/overview')).status, 200)
    const custom = (query: string) => asAdmin.get(`/admin/stats/overview?preset=custom&${query}`)
    // Đúng 365 ngày (tính cả hai đầu) là hợp lệ, 366 ngày thì không.
    assert.equal((await custom('from=2025-01-01&to=2025-12-31')).status, 200)
    for (const [query, field] of [
      ['', 'from'], ['from=2026-02-01&to=2026-01-01', 'from'], ['from=2025-01-01&to=2026-01-01', 'to'],
    ] as const) {
      const result = await custom(query)
      assert.equal(result.status, 400, query)
      assert.ok(result.body.fieldErrors[field], query)
    }
    const csv = await asAdmin.get('/admin/stats/export')
    assert.equal(csv.status, 200)
    assert.match(csv.headers.get('content-type') ?? '', /text\/csv/)
  })

  it('[US-78.AC1][US-78.AC2][NFR-10] trạng thái hệ thống: MongoDB có độ trễ, dịch vụ chưa cấu hình không báo bình thường', async () => {
    const result = await asAdmin.get('/admin/system-health')
    assert.equal(result.status, 200)
    const byKey = Object.fromEntries(result.body.data.services.map((item: { key: string }) => [item.key, item]))
    assert.deepEqual(Object.keys(byKey).sort(), ['email', 'googleOAuth', 'mongodb', 'socketIo'])
    assert.equal(byKey.mongodb.status, 'healthy')
    assert.ok(byKey.mongodb.latencyMs >= 1)
    assert.equal(byKey.googleOAuth.status, 'unconfigured')
    assert.notEqual(byKey.socketIo.status, 'healthy')
    assert.notEqual(result.body.data.overallStatus, 'healthy')
  })

  it('[US-78.AC2][NFR-10] dịch vụ email không phản hồi thì không được báo hoạt động bình thường', async () => {
    const guarded = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      if (String(input).includes('api.resend.com')) throw new TypeError('fetch failed')
      return guarded(input, init)
    }
    try {
      const result = await asAdmin.get('/admin/system-health')
      assert.notEqual(result.body.data.services.find((item: { key: string }) => item.key === 'email').status, 'healthy')
    } finally {
      globalThis.fetch = guarded
    }
  })

  it('[US-71.AC1][US-71.AC3][US-71.AC4] tổng quan: mốc thời gian hợp lệ, tùy chỉnh sai bị từ chối, tài khoản mới nhận số 0', async () => {
    const fresh = clientFor(server.baseUrl, await seedUser())
    for (const preset of ['today', '7days', 'month', 'quarter']) assert.equal((await fresh.get(`/dashboard/stats?preset=${preset}`)).status, 200)
    for (const query of ['startDate=2026-01-02', 'startDate=2026-01-02&endDate=2026-01-01', 'startDate=2026-02-30&endDate=2026-03-01']) {
      const result = await fresh.get(`/dashboard/stats?${query}`)
      assert.equal(result.status, 400)
      assert.equal(result.body.code, 'INVALID_DATE_RANGE')
    }
    for (const path of ['upcoming-events', 'deadlines', 'overdue-tasks', 'recent-notes', 'unread-messages', 'connections', 'analytics', 'activity-log']) {
      assert.equal((await fresh.get(`/dashboard/${path}`)).status, 200, path)
    }
  })

  it('[US-73.AC1][US-73.AC2][US-73.AC3] thông báo: tối đa 50, đánh dấu một/tất cả, không đụng của người khác', async () => {
    const other = await seedUser()
    await NotificationModel.insertMany(Array.from({ length: 55 }, (_, index) => ({ userId: user.id, title: `T${index}`, message: 'm' })))
    const foreign = await NotificationModel.create({ userId: other.id, title: 'Của người khác', message: 'm' })
    const list = await asUser.get('/notifications')
    assert.equal(list.body.data.notifications.length, 50)
    const id = list.body.data.notifications[0].id as string
    assert.equal((await asUser.patch(`/notifications/${id}`, { isRead: true })).status, 200)
    assert.equal((await NotificationModel.findById(id).lean())?.isRead, true)
    assert.equal((await asUser.patch('/notifications', { isRead: true })).status, 200)
    assert.equal(await NotificationModel.countDocuments({ userId: user.id, isRead: false }), 0)
    await asUser.patch(`/notifications/${String(foreign._id)}`, { isRead: true })
    assert.equal((await NotificationModel.findById(foreign._id).lean())?.isRead, false)
  })
})
