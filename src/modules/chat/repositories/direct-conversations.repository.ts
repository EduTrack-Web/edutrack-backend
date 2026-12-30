import { Types } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import type { ChatMessageReactionEmoji } from '@/modules/chat/config/chat.config.js'
import { ChatGroupInvitationModel } from '@/modules/chat/models/chat-group-invitation.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'

interface MessageCursorFilter {
  createdAt: Date
  id: string
}

interface MessageHistoryFilter {
  conversationId: string
  deletedForUserIds?: { $ne: Types.ObjectId }
  $or?: Array<
    | { createdAt: { $lt: Date } }
    | { createdAt: Date; _id: { $lt: Types.ObjectId } }
    | { createdAt: Date; _id: { $lte: Types.ObjectId } }
  >
}

const accessibleBy = (userId: string) => ({
  $and: [
    { $or: [{ status: 'accepted' as const }, { strangerChatAt: { $ne: null } }] },
    { $or: [{ userAId: userId }, { userBId: userId }] },
  ],
})

export const directConversationsRepository = {
  findAcceptedConversationsForUser: (userId: string) =>
    FriendshipModel.find(accessibleBy(userId))
      .sort({ updatedAt: -1, _id: -1 })
      .lean(),

  findAcceptedConversationById: (conversationId: string, userId: string) =>
    FriendshipModel.findOne({ _id: conversationId, ...accessibleBy(userId) }).lean(),

  openStrangerConversation: (inviterId: string, inviteeId: string, openedAt: Date) => {
    const [userAId, userBId] = [inviterId, inviteeId].sort() as [string, string]
    return FriendshipModel.findOneAndUpdate(
      { userAId, userBId },
      {
        $set: { strangerChatAt: openedAt },
        $setOnInsert: { userAId, userBId, requestedById: inviterId, status: 'stranger' },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean()
  },

  findGroupInvitationCards: async (invitationIds: readonly string[]) => {
    const invitations = await ChatGroupInvitationModel.find({ _id: { $in: invitationIds } })
      .select('groupId status')
      .lean()
    const groups = await ChatGroupModel.find({ _id: { $in: invitations.map((item) => item.groupId) }, status: 'active' })
      .select('name avatarUrl')
      .lean()
    const groupsById = new Map(groups.map((group) => [String(group._id), group]))
    return invitations.flatMap((invitation) => {
      const group = groupsById.get(String(invitation.groupId))
      return group
        ? [{ id: String(invitation._id), status: invitation.status, groupName: group.name, groupAvatarUrl: group.avatarUrl }]
        : []
    })
  },

  findMessagesByInvitationId: (invitationId: string) =>
    DirectChatMessageModel.find({ 'groupInvitation.invitationId': invitationId }).lean(),

  findOrCreateSelfConversation: (userId: string) =>
    FriendshipModel.findOneAndUpdate(
      { userAId: userId, userBId: userId },
      {
        $set: { status: 'accepted' },
        $setOnInsert: {
          userAId: userId,
          userBId: userId,
          requestedById: userId,
          acceptedAt: new Date(),
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean(),

  findActiveUserById: (userId: string) =>
    UserModel.findOne({ _id: userId, status: 'active' })
      .select('fullName username avatarUrl lastActiveAt lastLoginAt')
      .lean(),

  findActiveUsersByIds: (userIds: readonly string[]) =>
    UserModel.find({ _id: { $in: userIds }, status: 'active' })
      .select('fullName username avatarUrl lastActiveAt lastLoginAt')
      .lean(),

  findUsersByIds: (userIds: readonly string[]) =>
    UserModel.find({ _id: { $in: userIds } })
      .select('fullName username avatarUrl')
      .lean(),

  findLatestMessagesByConversationIds: (conversationIds: readonly string[], viewerUserId?: string) => {
    if (conversationIds.length === 0) return Promise.resolve([])
    return DirectChatMessageModel.aggregate([
      {
        $match: {
          conversationId: { $in: conversationIds.map((id) => new Types.ObjectId(id)) },
          isDeletedByAdmin: { $ne: true },
          ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
        },
      },
      { $sort: { createdAt: -1 as const, _id: -1 as const } },
      { $group: { _id: '$conversationId', message: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$message' } },
    ])
  },

  countUnreadMessages: async (
    access: Array<{ conversationId: string; userId: string; after: Date }>,
  ): Promise<Array<{ conversationId: string; unreadCount: number }>> => {
    if (access.length === 0) return []
    const userObjectId = new Types.ObjectId(access[0]!.userId)
    const rows = await DirectChatMessageModel.aggregate<{ _id: Types.ObjectId; unreadCount: number }>([
      {
        $match: {
          senderId: { $ne: userObjectId },
          deletedForUserIds: { $ne: userObjectId },
          isDeletedByAdmin: { $ne: true },
          isRecalled: { $ne: true },
          $or: access.map((entry) => ({
            conversationId: new Types.ObjectId(entry.conversationId),
            createdAt: { $gt: entry.after },
          })),
        },
      },
      {
        $group: {
          _id: '$conversationId',
          unreadCount: { $sum: 1 },
        },
      },
    ])
    return rows.map((row) => ({
      conversationId: String(row._id),
      unreadCount: row.unreadCount,
    }))
  },

  touchConversation: (conversationId: string, updatedAt: Date) =>
    FriendshipModel.updateOne(
      { _id: conversationId },
      { $set: { updatedAt } },
    ),

  markConversationAsRead: (conversationId: string, side: 'A' | 'B', readAt: Date) =>
    FriendshipModel.updateOne(
      { _id: conversationId },
      { $max: { [side === 'A' ? 'userALastReadAt' : 'userBLastReadAt']: readAt } },
      { timestamps: false },
    ),

  findMessages: (
    conversationId: string,
    options: { viewerUserId?: string; cursor?: MessageCursorFilter; anchor?: MessageCursorFilter; limit: number },
  ) => {
    const filter: MessageHistoryFilter = {
      conversationId,
      ...(options.viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(options.viewerUserId) } } : {}),
    }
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
    return DirectChatMessageModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(options.limit)
      .lean()
  },

  findMessageById: (conversationId: string, messageId: string) =>
    DirectChatMessageModel.findOne({ _id: messageId, conversationId }).lean(),

  findMessagesByIds: (conversationId: string, messageIds: readonly string[]) =>
    DirectChatMessageModel.find({ conversationId, _id: { $in: messageIds } }).lean(),

  createMessage: (input: {
    conversationId: string
    senderId: string
    clientMessageId: string
    content: string
    attachmentId?: string
    replyToMessageId?: string
    groupInvitation?: { invitationId: string; groupId: string; groupName: string }
  }) => DirectChatMessageModel.create(input),

  findByClientMessageId: (conversationId: string, senderId: string, clientMessageId: string) =>
    DirectChatMessageModel.findOne({ conversationId, senderId, clientMessageId }).lean(),

  updateMessageContent: (conversationId: string, messageId: string, content: string, editedAt: Date) =>
    DirectChatMessageModel.findOneAndUpdate(
      { _id: messageId, conversationId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $set: { content, isEdited: true, editedAt } },
      { returnDocument: 'after' },
    ).lean(),

  recallMessage: (conversationId: string, messageId: string, recalledAt: Date) =>
    DirectChatMessageModel.findOneAndUpdate(
      { _id: messageId, conversationId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      {
        $set: {
          content: 'Tin nhắn đã được thu hồi.',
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

  deleteMessageForUser: (conversationId: string, messageId: string, userId: string) =>
    DirectChatMessageModel.findOneAndUpdate(
      { _id: messageId, conversationId, isDeletedByAdmin: { $ne: true } },
      { $addToSet: { deletedForUserIds: new Types.ObjectId(userId) } },
      { returnDocument: 'after' },
    ).lean(),

  clearHistoryForUser: async (conversationId: string, side: 'A' | 'B', userId: string, clearedAt: Date) => {
    const userObjectId = new Types.ObjectId(userId)
    await DirectChatMessageModel.updateMany(
      { conversationId, createdAt: { $lte: clearedAt }, deletedForUserIds: { $ne: userObjectId } },
      { $addToSet: { deletedForUserIds: userObjectId } },
      { timestamps: false },
    )
    await FriendshipModel.updateOne(
      { _id: conversationId },
      { $max: { [side === 'A' ? 'userAClearedAt' : 'userBClearedAt']: clearedAt } },
      { timestamps: false },
    )
  },

  findPinnedMessages: (conversationId: string, viewerUserId?: string) =>
    DirectChatMessageModel.find({
      conversationId,
      isPinned: true,
      isDeletedByAdmin: { $ne: true },
      isRecalled: { $ne: true },
      ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
    })
      .sort({ pinnedAt: -1, createdAt: -1 })
      .limit(50)
      .lean(),

  pinMessage: (conversationId: string, messageId: string, userId: string, pinnedAt: Date) =>
    DirectChatMessageModel.findOneAndUpdate(
      {
        _id: messageId,
        conversationId,
        isPinned: { $ne: true },
        isDeletedByAdmin: { $ne: true },
        isRecalled: { $ne: true },
      },
      { $set: { isPinned: true, pinnedById: userId, pinnedAt } },
      { returnDocument: 'after' },
    ).lean(),

  unpinMessage: (conversationId: string, messageId: string) =>
    DirectChatMessageModel.findOneAndUpdate(
      { _id: messageId, conversationId, isPinned: true },
      { $set: { isPinned: false, pinnedById: null, pinnedAt: null } },
      { returnDocument: 'after' },
    ).lean(),

  findArchiveSourceMessages: (conversationId: string, viewerUserId?: string) =>
    DirectChatMessageModel.find({
      conversationId,
      isDeletedByAdmin: { $ne: true },
      isRecalled: { $ne: true },
      ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
      content: /(?:https?:\/\/|\/calendar\/shared\/|\/notes\/[0-9a-f]{24})/i,
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .lean(),

  findArchiveAttachmentMessages: (conversationId: string, viewerUserId?: string) =>
    DirectChatMessageModel.find({
      conversationId,
      isDeletedByAdmin: { $ne: true },
      isRecalled: { $ne: true },
      ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
      attachmentId: { $ne: null },
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .lean(),

  removeReaction: (conversationId: string, messageId: string, userId: string) =>
    DirectChatMessageModel.findOneAndUpdate(
      { _id: messageId, conversationId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $pull: { reactions: { userId } } },
      { returnDocument: 'after' },
    ).lean(),

  setReaction: async (
    conversationId: string,
    messageId: string,
    userId: string,
    emoji: ChatMessageReactionEmoji,
  ) => {
    await DirectChatMessageModel.updateOne(
      { _id: messageId, conversationId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $pull: { reactions: { userId } } },
    )
    return DirectChatMessageModel.findOneAndUpdate(
      { _id: messageId, conversationId, isDeletedByAdmin: { $ne: true }, isRecalled: { $ne: true } },
      { $push: { reactions: { userId, emoji } } },
      { returnDocument: 'after' },
    ).lean()
  },
}
