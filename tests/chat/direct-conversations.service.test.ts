import assert from 'node:assert/strict'
import test from 'node:test'

import { Types } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  createDirectConversationsService,
  type DirectConversationsRepositoryContract,
  type DirectConversationsServiceDependencies,
} from '@/modules/chat/services/direct-conversations.service.js'

const currentUserId = new Types.ObjectId().toString()
const friendUserId = new Types.ObjectId().toString()
const conversationId = new Types.ObjectId().toString()
const createdAt = new Date('2026-11-18T01:00:00.000Z')

const conversation = () => ({
  _id: new Types.ObjectId(conversationId),
  userAId: new Types.ObjectId(currentUserId),
  userBId: new Types.ObjectId(friendUserId),
  status: 'accepted',
  createdAt,
  updatedAt: createdAt,
})

const user = (id = friendUserId) => ({
  _id: new Types.ObjectId(id),
  fullName: id === currentUserId ? 'Người dùng hiện tại' : 'Nguyễn Văn Bạn',
  username: id === currentUserId ? 'nguoi-dung-0001' : 'nguyen-van-ban-0002',
  lastActiveAt: createdAt,
})

const message = () => ({
  _id: new Types.ObjectId(),
  conversationId: new Types.ObjectId(conversationId),
  senderId: new Types.ObjectId(currentUserId),
  clientMessageId: 'direct_message_0001',
  content: 'Xin chào',
  createdAt,
})

const createRepository = (
  overrides: Partial<DirectConversationsRepositoryContract> = {},
): DirectConversationsRepositoryContract => ({
  findAcceptedConversationsForUser: async () => [conversation()],
  findAcceptedConversationById: async () => conversation(),
  findActiveUserById: async (userId) => user(userId),
  findActiveUsersByIds: async () => [user()],
  findUsersByIds: async () => [user(currentUserId)],
  findLatestMessagesByConversationIds: async () => [],
  touchConversation: async () => ({ modifiedCount: 1 }),
  findMessages: async () => [],
  findMessageById: async () => null,
  createMessage: async (input) => ({ ...message(), ...input }),
  findByClientMessageId: async () => null,
  ...overrides,
})

const createService = (
  overrides: Partial<DirectConversationsRepositoryContract> = {},
  deps: DirectConversationsServiceDependencies = {},
) =>
  createDirectConversationsService(createRepository(overrides), {
    getVisibilityByUserIds: async () => new Map(),
    ...deps,
  })

test('maps every accepted friendship to one direct conversation', async () => {
  const service = createService()

  const result = await service.getConversations(currentUserId)

  assert.equal(result.length, 1)
  assert.equal(result[0]?.id, conversationId)
  assert.equal(result[0]?.participant.id, friendUserId)
  assert.equal(result[0]?.participant.isOnline, false)
  assert.equal(result[0]?.participant.lastActiveAt, createdAt.toISOString())
})

test('includes the latest direct message in the conversation summary', async () => {
  const latestMessage = message()
  const service = createService({
    findLatestMessagesByConversationIds: async () => [latestMessage],
  })

  const result = await service.getConversations(currentUserId)

  assert.equal(result[0]?.lastMessage?.content, latestMessage.content)
  assert.equal(result[0]?.lastMessage?.isOwn, true)
  assert.equal(result[0]?.lastMessage?.createdAt, createdAt.toISOString())
})

test('requires the current user to be an accepted participant', async () => {
  const service = createService({
    findAcceptedConversationById: async () => null,
  })

  await assert.rejects(
    service.getMessages(currentUserId, conversationId, undefined),
    (error: unknown) => error instanceof AppError && error.code === 'DIRECT_CONVERSATION_NOT_FOUND',
  )
})

test('loads the page anchored at a selected direct message', async () => {
  const selectedMessage = message()
  let capturedAnchor: { createdAt: Date; id: string } | undefined
  const service = createService({
    findMessageById: async () => selectedMessage,
    findMessages: async (_conversationId, options) => {
      capturedAnchor = options.anchor
      return [selectedMessage]
    },
  })

  const result = await service.getMessages(
    currentUserId,
    conversationId,
    undefined,
    String(selectedMessage._id),
  )

  assert.equal(capturedAnchor?.id, String(selectedMessage._id))
  assert.equal(result.messages[0]?.id, String(selectedMessage._id))
})

test('creates a direct message and moves the conversation to the latest position', async () => {
  let touchedConversationId = ''
  const service = createService({
    touchConversation: async (id) => {
      touchedConversationId = id
      return { modifiedCount: 1 }
    },
  })

  const result = await service.createMessage(currentUserId, conversationId, {
    content: 'Xin chào',
    clientMessageId: 'direct_message_0001',
  })

  assert.equal(result.created, true)
  assert.equal(result.message.conversationId, conversationId)
  assert.equal(touchedConversationId, conversationId)
})

test('returns the existing direct message when a technical retry repeats its client id', async () => {
  const duplicateError = Object.assign(new Error('duplicate'), { code: 11000 })
  const storedMessage = message()
  const service = createService({
    createMessage: async () => { throw duplicateError },
    findByClientMessageId: async () => storedMessage,
  })

  const result = await service.createMessage(currentUserId, conversationId, {
    content: storedMessage.content,
    clientMessageId: storedMessage.clientMessageId,
  })

  assert.equal(result.created, false)
  assert.equal(result.message.id, String(storedMessage._id))
})

test('supports reply and one-reaction-per-user toggle in direct conversations while respecting privacy flags', async () => {
  const target = message()
  let reactions: Array<{ userId: Types.ObjectId; emoji: '👍' | '❤️' }> = []
  let recordedSide = ''
  const service = createService(
    {
      findAcceptedConversationsForUser: async () => [{
        ...conversation(),
        userBLastReadAt: createdAt,
      }],
      countUnreadMessages: async () => [{ conversationId, unreadCount: 3 }],
      findMessageById: async () => ({ ...target, reactions }),
      findMessagesByIds: async () => [target],
      createMessage: async (input) => ({ ...message(), ...input, replyToMessageId: target._id }),
      setReaction: async (_cid, _mid, actorId, emoji) => {
        reactions = [{ userId: new Types.ObjectId(actorId), emoji: emoji as '👍' | '❤️' }]
        return { ...target, reactions }
      },
      removeReaction: async () => {
        reactions = []
        return { ...target, reactions }
      },
      markConversationAsRead: async (_cid, side) => {
        recordedSide = side
        return { modifiedCount: 1 }
      },
    },
    {
      getVisibilityByUserIds: async () => new Map([[friendUserId, {
        showActivityStatus: false,
        showReadReceipts: false,
        soundEnabled: true,
        messageBannerEnabled: true,
        emailVisibility: 'friends',
        phoneVisibility: 'friends',
        genderVisibility: 'friends',
        dateOfBirthVisibility: 'friends',
      }]]),
    },
  )

  const summaries = await service.getConversations(currentUserId)
  assert.equal(summaries[0]?.unreadCount, 3)
  assert.equal(summaries[0]?.participant.lastActiveAt, undefined)
  assert.equal(summaries[0]?.participantLastReadAt, undefined)

  const replyResult = await service.createMessage(currentUserId, conversationId, {
    content: 'Trả lời 1-1',
    clientMessageId: 'direct_reply_0001',
    replyToMessageId: String(target._id),
  })
  assert.equal(replyResult.message.replyTo?.id, String(target._id))

  const reacted = await service.toggleReaction(currentUserId, conversationId, String(target._id), { emoji: '👍' })
  assert.deepEqual(reacted.reactions, [{ emoji: '👍', count: 1, userIds: [currentUserId] }])

  const readResult = await service.markAsRead(currentUserId, conversationId)
  assert.equal(recordedSide, 'A')
  assert.ok(readResult.readAt)
})

test('rejects direct recall after 12 hours while allowing delete-for-me on any message', async () => {
  const ownMsg = { ...message(), senderId: new Types.ObjectId(currentUserId) }
  const friendMsg = { ...message(), _id: new Types.ObjectId(), senderId: new Types.ObjectId(friendUserId) }
  let deletedPair = ''

  const expiredOwnService = createService({
    findMessageById: async () => ownMsg,
  })
  await assert.rejects(
    expiredOwnService.recallMessage(currentUserId, conversationId, String(ownMsg._id)),
    (error: unknown) => error instanceof AppError && error.code === 'CHAT_MESSAGE_RECALL_EXPIRED',
  )

  const deleteService = createService({
    findMessageById: async () => friendMsg,
    deleteMessageForUser: async (_cid, mid, uid) => {
      deletedPair = `${mid}:${uid}`
      return friendMsg
    },
  })
  const deleted = await deleteService.deleteMessageForMe(currentUserId, conversationId, String(friendMsg._id))
  assert.equal(deleted.messageId, String(friendMsg._id))
  assert.equal(deletedPair, `${String(friendMsg._id)}:${currentUserId}`)
})

test('opens self conversation for personal notes and keeps unreadCount at 0', async () => {
  const selfConversationId = new Types.ObjectId().toString()
  const selfFriendship = {
    _id: new Types.ObjectId(selfConversationId),
    userAId: new Types.ObjectId(currentUserId),
    userBId: new Types.ObjectId(currentUserId),
    acceptedAt: createdAt,
    createdAt,
    updatedAt: createdAt,
  }
  const service = createService({
    findOrCreateSelfConversation: async () => selfFriendship,
  })
  const opened = await service.openSelfConversation(currentUserId)
  assert.equal(opened.id, selfConversationId)
  assert.equal(opened.participant.id, currentUserId)
  assert.equal(opened.unreadCount, 0)
  assert.equal(opened.participantLastReadAt, undefined)
})
