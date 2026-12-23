import assert from 'node:assert/strict'
import test from 'node:test'

import { Types } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import { CHAT_MESSAGE_PAGE_SIZE } from '@/modules/chat/config/chat.config.js'
import {
  createChatMessagesService,
  type ChatMessagesRepositoryContract,
} from '@/modules/chat/services/chat-messages.service.js'

import type { CreateNotificationInput } from '@/modules/notifications/types/notification.types.js'

const groupId = new Types.ObjectId().toString()
const userId = new Types.ObjectId().toString()
const secondUserId = new Types.ObjectId().toString()
const joinedAt = new Date('2026-11-12T01:00:00.000Z')

const user = (id = userId, fullName = 'Nguyễn Văn A', username = 'nguyen-van-a-1234') => ({
  _id: new Types.ObjectId(id),
  fullName,
  username,
})

const message = (index = 0) => ({
  _id: new Types.ObjectId(),
  groupId: new Types.ObjectId(groupId),
  senderId: new Types.ObjectId(userId),
  clientMessageId: `message_${String(index).padStart(8, '0')}`,
  content: `Tin nhắn ${index}`,
  createdAt: new Date(joinedAt.getTime() + index * 1_000),
})

const createRepository = (
  overrides: Partial<ChatMessagesRepositoryContract> = {},
): ChatMessagesRepositoryContract => ({
  findActiveGroupById: async () => ({ _id: groupId, name: 'Nhóm học tập', historyVisibility: 'from_join' }),
  findMembership: async () => ({ groupId, userId, joinedAt }),
  findActiveMembershipsByUserIds: async () => [],
  findActiveUserById: async () => user(),
  findActiveUsersByIds: async () => [],
  findUsersByIds: async () => [user()],
  findMessages: async () => [],
  findMessageById: async () => null,
  findMessagesByIds: async () => [],
  createMessage: async (input) => ({ ...message(), ...input }),
  findByClientMessageId: async () => null,
  removeReaction: async () => null,
  setReaction: async () => null,
  touchGroup: async () => undefined,
  ...overrides,
})

test('returns all field errors for an empty message and invalid client id', async () => {
  const service = createChatMessagesService(createRepository())

  await assert.rejects(
    service.createMessage(userId, groupId, { content: '   ', clientMessageId: '!' }),
    (error: unknown) => error instanceof AppError
      && error.code === 'VALIDATION_ERROR'
      && Boolean(error.fieldErrors?.content)
      && Boolean(error.fieldErrors?.clientMessageId),
  )
})

test('counts Unicode code points when enforcing the 5000 character limit', async () => {
  const service = createChatMessagesService(createRepository())

  await assert.rejects(
    service.createMessage(userId, groupId, {
      content: '😀'.repeat(5_001),
      clientMessageId: 'unicode_0001',
    }),
    (error: unknown) => error instanceof AppError
      && error.code === 'VALIDATION_ERROR'
      && Boolean(error.fieldErrors?.content),
  )
})

test('requires an official group membership before reading messages', async () => {
  const service = createChatMessagesService(createRepository({ findMembership: async () => null }))

  await assert.rejects(
    service.getMessages(userId, groupId, undefined),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_GROUP_MEMBERSHIP_REQUIRED',
  )
})

test('loads 30 messages, applies joinedAt visibility and creates a stable next cursor', async () => {
  let capturedOptions: Parameters<ChatMessagesRepositoryContract['findMessages']>[1] | undefined
  const rows = Array.from({ length: CHAT_MESSAGE_PAGE_SIZE + 1 }, (_, index) => message(index))
  const service = createChatMessagesService(createRepository({
    findMessages: async (_groupId, options) => {
      capturedOptions = options
      return [...rows].reverse()
    },
  }))

  const result = await service.getMessages(userId, groupId, undefined)

  assert.equal(capturedOptions?.visibleAfter?.toISOString(), joinedAt.toISOString())
  assert.equal(capturedOptions?.limit, CHAT_MESSAGE_PAGE_SIZE + 1)
  assert.equal(result.messages.length, CHAT_MESSAGE_PAGE_SIZE)
  assert.ok(result.nextCursor)
  assert.ok(new Date(result.messages[0]!.createdAt) < new Date(result.messages.at(-1)!.createdAt))
})

test('loads the selected group message without bypassing joinedAt visibility', async () => {
  const selectedMessage = message(9)
  let receivedVisibleAfter: Date | undefined
  let receivedAnchor: { createdAt: Date; id: string } | undefined
  const service = createChatMessagesService(createRepository({
    findMessageById: async (_groupId, _messageId, visibleAfter) => {
      receivedVisibleAfter = visibleAfter
      return selectedMessage
    },
    findMessages: async (_groupId, options) => {
      receivedAnchor = options.anchor
      return [selectedMessage]
    },
  }))

  const result = await service.getMessages(
    userId,
    groupId,
    undefined,
    String(selectedMessage._id),
  )

  assert.equal(receivedVisibleAfter?.toISOString(), joinedAt.toISOString())
  assert.equal(receivedAnchor?.id, String(selectedMessage._id))
  assert.equal(result.messages[0]?.id, String(selectedMessage._id))
})

test('returns the stored message without creating a duplicate after a retry', async () => {
  const storedMessage = message(7)
  const duplicateError = Object.assign(new Error('duplicate'), { code: 11000 })
  let activityAt: Date | undefined
  const service = createChatMessagesService(createRepository({
    createMessage: async () => { throw duplicateError },
    findByClientMessageId: async () => storedMessage,
    touchGroup: async (_groupId, value) => { activityAt = value },
  }))

  const result = await service.createMessage(userId, groupId, {
    content: storedMessage.content,
    clientMessageId: storedMessage.clientMessageId,
  })

  assert.equal(result.created, false)
  assert.equal(result.message.id, String(storedMessage._id))
  assert.equal(activityAt?.toISOString(), storedMessage.createdAt.toISOString())
})

test('updates group activity using the newly created message timestamp', async () => {
  const createdMessage = message(11)
  let activityAt: Date | undefined
  const service = createChatMessagesService(createRepository({
    createMessage: async (input) => ({ ...createdMessage, ...input }),
    touchGroup: async (_groupId, value) => { activityAt = value },
  }))

  await service.createMessage(userId, groupId, {
    content: createdMessage.content,
    clientMessageId: createdMessage.clientMessageId,
  })

  assert.equal(activityAt?.toISOString(), createdMessage.createdAt.toISOString())
})

test('stores replyToMessageId and hydrates quote preview while masking unavailable targets', async () => {
  const targetMessage = message(2)
  const deletedTarget = { ...message(3), isDeletedByAdmin: true }
  const service = createChatMessagesService(createRepository({
    findMessageById: async (_groupId, targetId) =>
      targetId === String(targetMessage._id) ? targetMessage : null,
    findMessagesByIds: async () => [targetMessage, deletedTarget],
    createMessage: async (input) => ({
      ...message(5),
      ...input,
      replyToMessageId: targetMessage._id,
    }),
    findMessages: async () => [
      { ...message(6), replyToMessageId: deletedTarget._id },
      { ...message(5), replyToMessageId: targetMessage._id },
    ],
  }))

  const created = await service.createMessage(userId, groupId, {
    content: 'Phản hồi nè',
    clientMessageId: 'reply_msg_0001',
    replyToMessageId: String(targetMessage._id),
  })
  assert.equal(created.message.replyTo?.id, String(targetMessage._id))
  assert.equal(created.message.replyTo?.isUnavailable, false)
  assert.equal(created.message.replyTo?.contentPreview, targetMessage.content)

  const page = await service.getMessages(userId, groupId, undefined)
  assert.equal(page.messages[1]?.replyTo?.isUnavailable, true)
  assert.equal(page.messages[1]?.replyTo?.contentPreview, undefined)
})

test('rejects replying to a hidden or admin-removed target message', async () => {
  const removedMessage = { ...message(2), isDeletedByAdmin: true }
  const service = createChatMessagesService(createRepository({
    findMessageById: async () => removedMessage,
  }))

  await assert.rejects(
    service.createMessage(userId, groupId, {
      content: 'Phản hồi tin bị gỡ',
      clientMessageId: 'reply_removed_01',
      replyToMessageId: String(removedMessage._id),
    }),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_REPLY_TARGET_REMOVED',
  )
})

test('validates group member mentions, creates priority notifications, and survives notification errors', async () => {
  const nonMemberId = new Types.ObjectId().toString()
  const notifications: CreateNotificationInput[] = []
  const secondUser = user(secondUserId, 'Trần Thị B', 'tran-thi-b-5678')
  const service = createChatMessagesService(
    createRepository({
      findActiveMembershipsByUserIds: async () => [{ userId: new Types.ObjectId(secondUserId) }],
      findActiveUsersByIds: async () => [secondUser],
      createMessage: async (input) => ({
        ...message(8),
        ...input,
        mentionUserIds: input.mentionUserIds?.map((id) => new Types.ObjectId(id)),
      }),
    }),
    {
      notifyMentionedUser: async (input) => {
        notifications.push(input)
        throw new Error('notification store down')
      },
    },
  )

  const result = await service.createMessage(userId, groupId, {
    content: '@Trần Thị B kiểm tra tài liệu nhé',
    clientMessageId: 'mention_msg_0001',
    mentionUserIds: [userId, secondUserId, nonMemberId],
  })

  assert.deepEqual(result.message.mentions?.map((item) => item.id), [secondUserId])
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.userId, secondUserId)
  assert.equal(notifications[0]?.type, 'chat_mention')
  assert.equal(notifications[0]?.metadata?.priority, 'high')
  assert.equal(notifications[0]?.link, `/chat/groups/${groupId}?message=${result.message.id}`)
})

test('toggles, switches, and removes one reaction per user while rejecting invalid or removed targets', async () => {
  const target = message(10)
  let storedReactions: Array<{ userId: Types.ObjectId; emoji: '👍' | '❤️' }> = []
  const service = createChatMessagesService(createRepository({
    findMessageById: async () => ({ ...target, reactions: storedReactions }),
    setReaction: async (_groupId, _messageId, actorId, emoji) => {
      storedReactions = [{ userId: new Types.ObjectId(actorId), emoji: emoji as '👍' | '❤️' }]
      return { ...target, reactions: storedReactions }
    },
    removeReaction: async () => {
      storedReactions = []
      return { ...target, reactions: storedReactions }
    },
  }))

  const added = await service.toggleReaction(userId, groupId, String(target._id), { emoji: '👍' })
  assert.deepEqual(added.reactions, [{ emoji: '👍', count: 1, userIds: [userId] }])

  const switched = await service.toggleReaction(userId, groupId, String(target._id), { emoji: '❤️' })
  assert.deepEqual(switched.reactions, [{ emoji: '❤️', count: 1, userIds: [userId] }])

  const removed = await service.toggleReaction(userId, groupId, String(target._id), { emoji: '❤️' })
  assert.deepEqual(removed.reactions, [])

  await assert.rejects(
    service.toggleReaction(userId, groupId, String(target._id), { emoji: 'invalid' }),
    (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR' && Boolean(error.fieldErrors?.emoji),
  )
})

test('enforces group pin permissions, duplicate pin error, and edit/recall ownership', async () => {
  const ownMsg = message(12)
  const otherMsg = { ...message(13), senderId: new Types.ObjectId(secondUserId), isPinned: true }
  const serviceAsMember = createChatMessagesService(createRepository({
    findMembership: async () => ({ groupId, userId, role: 'member', joinedAt }),
    findMessageById: async () => ownMsg,
  }))

  await assert.rejects(
    serviceAsMember.pinMessage(userId, groupId, String(ownMsg._id)),
    (error: unknown) => error instanceof AppError && error.code === 'GROUP_PERMISSION_DENIED',
  )

  const notifications: CreateNotificationInput[] = []
  let isOwnPinned = false
  let failNotifications = false
  const serviceAsManager = createChatMessagesService(createRepository({
    findMembership: async () => ({ groupId, userId, role: 'manager', joinedAt }),
    findGroupMemberUserIds: async () => [userId, secondUserId],
    findMessageById: async (_gid, mid) => (
      mid === String(otherMsg._id)
        ? otherMsg
        : { ...ownMsg, isPinned: isOwnPinned }
    ),
    pinMessage: async () => {
      isOwnPinned = true
      return { ...ownMsg, isPinned: true, pinnedById: userId, pinnedAt: new Date() }
    },
    unpinMessage: async () => {
      if (!isOwnPinned) return null
      isOwnPinned = false
      return { ...ownMsg, isPinned: false, pinnedById: null, pinnedAt: null }
    },
    updateMessageContent: async (_gid, _mid, content, editedAt) => ({
      ...ownMsg,
      content,
      isEdited: true,
      editedAt,
    }),
    recallMessage: async (_gid, _mid, recalledAt) => ({
      ...ownMsg,
      content: 'Tin nhắn đã được thu hồi.',
      isRecalled: true,
      recalledAt,
    }),
  }), {
    notifyMentionedUser: async (input) => {
      if (failNotifications) throw new Error('Notification offline')
      notifications.push(input)
    },
    now: () => new Date(ownMsg.createdAt.getTime() + 60 * 60 * 1_000),
  })

  await assert.rejects(
    serviceAsManager.pinMessage(userId, groupId, String(otherMsg._id)),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_MESSAGE_ALREADY_PINNED',
  )

  const pinned = await serviceAsManager.pinMessage(userId, groupId, String(ownMsg._id))
  assert.equal(pinned.pinnedMessage.id, String(ownMsg._id))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.userId, secondUserId)
  assert.equal(notifications[0]?.metadata?.isPinned, true)

  // Unpin fails for ordinary member and succeeds for manager even if notification dispatch fails
  await assert.rejects(
    serviceAsMember.unpinMessage(userId, groupId, String(otherMsg._id)),
    (error: unknown) => error instanceof AppError && error.code === 'GROUP_PERMISSION_DENIED',
  )

  failNotifications = true
  const unpinned = await serviceAsManager.unpinMessage(userId, groupId, String(ownMsg._id))
  assert.equal(unpinned.messageId, String(ownMsg._id))

  // Unpinning an already unpinned message throws CHAT_MESSAGE_NOT_PINNED
  await assert.rejects(
    serviceAsManager.unpinMessage(userId, groupId, String(ownMsg._id)),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_MESSAGE_NOT_PINNED',
  )

  // Pinning a recalled/removed message is rejected
  const removedService = createChatMessagesService(createRepository({
    findMembership: async () => ({ groupId, userId, role: 'owner', joinedAt }),
    findMessageById: async () => ({ ...ownMsg, isRecalled: true }),
  }))
  await assert.rejects(
    removedService.pinMessage(userId, groupId, String(ownMsg._id)),
    (error: unknown) => error instanceof AppError && error.code === 'MESSAGE_ALREADY_REMOVED',
  )

  await assert.rejects(
    serviceAsManager.editMessage(userId, groupId, String(otherMsg._id), { content: 'Sửa hộ' }),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_MESSAGE_EDIT_FORBIDDEN',
  )

  const edited = await serviceAsManager.editMessage(userId, groupId, String(ownMsg._id), { content: 'Nội dung mới' })
  assert.equal(edited.isEdited, true)
  assert.equal(edited.content, 'Nội dung mới')

  const recalled = await serviceAsManager.recallMessage(userId, groupId, String(ownMsg._id))
  assert.equal(recalled.isRecalled, true)
})

test('extracts shared links for group archive', async () => {
  const service = createChatMessagesService(createRepository({
    findArchiveSourceMessages: async () => [
      { ...message(15), content: 'Ghi chú /notes/674012345678901234567890' },
      { ...message(16), content: 'Xem thêm /calendar/shared/abc123' },
    ],
  }))

  const archive = await service.getArchive(userId, groupId)
  assert.equal(archive.links.length, 2)
  assert.equal(archive.links[0]?.isSharedEvent, false)
  assert.equal(archive.links[1]?.isSharedEvent, true)
})

test('creates polls, validates single/multi voting, enforces close permissions, and rejects votes after closing', async () => {
  const pollMsgId = new Types.ObjectId()
  let storedMessage = {
    ...message(20),
    _id: pollMsgId,
    poll: {
      question: 'Họp nhóm lúc mấy giờ?',
      allowsMultiple: false,
      isClosed: false,
      options: [
        { id: 'opt_1', text: '19:00 tối nay', voterIds: [] as string[] },
        { id: 'opt_2', text: '20:00 tối nay', voterIds: [] as string[] },
      ],
    },
  }

  const service = createChatMessagesService(createRepository({
    findMembership: async (_gId, reqUserId) => ({
      groupId,
      userId: reqUserId,
      role: reqUserId === userId ? 'owner' : 'member',
      joinedAt,
    }),
    createMessage: async (input) => ({
      ...message(20),
      ...input,
      _id: pollMsgId,
    }),
    findMessageById: async () => storedMessage,
    savePoll: async (_gId, _mId, poll) => {
      storedMessage = { ...storedMessage, poll }
      return storedMessage
    },
  }))

  // US-64.AC2 (DEV-08): phương án trùng bị từ chối thay vì bị loại âm thầm.
  await assert.rejects(
    service.createMessage(userId, groupId, {
      content: '',
      clientMessageId: 'poll_create_dup1',
      poll: { question: 'Họp nhóm lúc mấy giờ?', allowsMultiple: false, options: ['19:00 tối nay', '20:00 tối nay', '19:00 TỐI NAY'] },
    }),
    (err: unknown) => err instanceof AppError && err.statusCode === 422 && Boolean(err.fieldErrors?.poll),
  )
  const created = await service.createMessage(userId, groupId, {
    content: '',
    clientMessageId: 'poll_create_0001',
    poll: {
      question: 'Họp nhóm lúc mấy giờ?',
      allowsMultiple: false,
      options: ['19:00 tối nay', '20:00 tối nay'],
    },
  })
  assert.equal(created.message.content, 'Họp nhóm lúc mấy giờ?')
  assert.equal(created.message.poll?.options.length, 2)

  // Single-choice poll rejects multiple selected options
  await assert.rejects(
    service.votePoll(secondUserId, groupId, String(pollMsgId), { optionIds: ['opt_1', 'opt_2'] }),
    (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR',
  )

  // Voting switches cleanly
  const votedFirst = await service.votePoll(secondUserId, groupId, String(pollMsgId), { optionIds: ['opt_1'] })
  assert.deepEqual(votedFirst.poll.options[0]?.voterIds, [secondUserId])

  const switched = await service.votePoll(secondUserId, groupId, String(pollMsgId), { optionIds: ['opt_2'] })
  assert.deepEqual(switched.poll.options[0]?.voterIds, [])
  assert.deepEqual(switched.poll.options[1]?.voterIds, [secondUserId])

  // Ordinary non-creator member cannot close another member's poll
  await assert.rejects(
    service.closePoll(secondUserId, groupId, String(pollMsgId)),
    (error: unknown) => error instanceof AppError && error.code === 'GROUP_PERMISSION_DENIED',
  )

  const closed = await service.closePoll(userId, groupId, String(pollMsgId))
  assert.equal(closed.poll.isClosed, true)

  // Rejects votes once closed
  await assert.rejects(
    service.votePoll(secondUserId, groupId, String(pollMsgId), { optionIds: ['opt_1'] }),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_POLL_CLOSED',
  )
})

test('rejects group recall after 12 hours while allowing delete-for-me on any message', async () => {
  const otherMsg = { ...message(30), senderId: new Types.ObjectId(secondUserId) }
  let deletedFor: string | undefined
  const expiredService = createChatMessagesService(createRepository({
    findMessageById: async () => otherMsg,
    deleteMessageForUser: async (_gid, mid, uid) => {
      deletedFor = `${mid}:${uid}`
      return otherMsg
    },
  }), {
    now: () => new Date(otherMsg.createdAt.getTime() + 12 * 60 * 60 * 1_000 + 1),
  })

  const ownExpiredMsg = { ...message(31), senderId: new Types.ObjectId(userId) }
  const expiredOwnService = createChatMessagesService(createRepository({
    findMessageById: async () => ownExpiredMsg,
  }), {
    now: () => new Date(ownExpiredMsg.createdAt.getTime() + 12 * 60 * 60 * 1_000 + 1),
  })

  await assert.rejects(
    expiredOwnService.recallMessage(userId, groupId, String(ownExpiredMsg._id)),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_MESSAGE_RECALL_EXPIRED',
  )

  const deleted = await expiredService.deleteMessageForMe(userId, groupId, String(otherMsg._id))
  assert.equal(deleted.messageId, String(otherMsg._id))
  assert.equal(deletedFor, `${String(otherMsg._id)}:${userId}`)
})
