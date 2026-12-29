import { Types } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { ChatGroupInviteLinkModel } from '@/modules/chat/models/chat-group-invite-link.model.js'
import { ChatGroupInvitationModel } from '@/modules/chat/models/chat-group-invitation.model.js'
import { ChatGroupJoinRequestModel } from '@/modules/chat/models/chat-group-join-request.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { UserBlockModel } from '@/modules/chat/models/user-block.model.js'
import type {
  ChatGroupHistoryVisibility,
  ChatGroupMemberPermissions,
  ChatGroupRole,
} from '@/modules/chat/config/chat.config.js'

export const chatGroupsRepository = {
  findActiveUserById: (userId: string) =>
    UserModel.findOne({ _id: userId, status: 'active' }).select('fullName username avatarUrl').lean(),

  findActiveUsersByIds: (userIds: readonly string[]) =>
    UserModel.find({ _id: { $in: userIds }, status: 'active' })
      .select('fullName username avatarUrl')
      .lean(),

  findAcceptedFriendships: (userId: string, targetIds: readonly string[]) =>
    FriendshipModel.find({
      status: 'accepted',
      $or: [
        { userAId: userId, userBId: { $in: targetIds } },
        { userBId: userId, userAId: { $in: targetIds } },
      ],
    }).lean(),

  findBlocksBetween: (userId: string, targetIds: readonly string[]) =>
    UserBlockModel.find({
      $or: [
        { blockerId: userId, blockedId: { $in: targetIds } },
        { blockedId: userId, blockerId: { $in: targetIds } },
      ],
    }).lean(),

  createGroup: (input: {
    name: string
    description: string
    ownerId: string
    historyVisibility: ChatGroupHistoryVisibility
  }) => ChatGroupModel.create(input),

  insertMembers: (members: Array<{
    groupId: string
    userId: string
    role: ChatGroupRole
    joinedAt: Date
  }>) => ChatGroupMemberModel.insertMany(members),

  insertInvitations: async (invitations: Array<{
    groupId: string
    inviteeId: string
    invitedById: string
  }>) => {
    if (invitations.length === 0) return []
    return Promise.all(
      invitations.map((item) =>
        ChatGroupInvitationModel.findOneAndUpdate(
          { groupId: item.groupId, inviteeId: item.inviteeId },
          {
            $set: { invitedById: item.invitedById, status: 'pending' },
            $unset: { acceptedAt: '' },
          },
          { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
        ).lean(),
      ),
    )
  },

  createInviteLink: (input: {
    groupId: string
    tokenHash: string
    createdById: string
    expiresAt: Date
  }) => ChatGroupInviteLinkModel.create(input),

  revokeActiveInviteLinks: (groupId: string, revokedAt: Date, createdByIds?: readonly string[]) =>
    ChatGroupInviteLinkModel.updateMany(
      {
        groupId,
        revokedAt: null,
        expiresAt: { $gt: revokedAt },
        ...(createdByIds ? { createdById: { $in: createdByIds } } : {}),
      },
      { $set: { revokedAt } },
    ),

  deleteGroupBundle: async (groupId: string): Promise<void> => {
    await Promise.all([
      ChatGroupInviteLinkModel.deleteMany({ groupId }),
      ChatGroupInvitationModel.deleteMany({ groupId }),
      ChatGroupJoinRequestModel.deleteMany({ groupId }),
      ChatGroupMemberModel.deleteMany({ groupId }),
      ChatGroupModel.deleteOne({ _id: groupId }),
    ])
  },

  findMembershipsByUser: (userId: string) =>
    ChatGroupMemberModel.find({ userId }).sort({ updatedAt: -1, _id: -1 }).lean(),

  findGroupsByIds: (groupIds: readonly string[]) =>
    ChatGroupModel.find({ _id: { $in: groupIds }, status: 'active' }).lean(),

  findLatestMessagesByGroupIds: (groupIds: readonly string[], viewerUserId?: string) => {
    if (groupIds.length === 0) return Promise.resolve([])
    return ChatMessageModel.aggregate([
      {
        $match: {
          groupId: { $in: groupIds.map((id) => new Types.ObjectId(id)) },
          isDeletedByAdmin: { $ne: true },
          ...(viewerUserId ? { deletedForUserIds: { $ne: new Types.ObjectId(viewerUserId) } } : {}),
        },
      },
      { $sort: { createdAt: -1 as const, _id: -1 as const } },
      { $group: { _id: '$groupId', message: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$message' } },
    ])
  },

  findMembersByGroupIds: (groupIds: readonly string[]) =>
    ChatGroupMemberModel.find({ groupId: { $in: groupIds } }).lean(),

  findPendingInvitationsByGroupIds: (groupIds: readonly string[]) =>
    ChatGroupInvitationModel.find({ groupId: { $in: groupIds }, status: 'pending' }).lean(),

  findUnreadStatsByUser: async (
    access: Array<{ groupId: string; userId: string; after: Date }>,
  ): Promise<Array<{ groupId: string; unreadCount: number; unreadMentionCount: number }>> => {
    if (access.length === 0) return []
    const userObjectId = new Types.ObjectId(access[0]!.userId)
    const rows = await ChatMessageModel.aggregate<{
      _id: Types.ObjectId
      unreadCount: number
      unreadMentionCount: number
    }>([
      {
        $match: {
          senderId: { $ne: userObjectId },
          deletedForUserIds: { $ne: userObjectId },
          isDeletedByAdmin: { $ne: true },
          $or: access.map((entry) => ({
            groupId: new Types.ObjectId(entry.groupId),
            createdAt: { $gt: entry.after },
          })),
        },
      },
      {
        $group: {
          _id: '$groupId',
          unreadCount: { $sum: 1 },
          unreadMentionCount: {
            $sum: {
              $cond: [
                { $in: [userObjectId, { $ifNull: ['$mentionUserIds', []] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ])
    return rows.map((row) => ({
      groupId: String(row._id),
      unreadCount: row.unreadCount,
      unreadMentionCount: row.unreadMentionCount,
    }))
  },

  markGroupAsRead: (groupId: string, userId: string, readAt: Date) =>
    ChatGroupMemberModel.updateOne(
      { groupId, userId },
      { $max: { lastReadAt: readAt } },
      { timestamps: false },
    ),

  findGroupById: (groupId: string) => ChatGroupModel.findOne({ _id: groupId, status: 'active' }).lean(),

  findMembership: (groupId: string, userId: string) => ChatGroupMemberModel.findOne({ groupId, userId }).lean(),

  findMembersByGroupId: (groupId: string) => ChatGroupMemberModel.find({ groupId }).lean(),

  findPendingInvitationsByGroupId: (groupId: string) =>
    ChatGroupInvitationModel.find({ groupId, status: 'pending' }).sort({ createdAt: -1 }).lean(),

  findInviteLinkByTokenHash: (tokenHash: string) => ChatGroupInviteLinkModel.findOne({ tokenHash }).lean(),

  findPendingInvitation: (groupId: string, inviteeId: string) =>
    ChatGroupInvitationModel.findOne({ groupId, inviteeId, status: 'pending' }).lean(),

  findPendingInvitationsForInvitee: (inviteeId: string) =>
    ChatGroupInvitationModel.find({ inviteeId, status: 'pending' }).sort({ createdAt: -1 }).lean(),

  findInvitationByIdForInvitee: (invitationId: string, inviteeId: string) =>
    ChatGroupInvitationModel.findOne({ _id: invitationId, inviteeId, status: 'pending' }).lean(),

  declineInvitation: (invitationId: string, inviteeId: string) =>
    ChatGroupInvitationModel.deleteOne({ _id: invitationId, inviteeId, status: 'pending' }),

  createMember: (input: { groupId: string; userId: string; role: ChatGroupRole; joinedAt: Date }) =>
    ChatGroupMemberModel.create(input),

  deleteMember: (groupId: string, userId: string) => ChatGroupMemberModel.deleteOne({ groupId, userId }),

  updateGroup: (
    groupId: string,
    update: {
      name?: string
      description?: string
      avatarUrl?: string
      inviteLinksEnabled?: boolean
      historyVisibility?: ChatGroupHistoryVisibility
      requireJoinApproval?: boolean
      joinQuestions?: string[]
      ownerId?: string
      memberPermissions?: Partial<ChatGroupMemberPermissions>
    },
  ) => {
    const { memberPermissions = {}, ...fields } = update
    const permissionFields = Object.fromEntries(
      Object.entries(memberPermissions).map(([key, value]) => [`memberPermissions.${key}`, value]),
    )
    return ChatGroupModel.findOneAndUpdate(
      { _id: groupId, status: 'active' },
      { $set: { ...fields, ...permissionFields } },
      { returnDocument: 'after' },
    ).lean()
  },

  cancelPendingInvitationById: (groupId: string, invitationId: string) =>
    ChatGroupInvitationModel.deleteOne({ _id: invitationId, groupId, status: 'pending' }),

  findPendingJoinRequestsByGroupId: (groupId: string) =>
    ChatGroupJoinRequestModel.find({ groupId, status: 'pending' }).sort({ createdAt: 1 }).lean(),

  findPendingJoinRequest: (groupId: string, userId: string) =>
    ChatGroupJoinRequestModel.findOne({ groupId, userId, status: 'pending' }).lean(),

  findJoinRequestById: (groupId: string, requestId: string) =>
    ChatGroupJoinRequestModel.findOne({ _id: requestId, groupId, status: 'pending' }).lean(),

  createJoinRequest: (input: {
    groupId: string
    userId: string
    answers: Array<{ question: string; answer: string }>
  }) => ChatGroupJoinRequestModel.create(input),

  resolveJoinRequest: (
    requestId: string,
    status: 'approved' | 'rejected',
    reviewedById: string,
    reviewedAt: Date,
  ) =>
    ChatGroupJoinRequestModel.findOneAndUpdate(
      { _id: requestId, status: 'pending' },
      { $set: { status, reviewedById, reviewedAt } },
      { returnDocument: 'after' },
    ).lean(),

  updateMemberRole: (groupId: string, userId: string, role: ChatGroupRole) =>
    ChatGroupMemberModel.findOneAndUpdate(
      { groupId, userId },
      { $set: { role } },
      { returnDocument: 'after' },
    ).lean(),

  acceptInvitation: (groupId: string, inviteeId: string, acceptedAt: Date) =>
    ChatGroupInvitationModel.findOneAndUpdate(
      { groupId, inviteeId, status: 'pending' },
      { $set: { status: 'accepted', acceptedAt } },
      { returnDocument: 'after' },
    ).lean(),

  toObjectIds: (values: readonly string[]) => values.map((value) => new Types.ObjectId(value)),
}
