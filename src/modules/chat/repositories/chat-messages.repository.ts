import { Types } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import type { ChatMessageReactionEmoji } from '@/modules/chat/config/chat.config.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import type { ChatMessagePoll } from '@/modules/chat/types/chat.types.js'

interface MessageCursorFilter {
  createdAt: Date
  id: string
}

interface MessageHistoryFilter {
  groupId: string
  isDeletedByAdmin?: { $ne: boolean }
  deletedForUserIds?: { $ne: Types.ObjectId }
  createdAt?: Date | { $gte: Date }
  $or?: Array<
    | { createdAt: { $lt: Date } }
    | { createdAt: Date; _id: { $lt: Types.ObjectId } }
    | { createdAt: Date; _id: { $lte: Types.ObjectId } }
  >
}

export const chatMessagesRepository = {
  findActiveGroupById: (groupId: string) =>
    ChatGroupModel.findOne({ _id: groupId, status: 'active' }).lean(),

  findMembership: (groupId: string, userId: string) =>
    ChatGroupMemberModel.findOne({ groupId, userId }).lean(),

  findActiveMembershipsByUserIds: (groupId: string, userIds: readonly string[]) =>
    ChatGroupMemberModel.find({ groupId, userId: { $in: userIds } })
      .select('userId')
      .lean(),

  findGroupMemberUserIds: async (groupId: string): Promise<string[]> => {
    const members = await ChatGroupMemberModel.find({ groupId }).select('userId').lean()
    return members.map((member) => String(member.userId))
  },

  markSenderReadAt: (groupId: string, userId: string, readAt: Date) =>
    ChatGroupMemberModel.updateOne(
      { groupId, userId },
      { $max: { lastReadAt: readAt } },
      { timestamps: false },
    ),

  findActiveUserById: (userId: string) =>
    UserModel.findOne({ _id: userId, status: 'active' }).select('fullName username avatarUrl').lean(),

  findActiveUsersByIds: (userIds: readonly string[]) =>
    UserModel.find({ _id: { $in: userIds }, status: 'active' })
      .select('fullName username avatarUrl')
      .lean(),

  findUsersByIds: (userIds: readonly string[]) =>
    UserModel.find({ _id: { $in: userIds } })
      .select('fullName username avatarUrl')
      .lean(),

  findMessages: (
    groupId: string,
    options: {
      viewerUserId?: string
      visibleAfter?: Date
      cursor?: MessageCursorFilter
      anchor?: MessageCursorFilter
      limit: number
    },
  ) => {
    const filter: MessageHistoryFilter = {
      groupId,
      ...(options.viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(options.viewerUserId) } } : {}),
    }
    if (options.visibleAfter) filter.createdAt = { $gte: options.visibleAfter }
    if (options.cursor) {
      filter.$or = [
        { createdAt: { $lt: options.cursor.createdAt } },
        {
          createdAt: options.cursor.createdAt,
          _id: { $lt: new Types.ObjectId(options.cursor.id) },
        },
      ]
    }
    if (options.anchor) {
      filter.$or = [
        { createdAt: { $lt: options.anchor.createdAt } },
        {
          createdAt: options.anchor.createdAt,
          _id: { $lte: new Types.ObjectId(options.anchor.id) },
        },
      ]
    }
    return ChatMessageModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(options.limit)
      .lean()
  },

  findMessageById: (groupId: string, messageId: string, visibleAfter?: Date) =>
    ChatMessageModel.findOne({
      _id: messageId,
      groupId,
      ...(visibleAfter ? { createdAt: { $gte: visibleAfter } } : {}),
    }).lean(),

  findMessagesByIds: (groupId: string, messageIds: readonly string[]) =>
    ChatMessageModel.find({
      groupId,
      _id: { $in: messageIds },
    }).lean(),

  createMessage: (input: {
    groupId: string
    senderId: string
    clientMessageId: string
    content: string
    attachmentId?: string
    poll?: ChatMessagePoll
    replyToMessageId?: string
    mentionUserIds?: string[]
  }) => ChatMessageModel.create(input),

  findByClientMessageId: (groupId: string, senderId: string, clientMessageId: string) =>
    ChatMessageModel.findOne({ groupId, senderId, clientMessageId }).lean(),

  updateMessageContent: (groupId: string, messageId: string, content: string, editedAt: Date) =>
    ChatMessageModel.findOneAndUpdate(
      { _id: messageId, groupId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $set: { content, isEdited: true, editedAt } },
      { returnDocument: 'after' },
    ).lean(),

  recallMessage: (groupId: string, messageId: string, recalledAt: Date) =>
    ChatMessageModel.findOneAndUpdate(
      { _id: messageId, groupId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      {
        $set: {
          content: 'Tin nhắn đã được thu hồi.',
          poll: null,
          isRecalled: true,
          recalledAt,
          isPinned: false,
          pinnedById: null,
          pinnedAt: null,
          reactions: [],
        },
      },
      { returnDocument: 'after' },
    ).lean(),

  deleteMessageForUser: (groupId: string, messageId: string, userId: string) =>
    ChatMessageModel.findOneAndUpdate(
      { _id: messageId, groupId, isDeletedByAdmin: { $ne: true } },
      { $addToSet: { deletedForUserIds: new Types.ObjectId(userId) } },
      { returnDocument: 'after' },
    ).lean(),

  clearHistoryForUser: (groupId: string, userId: string, clearedAt: Date) => {
    const userObjectId = new Types.ObjectId(userId)
    return ChatMessageModel.updateMany(
      { groupId, createdAt: { $lte: clearedAt }, deletedForUserIds: { $ne: userObjectId } },
      { $addToSet: { deletedForUserIds: userObjectId } },
      { timestamps: false },
    )
  },

  savePoll: (groupId: string, messageId: string, poll: ChatMessagePoll) =>
    ChatMessageModel.findOneAndUpdate(
      { _id: messageId, groupId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $set: { poll } },
      { returnDocument: 'after' },
    ).lean(),

  findPinnedMessages: (groupId: string, visibleAfter?: Date, viewerUserId?: string) =>
    ChatMessageModel.find({
      groupId,
      isPinned: true,
      isDeletedByAdmin: { $ne: true },
      isRecalled: { $ne: true },
      ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
      ...(visibleAfter ? { createdAt: { $gte: visibleAfter } } : {}),
    })
      .sort({ pinnedAt: -1, createdAt: -1 })
      .limit(50)
      .lean(),

  pinMessage: (groupId: string, messageId: string, userId: string, pinnedAt: Date) =>
    ChatMessageModel.findOneAndUpdate(
      {
        _id: messageId,
        groupId,
        isPinned: { $ne: true },
        isDeletedByAdmin: { $ne: true },
        isRecalled: { $ne: true },
      },
      { $set: { isPinned: true, pinnedById: userId, pinnedAt } },
      { returnDocument: 'after' },
    ).lean(),

  unpinMessage: (groupId: string, messageId: string) =>
    ChatMessageModel.findOneAndUpdate(
      { _id: messageId, groupId, isPinned: true },
      { $set: { isPinned: false, pinnedById: null, pinnedAt: null } },
      { returnDocument: 'after' },
    ).lean(),

  findArchiveSourceMessages: (groupId: string, visibleAfter?: Date, viewerUserId?: string) =>
    ChatMessageModel.find({
      groupId,
      isDeletedByAdmin: { $ne: true },
      isRecalled: { $ne: true },
      ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
      ...(visibleAfter ? { createdAt: { $gte: visibleAfter } } : {}),
      content: /(?:https?:\/\/|\/calendar\/shared\/|\/notes\/[0-9a-f]{24})/i,
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .lean(),

  findArchiveAttachmentMessages: (groupId: string, visibleAfter?: Date, viewerUserId?: string) =>
    ChatMessageModel.find({
      groupId,
      isDeletedByAdmin: { $ne: true },
      isRecalled: { $ne: true },
      ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
      ...(visibleAfter ? { createdAt: { $gte: visibleAfter } } : {}),
      attachmentId: { $ne: null },
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .lean(),

  removeReaction: (groupId: string, messageId: string, userId: string) =>
    ChatMessageModel.findOneAndUpdate(
      { _id: messageId, groupId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $pull: { reactions: { userId } } },
      { returnDocument: 'after' },
    ).lean(),

  setReaction: async (
    groupId: string,
    messageId: string,
    userId: string,
    emoji: ChatMessageReactionEmoji,
  ) => {
    await ChatMessageModel.updateOne(
      { _id: messageId, groupId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $pull: { reactions: { userId } } },
    )
    return ChatMessageModel.findOneAndUpdate(
      { _id: messageId, groupId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $push: { reactions: { userId, emoji } } },
      { returnDocument: 'after' },
    ).lean()
  },

  touchGroup: (groupId: string, activityAt: Date) =>
    ChatGroupModel.updateOne(
      { _id: groupId, status: 'active' },
      { $max: { updatedAt: activityAt } },
      { timestamps: false },
    ),
}
