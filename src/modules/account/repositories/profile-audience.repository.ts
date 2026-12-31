import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { UserBlockModel } from '@/modules/chat/models/user-block.model.js'
import { NoteFolderShareModel } from '@/modules/notes/models/note-folder-share.model.js'
import { NoteFolderModel } from '@/modules/notes/models/note-folder.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'

const findChatUserIds = async (userId: string): Promise<unknown[]> => {
  const [friendships, groupIds] = await Promise.all([
    FriendshipModel.find({ $or: [{ userAId: userId }, { userBId: userId }] }).select('userAId userBId').lean(),
    ChatGroupMemberModel.distinct('groupId', { userId }),
  ])
  const memberIds = await ChatGroupMemberModel.distinct('userId', { groupId: { $in: groupIds } })
  return [...friendships.flatMap((friendship) => [friendship.userAId, friendship.userBId]), ...memberIds]
}

const findNoteUserIds = async (userId: string): Promise<unknown[]> => {
  const [ownNoteIds, sharedNoteIds, ownFolderIds, sharedFolderIds] = await Promise.all([
    NoteModel.distinct('_id', { ownerId: userId }),
    NoteShareModel.distinct('noteId', { userId }),
    NoteFolderModel.distinct('_id', { ownerId: userId }),
    NoteFolderShareModel.distinct('folderId', { userId }),
  ])
  const found = await Promise.all([
    NoteModel.distinct('ownerId', { _id: { $in: sharedNoteIds } }),
    NoteShareModel.distinct('userId', { noteId: { $in: [...ownNoteIds, ...sharedNoteIds].map(String) } }),
    NoteFolderModel.distinct('ownerId', { _id: { $in: sharedFolderIds } }),
    NoteFolderShareModel.distinct('userId', { folderId: { $in: [...ownFolderIds, ...sharedFolderIds].map(String) } }),
  ])
  return found.flat()
}

export const profileAudienceRepository = {
  async findUserIds(userId: string): Promise<string[]> {
    const [chatUserIds, noteUserIds, blocks] = await Promise.all([
      findChatUserIds(userId),
      findNoteUserIds(userId),
      UserBlockModel.find({ $or: [{ blockerId: userId }, { blockedId: userId }] }).select('blockerId blockedId').lean(),
    ])
    const audience = new Set([...chatUserIds, ...noteUserIds].map(String))
    for (const block of blocks) {
      audience.delete(String(block.blockerId))
      audience.delete(String(block.blockedId))
    }
    audience.add(userId)
    return [...audience]
  },
}
