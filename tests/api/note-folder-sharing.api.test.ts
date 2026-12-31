import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'

import { accountDeletionService } from '@/modules/account/services/account-deletion.service.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteFolderEventLinkModel } from '@/modules/notes/models/note-folder-event-link.model.js'
import { NoteFolderShareModel } from '@/modules/notes/models/note-folder-share.model.js'
import { NotePlacementModel } from '@/modules/notes/models/note-placement.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'

interface ListedNote { id: string; folderId: string | null; access: { role: string; canEdit: boolean; canManageAccess: boolean; sharedFolderId?: string; canTrash?: boolean } }
interface TrashedNote { id: string; access: { role: string }; owner?: { id: string }; deletedBy?: { id: string } }
interface ListedFolder { id: string; name: string; parentId: string | null; permission?: string; isShared?: boolean; owner?: { id: string } }

describe('API chia sẻ danh mục ghi chú', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let editor: SeededUser
  let viewer: SeededUser
  let stranger: SeededUser
  let asOwner: ApiClient
  let asEditor: ApiClient
  let asViewer: ApiClient
  let asStranger: ApiClient

  before(async () => { await connectTestDatabase(); server = await startTestServer() })
  after(async () => { await server?.stop(); await dropTestDatabase() })
  beforeEach(async () => {
    ;[owner, editor, viewer, stranger] = [await seedUser(), await seedUser(), await seedUser(), await seedUser()]
    ;[asOwner, asEditor, asViewer, asStranger] = [clientFor(server.baseUrl, owner), clientFor(server.baseUrl, editor), clientFor(server.baseUrl, viewer), clientFor(server.baseUrl, stranger)]
  })

  const newFolder = async (client: ApiClient, name: string, parentId: string | null = null): Promise<string> => {
    const created = await client.post('/note-folders', { name, parentId })
    assert.equal(created.status, 201, created.text)
    return created.body.data.folder.id as string
  }
  const newNote = async (client: ApiClient, folderId: string | null = null, title = 'Ghi chú'): Promise<string> => {
    const created = await client.post('/notes', { title, folderId })
    assert.equal(created.status, 201, created.text)
    return created.body.data.note.id as string
  }
  const share = (folderId: string, user: SeededUser, permission: string, client = asOwner) =>
    client.put(`/note-folders/${folderId}/collaborators`, { userId: user.id, permission })
  const list = async (client: ApiClient) =>
    (await client.get('/notes')).body.data as { notes: ListedNote[]; folders: ListedFolder[]; sharedFolders: ListedFolder[] }
  const seen = async (client: ApiClient, id: string) => (await list(client)).notes.find((note) => note.id === id)
  const canOpen = async (client: ApiClient, id: string) => (await client.get(`/notes/${id}`)).status === 200
  const trashed = async (client: ApiClient) => (await client.get('/trash/notes')).body.data.notes as TrashedNote[]
  const trashedIds = async (client: ApiClient) => (await trashed(client)).map((note) => note.id)
  const place = (client: ApiClient, noteId: string, folderId: string | null) => client.patch(`/notes/${noteId}/placement`, { folderId })
  const newEvent = async (guests: { user: SeededUser; status: string }[] = []): Promise<string> => String((await EventModel.create({
    userId: owner.id, title: 'Buổi học', entryType: 'event', startDate: new Date('2027-03-01T02:00:00Z'), endDate: new Date('2027-03-01T03:00:00Z'),
    guests: guests.map(({ user, status }) => ({ email: user.email, status })),
  }))._id)

  it('người được chia sẻ thấy cả danh mục con và ghi chú thêm sau, người lạ không thấy', async () => {
    const [root, outside] = [await newFolder(asOwner, 'Gốc'), await newFolder(asOwner, 'Riêng')]
    const childId = await newFolder(asOwner, 'Con', root)
    const first = await newNote(asOwner, root)
    const secret = await newNote(asOwner, outside)
    assert.equal((await share(root, viewer, 'view')).status, 200)
    const later = await newNote(asOwner, childId)

    const data = await list(asViewer)
    assert.deepEqual(data.folders, [])
    assert.deepEqual(data.sharedFolders.map(({ name, parentId, permission }) => [name, parentId, permission]).sort(), [['Con', root, 'view'], ['Gốc', null, 'view']])
    assert.equal(data.sharedFolders[0]?.owner?.id, owner.id)
    assert.deepEqual(data.notes.map((note) => note.id).sort(), [first, later].sort())
    assert.equal(data.notes.find((note) => note.id === later)?.access.sharedFolderId, childId)
    assert.equal(await canOpen(asViewer, first), true)
    assert.equal(await canOpen(asViewer, secret), false)
    assert.equal(await canOpen(asStranger, first), false)
    assert.deepEqual((await list(asStranger)).sharedFolders, [])
    assert.deepEqual((await list(asOwner)).folders.map(({ name, isShared }) => [name, isShared]).sort(), [['Con', false], ['Gốc', true], ['Riêng', false]])
    assert.equal(await NotificationModel.countDocuments({ userId: viewer.id, link: `/notes?view=folders&folder=${root}` }), 1)
  })

  it('chỉ xem và nhận xét không sửa được ghi chú, không thêm, không xóa ghi chú', async () => {
    const folder = await newFolder(asOwner, 'Chung')
    const note = await newNote(asOwner, folder)
    const mine = await newNote(asViewer)
    for (const permission of ['view', 'comment']) {
      await share(folder, viewer, permission)
      const detail = (await asViewer.get(`/notes/${note}`)).body.data.note
      assert.equal(detail.access.role, permission)
      assert.equal((await asViewer.patch(`/notes/${note}`, { title: 'Sửa', content: detail.content })).status, 403)
      assert.equal((await asViewer.post(`/notes/${note}/comments`, { content: 'Góp ý' })).status, permission === 'comment' ? 201 : 403)
      assert.equal((await place(asViewer, mine, folder)).status, 403)
      assert.equal((await asViewer.post('/notes', { folderId: folder })).status, 403)
      assert.equal((await asViewer.patch('/notes/placements', { noteIds: [mine], folderId: folder })).status, 403)
      assert.equal((await seen(asViewer, note))?.access.canTrash, undefined)
      assert.equal((await asViewer.delete(`/notes/${note}`)).status, 404)
      assert.deepEqual((await asViewer.post('/notes/trash', { noteIds: [note] })).body.data.noteIds, [])
    }
  })

  it('người có quyền sửa: sửa ghi chú, thêm ghi chú của mình, không chia sẻ tiếp', async () => {
    const folder = await newFolder(asOwner, 'Nhóm')
    const note = await newNote(asOwner, folder, 'Của chủ')
    await share(folder, editor, 'edit')
    await share(folder, viewer, 'view')

    const detail = (await asEditor.get(`/notes/${note}`)).body.data.note
    assert.equal(detail.access.canManageAccess, false)
    assert.equal((await asEditor.patch(`/notes/${note}`, { title: 'Đã sửa', content: detail.content })).status, 200)
    assert.equal((await asEditor.put(`/notes/${note}/collaborators`, { userId: stranger.id, permission: 'view' })).status, 403)

    const added = await newNote(asEditor, folder, 'Của người sửa')
    assert.equal((await seen(asEditor, added))?.folderId, folder)
    assert.equal((await seen(asEditor, added))?.access.role, 'owner')
    assert.equal((await seen(asOwner, added))?.access.role, 'edit')
    assert.equal((await seen(asOwner, added))?.access.sharedFolderId, folder)
    assert.equal((await seen(asViewer, added))?.access.role, 'view')

  })

  it('người có quyền sửa xóa và khôi phục được ghi chú trong danh mục, chỉ chủ ghi chú xóa vĩnh viễn', async () => {
    const folder = await newFolder(asOwner, 'Nhóm')
    const note = await newNote(asOwner, folder, 'Của chủ')
    await share(folder, editor, 'edit')
    await share(folder, viewer, 'view')
    const helper = await seedUser()
    const asHelper = clientFor(server.baseUrl, helper)
    await share(folder, helper, 'edit')

    assert.equal((await seen(asEditor, note))?.access.canTrash, true)
    assert.equal((await asEditor.delete(`/notes/${note}`)).status, 200)
    for (const client of [asOwner, asEditor, asHelper, asViewer]) assert.equal(await canOpen(client, note), false)
    const [inOwnerTrash] = await trashed(asOwner)
    assert.deepEqual([inOwnerTrash?.access.role, inOwnerTrash?.deletedBy?.id], ['owner', editor.id])
    const [inHelperTrash] = await trashed(asHelper)
    assert.deepEqual([inHelperTrash?.access.role, inHelperTrash?.owner?.id, inHelperTrash?.deletedBy?.id], ['edit', owner.id, editor.id])
    assert.deepEqual(await trashedIds(asEditor), [note])
    assert.deepEqual(await trashedIds(asViewer), [])
    assert.deepEqual(await trashedIds(asStranger), [])
    assert.equal(await NotificationModel.countDocuments({ userId: owner.id, link: '/notes/trash' }), 1)

    for (const client of [asEditor, asHelper, asViewer, asStranger]) assert.equal((await client.delete(`/trash/notes/${note}`)).status, 404)
    for (const client of [asViewer, asStranger]) assert.equal((await client.put(`/trash/notes/${note}`)).status, 404)
    assert.equal((await asHelper.put(`/trash/notes/${note}`)).status, 200)
    assert.equal(await NotificationModel.countDocuments({ userId: owner.id, link: `/notes/${note}` }), 1)
    assert.equal((await seen(asOwner, note))?.folderId, folder)
    assert.equal(await canOpen(asViewer, note), true)
    assert.deepEqual(await trashedIds(asOwner), [])

    await asEditor.delete(`/notes/${note}`)
    assert.equal((await asOwner.delete(`/trash/notes/${note}`)).status, 200)
    assert.deepEqual(await trashedIds(asEditor), [])
  })

  it('ghi chú do chính chủ xóa không hiện trong thùng rác của người khác', async () => {
    const folder = await newFolder(asOwner, 'Nhóm')
    const note = await newNote(asOwner, folder)
    await share(folder, editor, 'edit')
    await asOwner.delete(`/notes/${note}`)
    assert.deepEqual(await trashedIds(asEditor), [])
    assert.equal((await asEditor.put(`/trash/notes/${note}`)).status, 404)
    assert.equal((await asOwner.put(`/trash/notes/${note}`)).status, 200)
  })

  it('xóa nhiều gộp một thông báo; mất quyền thì không còn thấy hay khôi phục được', async () => {
    const folder = await newFolder(asOwner, 'Nhóm')
    const notes = [await newNote(asOwner, folder), await newNote(asOwner, folder)]
    await share(folder, editor, 'edit')
    const mine = await newNote(asEditor, folder)
    const direct = await newNote(asOwner)
    await asOwner.put(`/notes/${direct}/collaborators`, { userId: editor.id, permission: 'edit' })
    assert.equal((await asEditor.delete(`/notes/${direct}`)).status, 404)

    const result = await asEditor.post('/notes/trash', { noteIds: [...notes, mine, direct] })
    assert.deepEqual([...result.body.data.noteIds].sort(), [...notes, mine].sort())
    assert.equal(await NotificationModel.countDocuments({ userId: owner.id, link: '/notes/trash' }), 1)
    assert.equal(await canOpen(asEditor, direct), true)
    assert.deepEqual((await trashedIds(asEditor)).sort(), [...notes, mine].sort())
    assert.deepEqual((await trashedIds(asOwner)).sort(), [...notes].sort())

    await share(folder, editor, 'comment')
    assert.deepEqual(await trashedIds(asEditor), [mine])
    assert.equal((await asEditor.put(`/trash/notes/${notes[0]}`)).status, 404)
    assert.equal((await asOwner.put(`/trash/notes/${notes[0]}`)).status, 200)
  })

  it('chủ danh mục xóa ghi chú người khác góp vào; xóa danh mục thì chỉ còn chủ ghi chú khôi phục được', async () => {
    const folder = await newFolder(asOwner, 'Nhóm')
    await share(folder, editor, 'edit')
    const added = await newNote(asEditor, folder)
    assert.equal((await asOwner.delete(`/notes/${added}`)).status, 200)
    assert.deepEqual(await trashedIds(asOwner), [added])
    assert.equal((await asOwner.delete(`/note-folders/${folder}`)).status, 200)
    assert.deepEqual(await trashedIds(asOwner), [])
    assert.equal((await asOwner.put(`/trash/notes/${added}`)).status, 404)
    assert.equal((await asEditor.put(`/trash/notes/${added}`)).status, 200)
    assert.equal((await seen(asEditor, added))?.folderId, null)
  })

  it('ghi chú người khác chia sẻ cho mình không bị chia sẻ tiếp qua danh mục', async () => {
    const received = await newNote(asStranger, null, 'Của người lạ')
    await asStranger.put(`/notes/${received}/collaborators`, { userId: owner.id, permission: 'edit' })
    await asStranger.put(`/notes/${received}/collaborators`, { userId: editor.id, permission: 'edit' })
    const folder = await newFolder(asOwner, 'Chung')
    await share(folder, viewer, 'view')
    await share(folder, editor, 'edit')
    assert.equal((await place(asOwner, received, folder)).status, 200)
    assert.equal(await canOpen(asViewer, received), false)
    assert.equal(await seen(asViewer, received), undefined)
    assert.equal((await place(asEditor, received, folder)).status, 403)
    const own = await newNote(asEditor)
    const moved = await asEditor.patch('/notes/placements', { noteIds: [received, own], folderId: folder })
    assert.deepEqual(moved.body.data.noteIds, [own])
  })

  it('chỉ chủ danh mục được quản lý chia sẻ, đổi tên, chuyển, xóa và tạo danh mục con', async () => {
    const folder = await newFolder(asOwner, 'Chung')
    await share(folder, editor, 'edit')
    const eventId = await newEvent([{ user: editor, status: 'accepted' }])
    for (const [client, expected] of [[asEditor, 403], [asStranger, 404]] as const) {
      assert.equal((await client.get(`/note-folders/${folder}/sharing`)).status, expected)
      assert.equal((await client.get(`/note-folders/${folder}/collaborator-candidates?q=ab`)).status, expected)
      assert.equal((await share(folder, stranger, 'view', client)).status, expected)
      assert.equal((await client.delete(`/note-folders/${folder}/collaborators/${editor.id}`)).status, expected)
      assert.equal((await client.post(`/note-folders/${folder}/events`, { eventId })).status, expected)
      assert.equal((await client.patch(`/note-folders/${folder}`, { name: 'Khác' })).status, 404)
      assert.equal((await client.delete(`/note-folders/${folder}`)).status, 404)
      assert.equal((await client.post('/note-folders', { name: 'Con', parentId: folder })).status, 404)
    }
    assert.equal((await share(folder, owner, 'view')).status, 422)
    assert.equal((await share(folder, viewer, 'owner')).status, 422)
    assert.equal((await asOwner.put(`/note-folders/${folder}/collaborators`, { userId: { $ne: null }, permission: 'view' })).status, 422)
    assert.equal((await fetch(`${server.baseUrl}/note-folders/${folder}/sharing`)).status, 401)
    assert.equal(await NoteFolderShareModel.countDocuments({ folderId: folder }), 1)
  })

  it('thu hồi quyền: mất ngay, ghi chú đã góp rời danh mục và không tự chia sẻ lại', async () => {
    const folder = await newFolder(asOwner, 'Chung')
    const note = await newNote(asOwner, folder)
    await share(folder, editor, 'edit')
    const contributed = await newNote(asEditor, folder)
    assert.equal((await asOwner.delete(`/note-folders/${folder}/collaborators/${editor.id}`)).status, 200)
    assert.equal(await canOpen(asEditor, note), false)
    assert.equal(await canOpen(asOwner, contributed), false)
    assert.equal((await seen(asEditor, contributed))?.folderId, null)
    await share(folder, editor, 'view')
    assert.equal(await canOpen(asOwner, contributed), false)
  })

  it('quyền cao nhất được áp dụng; hạ quyền có hiệu lực ngay', async () => {
    const parent = await newFolder(asOwner, 'Cha')
    const child = await newFolder(asOwner, 'Con', parent)
    const note = await newNote(asOwner, child)
    await share(parent, viewer, 'view')
    await share(child, viewer, 'edit')
    assert.equal((await seen(asViewer, note))?.access.role, 'edit')
    assert.deepEqual((await asOwner.get(`/note-folders/${child}/sharing`)).body.data.inheritedFrom, [{ id: parent, name: 'Cha' }])
    await asOwner.delete(`/note-folders/${child}/collaborators/${viewer.id}`)
    assert.equal((await asViewer.get(`/notes/${note}`)).body.data.note.access.role, 'view')
    await asOwner.put(`/notes/${note}/collaborators`, { userId: viewer.id, permission: 'comment' })
    assert.equal((await seen(asViewer, note))?.access.role, 'comment')
  })

  it('liên kết sự kiện: chỉ người đã nhận lời có quyền, ghi chú thêm sau tự chia sẻ, gỡ liên kết mất quyền', async () => {
    const folder = await newFolder(asOwner, 'Tài liệu buổi học')
    const eventId = await newEvent([{ user: editor, status: 'accepted' }, { user: viewer, status: 'pending' }])
    assert.equal((await asOwner.post(`/note-folders/${folder}/events`, { eventId, eventPermission: 'edit' })).status, 201)
    assert.equal((await asOwner.post(`/note-folders/${folder}/events`, { eventId })).status, 409)
    const later = await newNote(asOwner, folder)
    assert.equal((await seen(asEditor, later))?.access.role, 'edit')
    assert.equal(await canOpen(asViewer, later), false)
    const contributed = await newNote(asEditor, folder)
    assert.equal(await canOpen(asOwner, contributed), true)
    assert.deepEqual((await asEditor.get(`/note-folders/events/${eventId}`)).body.data.folders, [{ id: folder, name: 'Tài liệu buổi học', role: 'edit', eventPermission: 'edit' }])
    assert.deepEqual((await asViewer.get(`/note-folders/events/${eventId}`)).body.data.folders, [])
    assert.equal((await asStranger.get(`/note-folders/events/${eventId}`)).status, 404)
    assert.equal((await asOwner.get(`/note-folders/${folder}/sharing`)).body.data.events[0].title, 'Buổi học')

    assert.equal((await asOwner.patch(`/note-folders/${folder}/events/${eventId}`, { eventPermission: 'none' })).status, 200)
    assert.equal(await canOpen(asEditor, later), false)
    assert.equal(await canOpen(asOwner, contributed), false)
    await asOwner.patch(`/note-folders/${folder}/events/${eventId}`, { eventPermission: 'view' })
    assert.equal(await canOpen(asEditor, later), true)
    assert.equal((await asEditor.delete(`/note-folders/${folder}/events/${eventId}`)).status, 403)

    await EventModel.updateOne({ _id: eventId }, { guests: [] })
    assert.equal(await canOpen(asEditor, later), false)
    assert.equal((await asOwner.delete(`/calendar/events/${eventId}`)).status, 200)
    assert.equal(await NoteFolderEventLinkModel.countDocuments({ folderId: folder }), 0)
  })

  it('chuyển hoặc xóa ghi chú, chuyển và xóa danh mục cập nhật quyền đúng', async () => {
    const shared = await newFolder(asOwner, 'Chung')
    const inner = await newFolder(asOwner, 'Trong', shared)
    const [note, innerNote] = [await newNote(asOwner, shared), await newNote(asOwner, inner)]
    await share(shared, editor, 'edit')
    const contributed = await newNote(asEditor, inner)

    await place(asOwner, note, null)
    assert.equal(await canOpen(asEditor, note), false)
    await place(asOwner, note, shared)
    assert.equal(await canOpen(asEditor, note), true)
    await asOwner.delete(`/notes/${note}`)
    assert.equal(await canOpen(asEditor, note), false)

    assert.equal((await asOwner.patch(`/note-folders/${inner}`, { parentId: null })).status, 200)
    assert.equal(await canOpen(asEditor, innerNote), false)
    assert.equal(await canOpen(asOwner, contributed), false)
    assert.equal((await asOwner.patch(`/note-folders/${inner}`, { parentId: shared })).status, 200)
    assert.equal(await canOpen(asEditor, innerNote), true)

    const kept = await newNote(asEditor, inner)
    assert.equal((await asOwner.delete(`/note-folders/${inner}`)).status, 200)
    assert.equal((await seen(asOwner, kept))?.access.sharedFolderId, shared)
    assert.equal((await asOwner.delete(`/note-folders/${shared}`)).status, 200)
    assert.equal(await canOpen(asEditor, innerNote), false)
    assert.equal(await canOpen(asOwner, kept), false)
    assert.equal((await seen(asEditor, kept))?.folderId, null)
    assert.equal(await NoteFolderShareModel.countDocuments({ folderId: shared }), 0)
  })

  it('xóa tài khoản dọn hết chia sẻ và trả ghi chú đã góp về cho chủ của nó', async () => {
    const folder = await newFolder(asOwner, 'Chung')
    await share(folder, editor, 'edit')
    const contributed = await newNote(asEditor, folder)
    await accountDeletionService.purge(owner.id)
    assert.equal(await NoteFolderShareModel.countDocuments({ folderId: folder }), 0)
    assert.equal((await NotePlacementModel.findOne({ userId: editor.id, noteId: contributed }).lean())?.folderId, null)
    assert.equal(await canOpen(asEditor, contributed), true)
  })
})
