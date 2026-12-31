import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { NoteAccessRequestModel } from '@/modules/notes/models/note-access-request.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { waitFor } from '../support/fixtures.js'

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

describe('Nghiệm thu Ghi chú (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let friend: SeededUser
  let asOwner: ApiClient
  let asFriend: ApiClient

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    ;[owner, friend] = [await seedUser(), await seedUser()]
    ;[asOwner, asFriend] = [clientFor(server.baseUrl, owner), clientFor(server.baseUrl, friend)]
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const newNote = async (title: string) => {
    const created = await asOwner.post('/notes', { title: 'Ghi chú thử' })
    const id = created.body.data.note.id as string
    assert.equal((await asOwner.patch(`/notes/${id}`, { title, content: doc(title) })).status, 200)
    return id
  }
  const newEvent = async (title: string, day: string, extra: Record<string, unknown> = {}) => {
    const result = await asOwner.post('/calendar/events', {
      title, entryType: 'event', startDate: `${day}T02:00:00.000Z`, endDate: `${day}T03:00:00.000Z`, ...extra,
    })
    assert.equal(result.status, 201, result.text)
    return result.body.data.event.id as string
  }
  const newTag = async (name: string) => (await asOwner.post('/note-tags', { name, color: '#548383' })).body.data.tag.id as string

  it('[US-39.AC2] tìm sự kiện theo từ khóa và khoảng ngày, liên kết hiện ở cả hai phía', async () => {
    const noteId = await newNote('Đề cương')
    const inRange = await newEvent('Ôn tập chương', '2027-05-10')
    const outOfRange = await newEvent('Ôn tập cuối kỳ', '2027-07-10')
    const found = await asOwner.get(`/notes/linkable-events?q=${encodeURIComponent('Ôn tập')}&from=2027-05-01&to=2027-05-31`)
    assert.equal(found.status, 200, found.text)
    const ids = found.body.data.events.map((event: { id: string }) => event.id)
    assert.ok(ids.includes(inRange) && !ids.includes(outOfRange), found.text)
    assert.equal((await asOwner.post(`/notes/${noteId}/events`, { eventId: inRange })).status, 201)
    const fromNote = await asOwner.get(`/notes/${noteId}/events`)
    const fromEvent = await asOwner.get(`/notes/events/${inRange}/linked-notes`)
    assert.ok(fromNote.text.includes(inRange) && fromEvent.text.includes(noteId))
  })

  it('[US-39.AC4] người tham gia sự kiện nhận đúng mức quyền kế thừa: xem, nhận xét, chỉnh sửa', async () => {
    const noteId = await newNote('Biên bản')
    const eventId = await newEvent('Họp dự án', '2027-05-12', { guests: [{ email: friend.email }] })
    assert.equal((await asFriend.patch(`/calendar/events/${eventId}/invitations/me`, { status: 'accepted' })).status, 200)
    assert.equal((await asOwner.post(`/notes/${noteId}/events`, { eventId, eventPermission: 'view' })).status, 201)
    const comment = () => asFriend.post(`/notes/${noteId}/comments`, { content: 'Ý kiến' })
    const edit = () => asFriend.patch(`/notes/${noteId}`, { title: 'Khách sửa', content: doc('mới') })
    for (const [permission, comments, edits] of [['view', 403, 403], ['comment', 201, 403], ['edit', 201, 200]] as const) {
      assert.equal((await asOwner.patch(`/notes/${noteId}/events/${eventId}`, { eventPermission: permission })).status, 200)
      assert.equal((await asFriend.get(`/notes/${noteId}`)).status, 200, permission)
      assert.equal((await comment()).status, comments, permission)
      assert.equal((await edit()).status, edits, permission)
    }
  })

  it('[US-40.AC2] lọc nhiều thẻ chỉ giữ ghi chú có đủ mọi thẻ; tối đa 10 thẻ lọc', async () => {
    const both = await newNote('Đủ hai thẻ')
    const one = await newNote('Chỉ một thẻ')
    const tags = [await newTag('Lọc A'), await newTag('Lọc B')]
    assert.equal((await asOwner.put(`/notes/${both}/tags`, { tagIds: tags })).status, 200)
    assert.equal((await asOwner.put(`/notes/${one}/tags`, { tagIds: [tags[0]] })).status, 200)
    const found = await asOwner.get(`/notes?tagIds=${tags.join(',')}`)
    assert.deepEqual(found.body.data.notes.map((note: { id: string }) => note.id), [both])
    const tooMany = Array.from({ length: 11 }, (_, index) => index.toString(16).padStart(24, 'a'))
    assert.equal((await asOwner.get(`/notes?tagIds=${tooMany.join(',')}`)).status, 422)
  })

  it('[US-41.AC1] tìm người để chia sẻ từ 2 ký tự và chỉ thấy tài khoản đang hoạt động', async () => {
    const noteId = await newNote('Tìm người')
    const active = await seedUser({ fullName: 'Quỳnh Hoạt Động' })
    const locked = await seedUser({ fullName: 'Quỳnh Bị Khóa', status: 'locked' })
    const search = async (query: string) => (await asOwner.get(`/notes/${noteId}/collaborator-candidates?q=${encodeURIComponent(query)}`))
      .body.data.users as unknown[]
    assert.equal((await search('Q')).length, 0)
    const text = JSON.stringify(await search('Quỳnh'))
    assert.ok(text.includes(active.id) && !text.includes(locked.id), text)
  })

  it('[US-35.AC3] lưu thiếu nội dung trả 422 thay vì lỗi máy chủ', async () => {
    const noteId = await newNote('Thiếu nội dung')
    const result = await asOwner.patch(`/notes/${noteId}`, { title: 'Chỉ có tiêu đề' })
    assert.equal(result.status, 422, result.text)
  })

  it('[US-41.AC4] cộng tác viên không đổi hoặc gỡ được quyền của chủ sở hữu', async () => {
    const noteId = await newNote('Của chủ')
    assert.equal((await asOwner.put(`/notes/${noteId}/collaborators`, { userId: friend.id, permission: 'edit' })).status, 200)
    assert.ok((await asFriend.put(`/notes/${noteId}/collaborators`, { userId: owner.id, permission: 'view' })).status >= 400)
    assert.ok((await asFriend.delete(`/notes/${noteId}/collaborators/${owner.id}`)).status >= 400)
    assert.equal((await asOwner.patch(`/notes/${noteId}`, { title: 'Vẫn là chủ', content: doc('x') })).status, 200)
  })

  it('[US-44.AC1] sửa tên và màu thẻ; trùng tên với thẻ khác bị từ chối', async () => {
    const id = await newTag('Trước khi sửa')
    await newTag('Đã có')
    const result = await asOwner.patch(`/note-tags/${id}`, { name: 'Sau khi sửa', color: '#123ABC' })
    assert.equal(result.status, 200, result.text)
    assert.deepEqual([result.body.data.tag.name, result.body.data.tag.color.toUpperCase()], ['Sau khi sửa', '#123ABC'])
    assert.equal((await asOwner.patch(`/note-tags/${id}`, { name: 'ĐÃ CÓ', color: '#123ABC' })).status, 409)
    assert.equal((await asFriend.patch(`/note-tags/${id}`, { name: 'Chiếm', color: '#123ABC' })).status, 404)
  })

  it('[US-45.AC3] tác giả không phải chủ sở hữu tự xóa được bình luận của mình', async () => {
    const noteId = await newNote('Bình luận riêng')
    await asOwner.put(`/notes/${noteId}/collaborators`, { userId: friend.id, permission: 'comment' })
    const created = await asFriend.post(`/notes/${noteId}/comments`, { content: 'Của bạn' })
    assert.equal((await asFriend.delete(`/notes/${noteId}/comments/${created.body.data.comment.id}`)).status, 200)
    assert.equal((await asOwner.get(`/notes/${noteId}/comments`)).body.data.comments.length, 0)
  })

  it('[US-46.AC1][US-46.AC2][US-46.AC3] xin nâng quyền: từ chối được lưu lại, duyệt được báo cho người xin', async () => {
    const noteId = await newNote('Xin nâng quyền')
    await asOwner.put(`/notes/${noteId}/collaborators`, { userId: friend.id, permission: 'view' })
    const ask = async () => {
      const result = await asFriend.post(`/notes/${noteId}/access-requests`, { requestedPermission: 'edit' })
      assert.equal(result.status, 201, result.text)
      return NoteAccessRequestModel.findOne({ noteId, requesterId: friend.id }).lean()
    }
    const results = () => NotificationModel.countDocuments({ userId: friend.id, link: new RegExp(noteId) } as Record<string, unknown>)
    for (const [decision, permission] of [['rejected', 'view'], ['approved', 'edit']] as const) {
      const request = await ask()
      assert.equal(request?.status, 'pending')
      const before = await results()
      assert.equal((await asOwner.patch(`/notes/${noteId}/access-requests/${String(request?._id)}`, { decision })).status, 200)
      assert.equal((await NoteAccessRequestModel.findById(request?._id).lean())?.status, decision)
      assert.equal((await NoteShareModel.findOne({ noteId, userId: friend.id }).lean())?.permission, permission)
      await waitFor(async () => await results() > before)
    }
  })
})
