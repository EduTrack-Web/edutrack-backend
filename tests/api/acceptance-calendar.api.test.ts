import { skipWithoutMongo, sentEmails } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Types } from 'mongoose'

import { CalendarCategoryModel } from '@/modules/calendar/models/calendar-category.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { GoogleCalendarConflictModel } from '@/modules/calendar/models/google-calendar-conflict.model.js'
import { GoogleCalendarIntegrationModel } from '@/modules/calendar/models/google-calendar-integration.model.js'
import { GoogleSyncJobModel } from '@/modules/calendar/models/google-sync-job.model.js'
import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, ApiClient as Client, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { waitFor } from '../support/fixtures.js'

const START = '2027-04-12T02:00:00.000Z'
const END = '2027-04-12T03:00:00.000Z'
const RANGE = 'from=2027-04-01T00:00:00Z&to=2027-04-30T00:00:00Z'
const settings = { timeZone: 'Asia/Ho_Chi_Minh', defaultDurationMinutes: 60, reminders: [], archived: false, privacy: 'private' }

describe('Nghiệm thu Lịch (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let member: SeededUser
  let viewer: SeededUser
  let guest: SeededUser
  let other: SeededUser
  let as: Record<'owner' | 'member' | 'viewer' | 'guest' | 'other', ApiClient>
  let calendarId = ''

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    ;[owner, member, viewer, guest, other] = [await seedUser(), await seedUser(), await seedUser(), await seedUser(), await seedUser()]
    as = {
      owner: clientFor(server.baseUrl, owner), member: clientFor(server.baseUrl, member), viewer: clientFor(server.baseUrl, viewer),
      guest: clientFor(server.baseUrl, guest), other: clientFor(server.baseUrl, other),
    }
    calendarId = await newCalendar('Nghiệm thu', { sharedWith: [{ email: viewer.email, role: 'viewer' }] })
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const newCalendar = async (name: string, extra: Record<string, unknown> = {}) => {
    const result = await as.owner.post('/calendar/categories', { name, color: '#2563EB', settings, ...extra })
    assert.equal(result.status, 201, result.text)
    return result.body.data.category.id as string
  }
  const newEvent = async (extra: Record<string, unknown> = {}) => {
    const result = await as.owner.post('/calendar/events', {
      title: 'Sự kiện', entryType: 'event', startDate: START, endDate: END, calendarId, ...extra,
    })
    assert.equal(result.status, 201, result.text)
    return result.body.data.event.id as string
  }
  const stored = (id: string) => EventModel.findById(id).lean()
  const guestOf = async (id: string, email: string) => (await stored(id))?.guests?.find((item) => item.email === email)
  const notified = (userId: string, type: string, filter: Record<string, unknown> = {}) =>
    NotificationModel.countDocuments({ userId, type, ...filter } as Record<string, unknown>)

  it('[US-16.AC2] khách có quyền chỉnh sửa lưu được nội dung nhưng không chuyển được nhóm lịch', async () => {
    const id = await newEvent({ guests: [{ email: guest.email, canModify: true }] })
    const secondCalendar = await newCalendar('Lịch khác')
    const result = await as.guest.put(`/calendar/events/${id}`, { title: 'Khách sửa', calendarId: secondCalendar })
    assert.equal(result.status, 200, result.text)
    const event = await stored(id)
    assert.equal(event?.title, 'Khách sửa')
    assert.equal(String(event?.calendarId), calendarId)
  })

  it('[US-16.AC3] khách chỉ được mời người khác: chỉ lưu khách mới với quyền mặc định', async () => {
    const id = await newEvent({ guests: [{ email: guest.email, canModify: false, canInviteOthers: true }] })
    const result = await as.guest.put(`/calendar/events/${id}`, {
      title: 'Không được đổi',
      guests: [{ email: guest.email }, { email: other.email, role: 'editor', canModify: true }],
    })
    assert.equal(result.status, 200, result.text)
    assert.equal((await stored(id))?.title, 'Sự kiện')
    const added = await guestOf(id, other.email)
    assert.deepEqual(
      { role: added?.role, canModify: added?.canModify, status: added?.status },
      { role: 'viewer', canModify: false, status: 'pending' },
    )
  })

  it('[US-17.AC4] khách được chỉnh sửa và thành viên chỉ xem đều không xóa được sự kiện', async () => {
    const id = await newEvent({ guests: [{ email: guest.email, canModify: true }] })
    for (const client of [as.guest, as.viewer]) {
      const result = await client.delete(`/calendar/events/${id}`)
      assert.equal(result.status, 403, result.text)
    }
    assert.ok(await stored(id))
  })

  it('[US-20.AC1] tạo lại mã chia sẻ làm liên kết cũ hết hiệu lực; nhiệm vụ không chia sẻ được', async () => {
    const id = await newEvent()
    const first = (await as.owner.post(`/calendar/events/${id}/share`, {})).body.data.shareToken as string
    const second = (await as.owner.post(`/calendar/events/${id}/share`, { regenerate: true })).body.data.shareToken as string
    assert.notEqual(second, first)
    assert.equal((await as.other.get(`/calendar/shared/${first}`)).status, 404)
    assert.equal((await as.other.get(`/calendar/shared/${second}`)).status, 200)
    const task = await as.owner.post('/calendar/events', { title: 'Việc', entryType: 'task', startDate: START, endDate: END })
    assert.equal((await as.owner.post(`/calendar/events/${task.body.data.event.id}/share`, {})).status, 400)
  })

  it('[US-20.AC2] trang chia sẻ không lộ khách mời; lời nhắn cắt ở 300 ký tự; hủy đăng ký được', async () => {
    const id = await newEvent({ title: 'Mở đăng ký', guests: [{ email: guest.email }] })
    const token = (await as.owner.post(`/calendar/events/${id}/share`, {})).body.data.shareToken as string
    const preview = await as.other.get(`/calendar/shared/${token}`)
    assert.equal(preview.body.data.event.viewerStatus, 'none')
    assert.ok(!preview.text.includes(guest.email) && !preview.text.includes(owner.email))
    const join = await as.other.post(`/calendar/shared/${token}/join-requests`, { message: 'a'.repeat(301) })
    assert.equal(join.status, 201, join.text)
    assert.equal((await stored(id))?.joinRequests?.[0]?.message?.length, 300)
    assert.equal((await as.other.delete(`/calendar/shared/${token}/join-requests/me`)).status, 200)
    assert.equal((await stored(id))?.joinRequests?.length, 0)
  })

  it('[US-20.AC3] duyệt đăng ký thêm khách quyền xem và được mời; từ chối thì không thêm; đều có thông báo', async () => {
    const id = await newEvent({ title: 'Chờ duyệt' })
    const token = (await as.owner.post(`/calendar/events/${id}/share`, {})).body.data.shareToken as string
    for (const [client, user, decision] of [[as.guest, guest, 'approved'], [as.other, other, 'rejected']] as const) {
      const join = await client.post(`/calendar/shared/${token}/join-requests`, {})
      assert.equal(join.status, 201, join.text)
      const result = await as.owner.patch(`/calendar/events/${id}/join-requests/${join.body.data.requestId}`, { decision })
      assert.equal(result.status, 200, result.text)
      await waitFor(async () => await notified(user.id, 'event_join_response', { eventId: id }) === 1)
    }
    const approved = await guestOf(id, guest.email)
    assert.deepEqual(
      { role: approved?.role, canModify: approved?.canModify, canInviteOthers: approved?.canInviteOthers, status: approved?.status },
      { role: 'viewer', canModify: false, canInviteOthers: true, status: 'accepted' },
    )
    assert.equal(await guestOf(id, other.email), undefined)
    assert.equal((await as.other.get(`/calendar/shared/${token}`)).body.data.event.viewerStatus, 'rejected')
  })

  it('[US-20.AC5] người đã tham gia hoặc đã được mời không đăng ký trùng được', async () => {
    const id = await newEvent({ guests: [{ email: guest.email }] })
    const token = (await as.owner.post(`/calendar/events/${id}/share`, {})).body.data.shareToken as string
    const join = () => as.guest.post(`/calendar/shared/${token}/join-requests`, {})
    assert.equal((await join()).body.code, 'INVITATION_PENDING')
    assert.equal((await as.guest.patch(`/calendar/events/${id}/invitations/me`, { status: 'accepted' })).status, 200)
    assert.equal((await join()).body.code, 'ALREADY_PARTICIPANT')
  })

  it('[US-22.AC1] mời bằng email hoặc tên đăng nhập, chờ phản hồi, phân được ba mức quyền', async () => {
    const id = await newEvent({
      guests: [
        { email: guest.username, canInviteOthers: false },
        { email: other.email, canInviteOthers: true },
        { email: member.email, role: 'editor', canModify: true },
      ],
    })
    assert.deepEqual(
      (await stored(id))?.guests?.map((item) => [item.email, item.status, item.canModify, item.canInviteOthers]),
      [[guest.email, 'pending', false, false], [other.email, 'pending', false, true], [member.email, 'pending', true, true]],
    )
  })

  it('[US-22.AC2][US-22.AC3] luôn có thông báo trong ứng dụng; chỉ gửi email khi bật tùy chọn', async () => {
    const mailsTo = (email: string) => sentEmails.filter((mail) => JSON.stringify(mail).includes(email)).length
    for (const [sendInviteEmails, expectedMails] of [[undefined, 0], [true, 1]] as const) {
      const user = await seedUser()
      const created = await newEvent({ guests: [{ email: user.email }], sendInviteEmails })
      await waitFor(async () => await notified(user.id, 'event_invitation', { eventId: created }) === 1)
      const existing = await seedUser()
      const updated = await as.owner.put(`/calendar/events/${created}`, {
        guests: [{ email: user.email }, { email: existing.email }], sendInviteEmails,
      })
      assert.equal(updated.status, 200, updated.text)
      await waitFor(async () => await notified(existing.id, 'event_invitation', { eventId: created }) === 1)
      await new Promise((resolve) => setTimeout(resolve, 200))
      assert.equal(mailsTo(user.email), expectedMails)
      assert.equal(mailsTo(existing.email), expectedMails)
    }
  })

  it('[US-22.AC4][US-22.AC5] khách trùng chỉ lưu một lần; gỡ khách xóa thông báo lời mời', async () => {
    const id = await newEvent({ guests: [{ email: guest.email }, { email: guest.username }, { email: guest.email.toUpperCase() }] })
    assert.equal((await stored(id))?.guests?.length, 1)
    await waitFor(async () => await notified(guest.id, 'event_invitation', { eventId: id }) === 1)
    assert.equal((await as.owner.put(`/calendar/events/${id}`, { guests: [] })).status, 200)
    assert.equal((await stored(id))?.guests?.length, 0)
    await waitFor(async () => await notified(guest.id, 'event_invitation', { eventId: id }) === 0)
  })

  it('[US-23.AC1][US-33.AC1] chấp nhận rồi rời: lời mời đã đọc, chủ sự kiện được báo riêng', async () => {
    const id = await newEvent({ guests: [{ email: guest.email }] })
    await waitFor(async () => await notified(guest.id, 'event_invitation', { eventId: id }) === 1)
    assert.equal((await as.guest.patch(`/calendar/events/${id}/invitations/me`, { status: 'accepted' })).status, 200)
    assert.equal(await notified(guest.id, 'event_invitation', { eventId: id, isRead: true }), 1)
    await waitFor(async () => await notified(owner.id, 'event_response', { eventId: id }) === 1)
    assert.equal((await as.guest.delete(`/calendar/events/${id}/attendees/me`)).status, 200)
    assert.equal(await guestOf(id, guest.email), undefined)
    await waitFor(async () => await notified(owner.id, 'event_update', { eventId: id, title: /Rời khỏi sự kiện/ }) === 1)
  })

  it('[US-33.AC3] phản hồi lời mời của sự kiện không tồn tại bị từ chối', async () => {
    const result = await as.guest.patch(`/calendar/events/${new Types.ObjectId()}/invitations/me`, { status: 'accepted' })
    assert.equal(result.status, 404, result.text)
    assert.equal(result.body.code, 'EVENT_NOT_FOUND')
  })

  it('[US-24.AC3] đổi tài khoản đồng bộ chính và chiều đẩy/kéo được lưu ngay', async () => {
    const account = (googleSub: string, isPrimarySyncAccount: boolean) => GoogleCalendarIntegrationModel.collection.insertOne({
      userId: new Types.ObjectId(member.id), googleSub, googleEmail: `${googleSub}@gmail.com`, status: 'connected',
      isPrimarySyncAccount, syncToGoogleEnabled: true, syncFromGoogleEnabled: true,
    })
    const first = (await account('chinh', true)).insertedId
    const second = (await account('phu', false)).insertedId
    const result = await as.member.patch(`/calendar/google/integrations/${second}/settings`, {
      isPrimarySyncAccount: true, syncToGoogleEnabled: false, syncFromGoogleEnabled: false,
    })
    assert.equal(result.status, 200, result.text)
    const [a, b] = await Promise.all([first, second].map((id) => GoogleCalendarIntegrationModel.findById(id).lean()))
    assert.equal(a?.isPrimarySyncAccount, false)
    assert.deepEqual([b?.isPrimarySyncAccount, b?.syncToGoogleEnabled, b?.syncFromGoogleEnabled], [true, false, false])
    assert.equal((await as.other.patch(`/calendar/google/integrations/${second}/settings`, {})).status, 404)
  })

  it('[US-21.AC4] thử lại tác vụ lỗi xếp lại hàng đợi; chỉ tác vụ lỗi của chính mình', async () => {
    const integration = await GoogleCalendarIntegrationModel.collection.insertOne({
      userId: new Types.ObjectId(guest.id), googleSub: 'retry', googleEmail: 'retry@gmail.com', status: 'connected',
    })
    const job = (status: 'failed' | 'completed') => GoogleSyncJobModel.create({
      userId: guest.id, integrationId: integration.insertedId, jobType: 'incremental_sync', status, retriesUsed: 5,
    })
    const failed = await job('failed')
    const done = await job('completed')
    assert.equal((await as.other.post(`/calendar/google/jobs/${failed._id}/retry`, {})).status, 404)
    assert.equal((await as.guest.post(`/calendar/google/jobs/${done._id}/retry`, {})).body.code, 'SYNC_JOB_NOT_RETRYABLE')
    const result = await as.guest.post(`/calendar/google/jobs/${failed._id}/retry`, {})
    assert.equal(result.status, 200, result.text)
    const after = await GoogleSyncJobModel.findById(failed._id).lean()
    assert.notEqual(after?.status, 'failed')
    assert.equal(after?.retriesUsed, 0)
  })

  it('[US-21.AC5] giải quyết xung đột: giữ EduTrack, giữ Google hoặc chọn từng trường', async () => {
    const version = (title: string, location: string) =>
      ({ title, location, startDate: new Date(START), endDate: new Date(END), updatedAt: new Date() })
    for (const [body, expected] of [
      [{ choice: 'local' }, ['Bản EduTrack', 'Phòng EduTrack']],
      [{ choice: 'google' }, ['Bản Google', 'Phòng Google']],
      [{ fieldChoices: { title: 'google', location: 'local' } }, ['Bản Google', 'Phòng EduTrack']],
    ] as const) {
      const id = await newEvent({ title: 'Bản EduTrack', location: 'Phòng EduTrack' })
      const conflict = await GoogleCalendarConflictModel.create({
        userId: owner.id, eventId: id, googleEventId: `g-${id}`, conflictedFields: ['title', 'location'],
        localVersion: version('Bản EduTrack', 'Phòng EduTrack'), googleVersion: version('Bản Google', 'Phòng Google'),
      })
      // Xung đột thiếu mapping: dữ liệu đã hợp nhất nhưng không có gì để đẩy sang Google.
      await as.owner.post(`/calendar/google/conflicts/${conflict._id}/resolution`, body)
      const event = await stored(id)
      assert.deepEqual([event?.title, event?.location], [...expected], JSON.stringify(body))
    }
  })

  it('[US-26.AC1] nhiệm vụ luôn riêng tư và không tạo tác vụ đẩy sang Google', async () => {
    await GoogleCalendarIntegrationModel.collection.insertOne({
      userId: new Types.ObjectId(viewer.id), googleSub: 'task', googleEmail: 'task@gmail.com', status: 'connected', syncToGoogleEnabled: true,
    })
    const result = await as.viewer.post('/calendar/events', {
      title: 'Riêng tư', entryType: 'task', startDate: START, endDate: END, visibility: 'public',
    })
    assert.equal(result.status, 201, result.text)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal((await stored(result.body.data.event.id))?.visibility, 'private')
    assert.equal(await GoogleSyncJobModel.countDocuments({ userId: viewer.id }), 0)
  })

  it('[US-26.AC3] bỏ hoàn thành; hoàn thành "các lần tiếp theo" không đổi các lần trước', async () => {
    const id = await newEvent({ title: 'Lặp', entryType: 'task', recurrence: { frequency: 'daily', interval: 1, count: 5 } })
    const complete = (isCompleted: boolean, extra = {}) => as.owner.patch(`/calendar/events/${id}/completion`, { isCompleted, ...extra })
    assert.equal((await complete(true)).status, 200)
    assert.equal((await complete(false)).status, 200)
    assert.equal((await stored(id))?.isCompleted, false)
    const split = await complete(true, { mode: 'following', targetDate: '2027-04-14T02:00:00.000Z' })
    assert.equal(split.status, 200, split.text)
    const past = await stored(id)
    assert.equal(past?.isCompleted, false)
    assert.ok(past?.recurrence?.until && past.recurrence.until < new Date('2027-04-14T02:00:00.000Z'))
    assert.equal((await stored(split.body.data.event.id))?.isCompleted, true)
  })

  it('[US-26.AC5] thành viên chỉ xem và người ngoài không sửa, không xóa được nhiệm vụ', async () => {
    const id = await newEvent({ title: 'Của chủ', entryType: 'task' })
    for (const client of [as.viewer, as.other]) {
      assert.ok([403, 404].includes((await client.put(`/calendar/events/${id}`, { title: 'Đổi' })).status))
      assert.ok([403, 404].includes((await client.delete(`/calendar/events/${id}`)).status))
    }
    assert.equal((await stored(id))?.title, 'Của chủ')
  })

  it('[US-27.AC1][US-27.AC2] nhận 1440 phút và 10 nhắc nhở; sửa, ẩn và lưu trữ được', async () => {
    const reminders = Array.from({ length: 10 }, (_, index) => ({ method: 'in-app', minutesBefore: index }))
    const id = await newCalendar('Biên trên', { settings: { ...settings, defaultDurationMinutes: 1_440, reminders } })
    assert.equal((await as.owner.post('/calendar/categories', {
      name: 'Quá 10 nhắc', color: '#2563EB', settings: { ...settings, reminders: [...reminders, { method: 'email', minutesBefore: 1 }] },
    })).status, 400)
    const result = await as.owner.put(`/calendar/categories/${id}`, {
      name: 'Đã đổi', isVisible: false, settings: { ...settings, archived: true },
    })
    assert.equal(result.status, 200, result.text)
    const category = await CalendarCategoryModel.findById(id).lean()
    assert.deepEqual([category?.name, category?.settings?.archived], ['Đã đổi', true])
    const listed = (await as.owner.get('/calendar/categories')).body.data.categories.find((item: { id: string }) => item.id === id)
    assert.equal(listed.isVisible, false)
  })

  it('[US-27.AC5][US-28.AC5] nhóm nhiệm vụ đổi được màu, không chia sẻ; người chỉnh sửa không đổi danh sách chia sẻ', async () => {
    await newEvent({ entryType: 'task' })
    const task = await CalendarCategoryModel.findOne({ userId: owner.id, name: 'Nhiệm vụ & Deadline' }).lean()
    const taskPath = `/calendar/categories/${String(task?._id)}`
    assert.equal((await as.owner.put(taskPath, { color: '#FF0000' })).status, 200)
    assert.equal((await CalendarCategoryModel.findById(task?._id).lean())?.color, '#FF0000')
    assert.ok((await as.owner.put(taskPath, { sharedWith: [{ email: other.email, role: 'viewer' }] })).status >= 400)
    assert.equal((await CalendarCategoryModel.findById(task?._id).lean())?.sharedWith?.length ?? 0, 0)
    const shared = await newCalendar('Cho biên tập', { sharedWith: [{ email: member.email, role: 'editor' }] })
    const result = await as.member.put(`/calendar/categories/${shared}`, { sharedWith: [{ email: other.email, role: 'admin' }] })
    assert.equal(result.status, 403, result.text)
    assert.deepEqual((await CalendarCategoryModel.findById(shared).lean())?.sharedWith?.map((item) => item.email), [member.email])
  })

  it('[US-28.AC1][US-34.AC1] thành viên mới nhận thông báo và thư mời; rời lịch thì chủ được báo', async () => {
    const user = await seedUser()
    const id = await newCalendar('Mời thành viên')
    assert.equal((await as.owner.put(`/calendar/categories/${id}`, { sharedWith: [{ email: user.email, role: 'editor' }] })).status, 200)
    await waitFor(async () => await notified(user.id, 'calendar_shared') === 1)
    await waitFor(async () => sentEmails.some((mail) => JSON.stringify(mail).includes(user.email)))
    assert.equal((await clientFor(server.baseUrl, user).delete(`/calendar/categories/${id}/members/me`)).status, 200)
    await waitFor(async () => Boolean(await NotificationModel.exists({
      userId: owner.id, type: 'calendar_shared', title: /đã rời lịch: Mời thành viên/, 'metadata.leftByEmail': user.email,
    })))
  })

  it('[US-28.AC2][US-29.AC1][US-29.AC2] tạo lại mã công khai; ẩn nhiệm vụ; theo dõi hiện trong danh sách', async () => {
    const id = await newCalendar('Công khai 2', { settings: { ...settings, privacy: 'public' } })
    const regenerate = async () => {
      const result = await as.owner.post(`/calendar/categories/${id}/public-token`, {})
      assert.equal(result.status, 200, result.text)
      return result.body.data.publicToken as string
    }
    const first = await regenerate()
    const token = await regenerate()
    const anonymous = new Client(server.baseUrl)
    assert.equal((await anonymous.get(`/calendar/public/${first}`)).status, 404)
    await newEvent({ calendarId: id, title: 'Hội thảo mở' })
    await EventModel.create({
      userId: owner.id, calendarId: id, entryType: 'task', title: 'VIỆC KÍN', startDate: new Date(START), endDate: new Date(END),
    })
    const page = await anonymous.get(`/calendar/public/${token}?${RANGE}`)
    assert.ok(page.text.includes('Hội thảo mở') && !page.text.includes('VIỆC KÍN'))
    assert.ok((await as.other.post(`/calendar/public/${token}/subscribe`, {})).status < 300)
    const listed = (await as.other.get('/calendar/categories')).body.data.categories
    assert.ok(listed.some((item: { id: string }) => item.id === id))
  })

  it('[US-30.AC1] nhập tệp .ics gần 1 MB và báo số lượng; tệp quá 1 MB bị từ chối rõ ràng', async () => {
    const id = await newCalendar('Nhập lớn')
    const calendar = (bytes: number) => {
      const block = (index: number) => ['BEGIN:VEVENT', `UID:${index}@t`, 'DTSTART:20270415T020000Z', 'DTEND:20270415T030000Z',
        `SUMMARY:Mục ${index}`, `DESCRIPTION:${'x'.repeat(1_900)}`, 'END:VEVENT'].join('\r\n')
      const blocks: string[] = []
      let size = 60
      while (size + Buffer.byteLength(block(blocks.length)) + 2 < bytes) {
        size += Buffer.byteLength(block(blocks.length)) + 2
        blocks.push(block(blocks.length))
      }
      return { content: ['BEGIN:VCALENDAR', 'VERSION:2.0', ...blocks, 'END:VCALENDAR'].join('\r\n'), count: blocks.length }
    }
    const fits = calendar(1_048_000)
    assert.ok(Buffer.byteLength(fits.content) <= 1_048_576)
    const ok = await as.owner.post(`/calendar/categories/${id}/imports`, { icsContent: fits.content })
    assert.equal(ok.status, 201, ok.text)
    assert.equal(ok.body.data.importedCount, fits.count)
    const tooBig = await as.owner.post(`/calendar/categories/${id}/imports`, { icsContent: calendar(1_100_000).content })
    assert.equal(tooBig.status, 413, tooBig.text)
    assert.equal(tooBig.body.code, 'ICS_TOO_LARGE')
  })

  it('[US-39.AC5] xóa nhóm lịch gỡ luôn liên kết ghi chú của các sự kiện bị xóa theo', async () => {
    const doomed = await newCalendar('Sẽ xóa')
    const removed = await newEvent({ calendarId: doomed })
    const kept = await newEvent()
    const noteId = new Types.ObjectId()
    for (const eventId of [removed, kept]) {
      await NoteEventLinkModel.create({ noteId, eventId, createdBy: owner.id, eventPermission: 'view' })
    }
    assert.equal((await as.owner.delete(`/calendar/categories/${doomed}`)).status, 200)
    assert.equal(await stored(removed), null)
    assert.deepEqual((await NoteEventLinkModel.find({ noteId }).lean()).map((link) => String(link.eventId)), [kept])
  })

  it('[NFR-03] thân yêu cầu hỏng hoặc quá lớn trả lỗi phía client, không phải 500', async () => {
    const send = (body: string) => fetch(`${server.baseUrl}/api/v1/auth/sessions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    })
    assert.equal((await send('{"email":')).status, 400)
    assert.equal((await send(JSON.stringify({ email: 'x'.repeat(1_100_000) }))).status, 413)
  })
})
