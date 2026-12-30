import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteAccessRequestModel } from '@/modules/notes/models/note-access-request.model.js'
import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

describe('API ghi chú (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let friend: SeededUser
  let stranger: SeededUser
  let asOwner: ApiClient
  let asFriend: ApiClient
  let asStranger: ApiClient

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    ;[owner, friend, stranger] = [await seedUser(), await seedUser(), await seedUser()]
    ;[asOwner, asFriend, asStranger] = [owner, friend, stranger].map((user) => clientFor(server.baseUrl, user)) as [ApiClient, ApiClient, ApiClient]
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const newNote = async (client: ApiClient, title?: string, text = ''): Promise<string> => {
    const created = await client.post('/notes', { title: 'Ghi chú thử' })
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.note.id as string
    if (title !== undefined) {
      const saved = await client.patch(`/notes/${id}`, { title, content: doc(text || title) })
      assert.equal(saved.status, 200, saved.text)
    }
    return id
  }

  it('[US-35.AC1][US-35.AC2][US-35.AC3] tạo ghi chú mặc định, giới hạn 200 ký tự và tiêu đề trống về mặc định', async () => {
    const created = await asOwner.post('/notes', {})
    const note = created.body.data.note
    assert.equal(note.title, 'Ghi chú không tiêu đề')
    assert.equal(note.background, 'default')
    assert.equal((await asOwner.patch(`/notes/${note.id}`, { title: 'a'.repeat(200), content: doc('x') })).status, 200)
    const tooLong = await asOwner.patch(`/notes/${note.id}`, { title: 'a'.repeat(201), content: doc('x') })
    assert.equal(tooLong.status, 422)
    assert.ok(tooLong.body.fieldErrors.title)
    assert.equal((await NoteModel.findById(note.id).lean())?.title.length, 200)
    const blank = await asOwner.patch(`/notes/${note.id}`, { title: '   ', content: doc('x') })
    assert.equal(blank.body.data.note.title, 'Ghi chú không tiêu đề')
  })

  it('liệt kê ghi chú trống của riêng mình; tạo kèm nội dung và tạo từ sự kiện', async () => {
    const start = new Date(Date.now() + 86_400_000)
    const event = await EventModel.create({
      userId: owner.id, title: 'Buổi học', entryType: 'event', startDate: start, endDate: new Date(start.getTime() + 3_600_000),
    })
    const linkedPath = `/notes/events/${String(event._id)}/linked-notes`
    const blankIds = async (client: typeof asOwner) =>
      ((await client.get('/notes/blank')).body.data.notes as { id: string }[]).map((note) => note.id)
    const before = await blankIds(asOwner)
    const blank = (await asOwner.post('/notes', undefined)).body.data.note.id as string
    const fromEvent = (await asOwner.post(linkedPath, { eventPermission: 'view' })).body.data.note.id as string
    assert.deepEqual(new Set(await blankIds(asOwner)), new Set([...before, blank, fromEvent]))
    assert.deepEqual(await blankIds(asFriend), [])
    await asOwner.patch(`/notes/${blank}`, { title: '', content: doc('có chữ') })
    await asOwner.delete(`/notes/${fromEvent}`)
    assert.deepEqual(await blankIds(asOwner), before)

    const created = await asOwner.post('/notes', { title: 'Đủ ý', content: doc('Đạo hàm'), background: 'blue' })
    assert.equal(created.status, 201, created.text)
    const stored = await NoteModel.findById(created.body.data.note.id).lean()
    assert.deepEqual([stored?.title, stored?.plainText, stored?.background], ['Đủ ý', 'Đạo hàm', 'blue'])
    assert.equal((await asOwner.post('/notes', { title: 'a'.repeat(201) })).body.fieldErrors.title.length > 0, true)
    assert.equal((await asOwner.post('/notes', { title: 'x', content: { type: 'doc', content: [{ type: 'script' }] } })).status, 422)

    const linked = await asOwner.post(linkedPath, { eventPermission: 'comment', title: 'Biên bản họp', content: doc('Ý chính') })
    assert.equal(linked.status, 201, linked.text)
    assert.equal(linked.body.data.note.title, 'Biên bản họp')
    const link = await NoteEventLinkModel.findOne({ noteId: linked.body.data.note.id }).lean()
    assert.equal(link?.eventPermission, 'comment')
  })

  it('[US-37.AC1][US-37.AC3] chuyển nhiều ghi chú vào thùng rác: chỉ ghi chú của mình, không đổi lần xóa trước', async () => {
    const mine = [await newNote(asOwner, 'Rác 1'), await newNote(asOwner, 'Rác 2')]
    const shared = await newNote(asFriend, 'Của bạn')
    assert.equal((await asFriend.put(`/notes/${shared}/collaborators`, { userId: owner.id, permission: 'edit' })).status, 200)
    const already = await newNote(asOwner, 'Đã xóa trước')
    await asOwner.delete(`/notes/${already}`)
    const deletedAt = (await NoteModel.findById(already).lean())?.deletedAt
    const moved = await asOwner.post('/notes/trash', { noteIds: [...mine, mine[0], shared, already] })
    assert.equal(moved.status, 200, moved.text)
    assert.deepEqual(new Set(moved.body.data.noteIds), new Set(mine))
    assert.equal((await NoteModel.findById(shared).lean())?.deletedAt ?? null, null)
    assert.deepEqual((await NoteModel.findById(already).lean())?.deletedAt, deletedAt)
    const purge = await NoteModel.findById(mine[0]).lean()
    assert.equal(Number(purge?.purgeAt) - Number(purge?.deletedAt), 30 * 86_400_000)
    assert.equal((await asOwner.put(`/trash/notes/${mine[0]}`, {})).status, 200)
    for (const noteIds of [undefined, [], ['x'], Array.from({ length: 201 }, () => mine[0])]) {
      assert.equal((await asOwner.post('/notes/trash', { noteIds })).status, 422)
    }
  })

  it('[US-41.AC1][US-41.AC2][US-41.AC3][US-41.AC4][US-37.AC3] chia sẻ theo mức quyền, đổi và gỡ quyền', async () => {
    const id = await newNote(asOwner, 'Tài liệu chung', 'nội dung kín')
    const denied = await asFriend.get(`/notes/${id}`)
    assert.equal(denied.status, 403)
    assert.ok(!denied.text.includes('nội dung kín'))
    const share = (permission: string) => asOwner.put(`/notes/${id}/collaborators`, { userId: friend.id, permission })
    assert.equal((await share('view')).status, 200)
    assert.equal((await asFriend.get(`/notes/${id}`)).status, 200)
    assert.equal((await asFriend.patch(`/notes/${id}`, { title: 'Phá', content: doc('phá') })).status, 403)
    assert.equal((await asFriend.post(`/notes/${id}/comments`, { content: 'x' })).status, 403)
    assert.equal((await share('comment')).status, 200)
    assert.equal((await asFriend.post(`/notes/${id}/comments`, { content: 'Góp ý' })).status, 201)
    assert.equal((await share('edit')).status, 200)
    assert.equal((await asFriend.patch(`/notes/${id}`, { title: 'Bạn sửa', content: doc('mới') })).status, 200)
    assert.equal((await asFriend.delete(`/notes/${id}`)).status, 404)
    assert.equal((await asFriend.delete(`/notes/${id}/collaborators/${friend.id}`)).status, 403)
    assert.equal((await asOwner.delete(`/notes/${id}/collaborators/${friend.id}`)).status, 200)
    assert.equal((await asFriend.get(`/notes/${id}`)).status, 403)
    assert.equal(await NoteShareModel.countDocuments({ noteId: id }), 0)
  })

  it('[US-45.AC1][US-45.AC2][US-45.AC3][US-45.AC4] bình luận: biên 1000/300 ký tự, xóa đúng quyền, người chỉ xem vẫn đọc được', async () => {
    const id = await newNote(asOwner, 'Bình luận')
    await asOwner.put(`/notes/${id}/collaborators`, { userId: friend.id, permission: 'view' })
    const created = await asOwner.post(`/notes/${id}/comments`, { content: 'c'.repeat(1_000), quote: 'q'.repeat(300) })
    assert.equal(created.status, 201, created.text)
    for (const content of ['', '   ', 'c'.repeat(1_001)]) {
      const result = await asOwner.post(`/notes/${id}/comments`, { content })
      assert.equal(result.status, 422)
      assert.ok(result.body.fieldErrors.content)
    }
    for (const anchor of ['x', [], { before: 'a', after: 'b' }, { before: 'a'.repeat(61), after: '', start: 0 }, { before: '', after: '', start: -1 }]) {
      assert.equal((await asOwner.post(`/notes/${id}/comments`, { content: 'Ý kiến', quote: 'đoạn', anchor })).status, 422, JSON.stringify(anchor))
    }
    const anchor = { before: 'trước', after: 'sau', start: 12 }
    const anchored = await asOwner.post(`/notes/${id}/comments`, { content: 'Ý kiến', quote: 'đoạn', anchor })
    assert.deepEqual([anchored.status, anchored.body.data.comment.anchor], [201, anchor])
    assert.deepEqual((await asFriend.get(`/notes/${id}/comments`)).body.data.comments[1].anchor, anchor)
    assert.equal((await asOwner.post(`/notes/${id}/comments`, { content: 'Không trích', anchor })).body.data.comment.anchor, undefined)
    for (const { id: extraId } of (await asOwner.get(`/notes/${id}/comments`)).body.data.comments.slice(1)) {
      assert.equal((await asOwner.delete(`/notes/${id}/comments/${extraId}`)).status, 200)
    }
    const visible = await asFriend.get(`/notes/${id}/comments`)
    assert.equal(visible.status, 200)
    assert.equal(visible.body.data.comments.length, 1)
    const commentId = created.body.data.comment.id as string
    assert.equal((await asFriend.delete(`/notes/${id}/comments/${commentId}`)).status, 403)
    assert.equal((await asOwner.delete(`/notes/${id}/comments/${commentId}`)).status, 200)
    assert.equal((await asOwner.get(`/notes/${id}/comments`)).body.data.comments.length, 0)
  })

  it('[US-46.AC1][US-46.AC2][US-46.AC3][US-46.AC4] yêu cầu truy cập: gửi, từ chối, gửi lại, duyệt, chống trùng', async () => {
    const id = await newNote(asOwner, 'Xin quyền')
    const ask = () => asStranger.post(`/notes/${id}/access-requests`, { requestedPermission: 'comment', message: 'Cho mình góp ý' })
    const decide = async (decision: string) => {
      const request = await NoteAccessRequestModel.findOne({ noteId: id, requesterId: stranger.id }).lean()
      return asOwner.patch(`/notes/${id}/access-requests/${String(request?._id)}`, { decision })
    }
    assert.equal((await ask()).status, 201)
    assert.equal((await NoteAccessRequestModel.findOne({ noteId: id }).lean())?.status, 'pending')
    assert.ok(await NotificationModel.exists({ userId: owner.id, link: new RegExp(id) }))
    assert.equal((await decide('rejected')).status, 200)
    assert.equal(await NoteShareModel.countDocuments({ noteId: id }), 0)
    assert.ok(await NotificationModel.exists({ userId: stranger.id }))
    assert.equal((await ask()).status, 201)
    assert.equal((await decide('approved')).status, 200)
    assert.equal((await NoteShareModel.findOne({ noteId: id, userId: stranger.id }).lean())?.permission, 'comment')
    const again = await ask()
    assert.equal(again.status, 409)
    assert.equal(again.body.code, 'NOTE_ACCESS_ALREADY_GRANTED')
  })

  it('[US-46] số yêu cầu truy cập: sidebar về 0 khi đã xem, số trên ghi chú chỉ mất khi đã xử lý', async () => {
    const [requester, second] = [await seedUser(), await seedUser()]
    const [asRequester, asSecond] = [clientFor(server.baseUrl, requester), clientFor(server.baseUrl, second)]
    const id = await newNote(asOwner, 'Đếm yêu cầu')
    const otherId = await newNote(asOwner, 'Ghi chú khác')
    const unseen = async (client = asOwner) => (await client.get('/notes/access-requests/unseen-count')).body.data.unseenCount
    const pendingIn = async (client: ApiClient, noteId: string) => {
      const { notes } = (await client.get('/notes')).body.data
      return notes.find((note: { id: string }) => note.id === noteId)?.pendingAccessRequestCount
    }
    const before = await unseen()

    assert.equal((await asRequester.post(`/notes/${id}/access-requests`, { requestedPermission: 'view' })).status, 201)
    assert.equal((await asSecond.post(`/notes/${id}/access-requests`, { requestedPermission: 'edit' })).status, 201)
    assert.equal((await asSecond.post(`/notes/${otherId}/access-requests`, { requestedPermission: 'view' })).status, 201)
    assert.ok(await NotificationModel.exists({ userId: owner.id, link: `/notes/${id}?share=1` }))
    assert.equal(await unseen(), before + 3)
    assert.equal(await unseen(asRequester), 0)
    assert.equal(await pendingIn(asOwner, id), 2)
    assert.equal((await asOwner.get(`/notes/${id}`)).body.data.note.pendingAccessRequestCount, 2)

    assert.equal((await asOwner.post('/notes/access-requests/seen', { noteId: 'abc' })).status, 404)
    assert.equal((await asOwner.post('/notes/access-requests/seen', { noteId: id })).body.data.unseenCount, before + 1)
    assert.equal((await asOwner.post('/notes/access-requests/seen', {})).body.data.unseenCount, 0)
    assert.equal(await pendingIn(asOwner, id), 2)

    assert.equal((await asOwner.put(`/notes/${id}/collaborators`, { userId: requester.id, permission: 'comment' })).status, 200)
    assert.equal(await pendingIn(asOwner, id), 1, 'Chia sẻ trực tiếp đủ quyền thì yêu cầu được khép lại')
    assert.equal(await pendingIn(asRequester, id), undefined, 'Người không quản lý quyền không thấy số')
    assert.equal((await asOwner.put(`/notes/${id}/collaborators`, { userId: second.id, permission: 'view' })).status, 200)
    assert.equal(await pendingIn(asOwner, id), 1, 'Cấp thấp hơn mức xin thì yêu cầu vẫn chờ')

    const request = await NoteAccessRequestModel.findOne({ noteId: id, requesterId: second.id }).lean()
    assert.equal((await asOwner.patch(`/notes/${id}/access-requests/${String(request?._id)}`, { decision: 'rejected' })).status, 200)
    assert.equal(await pendingIn(asOwner, id), undefined)
    assert.equal((await asSecond.post(`/notes/${id}/access-requests`, { requestedPermission: 'edit' })).status, 201)
    assert.equal(await unseen(), 1, 'Xin lại sau khi bị từ chối thì được đếm lại')

    assert.equal((await asOwner.delete(`/notes/${id}`)).status, 200)
    assert.equal(await unseen(), 0, 'Ghi chú trong thùng rác không được đếm')
  })

  it('[US-38.AC2][US-38.AC3][US-44.AC1][US-44.AC2][US-44.AC3] thẻ cá nhân: biên 10/11 thẻ, 50/51 ký tự, trùng tên và xóa thẻ', async () => {
    const id = await newNote(asOwner, 'Gắn thẻ')
    const ids: string[] = []
    for (let index = 0; index < 11; index += 1) {
      const tag = await asOwner.post('/note-tags', { name: index === 0 ? 'T'.repeat(50) : `Thẻ ${index}`, color: '#548383' })
      assert.equal(tag.status, 201, tag.text)
      ids.push(tag.body.data.tag.id)
    }
    assert.equal((await asOwner.put(`/notes/${id}/tags`, { tagIds: ids })).status, 422)
    assert.equal((await asOwner.put(`/notes/${id}/tags`, { tagIds: ids.slice(0, 10) })).status, 200)
    for (const [name, expected] of [['', 422], ['T'.repeat(51), 422], ['THẺ 1', 409]] as const) {
      const result = await asOwner.post('/note-tags', { name, color: '#548383' })
      assert.equal(result.status, expected)
      assert.ok(result.body.fieldErrors.name)
    }
    assert.equal((await asOwner.delete(`/note-tags/${ids[0]}`)).status, 200)
    assert.equal((await asOwner.get(`/notes/${id}/tags`)).body.data.tags.length, 9)
    assert.equal((await asOwner.get(`/notes/${id}`)).body.data.note.title, 'Gắn thẻ')
  })

  it('[US-40.AC1][US-40.AC2] tìm kiếm chỉ trả ghi chú được phép, đủ mọi từ khóa và mọi thẻ', async () => {
    const mine = await newNote(asStranger, 'Đạo hàm', 'giải tích một biến')
    await newNote(asStranger, 'Tích phân', 'giải tích hai biến')
    await newNote(asOwner, 'Đạo hàm riêng', 'giải tích của người khác')
    const search = async (query: string) => (await asStranger.get(`/notes?${query}`)).body.data.notes.map((note: { id: string }) => note.id) as string[]
    assert.deepEqual(await search(`q=${encodeURIComponent('giải biến đạo')}`), [mine])
    const tags = await Promise.all(['A', 'B'].map(async (name) => (await asStranger.post('/note-tags', { name, color: '#548383' })).body.data.tag.id as string))
    await asStranger.put(`/notes/${mine}/tags`, { tagIds: tags })
    assert.deepEqual(await search(`tagIds=${tags.join(',')}`), [mine])
    assert.equal((await asStranger.get(`/notes?q=${'a'.repeat(101)}`)).status, 422)
  })

  it('[US-37.AC1][US-42.AC1][US-42.AC2][US-42.AC3] vào thùng rác 30 ngày, khôi phục, xóa vĩnh viễn chỉ bởi chủ sở hữu', async () => {
    const id = await newNote(asOwner, 'Xóa thử')
    assert.equal((await asOwner.delete(`/notes/${id}`)).status, 200)
    assert.equal((await asOwner.get(`/notes/${id}`)).status, 404)
    const trashed = (await asOwner.get('/trash/notes')).body.data.notes.find((note: { id: string }) => note.id === id)
    assert.equal(Date.parse(trashed.purgeAt) - Date.parse(trashed.deletedAt), 30 * 86_400_000)
    assert.equal((await asOwner.put(`/trash/notes/${id}`, {})).status, 200)
    assert.equal((await asOwner.get(`/notes/${id}`)).status, 200)
    assert.equal((await asOwner.delete(`/trash/notes/${id}`)).status, 404)
    await asOwner.delete(`/notes/${id}`)
    assert.equal((await asFriend.delete(`/trash/notes/${id}`)).status, 404)
    assert.equal((await asOwner.delete(`/trash/notes/${id}`)).status, 200)
    assert.equal(await NoteModel.findById(id), null)
  })
})
