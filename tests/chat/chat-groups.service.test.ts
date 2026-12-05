import assert from 'node:assert/strict'
import test from 'node:test'

import { Types } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  createChatGroupsService,
  type ChatGroupsRepositoryContract,
} from '@/modules/chat/services/chat-groups.service.js'

const ownerId = new Types.ObjectId().toString()
const friendId = new Types.ObjectId().toString()
const strangerId = new Types.ObjectId().toString()
const groupId = new Types.ObjectId().toString()
const now = new Date('2026-11-09T03:00:00.000Z')
const token = 'a'.repeat(43)

const user = (id: string, username: string) => ({
  _id: new Types.ObjectId(id),
  fullName: username,
  username,
})

const group = (overrides: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(groupId),
  name: 'Nhóm học tập',
  description: 'Cùng nhau ôn tập',
  ownerId: new Types.ObjectId(ownerId),
  inviteLinksEnabled: true,
  historyVisibility: 'from_join' as const,
  status: 'active',
  createdAt: now,
  updatedAt: now,
  ...overrides,
})

const createRepository = (
  overrides: Partial<ChatGroupsRepositoryContract> = {},
): ChatGroupsRepositoryContract => ({
  findActiveUserById: async (userId) => user(userId, userId === ownerId ? 'owner' : 'member'),
  findActiveUsersByIds: async (userIds) => userIds.map((userId) => user(userId, userId)),
  findAcceptedFriendships: async () => [],
  findBlocksBetween: async () => [],
  createGroup: async (input) => group({ historyVisibility: input.historyVisibility }),
  insertMembers: async () => [],
  insertInvitations: async () => [],
  createInviteLink: async (input) => input,
  revokeActiveInviteLinks: async () => ({}),
  deleteGroupBundle: async () => undefined,
  findMembershipsByUser: async () => [],
  findGroupsByIds: async () => [],
  findLatestMessagesByGroupIds: async () => [],
  findMembersByGroupIds: async () => [],
  findPendingInvitationsByGroupIds: async () => [],
  findGroupById: async () => group(),
  findMembership: async () => null,
  findMembersByGroupId: async () => [],
  findPendingInvitationsByGroupId: async () => [],
  findInviteLinkByTokenHash: async () => null,
  findPendingInvitation: async () => null,
  createMember: async (input) => input,
  deleteMember: async () => ({}),
  acceptInvitation: async () => null,
  ...overrides,
})

const createService = (repository: ChatGroupsRepositoryContract) =>
  createChatGroupsService(repository, {
    now: () => new Date(now),
    createToken: () => token,
    frontendUrl: 'http://localhost:5173',
  })

test('requires at least two selected users and validates all group fields', async () => {
  const service = createService(createRepository())

  await assert.rejects(
    service.createGroup(ownerId, {
      name: '   ',
      description: 'x'.repeat(501),
      participantIds: [friendId],
      historyVisibility: 'invalid',
    }),
    (error: unknown) => error instanceof AppError
      && error.code === 'VALIDATION_ERROR'
      && Boolean(error.fieldErrors?.name)
      && Boolean(error.fieldErrors?.description)
      && Boolean(error.fieldErrors?.participantIds)
      && Boolean(error.fieldErrors?.historyVisibility),
  )

  const singleCharGroup = await service.createGroup(ownerId, {
    name: 'A',
    description: '',
    participantIds: [friendId, strangerId],
  })
  assert.equal(singleCharGroup.group.role, 'owner')
})

test('includes the latest sender and message in each group summary', async () => {
  const latestMessageId = new Types.ObjectId()
  const repository = createRepository({
    findMembershipsByUser: async () => [{
      groupId: new Types.ObjectId(groupId),
      userId: new Types.ObjectId(ownerId),
      role: 'owner',
      joinedAt: new Date(now.getTime() - 60_000),
    }],
    findGroupsByIds: async () => [group({ historyVisibility: 'all' })],
    findMembersByGroupIds: async () => [
      { groupId: new Types.ObjectId(groupId), userId: new Types.ObjectId(ownerId) },
      { groupId: new Types.ObjectId(groupId), userId: new Types.ObjectId(friendId) },
    ],
    findLatestMessagesByGroupIds: async () => [{
      _id: latestMessageId,
      groupId: new Types.ObjectId(groupId),
      senderId: new Types.ObjectId(friendId),
      content: 'Nhớ họp nhóm lúc 14 giờ',
      createdAt: now,
    }],
    findActiveUsersByIds: async (userIds) => userIds.map((userId) => user(userId, userId === friendId ? 'friend' : 'owner')),
  })

  const result = await createService(repository).getGroups(ownerId)

  assert.equal(result[0]?.lastMessage?.id, String(latestMessageId))
  assert.equal(result[0]?.lastMessage?.content, 'Nhớ họp nhóm lúc 14 giờ')
  assert.equal(result[0]?.lastMessage?.sender.id, friendId)
  assert.equal(result[0]?.lastMessage?.isOwn, false)
})

test('adds friends immediately, keeps strangers invited and creates one seven-day link', async () => {
  let insertedMembers: Array<{ userId: string; role: string }> = []
  let insertedInvitations: Array<{ inviteeId: string }> = []
  let inviteExpiresAt: Date | undefined
  const repository = createRepository({
    findAcceptedFriendships: async () => [{ userAId: ownerId, userBId: friendId }],
    insertMembers: async (members) => { insertedMembers = members; return [] },
    insertInvitations: async (invitations) => { insertedInvitations = invitations; return [] },
    createInviteLink: async (input) => { inviteExpiresAt = input.expiresAt; return input },
  })

  const result = await createService(repository).createGroup(ownerId, {
    name: '  Nhóm   học tập  ',
    description: '',
    participantIds: [friendId, strangerId],
  })

  assert.deepEqual(insertedMembers.map((item) => [item.userId, item.role]), [
    [ownerId, 'owner'],
    [friendId, 'member'],
  ])
  assert.deepEqual(insertedInvitations.map((item) => item.inviteeId), [strangerId])
  assert.equal(result.group.memberCount, 2)
  assert.equal(result.group.pendingInvitationCount, 1)
  assert.equal(result.group.historyVisibility, 'all')
  assert.equal(result.invite.url, `http://localhost:5173/chat/join/${token}`)
  assert.equal(inviteExpiresAt?.getTime(), now.getTime() + 7 * 24 * 60 * 60 * 1_000)
})

test('rejects group creation when either account has blocked the other', async () => {
  const repository = createRepository({
    findBlocksBetween: async () => [{ blockerId: ownerId, blockedId: strangerId }],
  })

  await assert.rejects(
    createService(repository).createGroup(ownerId, {
      name: 'Nhóm học tập',
      participantIds: [friendId, strangerId],
    }),
    (error: unknown) => error instanceof AppError && error.code === 'USER_INTERACTION_BLOCKED',
  )
})

test('distinguishes an expired invite link from an invalid link', async () => {
  const repository = createRepository({
    findInviteLinkByTokenHash: async () => ({
      groupId,
      expiresAt: new Date(now.getTime() - 1),
      revokedAt: null,
    }),
  })

  await assert.rejects(
    createService(repository).previewInvite(ownerId, token),
    (error: unknown) => error instanceof AppError && error.code === 'GROUP_INVITE_EXPIRED',
  )
})

test('joins through the single invite link and accepts a matching direct invitation', async () => {
  let createdMember: { groupId: string; userId: string; role: string } | undefined
  let acceptedInviteeId = ''
  const repository = createRepository({
    findInviteLinkByTokenHash: async () => ({
      groupId,
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
    }),
    createMember: async (input) => { createdMember = input; return input },
    acceptInvitation: async (_groupId, inviteeId) => { acceptedInviteeId = inviteeId; return {} },
    findMembersByGroupId: async () => [
      { groupId, userId: ownerId, role: 'owner', joinedAt: now },
      { groupId, userId: strangerId, role: 'member', joinedAt: now },
    ],
  })

  const result = await createService(repository).joinByInvite(strangerId, token)

  assert.deepEqual(createdMember, { groupId, userId: strangerId, role: 'member', joinedAt: now })
  assert.equal(acceptedInviteeId, strangerId)
  assert.equal(result.memberCount, 2)
  assert.equal(result.role, 'member')
})

test('does not add an existing member twice', async () => {
  const repository = createRepository({
    findInviteLinkByTokenHash: async () => ({
      groupId,
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
    }),
    findMembership: async () => ({ groupId, userId: strangerId, role: 'member', joinedAt: now }),
  })

  await assert.rejects(
    createService(repository).joinByInvite(strangerId, token),
    (error: unknown) => error instanceof AppError && error.code === 'ALREADY_GROUP_MEMBER',
  )
})

test('removes the new membership if accepting the matching invitation fails', async () => {
  let removedUserId = ''
  const repository = createRepository({
    findInviteLinkByTokenHash: async () => ({
      groupId,
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
    }),
    acceptInvitation: async () => { throw new Error('database unavailable') },
    deleteMember: async (_groupId, userId) => { removedUserId = userId; return {} },
  })

  await assert.rejects(createService(repository).joinByInvite(strangerId, token))
  assert.equal(removedUserId, strangerId)
})

test('returns unread message and mention counts per group and marks group read cleanly', async () => {
  let markedReadFor = ''
  const repository = createRepository({
    findMembershipsByUser: async () => [{
      groupId: new Types.ObjectId(groupId),
      userId: new Types.ObjectId(ownerId),
      role: 'owner',
      joinedAt: now,
      lastReadAt: now,
    }],
    findMembership: async () => ({ groupId, userId: ownerId, role: 'owner', joinedAt: now }),
    findGroupsByIds: async () => [group({ historyVisibility: 'all' })],
    findMembersByGroupIds: async () => [{ groupId: new Types.ObjectId(groupId), userId: new Types.ObjectId(ownerId) }],
    findUnreadStatsByUser: async () => [{ groupId, unreadCount: 4, unreadMentionCount: 2 }],
    markGroupAsRead: async (_gid, uid) => { markedReadFor = uid; return {} },
  })

  const service = createService(repository)
  const groups = await service.getGroups(ownerId)
  assert.equal(groups[0]?.unreadCount, 4)
  assert.equal(groups[0]?.unreadMentionCount, 2)

  const read = await service.markAsRead(ownerId, groupId)
  assert.equal(markedReadFor, ownerId)
  assert.equal(read.readAt, now.toISOString())
})

test('prevents group owner from leaving without transferring ownership and updates roles cleanly', async () => {
  const roleUpdates: Array<{ userId: string; role: string }> = []
  let removedTarget = ''
  const repository = createRepository({
    findMembership: async (_gid, uid) => {
      if (uid === ownerId) return { groupId, userId: ownerId, role: 'owner', joinedAt: now }
      if (uid === friendId) return { groupId, userId: friendId, role: 'member', joinedAt: now }
      return null
    },
    findMembersByGroupId: async () => [
      { groupId, userId: ownerId, role: 'owner', joinedAt: now },
      { groupId, userId: friendId, role: 'member', joinedAt: now },
    ],
    updateMemberRole: async (_gid, uid, role) => {
      roleUpdates.push({ userId: uid, role })
      return {}
    },
    updateGroup: async () => group(),
    deleteMember: async (_gid, uid) => { removedTarget = uid; return {} },
  })

  const service = createService(repository)
  await assert.rejects(
    service.leaveGroup(ownerId, groupId),
    (error: unknown) => error instanceof AppError && error.code === 'GROUP_OWNER_TRANSFER_REQUIRED',
  )

  await service.updateMemberRole(ownerId, groupId, friendId, { role: 'owner' })
  assert.deepEqual(roleUpdates, [
    { userId: ownerId, role: 'manager' },
    { userId: friendId, role: 'owner' },
  ])

  await service.leaveGroup(friendId, groupId)
  assert.equal(removedTarget, friendId)
})

test('lists, accepts and declines direct group invitations for non-friends', async () => {
  const invitationId = new Types.ObjectId().toString()
  let createdMembershipFor = ''
  let acceptedFor = ''
  let declinedId = ''

  const repository = createRepository({
    findPendingInvitationsForInvitee: async () => [{
      _id: new Types.ObjectId(invitationId),
      groupId: new Types.ObjectId(groupId),
      inviteeId: new Types.ObjectId(strangerId),
      invitedById: new Types.ObjectId(ownerId),
      createdAt: now,
    }],
    findInvitationByIdForInvitee: async (id, uid) => (id === invitationId && uid === strangerId
      ? {
        _id: new Types.ObjectId(invitationId),
        groupId: new Types.ObjectId(groupId),
        inviteeId: new Types.ObjectId(strangerId),
        invitedById: new Types.ObjectId(ownerId),
        createdAt: now,
      }
      : null),
    findGroupsByIds: async () => [group()],
    findMembersByGroupIds: async () => [{ groupId: new Types.ObjectId(groupId), userId: new Types.ObjectId(ownerId) }],
    findMembersByGroupId: async () => [
      { groupId: new Types.ObjectId(groupId), userId: new Types.ObjectId(ownerId) },
      { groupId: new Types.ObjectId(groupId), userId: new Types.ObjectId(strangerId) },
    ],
    createMember: async (input) => { createdMembershipFor = input.userId; return input },
    acceptInvitation: async (_gid, inviteeId) => { acceptedFor = inviteeId; return {} },
    declineInvitation: async (id) => { declinedId = id; return {} },
  })

  const service = createService(repository)
  const list = await service.getMyInvitations(strangerId)
  assert.equal(list.length, 1)
  assert.equal(list[0]?.id, invitationId)
  assert.equal(list[0]?.group.id, groupId)
  assert.equal(list[0]?.invitedBy.id, ownerId)

  const joined = await service.acceptInvitationById(strangerId, invitationId)
  assert.equal(createdMembershipFor, strangerId)
  assert.equal(acceptedFor, strangerId)
  assert.equal(joined.id, groupId)

  await service.declineInvitationById(strangerId, invitationId)
  assert.equal(declinedId, invitationId)
})

test('regular members can see pending invitations but only managers/owners see join requests', async () => {
  const invitationId = new Types.ObjectId().toString()
  const requestId = new Types.ObjectId().toString()
  const repository = createRepository({
    findGroupById: async () => ({
      ...group(),
      requireJoinApproval: true,
      joinQuestions: ['Bạn thuộc lớp nào?'],
    }),
    findMembership: async (_gid, uid) => ({
      groupId,
      userId: uid,
      role: uid === ownerId ? 'owner' : 'member',
      joinedAt: now,
    }),
    findMembersByGroupId: async () => [
      { groupId, userId: ownerId, role: 'owner', joinedAt: now },
      { groupId, userId: friendId, role: 'member', joinedAt: now },
    ],
    findPendingInvitationsByGroupId: async () => [
      { _id: invitationId, groupId, inviteeId: strangerId, createdAt: now },
    ],
    findPendingJoinRequestsByGroupId: async () => [
      {
        _id: requestId,
        groupId,
        userId: strangerId,
        answers: [{ question: 'Bạn thuộc lớp nào?', answer: 'KTPM2022' }],
        createdAt: now,
      },
    ],
  })

  const service = createService(repository)
  const memberView = await service.getGroup(friendId, groupId)
  assert.equal(memberView.invitations.length, 1)
  assert.equal(memberView.invitations[0]?.user.id, strangerId)
  assert.equal(memberView.joinRequests.length, 0)

  const ownerView = await service.getGroup(ownerId, groupId)
  assert.equal(ownerView.invitations.length, 1)
  assert.equal(ownerView.joinRequests.length, 1)
  assert.equal(ownerView.joinRequests[0]?.answers[0]?.answer, 'KTPM2022')
})

test('joinByInvite requires answers and creates pending join request when requireJoinApproval is enabled', async () => {
  let createdRequest: { groupId: string; userId: string; answers: Array<{ question: string; answer: string }> } | null = null
  const repository = createRepository({
    findGroupById: async () => ({
      ...group(),
      requireJoinApproval: true,
      joinQuestions: ['Mã số sinh viên của bạn?'],
    }),
    findInviteLinkByTokenHash: async () => ({
      groupId,
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
    }),
    createJoinRequest: async (input) => {
      createdRequest = input
      return input
    },
  })

  const service = createService(repository)
  await assert.rejects(
    service.joinByInvite(strangerId, token, { answers: [] }),
    (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR',
  )

  const pendingResult = await service.joinByInvite(strangerId, token, {
    answers: [{ question: 'Mã số sinh viên của bạn?', answer: '22110001' }],
  })
  assert.equal(pendingResult.pendingApproval, true)
  assert.deepEqual(createdRequest, {
    groupId,
    userId: strangerId,
    answers: [{ question: 'Mã số sinh viên của bạn?', answer: '22110001' }],
  })
})
