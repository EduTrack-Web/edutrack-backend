import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'

import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteFolderModel } from '@/modules/notes/models/note-folder.model.js'
import { NotePlacementModel } from '@/modules/notes/models/note-placement.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { notesService } from '@/modules/notes/services/notes.service.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'

interface ListedNote { id: string; isPinned: boolean; folderId: string | null; updatedAt: string }

describe('API ghim ghi chú, danh mục và kiểu xem mặc định', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let friend: SeededUser
  let asOwner: ApiClient
  let asFriend: ApiClient

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })
  beforeEach(async () => {
    ;[owner, friend] = [await seedUser(), await seedUser()]
    ;[asOwner, asFriend] = [clientFor(server.baseUrl, owner), clientFor(server.baseUrl, friend)]
  })

  const newNote = async (client: ApiClient, body: Record<string, unknown> = {}): Promise<string> => {
    const created = await client.post('/notes', { title: 'Ghi chú thử', ...body })
    assert.equal(created.status, 201, created.text)
    return created.body.data.note.id as string
  }
  const newFolder = async (client: ApiClient, name: string, parentId: string | null = null): Promise<string> => {
    const created = await client.post('/note-folders', { name, parentId })
    assert.equal(created.status, 201, created.text)
    return created.body.data.folder.id as string
  }
  const listed = async (client: ApiClient, id: string): Promise<ListedNote | undefined> =>
    ((await client.get('/notes')).body.data.notes as ListedNote[]).find((note) => note.id === id)
  const pin = (client: ApiClient, id: string, isPinned = true) => client.patch(`/notes/${id}/placement`, { isPinned })

  it('ghim theo từng người, không đổi thời gian sửa và không lộ sang người khác', async () => {
    const id = await newNote(asOwner)
    await asOwner.put(`/notes/${id}/collaborators`, { userId: friend.id, permission: 'view' })
    const before = await NoteModel.findById(id).lean()
    assert.equal((await pin(asFriend, id)).status, 200)
    assert.equal((await listed(asFriend, id))?.isPinned, true)
    assert.equal((await listed(asOwner, id))?.isPinned, false)
    assert.equal((await asFriend.get(`/notes/${id}`)).body.data.note.isPinned, true)
    const afterPin = await NoteModel.findById(id).lean()
    assert.equal(afterPin?.updatedAt.getTime(), before?.updatedAt.getTime())
    assert.equal(afterPin?.version, before?.version)
    assert.equal((await pin(asFriend, id, false)).body.data.placement.isPinned, false)
    assert.equal((await listed(asFriend, id))?.isPinned, false)
  })

  it('từ chối ghim ghi chú không có quyền, dữ liệu sai và ghi chú trong thùng rác', async () => {
    const id = await newNote(asOwner)
    assert.equal((await pin(asFriend, id)).status, 404)
    assert.equal((await asOwner.patch('/notes/khong-hop-le/placement', { isPinned: true })).status, 404)
    for (const body of [{}, { isPinned: 'yes' }, { isPinned: true, ownerId: friend.id }]) {
      assert.equal((await asOwner.patch(`/notes/${id}/placement`, body)).status, 422)
    }
    await asOwner.delete(`/notes/${id}`)
    assert.equal((await pin(asOwner, id)).status, 404)
    assert.equal(await NotePlacementModel.countDocuments({ noteId: id }), 0)
  })

  it('bản sao nằm cùng danh mục nhưng không ghim; khôi phục từ thùng rác giữ nguyên ghim và danh mục', async () => {
    const folderId = await newFolder(asOwner, 'Học kỳ 1')
    const id = await newNote(asOwner, { folderId })
    await pin(asOwner, id)
    const copy = (await asOwner.post(`/notes/${id}/copies`, { language: 'vi' })).body.data.note as ListedNote
    assert.deepEqual([copy.isPinned, copy.folderId], [false, folderId])
    assert.deepEqual([(await listed(asOwner, copy.id))?.isPinned, (await listed(asOwner, copy.id))?.folderId], [false, folderId])
    await asOwner.delete(`/notes/${id}`)
    assert.equal(await listed(asOwner, id), undefined)
    assert.equal((await asOwner.put(`/trash/notes/${id}`, {})).status, 200)
    assert.deepEqual([(await listed(asOwner, id))?.isPinned, (await listed(asOwner, id))?.folderId], [true, folderId])
  })

  it('mất quyền xem thì bỏ ghim; được chia sẻ lại không tự ghim', async () => {
    const id = await newNote(asOwner)
    const share = () => asOwner.put(`/notes/${id}/collaborators`, { userId: friend.id, permission: 'view' })
    await share()
    await pin(asFriend, id)
    await asOwner.delete(`/notes/${id}/collaborators/${friend.id}`)
    await asFriend.get('/notes?q=khong-co')
    assert.equal(await NotePlacementModel.countDocuments({ userId: friend.id }), 1)
    assert.equal(await listed(asFriend, id), undefined)
    assert.equal(await NotePlacementModel.countDocuments({ userId: friend.id }), 0)
    await share()
    assert.equal((await listed(asFriend, id))?.isPinned, false)
  })

  it('mất quyền qua sự kiện liên kết cũng bỏ ghim', async () => {
    const id = await newNote(asOwner)
    const start = new Date(Date.now() + 86_400_000)
    const event = await EventModel.create({
      userId: owner.id, title: 'Buổi học', entryType: 'event', startDate: start, endDate: new Date(start.getTime() + 3_600_000),
      guests: [{ email: friend.email, name: 'Bạn', status: 'accepted' }],
    })
    const linked = await asOwner.post(`/notes/${id}/events`, { eventId: String(event._id), eventPermission: 'view' })
    assert.equal(linked.status, 201, linked.text)
    assert.equal((await pin(asFriend, id)).status, 200)
    assert.equal((await listed(asFriend, id))?.isPinned, true)
    await asOwner.delete(`/notes/${id}/events/${String(event._id)}`)
    assert.equal(await listed(asFriend, id), undefined)
    assert.equal(await NotePlacementModel.countDocuments({ userId: friend.id }), 0)
  })

  it('xóa vĩnh viễn và tự dọn sau 30 ngày đều xóa vị trí ghi chú của mọi người', async () => {
    const [manual, expired] = [await newNote(asOwner), await newNote(asOwner)]
    for (const id of [manual, expired]) {
      await asOwner.put(`/notes/${id}/collaborators`, { userId: friend.id, permission: 'view' })
      await pin(asOwner, id)
      await pin(asFriend, id)
      await asOwner.delete(`/notes/${id}`)
    }
    assert.equal((await asOwner.delete(`/trash/notes/${manual}`)).status, 200)
    assert.equal(await NotePlacementModel.countDocuments({ noteId: manual }), 0)
    const now = new Date()
    await NoteModel.updateOne({ _id: expired }, { purgeAt: now })
    await notesService.purgeExpiredNotes(now)
    assert.equal(await NotePlacementModel.countDocuments({ noteId: expired }), 0)
  })

  it('danh mục: tạo, đổi tên, kiểm tra tên và không thấy của người khác', async () => {
    const folderId = await newFolder(asOwner, '  Toán   cao cấp ')
    assert.equal((await asOwner.get('/note-folders')).body.data.folders[0].name, 'Toán cao cấp')
    for (const name of ['', '   ', 'a'.repeat(61), 5]) {
      const result = await asOwner.post('/note-folders', { name })
      assert.equal(result.status, 422)
      assert.ok(result.body.fieldErrors.name)
    }
    assert.equal((await asOwner.patch(`/note-folders/${folderId}`, { name: 'Giải tích' })).body.data.folder.name, 'Giải tích')
    assert.equal((await asOwner.patch(`/note-folders/${folderId}`, {})).status, 422)
    assert.deepEqual((await asFriend.get('/note-folders')).body.data.folders, [])
    assert.equal((await asFriend.patch(`/note-folders/${folderId}`, { name: 'Phá' })).status, 404)
    assert.equal((await asFriend.delete(`/note-folders/${folderId}`)).status, 404)
    assert.equal((await asFriend.post('/note-folders', { name: 'Con', parentId: folderId })).status, 404)
    const friendNote = await newNote(asFriend)
    assert.equal((await asFriend.patch(`/notes/${friendNote}/placement`, { folderId })).status, 404)
    assert.equal((await asFriend.post('/notes', { title: 'Lạc', folderId })).status, 404)
    assert.equal(await NoteModel.countDocuments({ ownerId: friend.id }), 1)
  })

  it('chuyển nhiều ghi chú một lần: giữ ghim, bỏ qua ghi chú không có quyền, chặn dữ liệu sai', async () => {
    const [first, second, trashed, sharedToMe, foreign] = [
      await newNote(asOwner), await newNote(asOwner), await newNote(asOwner), await newNote(asFriend), await newNote(asFriend),
    ]
    await asFriend.put(`/notes/${sharedToMe}/collaborators`, { userId: owner.id, permission: 'view' })
    await asOwner.delete(`/notes/${trashed}`)
    await pin(asOwner, first)
    const folderId = await newFolder(asOwner, 'Gom lại')
    const move = (body: unknown) => asOwner.patch('/notes/placements', body)
    const moved = await move({ noteIds: [first, second, second, trashed, sharedToMe, foreign], folderId })
    assert.equal(moved.status, 200, moved.text)
    assert.deepEqual(moved.body.data, { noteIds: [first, second, sharedToMe], folderId })
    assert.deepEqual([(await listed(asOwner, first))?.folderId, (await listed(asOwner, first))?.isPinned], [folderId, true])
    assert.equal((await listed(asOwner, sharedToMe))?.folderId, folderId)
    assert.equal((await listed(asFriend, sharedToMe))?.folderId, null)
    assert.equal((await move({ noteIds: [first], folderId: null })).status, 200)
    assert.equal((await listed(asOwner, first))?.folderId, null)

    const friendFolder = await newFolder(asFriend, 'Của bạn')
    assert.equal((await move({ noteIds: [first], folderId: friendFolder })).body.code, 'NOTE_FOLDER_NOT_FOUND')
    assert.deepEqual((await move({ noteIds: [foreign], folderId })).body.data.noteIds, [])
    for (const body of [{}, { noteIds: [], folderId }, { noteIds: [first] }, { noteIds: ['x'], folderId }, { noteIds: [{ $ne: 1 }], folderId }, { noteIds: Array(201).fill(first), folderId }, { noteIds: [first], folderId, isPinned: true }]) {
      assert.equal((await move(body)).status, 422, JSON.stringify(body))
    }
    assert.equal((await listed(asOwner, first))?.folderId, null)
  })

  it('danh mục lồng tối đa 5 cấp và không chuyển được vào chính nó hoặc danh mục con', async () => {
    const chain: string[] = []
    for (let level = 1; level <= 5; level += 1) chain.push(await newFolder(asOwner, `Cấp ${level}`, chain.at(-1) ?? null))
    const tooDeep = await asOwner.post('/note-folders', { name: 'Cấp 6', parentId: chain[4] })
    assert.equal(tooDeep.status, 422)
    assert.match(tooDeep.body.message, /tối đa 5 cấp/)
    for (const parentId of [chain[0], chain[3]]) {
      assert.equal((await asOwner.patch(`/note-folders/${chain[0]}`, { parentId })).status, 422)
    }
    const other = await newFolder(asOwner, 'Khác')
    const branch = await newFolder(asOwner, 'Nhánh', other)
    assert.equal((await asOwner.patch(`/note-folders/${other}`, { parentId: chain[3] })).status, 422)
    assert.equal((await asOwner.patch(`/note-folders/${branch}`, { parentId: chain[3] })).status, 200)
    assert.equal((await asOwner.patch(`/note-folders/${branch}`, { parentId: null })).body.data.folder.parentId, null)
  })

  it('xóa danh mục: danh mục con và ghi chú, kể cả ghi chú trong thùng rác, chuyển lên cấp trên', async () => {
    const root = await newFolder(asOwner, 'Gốc')
    const middle = await newFolder(asOwner, 'Giữa', root)
    const leaf = await newFolder(asOwner, 'Con', middle)
    const [kept, trashed] = [await newNote(asOwner, { folderId: middle }), await newNote(asOwner, { folderId: middle })]
    await asOwner.delete(`/notes/${trashed}`)
    assert.equal((await asOwner.delete(`/note-folders/${middle}`)).status, 200)
    assert.equal((await listed(asOwner, kept))?.folderId, root)
    await asOwner.put(`/trash/notes/${trashed}`, {})
    assert.equal((await listed(asOwner, trashed))?.folderId, root)
    assert.equal(String((await NoteFolderModel.findById(leaf).lean())?.parentId), root)
    await asOwner.delete(`/note-folders/${root}`)
    assert.equal((await listed(asOwner, kept))?.folderId, null)
    assert.equal((await asOwner.delete(`/note-folders/${root}`)).status, 404)
  })

  it('hai yêu cầu ghim và chuyển danh mục cùng lúc không ghi đè nhau', async () => {
    const id = await newNote(asOwner)
    const folderId = await newFolder(asOwner, 'Đồng thời')
    const results = await Promise.all([
      pin(asOwner, id), asOwner.patch(`/notes/${id}/placement`, { folderId }), pin(asOwner, id),
    ])
    assert.deepEqual(results.map((result) => result.status), [200, 200, 200])
    assert.equal(await NotePlacementModel.countDocuments({ noteId: id }), 1)
    assert.deepEqual([(await listed(asOwner, id))?.isPinned, (await listed(asOwner, id))?.folderId], [true, folderId])
  })

  it('kiểu xem mặc định lưu theo tài khoản và từ chối giá trị lạ', async () => {
    assert.equal((await asOwner.get('/notes')).body.data.defaultView, 'all')
    assert.equal((await asOwner.put('/notes/preferences', { defaultView: 'folders' })).status, 200)
    assert.equal((await asOwner.get('/notes')).body.data.defaultView, 'folders')
    assert.equal((await asFriend.get('/notes')).body.data.defaultView, 'all')
    assert.equal((await asOwner.put('/notes/preferences', { defaultView: 'bang' })).status, 422)
    assert.equal((await asOwner.get('/notes')).body.data.defaultView, 'folders')
  })
})
