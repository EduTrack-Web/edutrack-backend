import { isolatedMongoUri, skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import mongoose, { Types } from 'mongoose'

import { accountDeletionService } from '@/modules/account/services/account-deletion.service.js'
import { accountRepository } from '@/modules/account/repositories/account.repository.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { CalendarCategoryModel } from '@/modules/calendar/models/calendar-category.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { directConversationsService } from '@/modules/chat/services/direct-conversations.service.js'
import { NoteFolderModel } from '@/modules/notes/models/note-folder.model.js'
import { NotePlacementModel } from '@/modules/notes/models/note-placement.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

describe('Xóa tài khoản: chuyển quyền và dọn dữ liệu (MongoDB thật)', { skip: skipWithoutMongo }, () => {
  before(async () => { await mongoose.connect(isolatedMongoUri!) })
  after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect() })

  const createUser = async (fullName: string) => {
    const id = new Types.ObjectId()
    const user = await UserModel.create({ _id: id, email: `${id}@t.vn`, fullName, username: `u${String(id).slice(-10)}`, passwordHash: 'x', status: 'active' })
    return { id: String(user._id), email: user.email }
  }
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000)

  it('xem trước và xóa đúng theo quyền sở hữu', async () => {
    const [owner, editor, viewer] = [await createUser('Chủ'), await createUser('Người Sửa'), await createUser('Người Xem')]

    const shared = await NoteModel.create({ ownerId: owner.id, title: 'Ghi chú chung' })
    const personal = await NoteModel.create({ ownerId: owner.id, title: 'Ghi chú riêng' })
    await NoteShareModel.create({ noteId: shared._id, userId: viewer.id, permission: 'view', grantedBy: owner.id })
    await NoteShareModel.create({ noteId: shared._id, userId: editor.id, permission: 'edit', grantedBy: owner.id })

    const folder = await NoteFolderModel.create({ ownerId: owner.id, name: 'Môn học' })
    await NotePlacementModel.create([
      { userId: owner.id, noteId: shared._id, isPinned: true, folderId: folder._id },
      { userId: editor.id, noteId: shared._id, isPinned: true },
      { userId: owner.id, noteId: personal._id, isPinned: true },
    ])

    const team = await CalendarCategoryModel.create({ userId: owner.id, name: 'Lịch nhóm', sharedWith: [{ email: editor.email, role: 'editor' }] })
    const own = await CalendarCategoryModel.create({ userId: owner.id, name: 'Lịch riêng' })
    const event = (title: string, calendarId: Types.ObjectId, guests: string[] = []) =>
      EventModel.create({ userId: owner.id, calendarId, title, entryType: 'event', startDate: at(24), endDate: at(25), guests: guests.map((email) => ({ email, status: 'accepted' })) })
    const kept = await event('Trong lịch nhóm', team._id)
    const cancelled = await event('Có khách mời', own._id, [viewer.email])

    const group = await ChatGroupModel.create({ name: 'Nhóm học', ownerId: owner.id })
    await ChatGroupMemberModel.create([
      { groupId: group._id, userId: owner.id, role: 'owner' },
      { groupId: group._id, userId: viewer.id, role: 'member', joinedAt: at(-48) },
      { groupId: group._id, userId: editor.id, role: 'manager', joinedAt: at(-1) },
    ])
    const [userAId, userBId] = [owner.id, viewer.id].sort()
    const talk = await FriendshipModel.create({ userAId, userBId, requestedById: owner.id, status: 'accepted', acceptedAt: at(-10) })
    await DirectChatMessageModel.create({ conversationId: talk._id, senderId: owner.id, content: 'Chào bạn', clientMessageId: new Types.ObjectId().toString() })

    const preview = await accountDeletionService.preview(owner.id)
    assert.deepEqual(preview.notes, { transfer: [{ name: 'Ghi chú chung', to: 'Người Sửa' }], remove: 1 })
    assert.deepEqual(preview.calendars, { transfer: [{ name: 'Lịch nhóm', to: 'Người Sửa' }], remove: 1 })
    assert.deepEqual(preview.events.cancel, ['Có khách mời'])
    assert.deepEqual(preview.groups, { transfer: [{ name: 'Nhóm học', to: 'Người Sửa' }], dissolve: [] })

    await accountDeletionService.purge(owner.id)
    assert.equal(await NoteFolderModel.countDocuments({ ownerId: owner.id }), 0)
    assert.deepEqual((await NotePlacementModel.find().lean()).map((item) => String(item.userId)), [editor.id])
    await accountRepository.deleteUserAndData(owner.id)

    assert.equal(String((await NoteModel.findById(shared._id).lean())?.ownerId), editor.id)
    assert.equal(await NoteModel.countDocuments({ _id: personal._id }), 0)
    assert.equal(String((await CalendarCategoryModel.findById(team._id).lean())?.userId), editor.id)
    assert.equal(await CalendarCategoryModel.countDocuments({ _id: own._id }), 0)
    assert.equal(String((await EventModel.findById(kept._id).lean())?.userId), editor.id)
    assert.equal(await EventModel.countDocuments({ _id: cancelled._id }), 0)
    assert.equal(await NotificationModel.countDocuments({ userId: viewer.id, title: 'Sự kiện đã bị hủy: Có khách mời' }), 1)
    assert.equal(String((await ChatGroupModel.findById(group._id).lean())?.ownerId), editor.id)
    assert.equal(await ChatGroupMemberModel.countDocuments({ userId: owner.id }), 0)

    const [conversation] = await directConversationsService.getConversations(viewer.id)
    assert.equal(conversation?.participant.fullName, 'Tài khoản đã xóa')
    assert.equal(conversation?.participant.isDeleted, true)
    assert.equal(conversation?.lastMessage?.content, 'Chào bạn')
    await assert.rejects(
      () => directConversationsService.createMessage(viewer.id, String(talk._id), { content: 'Còn đó không', clientMessageId: new Types.ObjectId().toString() }),
      { code: 'RECIPIENT_DELETED' },
    )
  })
})
