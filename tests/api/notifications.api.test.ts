import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'

import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'

interface Item { id: string; title: string; isRead: boolean }

describe('API trang thông báo (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let user: SeededUser
  let other: SeededUser
  let api: ApiClient

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    ;[user, other] = [await seedUser(), await seedUser()]
    api = clientFor(server.baseUrl, user)
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })
  beforeEach(async () => { await NotificationModel.deleteMany({}) })

  const add = async (title: string, fields: Record<string, unknown> = {}): Promise<string> =>
    String((await NotificationModel.create({ userId: user.id, title, message: 'm', ...fields }))._id)
  const titles = async (query = ''): Promise<string[]> =>
    (await api.get(`/notifications/history${query}`)).body.data.notifications.map((item: Item) => item.title).sort()
  const remaining = async (): Promise<string[]> => (await NotificationModel.find({ userId: user.id }).lean()).map((item) => item.title).sort()

  const addOneOfEach = async () => ({
    calendar: await add('Lịch', { type: 'event_reminder', link: '/calendar' }),
    chat: await add('Chat', { type: 'friend_request', link: '/chat/requests' }),
    notes: await add('Ghi chú', { type: 'system', link: '/notes/abc?share=1' }),
    system: await add('Hệ thống', { type: 'system', link: '/account', isRead: true }),
  })

  it('lọc theo nhóm, theo chưa đọc và đếm số chưa đọc của từng nhóm', async () => {
    await addOneOfEach()
    await NotificationModel.create({ userId: other.id, title: 'Của người khác', message: 'm' })
    assert.deepEqual(await titles(), ['Chat', 'Ghi chú', 'Hệ thống', 'Lịch'].sort())
    assert.deepEqual(await titles('?group=calendar'), ['Lịch'])
    assert.deepEqual(await titles('?group=chat'), ['Chat'])
    assert.deepEqual(await titles('?group=notes'), ['Ghi chú'])
    assert.deepEqual(await titles('?group=system'), ['Hệ thống'])
    assert.deepEqual(await titles('?group=system&unread=true'), [])
    const { unreadCounts } = (await api.get('/notifications/history')).body.data
    assert.deepEqual(unreadCounts, { all: 3, calendar: 1, chat: 1, notes: 1, system: 0 })
  })

  it('tải tiếp không trùng, không sót kể cả khi nhiều thông báo cùng thời điểm', async () => {
    const createdAt = new Date()
    await NotificationModel.insertMany(Array.from({ length: 65 }, (_, index) => ({ userId: user.id, title: `T${index}`, message: 'm', createdAt })))
    const seen = new Set<string>()
    let cursor: string | null = ''
    let pages = 0
    while (cursor !== null) {
      const { data } = (await api.get(`/notifications/history?before=${encodeURIComponent(cursor)}`)).body as { data: { notifications: Item[]; nextCursor: string | null } }
      for (const item of data.notifications) {
        assert.equal(seen.has(item.id), false)
        seen.add(item.id)
      }
      cursor = data.nextCursor
      pages += 1
    }
    assert.equal(seen.size, 65)
    assert.equal(pages, 3)
  })

  it('đánh dấu đã đọc, chưa đọc và xóa nhiều chỉ tác động thông báo của mình', async () => {
    const mine = await add('Của tôi')
    const kept = await add('Giữ lại')
    const foreign = String((await NotificationModel.create({ userId: other.id, title: 'Của người khác', message: 'm' }))._id)
    const isRead = async (id: string) => (await NotificationModel.findById(id).lean())?.isRead

    assert.equal((await api.patch('/notifications', { notificationIds: [mine, foreign], isRead: true })).status, 200)
    assert.deepEqual([await isRead(mine), await isRead(kept), await isRead(foreign)], [true, false, false])
    assert.equal((await api.patch('/notifications', { notificationIds: [mine], isRead: false })).status, 200)
    assert.equal(await isRead(mine), false)

    const deleted = await api.post('/notifications/delete', { notificationIds: [mine, foreign] })
    assert.equal(deleted.body.data.deletedCount, 1)
    assert.deepEqual(await remaining(), ['Giữ lại'])
    assert.equal(await isRead(foreign), false)
  })

  it('đọc tất cả theo nhóm; xóa đã đọc giữ thông báo chưa đọc và lời mời chưa trả lời', async () => {
    await addOneOfEach()
    await add('Lời mời chờ', { type: 'event_invitation', isRead: true, metadata: { status: 'pending' } })
    await add('Lời mời xong', { type: 'event_invitation', isRead: true, metadata: { status: 'accepted' } })

    assert.equal((await api.patch('/notifications', { isRead: true, group: 'calendar' })).status, 200)
    assert.deepEqual((await api.get('/notifications/history')).body.data.unreadCounts, { all: 2, calendar: 0, chat: 1, notes: 1, system: 0 })
    assert.equal((await api.delete('/notifications/read?group=calendar')).body.data.deletedCount, 2)
    assert.deepEqual(await remaining(), ['Chat', 'Ghi chú', 'Hệ thống', 'Lời mời chờ'].sort())
    assert.equal((await api.delete('/notifications/read')).body.data.deletedCount, 1)
    assert.deepEqual(await remaining(), ['Chat', 'Ghi chú', 'Lời mời chờ'].sort())
  })

  it('từ chối dữ liệu sai và người chưa đăng nhập', async () => {
    const id = await add('A')
    for (const query of ['?group=khac', '?before=abc', '?limit=0', '?limit=201']) {
      assert.equal((await api.get(`/notifications/history${query}`)).status, 422, query)
    }
    for (const notificationIds of [[], ['x'], [{ $ne: null }], Array.from({ length: 201 }, () => id), 'a']) {
      assert.equal((await api.post('/notifications/delete', { notificationIds })).status, 422)
      assert.equal((await api.patch('/notifications', { notificationIds, isRead: true })).status, 422)
    }
    assert.equal((await api.patch('/notifications', { notificationIds: [id] })).status, 422)
    assert.equal((await api.patch('/notifications', { isRead: false })).status, 422)
    assert.equal((await api.delete('/notifications/read?group=khac')).status, 422)
    assert.equal((await fetch(`${server.baseUrl}/notifications/history`)).status, 401)
    assert.deepEqual(await remaining(), ['A'])
  })
})
