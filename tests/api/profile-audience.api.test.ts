import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { profileAudienceRepository } from '@/modules/account/repositories/profile-audience.repository.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { UserBlockModel } from '@/modules/chat/models/user-block.model.js'
import { NoteFolderShareModel } from '@/modules/notes/models/note-folder-share.model.js'
import { NoteFolderModel } from '@/modules/notes/models/note-folder.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'

import { connectTestDatabase, dropTestDatabase, seedUser } from '../support/test-context.js'

describe('Người nhận thay đổi hồ sơ', { skip: skipWithoutMongo }, () => {
  before(connectTestDatabase)
  after(dropTestDatabase)

  it('gồm bạn bè, cùng nhóm, cùng ghi chú hoặc danh mục; bỏ người lạ và người đã chặn', async () => {
    const [me, friend, groupMate, noteOwner, coEditor, folderOwner, folderMate, blocked, stranger] =
      await Promise.all(Array.from({ length: 9 }, () => seedUser())) as [Awaited<ReturnType<typeof seedUser>>, ...Awaited<ReturnType<typeof seedUser>>[]]
    await FriendshipModel.create({ userAId: friend!.id, userBId: me.id, requestedById: me.id, status: 'accepted' })
    const group = await ChatGroupModel.create({ name: 'Nhóm', ownerId: me.id })
    await ChatGroupMemberModel.insertMany([me, groupMate!, blocked!].map((user) => ({ groupId: group._id, userId: user.id, role: 'member' })))
    await UserBlockModel.create({ blockerId: blocked!.id, blockedId: me.id })
    const note = await NoteModel.create({ ownerId: noteOwner!.id, title: 'Chung' })
    await NoteShareModel.insertMany([me, coEditor!].map((user) => ({ noteId: note._id, userId: user.id, permission: 'view', grantedBy: noteOwner!.id })))
    const folder = await NoteFolderModel.create({ ownerId: folderOwner!.id, name: 'Danh mục' })
    await NoteFolderShareModel.insertMany([me, folderMate!].map((user) => ({ folderId: folder._id, userId: user.id, permission: 'view', grantedBy: folderOwner!.id })))

    const audience = await profileAudienceRepository.findUserIds(me.id)
    assert.deepEqual(audience.sort(), [me, friend!, groupMate!, noteOwner!, coEditor!, folderOwner!, folderMate!].map((user) => user.id).sort())
    assert.deepEqual(await profileAudienceRepository.findUserIds(stranger!.id), [stranger!.id])
  })
})
