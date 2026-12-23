import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { CalendarCategoryModel } from '@/modules/calendar/models/calendar-category.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, ApiClient as Client, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { waitFor } from '../support/fixtures.js'

const START = '2027-03-10T02:00:00.000Z'
const END = '2027-03-10T03:00:00.000Z'
const eventBody = (calendarId: string | null, extra: Record<string, unknown> = {}) =>
  ({ title: 'Họp nhóm', entryType: 'event', startDate: START, endDate: END, calendarId, ...extra })
const settings = { timeZone: 'Asia/Ho_Chi_Minh', defaultDurationMinutes: 60, reminders: [], archived: false, privacy: 'private' }

describe('API lịch (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let viewer: SeededUser
  let editor: SeededUser
  let admin: SeededUser
  let stranger: SeededUser
  let as: Record<'owner' | 'viewer' | 'editor' | 'admin' | 'stranger', ApiClient>
  let calendarId = ''

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    ;[owner, viewer, editor, admin, stranger] = [await seedUser(), await seedUser(), await seedUser(), await seedUser(), await seedUser()]
    as = {
      owner: clientFor(server.baseUrl, owner), viewer: clientFor(server.baseUrl, viewer), editor: clientFor(server.baseUrl, editor),
      admin: clientFor(server.baseUrl, admin), stranger: clientFor(server.baseUrl, stranger),
    }
    const created = await as.owner.post('/calendar/categories', {
      name: 'Lịch chung', color: '#2563EB', settings,
      sharedWith: [
        { email: viewer.email, role: 'viewer' }, { email: editor.email, role: 'editor' }, { email: admin.email, role: 'admin' },
      ],
    })
    assert.equal(created.status, 201, created.text)
    calendarId = created.body.data.category.id
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  it('[US-15.AC1] tạo sự kiện đúng biên được lưu vào nhóm lịch đã chọn và đọc lại được', async () => {
    const reminders = Array.from({ length: 10 }, (_, index) => ({ method: 'in-app', minutesBefore: index === 9 ? 40_320 : index }))
    const created = await as.owner.post('/calendar/events', eventBody(calendarId, {
      title: 'T'.repeat(150), description: 'D'.repeat(2_000), location: 'L'.repeat(200), onlineMeetingUrl: 'https://meet.example.test/a',
      endDate: START, reminders,
    }))
    assert.equal(created.status, 201, created.text)
    const stored = await EventModel.findById(created.body.data.event.id).lean()
    assert.equal(String(stored?.calendarId), calendarId)
    assert.equal(stored?.reminders.length, 10)
    const list = await as.owner.get(`/calendar/events?from=2027-03-01T00:00:00Z&to=2027-03-31T00:00:00Z&calendarId=${calendarId}`)
    assert.equal(list.status, 200)
    assert.ok(list.body.data.events.some((item: { id: string }) => item.id === created.body.data.event.id))
  })

  it('[US-15.AC5] dữ liệu sai trả lỗi đồng thời cho từng trường và không ghi vào CSDL', async () => {
    const before = await EventModel.countDocuments()
    const result = await as.owner.post('/calendar/events', eventBody(calendarId, {
      title: ' ', description: 'D'.repeat(2_001), location: 'L'.repeat(201), onlineMeetingUrl: 'javascript:alert(1)',
      endDate: '2027-03-10T01:59:59.000Z', reminders: [{ method: 'in-app', minutesBefore: 40_321 }],
    }))
    assert.equal(result.status, 400)
    assert.equal(result.body.code, 'EVENT_VALIDATION_ERROR')
    assert.deepEqual(Object.keys(result.body.fieldErrors).sort(),
      ['description', 'endDate', 'location', 'onlineMeetingUrl', 'reminders', 'title'])
    for (const extra of [
      { title: 'T'.repeat(151) },
      { reminders: Array.from({ length: 11 }, (_, minutesBefore) => ({ method: 'in-app', minutesBefore })) },
      { reminders: [{ method: 'email', minutesBefore: 5 }, { method: 'email', minutesBefore: 5 }] },
    ]) assert.equal((await as.owner.post('/calendar/events', eventBody(calendarId, extra))).status, 400)
    assert.equal(await EventModel.countDocuments(), before)
  })

  it('[US-16.AC1][US-17.AC4][US-28.AC1][US-28.AC4] vai trò chia sẻ quyết định quyền thêm, sửa, xóa sự kiện', async () => {
    const created = await as.editor.post('/calendar/events', eventBody(calendarId, { title: 'Của editor' }))
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.event.id as string
    assert.equal((await as.viewer.post('/calendar/events', eventBody(calendarId))).status, 403)
    assert.equal((await as.viewer.put(`/calendar/events/${id}`, { title: 'Phá' })).status, 403)
    assert.equal((await as.viewer.delete(`/calendar/events/${id}`)).status, 403)
    assert.ok([403, 404].includes((await as.stranger.put(`/calendar/events/${id}`, { title: 'Phá' })).status))
    assert.equal((await EventModel.findById(id).lean())?.title, 'Của editor')
    const updated = await as.admin.put(`/calendar/events/${id}`, { title: 'Đã sửa' })
    assert.equal(updated.status, 200, updated.text)
    assert.equal((await EventModel.findById(id).lean())?.title, 'Đã sửa')
    assert.equal((await as.admin.delete(`/calendar/events/${id}`)).status, 200)
    assert.equal(await EventModel.findById(id), null)
  })

  it('[US-16.AC1][US-17.AC1] chủ nhóm lịch mở, sửa và xóa được sự kiện do thành viên tạo trong lịch của mình', async () => {
    const created = await as.editor.post('/calendar/events', eventBody(calendarId, { title: 'Editor tạo cho chủ lịch' }))
    const id = created.body.data.event.id as string
    assert.deepEqual([
      (await as.owner.get(`/calendar/events/${id}`)).status,
      (await as.owner.put(`/calendar/events/${id}`, { title: 'Chủ lịch sửa' })).status,
      (await as.owner.delete(`/calendar/events/${id}`)).status,
    ], [200, 200, 200])
  })

  it('[US-17.AC2] xóa chuỗi lặp theo từng phạm vi: chỉ lần này, các lần sau, toàn bộ', async () => {
    const created = await as.owner.post('/calendar/events', eventBody(calendarId, { title: 'Chuỗi', recurrence: { frequency: 'daily', interval: 1, count: 5 } }))
    const id = created.body.data.event.id as string
    // API trả bản ghi gốc của chuỗi; giao diện tự khai triển, nên kiểm tra quy tắc đã lưu.
    assert.equal((await as.owner.delete(`/calendar/events/${id}?mode=this&date=2027-03-12T02:00:00.000Z`)).status, 200)
    let stored = await EventModel.findById(id).lean()
    assert.deepEqual(stored?.exceptionDates?.map((date) => new Date(String(date)).toISOString()), ['2027-03-12T02:00:00.000Z'])
    assert.equal(stored?.recurrence?.count, 5)
    assert.equal((await as.owner.delete(`/calendar/events/${id}?mode=following&date=2027-03-13T02:00:00.000Z`)).status, 200)
    stored = await EventModel.findById(id).lean()
    assert.ok(stored?.recurrence?.until && stored.recurrence.until < new Date('2027-03-13T02:00:00.000Z'))
    assert.ok(stored.recurrence.until > new Date('2027-03-11T02:00:00.000Z'))
    assert.equal((await as.owner.delete(`/calendar/events/${id}?mode=all`)).status, 200)
    assert.equal(await EventModel.findById(id), null)
  })

  it('[US-22.AC3][US-33.AC1][US-33.AC2][US-23.AC1] lời mời: chờ → từ chối → tham gia lại → rời, kèm thông báo', async () => {
    const created = await as.owner.post('/calendar/events', eventBody(calendarId, { title: 'Có khách', guests: [{ email: stranger.email }] }))
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.event.id as string
    const status = async () => (await EventModel.findById(id).lean())?.guests?.find((guest) => guest.email === stranger.email)?.status
    assert.equal(await status(), 'pending')
    await waitFor(async () => Boolean(await NotificationModel.exists({ userId: stranger.id, eventId: id, type: 'event_invitation' })))
    assert.equal((await as.stranger.patch(`/calendar/events/${id}/invitations/me`, { status: 'declined' })).status, 200)
    assert.equal(await status(), 'declined')
    assert.equal((await as.stranger.patch(`/calendar/events/${id}/invitations/me`, { status: 'accepted' })).status, 200)
    assert.equal(await status(), 'accepted')
    await waitFor(async () => await NotificationModel.countDocuments({ userId: owner.id, eventId: id, type: 'event_response' }) >= 1)
    assert.equal((await as.stranger.delete(`/calendar/events/${id}/attendees/me`)).status, 200)
    assert.notEqual(await status(), 'accepted')
  })

  it('[US-22.AC4] từ chối khách sai định dạng, không tồn tại, bị khóa và chính mình', async () => {
    const locked = await seedUser({ status: 'locked' })
    for (const [identifier, expected] of [
      ['', 400], ['không hợp lệ!', 400], ['khong-ton-tai', 400], [locked.email, 400], [owner.email, 400],
    ] as const) {
      const result = await as.owner.post('/calendar/guests/resolve', { identifier })
      assert.equal(result.status, expected, `${identifier}: ${result.text}`)
    }
    assert.equal((await as.owner.post('/calendar/guests/resolve', { identifier: viewer.username })).status, 200)
  })

  it('[US-20.AC1][US-20.AC2][US-20.AC3][US-20.AC4][US-20.AC5] liên kết sự kiện: xem, đăng ký, duyệt, chống trùng, thu hồi', async () => {
    const created = await as.owner.post('/calendar/events', eventBody(calendarId, { title: 'Chia sẻ' }))
    const id = created.body.data.event.id as string
    const share = await as.owner.post(`/calendar/events/${id}/share`, {})
    assert.equal(share.status, 200, share.text)
    const token = (share.body.data.shareToken ?? share.body.data.token) as string
    assert.ok(token, share.text)
    assert.equal((await as.stranger.get(`/calendar/shared/${token}`)).status, 200)
    assert.equal((await as.owner.post(`/calendar/shared/${token}/join-requests`, {})).status, 400)
    const join = await as.stranger.post(`/calendar/shared/${token}/join-requests`, { message: 'Cho mình tham gia' })
    assert.equal(join.status, 201, join.text)
    assert.equal((await as.stranger.post(`/calendar/shared/${token}/join-requests`, {})).status, 409)
    const requestId = String((await EventModel.findById(id).lean())?.joinRequests?.[0]?._id)
    const approved = await as.owner.patch(`/calendar/events/${id}/join-requests/${requestId}`, { decision: 'approved' })
    assert.equal(approved.status, 200, approved.text)
    assert.equal((await EventModel.findById(id).lean())?.guests?.[0]?.email, stranger.email)
    assert.equal((await as.owner.delete(`/calendar/events/${id}/share`)).status, 200)
    assert.equal((await as.viewer.get(`/calendar/shared/${token}`)).status, 404)
  })

  it('[US-26.AC1][US-26.AC4][US-26.AC5] nhiệm vụ vào nhóm cố định, chặn hạn chót sai và người ngoài', async () => {
    const task = (extra: Record<string, unknown> = {}) => ({ title: 'Nộp bài', entryType: 'task', startDate: START, endDate: END, ...extra })
    const created = await as.owner.post('/calendar/events', task({
      deadline: END, checklist: Array.from({ length: 50 }, (_, index) => ({ title: `Bước ${index}` })),
    }))
    assert.equal(created.status, 201, created.text)
    const stored = await EventModel.findById(created.body.data.event.id).lean()
    assert.equal(stored?.checklist?.length, 50)
    const category = await CalendarCategoryModel.findById(stored?.calendarId).lean()
    assert.equal(category?.name, 'Nhiệm vụ & Deadline')
    for (const extra of [
      { deadline: '2027-03-10T01:00:00.000Z' },
      { deadline: END, recurrence: { frequency: 'daily', interval: 1 } },
      { checklist: Array.from({ length: 51 }, (_, index) => ({ title: `Bước ${index}` })) },
      { checklist: [{ title: 'x'.repeat(151) }] },
    ]) assert.equal((await as.owner.post('/calendar/events', task(extra))).status, 400)
    const id = created.body.data.event.id as string
    assert.ok([403, 404].includes((await as.stranger.patch(`/calendar/events/${id}/completion`, { isCompleted: true })).status))
    assert.equal((await EventModel.findById(id).lean())?.isCompleted, false)
    assert.equal((await as.owner.patch(`/calendar/events/${id}/completion`, { isCompleted: true })).status, 200)
    assert.equal((await EventModel.findById(id).lean())?.isCompleted, true)
  })

  it('[US-26.AC2][US-19.AC1] sửa nhiệm vụ (đổi tiêu đề, dời thời gian và hạn chót) lưu thành công', async () => {
    const created = await as.owner.post('/calendar/events', { title: 'Nhiệm vụ sửa', entryType: 'task', startDate: START, endDate: END, deadline: END })
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.event.id as string
    const moved = { startDate: '2027-03-12T02:00:00.000Z', endDate: '2027-03-12T03:00:00.000Z', deadline: '2027-03-12T03:00:00.000Z' }
    const updated = await as.owner.put(`/calendar/events/${id}`, { title: 'Nhiệm vụ đã sửa', ...moved })
    assert.equal(updated.status, 200, updated.text)
    const stored = await EventModel.findById(id).lean()
    assert.equal(stored?.title, 'Nhiệm vụ đã sửa')
    assert.equal(new Date(String(stored?.deadline)).toISOString(), moved.deadline)
  })

  it('[US-26.AC1] máy chủ từ chối danh sách kiểm tra con trùng tên', async () => {
    const result = await as.owner.post('/calendar/events', {
      title: 'Trùng mục con', entryType: 'task', startDate: START, endDate: END, checklist: [{ title: 'Đọc' }, { title: 'Đọc' }],
    })
    assert.equal(result.status, 400)
    assert.ok(result.body.fieldErrors.checklist)
    const caseOnly = await as.owner.post('/calendar/events', {
      title: 'Trùng hoa thường', entryType: 'task', startDate: START, endDate: END, checklist: [{ title: 'Đọc sách' }, { title: 'ĐỌC SÁCH' }],
    })
    assert.equal(caseOnly.status, 400)
    assert.equal(await EventModel.countDocuments({ title: { $in: ['Trùng mục con', 'Trùng hoa thường'] } }), 0)
  })

  it('[US-27.AC1][US-27.AC4][US-27.AC5][US-28.AC5][US-28.AC6] nhóm lịch: biên dữ liệu, trùng tên và quyền quản lý', async () => {
    const make = (body: Record<string, unknown>) => as.owner.post('/calendar/categories', { color: '#112233', ...body })
    const ok = await make({ name: 'N'.repeat(100), description: 'd'.repeat(500), settings: { ...settings, defaultDurationMinutes: 5 } })
    assert.equal(ok.status, 201, ok.text)
    assert.equal(String((await CalendarCategoryModel.findById(ok.body.data.category.id).lean())?.userId), owner.id)
    for (const body of [
      { name: '' }, { name: 'N'.repeat(101) }, { name: 'a', description: 'd'.repeat(501) }, { name: 'b', color: 'red' },
      { name: 'c', settings: { ...settings, defaultDurationMinutes: 4 } }, { name: 'd', settings: { ...settings, defaultDurationMinutes: 1_441 } },
      { name: 'e', settings: { ...settings, timeZone: 'Sao/Hoa' } },
    ]) assert.equal((await make(body)).status, 400, JSON.stringify(body))
    const duplicate = await make({ name: 'LỊCH CHUNG' })
    assert.equal(duplicate.status, 409)
    assert.ok(duplicate.body.fieldErrors.name)
    assert.equal((await as.editor.put(`/calendar/categories/${calendarId}`, { name: 'Chiếm' })).status, 403)
    assert.equal((await as.admin.delete(`/calendar/categories/${calendarId}`)).status, 403)
    const taskCategory = await CalendarCategoryModel.findOne({ userId: owner.id, name: 'Nhiệm vụ & Deadline' }).lean()
    assert.equal((await as.owner.delete(`/calendar/categories/${String(taskCategory?._id)}`)).status, 400)
    assert.ok((await as.owner.put(`/calendar/categories/${String(taskCategory?._id)}`, { name: 'Đổi tên' })).status >= 400)
  })

  it('[US-28.AC2][US-28.AC3][US-29.AC1][US-29.AC2][US-29.AC4] lịch công khai: ẩn mục riêng tư, theo dõi, thu hồi', async () => {
    const category = await as.owner.post('/calendar/categories', { name: 'Công khai', color: '#112233', settings: { ...settings, privacy: 'public' } })
    const id = category.body.data.category.id as string
    let token = (await CalendarCategoryModel.findById(id).lean())?.publicToken
    if (!token) {
      assert.equal((await as.owner.post(`/calendar/categories/${id}/public-token`, {})).status, 200)
      token = (await CalendarCategoryModel.findById(id).lean())?.publicToken
    }
    assert.ok(token)
    await as.owner.post('/calendar/events', eventBody(id, { title: 'Mở cửa', visibility: 'public' }))
    await as.owner.post('/calendar/events', eventBody(id, { title: 'BÍ MẬT', visibility: 'private' }))
    const guest = new Client(server.baseUrl)
    const publicView = await guest.get(`/calendar/public/${token}?from=2027-03-01T00:00:00Z&to=2027-03-31T00:00:00Z`)
    assert.equal(publicView.status, 200, publicView.text)
    assert.ok(publicView.text.includes('Mở cửa'))
    assert.ok(!publicView.text.includes('BÍ MẬT'))
    const file = await guest.get(`/calendar/public/${token}/export-file`)
    assert.equal(file.status, 200)
    assert.ok(file.text.startsWith('BEGIN:VCALENDAR') && !file.text.includes('BÍ MẬT'))
    assert.equal((await guest.post(`/calendar/public/${token}/subscribe`, {})).status, 401)
    assert.equal((await as.owner.post(`/calendar/public/${token}/subscribe`, {})).status, 400)
    assert.ok((await as.stranger.post(`/calendar/public/${token}/subscribe`, {})).status < 300)
    assert.equal((await as.stranger.delete(`/calendar/categories/${id}/subscription`)).status, 200)
    assert.ok(await CalendarCategoryModel.exists({ _id: id }))
    assert.equal((await as.owner.put(`/calendar/categories/${id}`, { settings })).status, 200)
    assert.equal((await guest.get(`/calendar/public/${token}`)).status, 404)
  })

  it('[US-30.AC1][US-30.AC2][US-30.AC3][US-31.AC1] nhập/xuất .ics khứ hồi, từ chối tệp rỗng và người chỉ xem', async () => {
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//vi', 'BEGIN:VEVENT', 'UID:1@test', 'DTSTART:20270315T020000Z',
      'DTEND:20270315T030000Z', 'SUMMARY:Ôn thi tiếng Việt', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    const imported = await as.editor.post(`/calendar/categories/${calendarId}/imports`, { icsContent: ics })
    assert.equal(imported.status, 201, imported.text)
    assert.equal(await EventModel.countDocuments({ calendarId, title: 'Ôn thi tiếng Việt' }), 1)
    const exported = await as.viewer.get(`/calendar/categories/${calendarId}/export-file`)
    assert.equal(exported.status, 200)
    assert.match(exported.headers.get('content-type') ?? '', /text\/calendar.*utf-8/i)
    assert.ok(exported.text.includes('Ôn thi tiếng Việt'))
    for (const icsContent of ['', 'không phải ics', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR']) {
      assert.equal((await as.owner.post(`/calendar/categories/${calendarId}/imports`, { icsContent })).status, 400)
    }
    assert.equal((await as.viewer.post(`/calendar/categories/${calendarId}/imports`, { icsContent: ics })).status, 403)
  })

  it('[US-34.AC1][US-34.AC3] thành viên rời lịch mất quyền ngay, chủ sở hữu không rời được', async () => {
    assert.ok((await as.owner.delete(`/calendar/categories/${calendarId}/members/me`)).status >= 400)
    assert.equal((await as.viewer.delete(`/calendar/categories/${calendarId}/members/me`)).status, 200)
    assert.equal((await as.viewer.get(`/calendar/categories/${calendarId}/export-file`)).status, 404)
    const categories = await as.viewer.get('/calendar/categories')
    assert.ok(!categories.body.data.categories.some((item: { id: string }) => item.id === calendarId))
    await waitFor(async () => Boolean(await NotificationModel.exists({ userId: owner.id })))
  })
})
