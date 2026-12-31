import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteAccessRequestModel } from '@/modules/notes/models/note-access-request.model.js'
import { NoteCommentModel } from '@/modules/notes/models/note-comment.model.js'
import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { NoteTagAssignmentModel } from '@/modules/notes/models/note-tag-assignment.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { noteEventLinksService } from '@/modules/notes/services/note-event-links.service.js'
import { noteSharesService } from '@/modules/notes/services/note-shares.service.js'
import { noteTagsService } from '@/modules/notes/services/note-tags.service.js'
import { notesService } from '@/modules/notes/services/notes.service.js'

import { connectTestDatabase, dropTestDatabase, type SeededUser, seedUser } from '../support/test-context.js'

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

describe('Tích hợp vòng đời ghi chú: service + repository + MongoDB thật', { skip: skipWithoutMongo }, () => {
  let owner: SeededUser
  let friend: SeededUser

  before(async () => {
    await connectTestDatabase()
    ;[owner, friend] = [await seedUser(), await seedUser()]
  })
  after(dropTestDatabase)

  const relatedCounts = async (noteId: string): Promise<number[]> => Promise.all([
    NoteModel.countDocuments({ _id: noteId }), NoteTagAssignmentModel.countDocuments({ noteId }), NoteShareModel.countDocuments({ noteId }),
    NoteEventLinkModel.countDocuments({ noteId }), NoteCommentModel.countDocuments({ noteId }), NoteAccessRequestModel.countDocuments({ noteId }),
  ])

  const newEvent = async (userId: string, guests: unknown[] = []): Promise<string> => {
    const start = new Date(Date.now() + 86_400_000)
    return String((await EventModel.create({ userId, title: 'Buổi học', entryType: 'event', startDate: start, endDate: new Date(start.getTime() + 3_600_000), guests }))._id)
  }

  const noteWithRelations = async (): Promise<string> => {
    const { id } = await notesService.createNote(owner.id, { title: 'Ghi chú thử' })
    const tag = await noteTagsService.createTag(owner.id, { name: `Thẻ ${id}`, color: '#548383' })
    await noteTagsService.setNoteTags(owner.id, id, { tagIds: [tag.id] })
    await noteSharesService.setCollaborator(owner.id, id, { userId: friend.id, permission: 'edit' })
    await noteEventLinksService.link(owner.id, id, await newEvent(owner.id))
    await NoteCommentModel.create({ noteId: id, authorId: owner.id, content: 'Góp ý' })
    await NoteAccessRequestModel.create({ noteId: id, requesterId: friend.id })
    assert.deepEqual(await relatedCounts(id), [1, 1, 1, 1, 1, 1])
    return id
  }

  it('[US-42.AC3] xóa vĩnh viễn dọn đủ thẻ, chia sẻ, liên kết, bình luận và yêu cầu của đúng ghi chú đó', async () => {
    const target = await noteWithRelations()
    const untouched = await noteWithRelations()
    await notesService.moveNoteToTrash(owner.id, target)
    await notesService.deleteNotePermanently(owner.id, target)
    assert.deepEqual(await relatedCounts(target), [0, 0, 0, 0, 0, 0])
    assert.deepEqual(await relatedCounts(untouched), [1, 1, 1, 1, 1, 1])
  })

  it('[US-42.AC4] tác vụ dọn dẹp chỉ xóa ghi chú đã đủ 30 ngày, kể cả tại biên thời gian', async () => {
    const [expired, waiting, active] = [await noteWithRelations(), await noteWithRelations(), await noteWithRelations()]
    await notesService.moveNoteToTrash(owner.id, expired)
    await notesService.moveNoteToTrash(owner.id, waiting)
    const now = new Date()
    await NoteModel.updateOne({ _id: expired }, { purgeAt: now })
    await NoteModel.updateOne({ _id: waiting }, { purgeAt: new Date(now.getTime() + 1) })
    assert.deepEqual(await notesService.purgeExpiredNotes(now), { deleted: 1, failed: 0 })
    assert.deepEqual(await relatedCounts(expired), [0, 0, 0, 0, 0, 0])
    assert.equal((await relatedCounts(waiting))[0], 1)
    assert.equal((await relatedCounts(active))[0], 1)
  })

  it('[US-38.AC1] thẻ là riêng của từng người trên cùng ghi chú', async () => {
    const { id } = await notesService.createNote(owner.id, { title: 'Ghi chú thử' })
    await noteSharesService.setCollaborator(owner.id, id, { userId: friend.id, permission: 'view' })
    const mine = await noteTagsService.createTag(owner.id, { name: 'Của chủ', color: '#548383' })
    const theirs = await noteTagsService.createTag(friend.id, { name: 'Của bạn', color: '#548383' })
    await noteTagsService.setNoteTags(owner.id, id, { tagIds: [mine.id] })
    await noteTagsService.setNoteTags(friend.id, id, { tagIds: [theirs.id] })
    await noteTagsService.setNoteTags(friend.id, id, { tagIds: [] })
    assert.deepEqual((await noteTagsService.getNoteTags(owner.id, id)).map((tag) => tag.name), ['Của chủ'])
    assert.deepEqual(await noteTagsService.getNoteTags(friend.id, id), [])
    await assert.rejects(noteTagsService.setNoteTags(owner.id, id, { tagIds: [theirs.id] }))
  })

  it('[US-43.AC1][US-43.AC2] bản sao thuộc người nhân bản, chỉ mang thẻ của họ và độc lập với bản gốc', async () => {
    const source = await noteWithRelations()
    await notesService.updateNote(owner.id, source, { title: 'Gốc', content: doc('nội dung gốc'), background: 'mint' })
    const tag = await noteTagsService.createTag(friend.id, { name: 'Thẻ bạn', color: '#548383' })
    await noteTagsService.setNoteTags(friend.id, source, { tagIds: [tag.id] })
    const copy = await notesService.duplicateNote(friend.id, source, { language: 'vi' })
    assert.equal(copy.title, 'Bản sao của Gốc')
    assert.equal(copy.background, 'mint')
    assert.equal(String((await NoteModel.findById(copy.id).lean())?.ownerId), friend.id)
    assert.deepEqual(await relatedCounts(copy.id), [1, 1, 0, 0, 0, 0])
    assert.deepEqual((await noteTagsService.getNoteTags(friend.id, copy.id)).map((item) => item.name), ['Thẻ bạn'])
    await notesService.updateNote(friend.id, copy.id, { title: 'Đã đổi', content: doc('khác hẳn') })
    const original = await notesService.getNote(owner.id, source)
    assert.equal(original.title, 'Gốc')
    assert.ok(JSON.stringify(original.content).includes('nội dung gốc'))
  })

  it('[US-39.AC1][US-39.AC2][US-39.AC4][US-39.AC5] liên kết hai chiều, kế thừa quyền cao nhất và gỡ không xóa gốc', async () => {
    const eventId = await newEvent(owner.id, [{ email: friend.email, status: 'accepted', role: 'viewer' }])
    const note = await noteEventLinksService.createLinkedNote(owner.id, eventId, 'view', { title: 'Ghi chú thử' })
    assert.equal((await noteEventLinksService.getForNote(owner.id, note.id)).length, 1)
    assert.equal((await noteEventLinksService.getForEvent(owner.id, eventId)).notes.length, 1)
    assert.equal((await notesService.getNote(friend.id, note.id)).access.role, 'view')
    await noteSharesService.setCollaborator(owner.id, note.id, { userId: friend.id, permission: 'edit' })
    assert.equal((await notesService.getNote(friend.id, note.id)).access.role, 'edit')
    await noteSharesService.removeCollaborator(owner.id, note.id, friend.id)
    await noteEventLinksService.unlink(owner.id, note.id, eventId)
    await assert.rejects(notesService.getNote(friend.id, note.id))
    assert.ok(await NoteModel.exists({ _id: note.id }))
    assert.ok(await EventModel.exists({ _id: eventId }))
  })
})
