import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'

import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { NoteFolderEventLinkModel } from '@/modules/notes/models/note-folder-event-link.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'

const at = (day: string) => `2031-03-${day}T02:00:00.000Z`
const until = (day: string) => `2031-03-${day}T03:00:00.000Z`
const DAYS = ['03', '10', '17', '24']

describe('API ghi chú và danh mục theo từng buổi của sự kiện lặp lại', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let guest: SeededUser
  let asOwner: ApiClient
  let asGuest: ApiClient
  let eventId: string
  let noteId: string
  let folderId: string

  before(async () => { await connectTestDatabase(); server = await startTestServer() })
  after(async () => { await server?.stop(); await dropTestDatabase() })
  beforeEach(async () => {
    ;[owner, guest] = [await seedUser(), await seedUser()]
    ;[asOwner, asGuest] = [clientFor(server.baseUrl, owner), clientFor(server.baseUrl, guest)]
    const event = await asOwner.post('/calendar/events', {
      title: 'Học nhóm', startDate: at('03'), endDate: until('03'), recurrence: { frequency: 'weekly', interval: 1 },
      guests: [{ email: guest.email }],
    })
    assert.equal(event.status, 201, event.text)
    eventId = event.body.data.event.id as string
    assert.equal((await asGuest.patch(`/calendar/events/${eventId}/invitations/me`, { status: 'accepted' })).status, 200)
    noteId = (await asOwner.post('/notes', { title: 'Bài học' })).body.data.note.id as string
    folderId = (await asOwner.post('/note-folders', { name: 'Tài liệu', parentId: null })).body.data.folder.id as string
  })

  const linkNote = (scope?: string, day?: string, id = noteId) =>
    asOwner.post(`/notes/${id}/events`, { eventId, eventPermission: 'view', ...(scope ? { scope } : {}), ...(day ? { occurrence: at(day) } : {}) })
  const linkFolder = (scope?: string, day?: string) =>
    asOwner.post(`/note-folders/${folderId}/events`, { eventId, eventPermission: 'view', ...(scope ? { scope } : {}), ...(day ? { occurrence: at(day) } : {}) })
  const notesOn = async (day: string, id = eventId, client = asOwner) => {
    const response = await client.get(`/notes/events/${id}/linked-notes?occurrence=${at(day)}`)
    assert.equal(response.status, 200, response.text)
    return (response.body.data.notes as { id: string }[]).length
  }
  const foldersOn = async (day: string, id = eventId) => {
    const response = await asOwner.get(`/note-folders/events/${id}?occurrence=${at(day)}`)
    assert.equal(response.status, 200, response.text)
    return (response.body.data.folders as { id: string }[]).length
  }
  const seenOn = async (read: (day: string) => Promise<number>) => {
    const counts = await Promise.all(DAYS.map((day) => read(day)))
    return DAYS.filter((_, index) => counts[index])
  }
  const edit = async (mode: string, day: string, extra: Record<string, unknown> = {}) => {
    const response = await asOwner.put(`/calendar/events/${eventId}`, { title: 'Học nhóm mới', startDate: at(day), endDate: until(day), mode, targetDate: at(day), ...extra })
    assert.equal(response.status, 200, response.text)
    return response.body.data.event.id as string
  }

  it('không gửi phạm vi thì gắn mọi buổi như trước; đọc không kèm ngày vẫn thấy đủ', async () => {
    const linked = await linkNote()
    assert.equal(linked.status, 201, linked.text)
    assert.deepEqual(await seenOn(notesOn), DAYS)
    const all = await asOwner.get(`/notes/events/${eventId}/linked-notes`)
    assert.equal(all.body.data.canScope, true)
    assert.deepEqual(all.body.data.notes[0].occurrences, [])
    assert.equal((await linkNote('this', '10')).status, 409)
  })

  it('gắn chỉ một buổi, rồi thêm các buổi sau, rồi tất cả', async () => {
    assert.equal((await linkNote('this', '10')).status, 201)
    assert.deepEqual(await seenOn(notesOn), ['10'])
    assert.equal((await linkNote('this', '10')).status, 409)
    assert.equal((await linkNote('following', '17')).status, 201)
    assert.deepEqual(await seenOn(notesOn), ['10', '17', '24'])
    assert.equal((await linkNote('all')).status, 201)
    assert.deepEqual(await seenOn(notesOn), DAYS)
    assert.equal(await NoteEventLinkModel.countDocuments({ noteId }), 1)
  })

  it('trang ghi chú hiện đúng ngày của buổi được gắn, khách mời vẫn xem được theo quyền', async () => {
    await linkNote('this', '17')
    const event = (await asOwner.get(`/notes/${noteId}/events`)).body.data.events[0]
    assert.equal(event.startDate, at('17'))
    assert.equal(event.occurrenceDate, at('17'))
    assert.equal(await notesOn('17', eventId, asGuest), 1)
    assert.equal(await notesOn('10', eventId, asGuest), 0)
    assert.equal((await asGuest.get(`/notes/${noteId}`)).status, 200)
  })

  it('gỡ một buổi, các buổi sau hoặc tất cả mà không ảnh hưởng buổi khác', async () => {
    await linkNote()
    const unlink = (query = '') => asOwner.delete(`/notes/${noteId}/events/${eventId}${query}`)
    assert.equal((await unlink(`?scope=this&occurrence=${at('10')}`)).status, 200)
    assert.deepEqual(await seenOn(notesOn), ['03', '17', '24'])
    assert.equal((await unlink(`?scope=following&occurrence=${at('24')}`)).status, 200)
    assert.deepEqual(await seenOn(notesOn), ['03', '17'])
    assert.equal((await unlink('?scope=lạ')).status, 422)
    assert.equal((await unlink()).status, 200)
    assert.equal(await NoteEventLinkModel.countDocuments({ noteId }), 0)
  })

  it('danh mục có đủ ba phạm vi và gỡ theo buổi', async () => {
    assert.equal((await linkFolder('this', '10')).status, 201)
    assert.deepEqual(await seenOn(foldersOn), ['10'])
    assert.equal((await linkFolder('this', '10')).status, 409)
    assert.equal((await linkFolder('following', '17')).status, 201)
    assert.deepEqual(await seenOn(foldersOn), ['10', '17', '24'])
    const shown = (await asOwner.get(`/note-folders/${folderId}/sharing`)).body.data.events[0]
    assert.equal(shown.startDate, at('10'))
    assert.equal((await asOwner.delete(`/note-folders/${folderId}/events/${eventId}?scope=this&occurrence=${at('10')}`)).status, 200)
    assert.deepEqual(await seenOn(foldersOn), ['17', '24'])
    assert.equal((await asOwner.delete(`/note-folders/${folderId}/events/${eventId}?scope=following&occurrence=${at('17')}`)).status, 200)
    assert.equal(await NoteFolderEventLinkModel.countDocuments({ folderId }), 0)
  })

  it('phạm vi hoặc ngày sai bị từ chối, sự kiện đơn thì luôn là cả sự kiện', async () => {
    assert.equal((await linkNote('tuần', '10')).status, 422)
    assert.equal((await linkNote('this')).status, 422)
    assert.equal((await linkFolder('following')).status, 422)
    assert.equal((await asOwner.get(`/notes/events/${eventId}/linked-notes?occurrence=x`)).status, 422)
    const single = (await asOwner.post('/calendar/events', { title: 'Họp', startDate: at('05'), endDate: until('05') })).body.data.event.id as string
    assert.equal((await asOwner.post(`/notes/${noteId}/events`, { eventId: single, scope: 'this', occurrence: at('05') })).status, 201)
    const linked = (await asOwner.get(`/notes/events/${single}/linked-notes`)).body.data
    assert.equal(linked.canScope, false)
    assert.equal('occurrences' in linked.notes[0], false)
  })

  it('sửa chỉ một buổi: buổi tách ra giữ ghi chú và danh mục của nó, buổi khác không đổi', async () => {
    const onlyTenth = (await asOwner.post('/notes', { title: 'Riêng buổi 10' })).body.data.note.id as string
    await linkNote()
    await linkNote('this', '10', onlyTenth)
    await linkFolder('this', '17')
    const tenth = await edit('this', '10')
    assert.notEqual(tenth, eventId)
    assert.equal(await notesOn('10', tenth), 2)
    assert.equal(await foldersOn('10', tenth), 0)
    assert.deepEqual(await seenOn(notesOn), DAYS)
    assert.equal(await notesOn('17'), 1)
    assert.deepEqual(await seenOn(foldersOn), ['17'])
    assert.equal(await NoteEventLinkModel.countDocuments({ noteId: onlyTenth }), 1)
  })

  it('sửa buổi này và các buổi sau, có dời sang ngày khác: ghi chú đi theo đúng buổi', async () => {
    await linkNote('this', '24')
    await linkFolder('following', '10')
    const later = await edit('following', '17', { startDate: at('18'), endDate: until('18') })
    assert.notEqual(later, eventId)
    assert.equal(await notesOn('25', later), 1)
    assert.equal(await notesOn('18', later), 0)
    assert.equal(await NoteEventLinkModel.countDocuments({ eventId }), 0)
    assert.equal(await foldersOn('18', later), 1)
    assert.deepEqual((await NoteFolderEventLinkModel.findOne({ eventId: later }).lean())?.occurrences, [])
    assert.equal(await foldersOn('10'), 1)
    assert.equal(await foldersOn('03'), 0)
  })

  it('dời cả chuỗi sang ngày khác thì phạm vi dời theo', async () => {
    await linkNote('this', '10')
    assert.equal(await edit('all', '10', { startDate: at('12'), endDate: until('12') }), eventId)
    assert.equal(await notesOn('12'), 1)
    assert.equal(await notesOn('10'), 0)
  })

  it('xóa một buổi hoặc các buổi sau: liên kết chỉ dành cho phần bị xóa cũng mất, phần còn lại giữ nguyên', async () => {
    const onlyTenth = (await asOwner.post('/notes', { title: 'Riêng buổi 10' })).body.data.note.id as string
    await linkNote()
    await linkNote('this', '10', onlyTenth)
    await linkFolder('following', '17')
    assert.equal((await asOwner.delete(`/calendar/events/${eventId}?mode=this&date=${at('10')}`)).status, 200)
    assert.equal(await NoteEventLinkModel.countDocuments({ noteId: onlyTenth }), 0)
    assert.deepEqual((await NoteEventLinkModel.findOne({ noteId }).lean())?.occurrences, [])
    assert.equal((await asOwner.delete(`/calendar/events/${eventId}?mode=following&date=${at('17')}`)).status, 200)
    assert.equal(await NoteFolderEventLinkModel.countDocuments({ folderId }), 0)
    assert.equal(await notesOn('03'), 1)
    assert.equal((await asOwner.get(`/notes/${onlyTenth}`)).status, 200)
  })

  it('đánh dấu xong một buổi của nhiệm vụ lặp lại không làm mất ghi chú của buổi đó', async () => {
    const task = await asOwner.post('/calendar/events', {
      title: 'Nộp bài', entryType: 'task', startDate: at('03'), endDate: until('03'), recurrence: { frequency: 'weekly', interval: 1 },
    })
    eventId = task.body.data.event.id as string
    await linkNote()
    const done = await asOwner.patch(`/calendar/events/${eventId}/completion`, { isCompleted: true, mode: 'this', targetDate: at('10') })
    assert.equal(done.status, 200, done.text)
    assert.equal(await notesOn('10', done.body.data.event.id as string), 1)
    assert.equal(await notesOn('17'), 1)
  })

  it('tạo ghi chú mới ngay trong một buổi thì chỉ buổi đó có', async () => {
    const created = await asOwner.post(`/notes/events/${eventId}/linked-notes`, { eventPermission: 'view', scope: 'this', occurrence: at('17') })
    assert.equal(created.status, 201, created.text)
    assert.deepEqual(await seenOn(notesOn), ['17'])
  })
})
