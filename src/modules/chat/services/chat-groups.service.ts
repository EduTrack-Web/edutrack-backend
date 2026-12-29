import { createHash, randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

import { isValidObjectId } from 'mongoose'

import { env } from '@/config/env.js'
import { AVATAR_CLOUDINARY_FOLDER, AVATAR_IMAGE_SIZE_PX } from '@/shared/config/avatar-storage.config.js'
import { cloudinary, isCloudinaryConfigured } from '@/shared/config/cloudinary.config.js'
import { AppError } from '@/shared/errors/app-error.js'
import {
  CHAT_GROUP_INVITE_LIFETIME_MS,
  CHAT_GROUP_PERMISSIONS,
  type ChatGroupMemberPermissions,
  type ChatGroupRole,
} from '@/modules/chat/config/chat.config.js'
import { chatGroupsRepository } from '@/modules/chat/repositories/chat-groups.repository.js'
import { loadAttachmentsFor } from '@/modules/chat/services/chat-attachments.service.js'
import { attachmentPreview, formatMessageSidebarPreview } from '@/modules/chat/services/chat-message-helpers.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import type {
  ChatMessageAttachment,
  ChatConversationLastMessage,
  ChatGroupDetail,
  ChatGroupInvitePreview,
  ChatGroupInviteResult,
  ChatGroupJoinRequestItem,
  ChatGroupMemberItem,
  ChatGroupSummary,
  ChatUserSummary,
  IncomingChatGroupInvitationItem,
} from '@/modules/chat/types/chat.types.js'
import {
  validateAddGroupMembers,
  validateCreateChatGroup,
  validateJoinGroupAnswers,
  validateUpdateChatGroup,
  validateUpdateGroupMemberRole,
} from '@/modules/chat/validations/chat-groups.validation.js'

interface PersistedUser {
  _id: unknown
  fullName: string
  username: string
  avatarUrl?: string | null
}

interface PersistedGroup {
  _id: unknown
  name: string
  description: string
  avatarUrl?: string | null
  ownerId: unknown
  inviteLinksEnabled: boolean
  requireJoinApproval?: boolean
  joinQuestions?: string[]
  memberPermissions?: Partial<ChatGroupMemberPermissions> | null
  historyVisibility: 'from_join' | 'all'
  createdAt?: Date
  updatedAt?: Date
}

interface PersistedMembership {
  groupId: unknown
  userId: unknown
  role: ChatGroupRole
  joinedAt: Date
  lastReadAt?: Date | null
  updatedAt?: Date
}

interface PersistedInvitation {
  _id: unknown
  groupId: unknown
  inviteeId: unknown
  invitedById?: unknown
  createdAt?: Date
  updatedAt?: Date
}

interface PersistedJoinRequest {
  _id: unknown
  groupId: unknown
  userId: unknown
  answers?: Array<{ question: string; answer: string }>
  createdAt?: Date
}

interface PersistedMessage {
  _id: unknown
  groupId: unknown
  senderId: unknown
  content: string
  attachmentId?: unknown
  isRecalled?: boolean
  poll?: { question: string } | null
  createdAt?: Date
}

interface PersistedFriendship {
  userAId: unknown
  userBId: unknown
}

interface PersistedInviteLink {
  groupId: unknown
  expiresAt: Date
  revokedAt?: Date | null
}

export interface ChatGroupsRepositoryContract {
  findActiveUserById: (userId: string) => PromiseLike<unknown | null>
  findActiveUsersByIds: (userIds: readonly string[]) => PromiseLike<unknown[]>
  findAcceptedFriendships: (userId: string, targetIds: readonly string[]) => PromiseLike<unknown[]>
  findBlocksBetween: (userId: string, targetIds: readonly string[]) => PromiseLike<unknown[]>
  createGroup: (input: {
    name: string
    description: string
    ownerId: string
    historyVisibility: 'from_join' | 'all'
  }) => PromiseLike<unknown>
  insertMembers: (members: Array<{
    groupId: string
    userId: string
    role: ChatGroupRole
    joinedAt: Date
  }>) => PromiseLike<unknown>
  insertInvitations: (invitations: Array<{
    groupId: string
    inviteeId: string
    invitedById: string
  }>) => PromiseLike<unknown>
  createInviteLink: (input: {
    groupId: string
    tokenHash: string
    createdById: string
    expiresAt: Date
  }) => PromiseLike<unknown>
  revokeActiveInviteLinks: (
    groupId: string,
    revokedAt: Date,
    createdByIds?: readonly string[],
  ) => PromiseLike<unknown>
  deleteGroupBundle: (groupId: string) => PromiseLike<void>
  findMembershipsByUser: (userId: string) => PromiseLike<unknown[]>
  findGroupsByIds: (groupIds: readonly string[]) => PromiseLike<unknown[]>
  findLatestMessagesByGroupIds: (groupIds: readonly string[], viewerUserId?: string) => PromiseLike<unknown[]>
  findMembersByGroupIds: (groupIds: readonly string[]) => PromiseLike<unknown[]>
  findPendingInvitationsByGroupIds: (groupIds: readonly string[]) => PromiseLike<unknown[]>
  findUnreadStatsByUser?: (
    access: Array<{ groupId: string; userId: string; after: Date }>,
  ) => PromiseLike<Array<{ groupId: string; unreadCount: number; unreadMentionCount: number }>>
  markGroupAsRead?: (groupId: string, userId: string, readAt: Date) => PromiseLike<unknown>
  findGroupById: (groupId: string) => PromiseLike<unknown | null>
  findMembership: (groupId: string, userId: string) => PromiseLike<unknown | null>
  findMembersByGroupId: (groupId: string) => PromiseLike<unknown[]>
  findPendingInvitationsByGroupId: (groupId: string) => PromiseLike<unknown[]>
  findInviteLinkByTokenHash: (tokenHash: string) => PromiseLike<unknown | null>
  findPendingInvitation: (groupId: string, inviteeId: string) => PromiseLike<unknown | null>
  findPendingInvitationsForInvitee?: (inviteeId: string) => PromiseLike<unknown[]>
  findInvitationByIdForInvitee?: (invitationId: string, inviteeId: string) => PromiseLike<unknown | null>
  declineInvitation?: (invitationId: string, inviteeId: string) => PromiseLike<unknown>
  createMember: (input: {
    groupId: string
    userId: string
    role: ChatGroupRole
    joinedAt: Date
  }) => PromiseLike<unknown>
  deleteMember: (groupId: string, userId: string) => PromiseLike<unknown>
  updateGroup?: (
    groupId: string,
    update: {
      name?: string
      description?: string
      avatarUrl?: string
      inviteLinksEnabled?: boolean
      historyVisibility?: 'from_join' | 'all'
      requireJoinApproval?: boolean
      joinQuestions?: string[]
      ownerId?: string
      memberPermissions?: Partial<ChatGroupMemberPermissions>
    },
  ) => PromiseLike<unknown | null>
  updateMemberRole?: (groupId: string, userId: string, role: ChatGroupRole) => PromiseLike<unknown | null>
  acceptInvitation: (groupId: string, inviteeId: string, acceptedAt: Date) => PromiseLike<unknown>
  cancelPendingInvitationById?: (groupId: string, invitationId: string) => PromiseLike<unknown>
  findPendingJoinRequestsByGroupId?: (groupId: string) => PromiseLike<unknown[]>
  findPendingJoinRequest?: (groupId: string, userId: string) => PromiseLike<unknown | null>
  findJoinRequestById?: (groupId: string, requestId: string) => PromiseLike<unknown | null>
  createJoinRequest?: (input: {
    groupId: string
    userId: string
    answers: Array<{ question: string; answer: string }>
  }) => PromiseLike<unknown>
  resolveJoinRequest?: (
    requestId: string,
    status: 'approved' | 'rejected',
    reviewedById: string,
    reviewedAt: Date,
  ) => PromiseLike<unknown | null>
}

interface ChatGroupsServiceOptions {
  now?: () => Date
  createToken?: () => string
  frontendUrl?: string
}

const toUserSummary = (rawUser: unknown): ChatUserSummary => {
  const user = rawUser as PersistedUser
  return {
    id: String(user._id),
    fullName: user.fullName,
    username: user.username,
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  }
}

const friendshipTargetId = (rawFriendship: unknown, userId: string): string => {
  const friendship = rawFriendship as PersistedFriendship
  return String(friendship.userAId) === userId ? String(friendship.userBId) : String(friendship.userAId)
}

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

const requireGroupId = (groupId: string): void => {
  if (!isValidObjectId(groupId)) throw new AppError(404, 'CHAT_GROUP_NOT_FOUND', 'Không tìm thấy nhóm trò chuyện.')
}

const normalizeInviteToken = (rawToken: string): string => {
  const token = rawToken.trim()
  if (!/^[A-Za-z0-9_-]{32,128}$/u.test(token)) {
    throw new AppError(404, 'GROUP_INVITE_INVALID', 'Liên kết tham gia không hợp lệ.')
  }
  return token
}

const groupAccess = (group: PersistedGroup, role: ChatGroupRole) => {
  const permissions = CHAT_GROUP_PERMISSIONS[role]
  const memberPermissions: ChatGroupMemberPermissions = {
    editName: Boolean(group.memberPermissions?.editName),
    editAvatar: Boolean(group.memberPermissions?.editAvatar),
    shareLink: Boolean(group.memberPermissions?.shareLink),
  }
  return {
    canManageInvites: permissions.canManageInvites,
    canManagePins: permissions.canManagePins,
    canManageMembers: permissions.canManageMembers,
    canManageSettings: permissions.canManageSettings,
    canEditName: permissions.canManageSettings || memberPermissions.editName,
    canEditAvatar: permissions.canManageSettings || memberPermissions.editAvatar,
    canShareLink: permissions.canManageJoinLinks || memberPermissions.shareLink,
    canManagePermissions: role === 'owner',
    memberPermissions,
  }
}

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000

export const createChatGroupsService = (
  repository: ChatGroupsRepositoryContract,
  options: ChatGroupsServiceOptions = {},
) => {
  const now = options.now ?? (() => new Date())
  const createToken = options.createToken ?? (() => randomBytes(32).toString('base64url'))
  const frontendUrl = (options.frontendUrl ?? env.frontendUrl).replace(/\/$/u, '')

  const requireActiveUser = async (userId: string): Promise<void> => {
    if (!await repository.findActiveUserById(userId)) {
      throw new AppError(403, 'ACTIVE_ACCOUNT_REQUIRED', 'Tài khoản không thể sử dụng chức năng này.')
    }
  }

  const createInvite = async (groupId: string, userId: string): Promise<ChatGroupInviteResult> => {
    const token = createToken()
    const expiresAt = new Date(now().getTime() + CHAT_GROUP_INVITE_LIFETIME_MS)
    await repository.createInviteLink({ groupId, tokenHash: hashToken(token), createdById: userId, expiresAt })
    return { url: `${frontendUrl}/chat/join/${encodeURIComponent(token)}`, expiresAt: expiresAt.toISOString() }
  }

  const loadGroupCounts = async (groupIds: readonly string[]) => {
    const [members, invitations] = await Promise.all([
      repository.findMembersByGroupIds(groupIds),
      repository.findPendingInvitationsByGroupIds(groupIds),
    ])
    const memberCounts = new Map<string, number>()
    const invitationCounts = new Map<string, number>()
    for (const rawMember of members) {
      const groupId = String((rawMember as PersistedMembership).groupId)
      memberCounts.set(groupId, (memberCounts.get(groupId) ?? 0) + 1)
    }
    for (const rawInvitation of invitations) {
      const groupId = String((rawInvitation as PersistedInvitation).groupId)
      invitationCounts.set(groupId, (invitationCounts.get(groupId) ?? 0) + 1)
    }
    return { memberCounts, invitationCounts }
  }

  const toSummary = (
    group: PersistedGroup,
    role: ChatGroupRole,
    memberCount: number,
    pendingInvitationCount: number,
    lastMessage?: ChatConversationLastMessage,
    unreadStats: { unreadCount: number; unreadMentionCount: number } = { unreadCount: 0, unreadMentionCount: 0 },
  ): ChatGroupSummary => ({
    id: String(group._id),
    name: group.name,
    description: group.description,
    ...(group.avatarUrl ? { avatarUrl: group.avatarUrl } : {}),
    role,
    memberCount,
    pendingInvitationCount,
    unreadCount: unreadStats.unreadCount,
    unreadMentionCount: unreadStats.unreadMentionCount,
    historyVisibility: group.historyVisibility,
    inviteLinksEnabled: group.inviteLinksEnabled,
    ...(lastMessage ? { lastMessage } : {}),
    createdAt: group.createdAt?.toISOString() ?? new Date(0).toISOString(),
    updatedAt: group.updatedAt?.toISOString() ?? new Date(0).toISOString(),
  })

  const toLastMessageSummary = (
    message: PersistedMessage,
    sender: ChatUserSummary | undefined,
    currentUserId: string,
    attachments: ReadonlyMap<string, ChatMessageAttachment>,
  ): ChatConversationLastMessage | undefined => {
    if (!message.createdAt) return undefined
    const senderId = String(message.senderId)
    return {
      id: String(message._id),
      content: formatMessageSidebarPreview(message.content, message.poll),
      ...attachmentPreview(message, attachments),
      sender: sender ?? {
        id: senderId,
        fullName: 'Tài khoản không còn tồn tại',
        username: 'tai-khoan-da-xoa',
      },
      isOwn: senderId === currentUserId,
      createdAt: message.createdAt.toISOString(),
    }
  }

  const requireGroupMembership = async (groupId: string, userId: string) => {
    requireGroupId(groupId)
    const [groupRaw, membershipRaw] = await Promise.all([
      repository.findGroupById(groupId),
      repository.findMembership(groupId, userId),
    ])
    if (!groupRaw || !membershipRaw) {
      throw new AppError(404, 'CHAT_GROUP_NOT_FOUND', 'Không tìm thấy nhóm trò chuyện.')
    }
    return { group: groupRaw as PersistedGroup, membership: membershipRaw as PersistedMembership }
  }

  const resolveInvite = async (rawToken: string) => {
    const token = normalizeInviteToken(rawToken)
    const linkRaw = await repository.findInviteLinkByTokenHash(hashToken(token))
    if (!linkRaw) throw new AppError(404, 'GROUP_INVITE_INVALID', 'Liên kết tham gia không hợp lệ.')
    const link = linkRaw as PersistedInviteLink
    const groupRaw = await repository.findGroupById(String(link.groupId))
    if (!groupRaw) throw new AppError(404, 'GROUP_INVITE_INVALID', 'Liên kết tham gia không hợp lệ.')
    const group = groupRaw as PersistedGroup
    if (!group.inviteLinksEnabled) {
      throw new AppError(410, 'GROUP_INVITES_DISABLED', 'Nhóm đã tắt tham gia bằng liên kết.')
    }
    if (link.revokedAt) throw new AppError(410, 'GROUP_INVITE_REVOKED', 'Liên kết tham gia đã bị thu hồi.')
    if (link.expiresAt.getTime() <= now().getTime()) {
      throw new AppError(410, 'GROUP_INVITE_EXPIRED', 'Liên kết tham gia đã hết hạn.')
    }
    return group
  }

  return {
    async createGroup(userId: string, input: unknown): Promise<{ group: ChatGroupDetail; invite: ChatGroupInviteResult }> {
      await requireActiveUser(userId)
      const payload = validateCreateChatGroup(input)
      if (payload.participantIds.includes(userId)) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
          participantIds: 'Không chọn tài khoản của chính bạn làm thành viên được mời.',
        })
      }
      const [users, friendships, blocks] = await Promise.all([
        repository.findActiveUsersByIds(payload.participantIds),
        repository.findAcceptedFriendships(userId, payload.participantIds),
        repository.findBlocksBetween(userId, payload.participantIds),
      ])
      if (users.length !== payload.participantIds.length) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
          participantIds: 'Một hoặc nhiều tài khoản không còn khả dụng.',
        })
      }
      if (blocks.length > 0) {
        throw new AppError(403, 'USER_INTERACTION_BLOCKED', 'Không thể thêm một hoặc nhiều tài khoản đã bị chặn.')
      }
      const friendIds = new Set(friendships.map((item) => friendshipTargetId(item, userId)))
      const memberUserIds = payload.participantIds.filter((targetId) => friendIds.has(targetId))
      const invitedUserIds = payload.participantIds.filter((targetId) => !friendIds.has(targetId))
      const createdAt = now()
      let groupId: string | undefined
      try {
        const group = await repository.createGroup({
          name: payload.name,
          description: payload.description,
          ownerId: userId,
          historyVisibility: payload.historyVisibility,
        }) as PersistedGroup
        groupId = String(group._id)
        await repository.insertMembers([
          { groupId, userId, role: 'owner', joinedAt: createdAt },
          ...memberUserIds.map((targetId) => ({ groupId: groupId as string, userId: targetId, role: 'member' as const, joinedAt: createdAt })),
        ])
        const createdInvitations = await repository.insertInvitations(invitedUserIds.map((inviteeId) => ({
          groupId: groupId as string,
          inviteeId,
          invitedById: userId,
        }))) as unknown[]
        const invite = await createInvite(groupId, userId)
        const usersById = new Map(users.map((rawUser) => {
          const summary = toUserSummary(rawUser)
          return [summary.id, summary]
        }))
        const ownerRaw = await repository.findActiveUserById(userId)
        if (!ownerRaw) throw new AppError(403, 'ACTIVE_ACCOUNT_REQUIRED', 'Tài khoản không còn khả dụng.')
        const owner = toUserSummary(ownerRaw)
        const members: ChatGroupMemberItem[] = [
          { role: 'owner', joinedAt: createdAt.toISOString(), user: owner },
          ...memberUserIds.flatMap((targetId) => {
            const user = usersById.get(targetId)
            return user ? [{ role: 'member' as const, joinedAt: createdAt.toISOString(), user }] : []
          }),
        ]
        const invitationIdsByUserId = new Map(createdInvitations.map((rawInvitation) => {
          const invitation = rawInvitation as PersistedInvitation
          return [String(invitation.inviteeId), String(invitation._id)]
        }))
        const invitations = invitedUserIds.flatMap((targetId) => {
          const user = usersById.get(targetId)
          return user ? [{
            id: invitationIdsByUserId.get(targetId) ?? targetId,
            createdAt: createdAt.toISOString(),
            user,
          }] : []
        })
        return {
          group: {
            ...toSummary(group, 'owner', members.length, invitations.length),
            requireJoinApproval: Boolean(group.requireJoinApproval),
            joinQuestions: group.joinQuestions ?? [],
            members,
            invitations,
            joinRequests: [],
            ...groupAccess(group, 'owner'),
          },
          invite,
        }
      } catch (error) {
        if (groupId) await repository.deleteGroupBundle(groupId)
        throw error
      }
    },

    async getGroups(userId: string): Promise<ChatGroupSummary[]> {
      await requireActiveUser(userId)
      const memberships = await repository.findMembershipsByUser(userId)
      const groupIds = memberships.map((item) => String((item as PersistedMembership).groupId))
      if (groupIds.length === 0) return []
      const [groups, counts, latestMessagesRaw] = await Promise.all([
        repository.findGroupsByIds(groupIds),
        loadGroupCounts(groupIds),
        repository.findLatestMessagesByGroupIds(groupIds, userId),
      ])
      const latestMessages = latestMessagesRaw as PersistedMessage[]
      const senderIds = [...new Set(latestMessages.map((message) => String(message.senderId)))]
      const senders = await repository.findActiveUsersByIds(senderIds)
      const sendersById = new Map(senders.map((rawUser) => {
        const sender = toUserSummary(rawUser)
        return [sender.id, sender] as const
      }))
      const latestMessageByGroupId = new Map(latestMessages.map((message) => [
        String(message.groupId),
        message,
      ] as const))
      const membershipByGroupId = new Map(memberships.map((item) => {
        const membership = item as PersistedMembership
        return [String(membership.groupId), membership]
      }))
      const unreadAccess = groups.map((rawGroup) => {
        const group = rawGroup as PersistedGroup
        const gid = String(group._id)
        const membership = membershipByGroupId.get(gid)
        const baseline = membership?.lastReadAt ?? membership?.updatedAt ?? membership?.joinedAt ?? new Date(0)
        const after = group.historyVisibility === 'from_join' && membership && membership.joinedAt > baseline
          ? membership.joinedAt
          : baseline
        return { groupId: gid, userId, after }
      })
      const unreadRows = repository.findUnreadStatsByUser
        ? await repository.findUnreadStatsByUser(unreadAccess)
        : []
      const unreadByGroupId = new Map(
        unreadRows.map((row) => [row.groupId, { unreadCount: row.unreadCount, unreadMentionCount: row.unreadMentionCount }] as const),
      )

      const latestAttachments = await loadAttachmentsFor(latestMessages)

      return groups.map((rawGroup) => {
        const group = rawGroup as PersistedGroup
        const groupId = String(group._id)
        const membership = membershipByGroupId.get(groupId)
        const latestMessage = latestMessageByGroupId.get(groupId)
        const canSeeLatestMessage = latestMessage?.createdAt
          && (group.historyVisibility === 'all'
            || Boolean(membership
              && latestMessage.createdAt.getTime() >= membership.joinedAt.getTime()))
        return toSummary(
          group,
          membership?.role ?? 'member',
          counts.memberCounts.get(groupId) ?? 0,
          counts.invitationCounts.get(groupId) ?? 0,
          canSeeLatestMessage && latestMessage
            ? toLastMessageSummary(
              latestMessage,
              sendersById.get(String(latestMessage.senderId)),
              userId,
              latestAttachments,
            )
            : undefined,
          unreadByGroupId.get(groupId),
        )
      }).sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    },

    async markAsRead(userId: string, groupId: string): Promise<{ readAt: string }> {
      await requireActiveUser(userId)
      await requireGroupMembership(groupId, userId)
      const readAt = now()
      await repository.markGroupAsRead?.(groupId, userId, readAt)
      dashboardRealtimeHub.emitToUser(userId, 'dashboard:message-changed', {
        action: 'read',
        conversationType: 'group',
        conversationId: groupId,
      })
      return { readAt: readAt.toISOString() }
    },

    async getGroup(userId: string, groupId: string): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { group, membership } = await requireGroupMembership(groupId, userId)
      const permissions = CHAT_GROUP_PERMISSIONS[membership.role]
      const [membersRaw, invitationsRaw, joinRequestsRaw] = await Promise.all([
        repository.findMembersByGroupId(groupId),
        repository.findPendingInvitationsByGroupId(groupId),
        permissions.canManageMembers
          ? (repository.findPendingJoinRequestsByGroupId?.(groupId) ?? Promise.resolve([]))
          : Promise.resolve([]),
      ])
      const userIds = [
        ...membersRaw.map((item) => String((item as PersistedMembership).userId)),
        ...invitationsRaw.map((item) => String((item as PersistedInvitation).inviteeId)),
        ...joinRequestsRaw.map((item) => String((item as PersistedJoinRequest).userId)),
      ]
      const users = await repository.findActiveUsersByIds([...new Set(userIds)])
      const usersById = new Map(users.map((rawUser) => {
        const user = toUserSummary(rawUser)
        return [user.id, user]
      }))
      const members = membersRaw.flatMap((rawMember) => {
        const member = rawMember as PersistedMembership
        const user = usersById.get(String(member.userId))
        return user ? [{ role: member.role, joinedAt: member.joinedAt.toISOString(), user }] : []
      })
      const invitations = invitationsRaw.flatMap((rawInvitation) => {
        const invitation = rawInvitation as PersistedInvitation
        const user = usersById.get(String(invitation.inviteeId))
        return user ? [{
          id: String(invitation._id),
          createdAt: invitation.createdAt?.toISOString() ?? new Date(0).toISOString(),
          user,
        }] : []
      })
      const joinRequests: ChatGroupJoinRequestItem[] = joinRequestsRaw.flatMap((rawReq) => {
        const req = rawReq as PersistedJoinRequest
        const user = usersById.get(String(req.userId))
        return user ? [{
          id: String(req._id),
          createdAt: req.createdAt?.toISOString() ?? new Date(0).toISOString(),
          user,
          answers: req.answers ?? [],
        }] : []
      })
      return {
        ...toSummary(group, membership.role, members.length, invitationsRaw.length),
        requireJoinApproval: Boolean(group.requireJoinApproval),
        joinQuestions: group.joinQuestions ?? [],
        members,
        invitations,
        joinRequests,
        ...groupAccess(group, membership.role),
      }
    },

    async createInviteLink(userId: string, groupId: string): Promise<ChatGroupInviteResult> {
      await requireActiveUser(userId)
      const { group, membership } = await requireGroupMembership(groupId, userId)
      if (!groupAccess(group, membership.role).canShareLink) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền tạo liên kết tham gia nhóm.')
      }
      if (!group.inviteLinksEnabled) {
        throw new AppError(409, 'GROUP_INVITES_DISABLED', 'Nhóm đã tắt tham gia bằng liên kết.')
      }
      const revokedAt = now()
      await repository.revokeActiveInviteLinks(
        groupId,
        revokedAt,
        CHAT_GROUP_PERMISSIONS[membership.role].canManageJoinLinks ? undefined : [userId],
      )
      return createInvite(groupId, userId)
    },

    async previewInvite(userId: string, rawToken: string): Promise<ChatGroupInvitePreview> {
      await requireActiveUser(userId)
      const group = await resolveInvite(rawToken)
      const groupId = String(group._id)
      const [membership, invitation, members, pendingJoinRequest] = await Promise.all([
        repository.findMembership(groupId, userId),
        repository.findPendingInvitation(groupId, userId),
        repository.findMembersByGroupId(groupId),
        repository.findPendingJoinRequest?.(groupId, userId) ?? Promise.resolve(null),
      ])
      return {
        group: {
          id: groupId,
          name: group.name,
          description: group.description,
          ...(group.avatarUrl ? { avatarUrl: group.avatarUrl } : {}),
          memberCount: members.length,
          historyVisibility: group.historyVisibility,
        },
        alreadyMember: Boolean(membership),
        invitedDirectly: Boolean(invitation),
        requireJoinApproval: Boolean(group.requireJoinApproval),
        joinQuestions: group.joinQuestions ?? [],
        hasPendingJoinRequest: Boolean(pendingJoinRequest),
      }
    },

    async joinByInvite(
      userId: string,
      rawToken: string,
      rawBody?: unknown,
    ): Promise<ChatGroupSummary & { pendingApproval?: boolean }> {
      await requireActiveUser(userId)
      const group = await resolveInvite(rawToken)
      const groupId = String(group._id)
      if (await repository.findMembership(groupId, userId)) {
        throw new AppError(409, 'ALREADY_GROUP_MEMBER', 'Bạn đã là thành viên của nhóm này.')
      }
      const pendingInvitation = await repository.findPendingInvitation(groupId, userId)
      if (group.requireJoinApproval && !pendingInvitation) {
        const existingRequest = await repository.findPendingJoinRequest?.(groupId, userId)
        if (existingRequest) {
          throw new AppError(409, 'JOIN_REQUEST_ALREADY_PENDING', 'Bạn đã gửi yêu cầu tham gia nhóm và đang chờ duyệt.')
        }
        const answers = validateJoinGroupAnswers(rawBody, group.joinQuestions ?? [])
        await repository.createJoinRequest?.({ groupId, userId, answers })
        const [members, invitations] = await Promise.all([
          repository.findMembersByGroupId(groupId),
          repository.findPendingInvitationsByGroupId(groupId),
        ])
        return {
          ...toSummary(group, 'member', members.length, invitations.length),
          pendingApproval: true,
        }
      }
      const joinedAt = now()
      try {
        await repository.createMember({ groupId, userId, role: 'member', joinedAt })
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw new AppError(409, 'ALREADY_GROUP_MEMBER', 'Bạn đã là thành viên của nhóm này.')
        }
        throw error
      }
      try {
        await repository.acceptInvitation(groupId, userId, joinedAt)
      } catch (error) {
        await repository.deleteMember(groupId, userId)
        throw error
      }
      const [members, invitations] = await Promise.all([
        repository.findMembersByGroupId(groupId),
        repository.findPendingInvitationsByGroupId(groupId),
      ])
      return toSummary(group, 'member', members.length, invitations.length)
    },

    async cancelInvitation(userId: string, groupId: string, invitationId: string): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { membership } = await requireGroupMembership(groupId, userId)
      if (!CHAT_GROUP_PERMISSIONS[membership.role].canManageInvites) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền hủy lời mời tham gia nhóm.')
      }
      if (!isValidObjectId(invitationId)) {
        throw new AppError(404, 'GROUP_INVITE_INVALID', 'Không tìm thấy lời mời tham gia nhóm.')
      }
      await repository.cancelPendingInvitationById?.(groupId, invitationId)
      return this.getGroup(userId, groupId)
    },

    async approveJoinRequest(
      userId: string,
      groupId: string,
      requestId: string,
    ): Promise<{ group: ChatGroupDetail; approvedUserId: string }> {
      await requireActiveUser(userId)
      const { membership } = await requireGroupMembership(groupId, userId)
      if (!CHAT_GROUP_PERMISSIONS[membership.role].canManageMembers) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền duyệt thành viên mới.')
      }
      if (!isValidObjectId(requestId)) {
        throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu tham gia nhóm.')
      }
      const joinRequestRaw = await repository.findJoinRequestById?.(groupId, requestId)
      if (!joinRequestRaw) {
        throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'Yêu cầu tham gia nhóm không còn tồn tại hoặc đã được xử lý.')
      }
      const joinRequest = joinRequestRaw as PersistedJoinRequest
      const applicantId = String(joinRequest.userId)
      const reviewedAt = now()
      await repository.resolveJoinRequest?.(requestId, 'approved', userId, reviewedAt)
      const existingMembership = await repository.findMembership(groupId, applicantId)
      if (!existingMembership) {
        try {
          await repository.createMember({ groupId, userId: applicantId, role: 'member', joinedAt: reviewedAt })
        } catch (error) {
          if (!isDuplicateKeyError(error)) throw error
        }
      }
      await repository.acceptInvitation(groupId, applicantId, reviewedAt)
      return {
        group: await this.getGroup(userId, groupId),
        approvedUserId: applicantId,
      }
    },

    async rejectJoinRequest(userId: string, groupId: string, requestId: string): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { membership } = await requireGroupMembership(groupId, userId)
      if (!CHAT_GROUP_PERMISSIONS[membership.role].canManageMembers) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền từ chối yêu cầu tham gia nhóm.')
      }
      if (!isValidObjectId(requestId)) {
        throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu tham gia nhóm.')
      }
      const joinRequestRaw = await repository.findJoinRequestById?.(groupId, requestId)
      if (!joinRequestRaw) {
        throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'Yêu cầu tham gia nhóm không còn tồn tại hoặc đã được xử lý.')
      }
      await repository.resolveJoinRequest?.(requestId, 'rejected', userId, now())
      return this.getGroup(userId, groupId)
    },

    async updateGroup(userId: string, groupId: string, rawInput: unknown): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { group, membership } = await requireGroupMembership(groupId, userId)
      const access = groupAccess(group, membership.role)
      if (!access.canManageSettings && !access.canEditName) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền chỉnh sửa thông tin nhóm.')
      }
      const update = validateUpdateChatGroup(rawInput)
      if (!access.canManageSettings && Object.keys(update).some((key) => key !== 'name')) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn chỉ có quyền đổi tên nhóm.')
      }
      if (update.memberPermissions && !access.canManagePermissions) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Chỉ trưởng nhóm mới có quyền thiết lập quyền của thành viên.')
      }
      const updated = await repository.updateGroup?.(groupId, update)
      if (!updated) throw new AppError(404, 'CHAT_GROUP_NOT_FOUND', 'Không tìm thấy nhóm trò chuyện.')
      if (update.memberPermissions?.shareLink === false && access.memberPermissions.shareLink) {
        const members = await repository.findMembersByGroupId(groupId) as PersistedMembership[]
        await repository.revokeActiveInviteLinks(
          groupId,
          now(),
          members.filter((member) => member.role === 'member').map((member) => String(member.userId)),
        )
      }
      return this.getGroup(userId, groupId)
    },

    async uploadGroupAvatar(
      userId: string,
      groupId: string,
      file: Express.Multer.File,
    ): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { group, membership } = await requireGroupMembership(groupId, userId)
      if (!groupAccess(group, membership.role).canEditAvatar) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền đổi ảnh đại diện nhóm.')
      }

      let avatarUrl: string
      if (isCloudinaryConfigured) {
        avatarUrl = await new Promise<string>((resolve, reject) => {
          const uploadStream = cloudinary.uploader.upload_stream(
            {
              folder: AVATAR_CLOUDINARY_FOLDER,
              public_id: `group_${groupId}`,
              overwrite: true,
              invalidate: true,
              transformation: [{
                width: AVATAR_IMAGE_SIZE_PX,
                height: AVATAR_IMAGE_SIZE_PX,
                crop: 'fill',
                gravity: 'auto',
              }],
            },
            (error, result) => {
              if (error || !result) {
                reject(new AppError(502, 'CLOUDINARY_UPLOAD_FAILED', 'Không thể tải ảnh nhóm lên Cloudinary lúc này.'))
              } else {
                resolve(result.secure_url)
              }
            },
          )
          uploadStream.end(file.buffer)
        })
      } else {
        const uploadsDir = path.resolve(process.cwd(), 'public', 'uploads', 'avatars')
        await fs.mkdir(uploadsDir, { recursive: true })
        const ext = path.extname(file.originalname) || '.png'
        const fileName = `group_${groupId}_${Date.now()}${ext}`
        await fs.writeFile(path.join(uploadsDir, fileName), file.buffer)
        avatarUrl = `/uploads/avatars/${fileName}`
      }

      const updated = await repository.updateGroup?.(groupId, { avatarUrl })
      if (!updated) throw new AppError(404, 'CHAT_GROUP_NOT_FOUND', 'Không tìm thấy nhóm trò chuyện.')
      return this.getGroup(userId, groupId)
    },

    async addMembers(userId: string, groupId: string, rawInput: unknown): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { membership } = await requireGroupMembership(groupId, userId)
      if (!CHAT_GROUP_PERMISSIONS[membership.role].canManageMembers) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền thêm thành viên vào nhóm.')
      }
      const { participantIds } = validateAddGroupMembers(rawInput)
      const [existingMembersRaw, existingInvitationsRaw, users, friendships, blocks] = await Promise.all([
        repository.findMembersByGroupId(groupId),
        repository.findPendingInvitationsByGroupId(groupId),
        repository.findActiveUsersByIds(participantIds),
        repository.findAcceptedFriendships(userId, participantIds),
        repository.findBlocksBetween(userId, participantIds),
      ])
      if (users.length !== participantIds.length) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
          participantIds: 'Một hoặc nhiều tài khoản không còn khả dụng.',
        })
      }
      if (blocks.length > 0) {
        throw new AppError(403, 'USER_INTERACTION_BLOCKED', 'Không thể thêm một hoặc nhiều tài khoản đã bị chặn.')
      }
      const existingMemberIds = new Set(existingMembersRaw.map((item) => String((item as PersistedMembership).userId)))
      const pendingInviteeIds = new Set(existingInvitationsRaw.map((item) => String((item as PersistedInvitation).inviteeId)))
      const eligibleIds = participantIds.filter((id) => id !== userId && !existingMemberIds.has(id))
      if (eligibleIds.length === 0) {
        return this.getGroup(userId, groupId)
      }
      const friendIds = new Set(friendships.map((item) => friendshipTargetId(item, userId)))
      const directMemberIds = eligibleIds.filter((id) => friendIds.has(id))
      const inviteIds = eligibleIds.filter((id) => !friendIds.has(id) && !pendingInviteeIds.has(id))
      const joinedAt = now()
      if (directMemberIds.length > 0) {
        await repository.insertMembers(
          directMemberIds.map((targetId) => ({ groupId, userId: targetId, role: 'member' as const, joinedAt })),
        )
        await Promise.all(
          directMemberIds.map((targetId) => repository.acceptInvitation(groupId, targetId, joinedAt)),
        )
      }
      if (inviteIds.length > 0) {
        await repository.insertInvitations(
          inviteIds.map((inviteeId) => ({ groupId, inviteeId, invitedById: userId })),
        )
      }
      return this.getGroup(userId, groupId)
    },

    async updateMemberRole(
      userId: string,
      groupId: string,
      targetUserId: string,
      rawInput: unknown,
    ): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { membership } = await requireGroupMembership(groupId, userId)
      if (membership.role !== 'owner') {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Chỉ trưởng nhóm mới có quyền phân quyền thành viên.')
      }
      if (!isValidObjectId(targetUserId) || targetUserId === userId) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Thành viên được chọn không hợp lệ.')
      }
      const targetMembership = await repository.findMembership(groupId, targetUserId) as PersistedMembership | null
      if (!targetMembership) {
        throw new AppError(404, 'CHAT_GROUP_MEMBER_NOT_FOUND', 'Không tìm thấy thành viên trong nhóm.')
      }
      const { role } = validateUpdateGroupMemberRole(rawInput)
      if (role === 'owner') {
        await Promise.all([
          repository.updateMemberRole?.(groupId, userId, 'manager'),
          repository.updateMemberRole?.(groupId, targetUserId, 'owner'),
          repository.updateGroup?.(groupId, { ownerId: targetUserId }),
        ])
      } else {
        await repository.updateMemberRole?.(groupId, targetUserId, role)
      }
      return this.getGroup(userId, groupId)
    },

    async removeMember(userId: string, groupId: string, targetUserId: string): Promise<ChatGroupDetail> {
      await requireActiveUser(userId)
      const { membership } = await requireGroupMembership(groupId, userId)
      if (!CHAT_GROUP_PERMISSIONS[membership.role].canManageMembers) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền xóa thành viên khỏi nhóm.')
      }
      if (!isValidObjectId(targetUserId) || targetUserId === userId) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Thành viên cần xóa không hợp lệ.')
      }
      const targetMembership = await repository.findMembership(groupId, targetUserId) as PersistedMembership | null
      if (!targetMembership) {
        throw new AppError(404, 'CHAT_GROUP_MEMBER_NOT_FOUND', 'Không tìm thấy thành viên trong nhóm.')
      }
      if (targetMembership.role === 'owner') {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Không thể xóa trưởng nhóm.')
      }
      if (membership.role === 'manager' && targetMembership.role === 'manager') {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Phó nhóm không thể xóa phó nhóm khác.')
      }
      await repository.deleteMember(groupId, targetUserId)
      return this.getGroup(userId, groupId)
    },

    async leaveGroup(userId: string, groupId: string): Promise<void> {
      await requireActiveUser(userId)
      const { membership } = await requireGroupMembership(groupId, userId)
      if (membership.role === 'owner') {
        throw new AppError(
          409,
          'GROUP_OWNER_TRANSFER_REQUIRED',
          'Trưởng nhóm cần chuyển quyền trưởng nhóm cho thành viên khác trước khi rời nhóm.',
        )
      }
      await repository.deleteMember(groupId, userId)
    },

    async getMyInvitations(userId: string): Promise<IncomingChatGroupInvitationItem[]> {
      await requireActiveUser(userId)
      const invitationsRaw = await (repository.findPendingInvitationsForInvitee?.(userId) ?? Promise.resolve([]))
      const invitations = invitationsRaw as PersistedInvitation[]
      if (invitations.length === 0) return []

      const groupIds = [...new Set(invitations.map((item) => String(item.groupId)))]
      const inviterIds = [...new Set(invitations.flatMap((item) => (item.invitedById ? [String(item.invitedById)] : [])))]
      const [groupsRaw, counts, invitersRaw, myMemberships] = await Promise.all([
        repository.findGroupsByIds(groupIds),
        loadGroupCounts(groupIds),
        repository.findActiveUsersByIds(inviterIds),
        repository.findMembershipsByUser(userId),
      ])

      const memberGroupIds = new Set(myMemberships.map((item) => String((item as PersistedMembership).groupId)))
      const groupsById = new Map(
        groupsRaw.map((raw) => {
          const item = raw as PersistedGroup
          return [String(item._id), item] as const
        }),
      )
      const invitersById = new Map(
        invitersRaw.map((raw) => {
          const summary = toUserSummary(raw)
          return [summary.id, summary] as const
        }),
      )

      return invitations.flatMap((invitation) => {
        const gid = String(invitation.groupId)
        if (memberGroupIds.has(gid)) return []
        const group = groupsById.get(gid)
        if (!group) return []
        const inviterId = invitation.invitedById ? String(invitation.invitedById) : String(group.ownerId)
        const invitedBy = invitersById.get(inviterId) ?? {
          id: inviterId,
          fullName: 'Thành viên EduTrack',
          username: 'thanh-vien',
        }
        return [{
          id: String(invitation._id),
          createdAt: (invitation.updatedAt ?? invitation.createdAt ?? new Date(0)).toISOString(),
          group: {
            id: gid,
            name: group.name,
            description: group.description,
            ...(group.avatarUrl ? { avatarUrl: group.avatarUrl } : {}),
            memberCount: counts.memberCounts.get(gid) ?? 0,
            historyVisibility: group.historyVisibility,
          },
          invitedBy,
        }]
      })
    },

    async acceptInvitationById(userId: string, invitationId: string): Promise<ChatGroupSummary> {
      await requireActiveUser(userId)
      if (!isValidObjectId(invitationId)) {
        throw new AppError(404, 'GROUP_INVITE_INVALID', 'Lời mời tham gia nhóm không tồn tại hoặc đã hết hạn.')
      }
      const invitationRaw = await repository.findInvitationByIdForInvitee?.(invitationId, userId)
      if (!invitationRaw) {
        throw new AppError(404, 'GROUP_INVITE_INVALID', 'Lời mời tham gia nhóm không tồn tại hoặc đã hết hạn.')
      }
      const invitation = invitationRaw as PersistedInvitation
      const gid = String(invitation.groupId)
      const groupRaw = await repository.findGroupById(gid)
      if (!groupRaw) {
        throw new AppError(404, 'GROUP_INVITE_INVALID', 'Nhóm trò chuyện không còn tồn tại.')
      }
      const group = groupRaw as PersistedGroup
      const existingMembership = await repository.findMembership(gid, userId) as PersistedMembership | null
      const joinedAt = now()
      if (!existingMembership) {
        try {
          await repository.createMember({ groupId: gid, userId, role: 'member', joinedAt })
        } catch (error) {
          if (!isDuplicateKeyError(error)) throw error
        }
      }
      await repository.acceptInvitation(gid, userId, joinedAt)
      const [members, pendingInvitations] = await Promise.all([
        repository.findMembersByGroupId(gid),
        repository.findPendingInvitationsByGroupId(gid),
      ])
      return toSummary(group, existingMembership?.role ?? 'member', members.length, pendingInvitations.length)
    },

    async declineInvitationById(userId: string, invitationId: string): Promise<void> {
      await requireActiveUser(userId)
      if (!isValidObjectId(invitationId)) {
        throw new AppError(404, 'GROUP_INVITE_INVALID', 'Lời mời tham gia nhóm không tồn tại hoặc đã hết hạn.')
      }
      const invitationRaw = await repository.findInvitationByIdForInvitee?.(invitationId, userId)
      if (!invitationRaw) {
        throw new AppError(404, 'GROUP_INVITE_INVALID', 'Lời mời tham gia nhóm không tồn tại hoặc đã hết hạn.')
      }
      await repository.declineInvitation?.(invitationId, userId)
    },
  }
}

export const chatGroupsService = createChatGroupsService(chatGroupsRepository)
