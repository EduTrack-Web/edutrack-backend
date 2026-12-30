import { randomUUID } from 'node:crypto'

import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  CHAT_MESSAGE_PAGE_SIZE,
  CHAT_MESSAGE_RECALL_WINDOW_MS,
  type ChatMessageReactionEmoji,
} from '@/modules/chat/config/chat.config.js'
import { directConversationsRepository } from '@/modules/chat/repositories/direct-conversations.repository.js'
import { chatAttachmentStorageService } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { chatAttachmentsService, loadAttachmentsFor } from '@/modules/chat/services/chat-attachments.service.js'
import { chatPreferencesService } from '@/modules/chat/services/chat-preferences.service.js'
import {
  buildArchiveResponse,
  createCursor,
  fallbackChatUserSummary,
  findUserReaction,
  formatMessageSidebarPreview,
  isDuplicateKeyError,
  parseAnchor,
  parseCursor,
  toChatUserSummary,
  toPinnedMessageItem,
  attachmentPreview,
  toReactionSummaries,
  type MessageCursor,
  type PersistedMessageReaction,
} from '@/modules/chat/services/chat-message-helpers.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import type {
  ChatArchiveResponse,
  ChatConversationClearedEvent,
  ChatConversationLastMessage,
  ChatGroupInvitationCard,
  ChatMessageAttachment,
  ChatMessageReplyPreview,
  ChatPinnedMessageItem,
  ChatPreferences,
  ChatUserSummary,
  DirectChatMessageItem,
  DirectChatMessagePage,
  DirectConversationSummary,
  DirectMessageReactionUpdatedEvent,
} from '@/modules/chat/types/chat.types.js'
import {
  validateCreateChatMessage,
  validateToggleChatMessageReaction,
  validateUpdateChatMessage,
  type CreateChatMessageInput,
} from '@/modules/chat/validations/chat-messages.validation.js'

interface PersistedFriendship {
  _id: unknown
  userAId: unknown
  userBId: unknown
  requestedById?: unknown
  status?: 'stranger' | 'pending' | 'accepted'
  acceptedAt?: Date | null
  userALastReadAt?: Date | null
  userBLastReadAt?: Date | null
  userAClearedAt?: Date | null
  userBClearedAt?: Date | null
  createdAt?: Date
  updatedAt?: Date
}

interface PersistedMessage {
  _id: unknown
  conversationId: unknown
  senderId: unknown
  clientMessageId: string
  content: string
  attachmentId?: unknown
  replyToMessageId?: unknown
  groupInvitation?: { invitationId: unknown; groupId: unknown; groupName: string } | null
  reactions?: PersistedMessageReaction[]
  isPinned?: boolean
  pinnedById?: unknown
  pinnedAt?: Date | null
  isEdited?: boolean
  editedAt?: Date | null
  isRecalled?: boolean
  recalledAt?: Date | null
  deletedForUserIds?: unknown[]
  isDeletedByAdmin?: boolean
  createdAt?: Date
}

interface PersistedUser {
  _id: unknown
  fullName: string
  username: string
  avatarUrl?: string | null
  lastActiveAt?: Date
  lastLoginAt?: Date
}

export interface DirectConversationsRepositoryContract {
  findAcceptedConversationsForUser: (userId: string) => PromiseLike<unknown[]>
  findAcceptedConversationById: (conversationId: string, userId: string) => PromiseLike<unknown | null>
  findOrCreateSelfConversation?: (userId: string) => PromiseLike<unknown>
  openStrangerConversation?: (inviterId: string, inviteeId: string, openedAt: Date) => PromiseLike<unknown | null>
  findGroupInvitationCards?: (invitationIds: readonly string[]) => PromiseLike<Array<{
    id: string
    status: 'pending' | 'accepted'
    groupName: string
    groupAvatarUrl?: string | null
  }>>
  findMessagesByInvitationId?: (invitationId: string) => PromiseLike<unknown[]>
  findActiveUserById: (userId: string) => PromiseLike<unknown | null>
  findActiveUsersByIds: (userIds: readonly string[]) => PromiseLike<unknown[]>
  findUsersByIds: (userIds: readonly string[]) => PromiseLike<unknown[]>
  findLatestMessagesByConversationIds: (conversationIds: readonly string[], viewerUserId?: string) => PromiseLike<unknown[]>
  countUnreadMessages?: (
    access: Array<{ conversationId: string; userId: string; after: Date }>,
  ) => PromiseLike<Array<{ conversationId: string; unreadCount: number }>>
  touchConversation: (conversationId: string, updatedAt: Date) => PromiseLike<unknown>
  markConversationAsRead?: (conversationId: string, side: 'A' | 'B', readAt: Date) => PromiseLike<unknown>
  findMessages: (
    conversationId: string,
    options: { viewerUserId?: string; cursor?: MessageCursor; anchor?: MessageCursor; limit: number },
  ) => PromiseLike<unknown[]>
  findMessageById: (conversationId: string, messageId: string) => PromiseLike<unknown | null>
  findMessagesByIds?: (conversationId: string, messageIds: readonly string[]) => PromiseLike<unknown[]>
  createMessage: (input: {
    conversationId: string
    senderId: string
    clientMessageId: string
    content: string
    attachmentId?: string
    replyToMessageId?: string
    groupInvitation?: { invitationId: string; groupId: string; groupName: string }
  }) => PromiseLike<unknown>
  findByClientMessageId: (
    conversationId: string,
    senderId: string,
    clientMessageId: string,
  ) => PromiseLike<unknown | null>
  updateMessageContent?: (
    conversationId: string,
    messageId: string,
    content: string,
    editedAt: Date,
  ) => PromiseLike<unknown | null>
  recallMessage?: (conversationId: string, messageId: string, recalledAt: Date) => PromiseLike<unknown | null>
  deleteMessageForUser?: (conversationId: string, messageId: string, userId: string) => PromiseLike<unknown | null>
  clearHistoryForUser?: (
    conversationId: string,
    side: 'A' | 'B',
    userId: string,
    clearedAt: Date,
  ) => PromiseLike<unknown>
  findPinnedMessages?: (conversationId: string, viewerUserId?: string) => PromiseLike<unknown[]>
  pinMessage?: (
    conversationId: string,
    messageId: string,
    userId: string,
    pinnedAt: Date,
  ) => PromiseLike<unknown | null>
  unpinMessage?: (conversationId: string, messageId: string) => PromiseLike<unknown | null>
  findArchiveSourceMessages?: (conversationId: string, viewerUserId?: string) => PromiseLike<unknown[]>
  findArchiveAttachmentMessages?: (conversationId: string, viewerUserId?: string) => PromiseLike<unknown[]>
  removeReaction?: (conversationId: string, messageId: string, userId: string) => PromiseLike<unknown | null>
  setReaction?: (
    conversationId: string,
    messageId: string,
    userId: string,
    emoji: ChatMessageReactionEmoji,
  ) => PromiseLike<unknown | null>
}

export interface DirectConversationsServiceDependencies {
  getVisibilityByUserIds?: (userIds: readonly string[]) => Promise<Map<string, ChatPreferences>>
  now?: () => Date
}

const requireConversationId = (conversationId: string): void => {
  if (!isValidObjectId(conversationId)) {
    throw new AppError(404, 'DIRECT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện.')
  }
}

const requireMessageObjectId = (messageId: string): void => {
  if (!isValidObjectId(messageId)) {
    throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
  }
}

const otherUserId = (friendship: PersistedFriendship, userId: string): string =>
  String(friendship.userAId) === userId ? String(friendship.userBId) : String(friendship.userAId)

const isStrangerConversation = (friendship: PersistedFriendship): boolean =>
  friendship.status === 'stranger' || friendship.status === 'pending'

const requireFriendship = (friendship: PersistedFriendship): void => {
  if (isStrangerConversation(friendship)) {
    throw new AppError(403, 'FRIENDSHIP_REQUIRED', 'Hai bạn cần kết bạn trước khi nhắn tin cho nhau.')
  }
}

const strangerDetails = (friendship: PersistedFriendship, viewerUserId: string) => {
  if (!isStrangerConversation(friendship)) return {}
  return {
    isStranger: true,
    ...(friendship.status === 'pending' ? {
      friendRequest: {
        id: String(friendship._id),
        direction: String(friendship.requestedById) === viewerUserId ? 'outgoing' as const : 'incoming' as const,
      },
    } : {}),
  }
}

const userSideInConversation = (friendship: PersistedFriendship, userId: string): 'A' | 'B' =>
  String(friendship.userAId) === userId ? 'A' : 'B'

const readDatesForUser = (
  friendship: PersistedFriendship,
  userId: string,
): { ownReadAt: Date | null; participantReadAt: Date | null } => {
  const isUserA = String(friendship.userAId) === userId
  return {
    ownReadAt: (isUserA ? friendship.userALastReadAt : friendship.userBLastReadAt) ?? null,
    participantReadAt: (isUserA ? friendship.userBLastReadAt : friendship.userALastReadAt) ?? null,
  }
}

const isHiddenForUser = (friendship: PersistedFriendship, userId: string): boolean =>
  Boolean(userSideInConversation(friendship, userId) === 'A' ? friendship.userAClearedAt : friendship.userBClearedAt)

const deletedParticipant = (userId: string) => ({ ...fallbackChatUserSummary(userId), isDeleted: true })

const toConversationSummary = (
  friendship: PersistedFriendship,
  participant: ChatUserSummary,
  rawParticipant: unknown,
  options: {
    lastMessage?: ChatConversationLastMessage
    unreadCount?: number
    participantLastReadAt?: Date | null
    viewerUserId?: string
    showActivityStatus?: boolean
    showReadReceipts?: boolean
    isHidden?: boolean
  } = {},
): DirectConversationSummary => {
  const rawUser = rawParticipant as PersistedUser
  const isStranger = isStrangerConversation(friendship)
  const showActivity = !isStranger && (options.showActivityStatus ?? true)
  const showRead = !isStranger && (options.showReadReceipts ?? true)
  const rawLastActive = rawUser.lastActiveAt ?? rawUser.lastLoginAt
  return {
    id: String(friendship._id),
    participant: {
      ...participant,
      isOnline: false,
      ...(showActivity && rawLastActive ? { lastActiveAt: rawLastActive.toISOString() } : {}),
    },
    ...(options.viewerUserId ? strangerDetails(friendship, options.viewerUserId) : {}),
    ...(options.isHidden ? { isHidden: true } : {}),
    unreadCount: options.unreadCount ?? 0,
    ...(showRead && options.participantLastReadAt
      ? { participantLastReadAt: options.participantLastReadAt.toISOString() }
      : {}),
    ...(options.lastMessage ? { lastMessage: options.lastMessage } : {}),
    createdAt: friendship.createdAt?.toISOString() ?? new Date(0).toISOString(),
    updatedAt: friendship.updatedAt?.toISOString()
      ?? friendship.createdAt?.toISOString()
      ?? new Date(0).toISOString(),
  }
}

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
    content: formatMessageSidebarPreview(message.content),
    ...attachmentPreview(message, attachments),
    ...(message.groupInvitation && !message.isRecalled ? { invitedGroupName: message.groupInvitation.groupName } : {}),
    sender: sender ?? fallbackChatUserSummary(senderId),
    isOwn: senderId === currentUserId,
    createdAt: message.createdAt.toISOString(),
  }
}

const isDeletedForViewer = (message: PersistedMessage, viewerUserId?: string): boolean =>
  Boolean(viewerUserId && (message.deletedForUserIds ?? []).some((id) => String(id) === viewerUserId))

const toMessageItem = (
  rawMessage: unknown,
  usersById: ReadonlyMap<string, ChatUserSummary>,
  repliesById: ReadonlyMap<string, PersistedMessage>,
  viewerUserId?: string,
  attachmentsById: ReadonlyMap<string, ChatMessageAttachment> = new Map(),
  invitationCards: ReadonlyMap<string, ChatGroupInvitationCard> = new Map(),
): DirectChatMessageItem => {
  const message = rawMessage as PersistedMessage
  const senderId = String(message.senderId)
  const sender = usersById.get(senderId) ?? fallbackChatUserSummary(senderId)
  if (!message.createdAt) {
    throw new AppError(500, 'CHAT_MESSAGE_DATA_INVALID', 'Không thể đọc dữ liệu tin nhắn.')
  }
  const attachmentId = message.attachmentId ? String(message.attachmentId) : ''
  const attachment = attachmentId ? attachmentsById.get(attachmentId) : undefined

  const isRemoved = Boolean(message.isDeletedByAdmin || message.isRecalled)

  let replyTo: ChatMessageReplyPreview | undefined
  if (!isRemoved && message.replyToMessageId) {
    const replyId = String(message.replyToMessageId)
    const replyTarget = repliesById.get(replyId)
    if (!replyTarget || replyTarget.isDeletedByAdmin || replyTarget.isRecalled || isDeletedForViewer(replyTarget, viewerUserId)) {
      replyTo = { id: replyId, isUnavailable: true }
    } else {
      const replySenderId = String(replyTarget.senderId)
      replyTo = {
        id: replyId,
        sender: usersById.get(replySenderId) ?? fallbackChatUserSummary(replySenderId),
        contentPreview: formatMessageSidebarPreview(replyTarget.content),
        ...attachmentPreview(replyTarget, attachmentsById),
        isUnavailable: false,
      }
    }
  }

  const groupInvitation = !isRemoved && message.groupInvitation
    ? invitationCards.get(String(message.groupInvitation.invitationId))
    : undefined
  const reactions = isRemoved ? [] : toReactionSummaries(message.reactions)
  const pinnedBy = !isRemoved && message.isPinned && message.pinnedById
    ? (usersById.get(String(message.pinnedById)) ?? fallbackChatUserSummary(String(message.pinnedById)))
    : undefined

  return {
    id: String(message._id),
    conversationId: String(message.conversationId),
    clientMessageId: message.clientMessageId,
    content: message.content,
    ...(attachment ? { attachment } : {}),
    ...(message.isDeletedByAdmin ? { isDeletedByAdmin: true } : {}),
    ...(message.isRecalled ? { isRecalled: true } : {}),
    ...(message.recalledAt ? { recalledAt: message.recalledAt.toISOString() } : {}),
    ...(message.isEdited ? { isEdited: true } : {}),
    ...(message.editedAt ? { editedAt: message.editedAt.toISOString() } : {}),
    ...(message.isPinned && !isRemoved ? { isPinned: true } : {}),
    ...(message.pinnedAt && !isRemoved ? { pinnedAt: message.pinnedAt.toISOString() } : {}),
    ...(pinnedBy ? { pinnedBy } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(groupInvitation ? { groupInvitation } : {}),
    ...(reactions.length > 0 ? { reactions } : {}),
    sender,
    createdAt: message.createdAt.toISOString(),
  }
}

export const createDirectConversationsService = (
  repository: DirectConversationsRepositoryContract,
  dependencies: DirectConversationsServiceDependencies = {},
) => {
  const getVisibilityByUserIds = dependencies.getVisibilityByUserIds ?? chatPreferencesService.getVisibilityByUserIds
  const now = dependencies.now ?? (() => new Date())

  const requireConversation = async (conversationId: string, userId: string): Promise<PersistedFriendship> => {
    requireConversationId(conversationId)
    const conversation = await repository.findAcceptedConversationById(conversationId, userId)
    if (!conversation) {
      throw new AppError(404, 'DIRECT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện.')
    }
    return conversation as PersistedFriendship
  }

  const resolveUsersByIds = async (
    userIds: Iterable<string>,
    preloadedUsers?: ReadonlyMap<string, ChatUserSummary>,
  ): Promise<Map<string, ChatUserSummary>> => {
    const missingUserIds = [...new Set(userIds)].filter((id) => Boolean(id) && !preloadedUsers?.has(id))
    const users = missingUserIds.length > 0 ? await repository.findUsersByIds(missingUserIds) : []
    const usersById = new Map<string, ChatUserSummary>(preloadedUsers)
    for (const user of users) {
      const summary = toChatUserSummary(user)
      usersById.set(summary.id, summary)
    }
    return usersById
  }

  const loadInvitationCards = async (
    messages: readonly PersistedMessage[],
  ): Promise<Map<string, ChatGroupInvitationCard>> => {
    const references = messages.flatMap((message) => (message.groupInvitation ? [message.groupInvitation] : []))
    if (references.length === 0) return new Map()
    const rows = await repository.findGroupInvitationCards?.(
      [...new Set(references.map((item) => String(item.invitationId)))],
    ) ?? []
    const rowsById = new Map(rows.map((row) => [row.id, row]))
    return new Map(references.map((reference) => {
      const id = String(reference.invitationId)
      const row = rowsById.get(id)
      return [id, {
        id,
        groupId: String(reference.groupId),
        groupName: row?.groupName ?? reference.groupName,
        ...(row?.groupAvatarUrl ? { groupAvatarUrl: row.groupAvatarUrl } : {}),
        status: row?.status ?? 'unavailable',
      }]
    }))
  }

  const mapMessages = async (
    rawMessages: unknown[],
    conversationId: string,
    preloadedUsers?: ReadonlyMap<string, ChatUserSummary>,
    viewerUserId?: string,
  ): Promise<DirectChatMessageItem[]> => {
    const messages = rawMessages as PersistedMessage[]
    const replyIds = [...new Set(
      messages
        .map((message) => (message.replyToMessageId ? String(message.replyToMessageId) : ''))
        .filter(Boolean),
    )]
    const rawReplies = replyIds.length > 0 && repository.findMessagesByIds
      ? await repository.findMessagesByIds(conversationId, replyIds)
      : []
    const repliesById = new Map(
      (rawReplies as PersistedMessage[]).map((reply) => [String(reply._id), reply] as const),
    )

    const userIds = new Set<string>()
    for (const message of messages) {
      userIds.add(String(message.senderId))
      if (message.pinnedById) userIds.add(String(message.pinnedById))
      if (message.replyToMessageId) {
        const replyTarget = repliesById.get(String(message.replyToMessageId))
        if (replyTarget && !replyTarget.isDeletedByAdmin && !replyTarget.isRecalled && !isDeletedForViewer(replyTarget, viewerUserId)) {
          userIds.add(String(replyTarget.senderId))
        }
      }
    }

    const attachmentIds = [...messages, ...repliesById.values()]
      .map((message) => (message as PersistedMessage).attachmentId)
      .filter((id): id is NonNullable<typeof id> => Boolean(id))
      .map((id) => String(id))
    const [usersById, attachmentsById, invitationCards] = await Promise.all([
      resolveUsersByIds(userIds, preloadedUsers),
      attachmentIds.length > 0
        ? chatAttachmentsService.loadAttachmentMap(attachmentIds)
        : Promise.resolve(new Map<string, ChatMessageAttachment>()),
      loadInvitationCards(messages),
    ])
    return messages.map((message) => toMessageItem(
      message, usersById, repliesById, viewerUserId, attachmentsById, invitationCards,
    ))
  }

  const findDeletedUserIds = async (userIds: readonly string[]): Promise<Set<string>> => {
    if (userIds.length === 0) return new Set()
    const existing = new Set((await repository.findUsersByIds(userIds)).map((user) => String((user as PersistedUser)._id)))
    return new Set(userIds.filter((id) => !existing.has(id)))
  }

  return {
    async getConversations(userId: string): Promise<DirectConversationSummary[]> {
      const friendships = await repository.findAcceptedConversationsForUser(userId)
      const typedFriendships = friendships as PersistedFriendship[]
      const participantIds = typedFriendships.map((item) => otherUserId(item, userId))
      const conversationIds = typedFriendships.map((item) => String(item._id))

      const unreadAccess = typedFriendships.map((friendship) => {
        const { ownReadAt } = readDatesForUser(friendship, userId)
        const strangerSince = isStrangerConversation(friendship) && friendship.createdAt
          ? new Date(friendship.createdAt.getTime() - 1)
          : undefined
        const after = ownReadAt ?? friendship.acceptedAt ?? strangerSince ?? friendship.updatedAt ?? friendship.createdAt ?? new Date(0)
        return { conversationId: String(friendship._id), userId, after }
      })

      const [users, latestMessagesRaw, unreadRows, visibilityByUserId] = await Promise.all([
        repository.findActiveUsersByIds(participantIds),
        repository.findLatestMessagesByConversationIds(conversationIds, userId),
        repository.countUnreadMessages ? repository.countUnreadMessages(unreadAccess) : Promise.resolve([]),
        getVisibilityByUserIds([userId, ...participantIds]),
      ])
      const viewerVisibility = visibilityByUserId.get(userId)
      const viewerShowActivity = viewerVisibility?.showActivityStatus ?? true
      const viewerShowRead = viewerVisibility?.showReadReceipts ?? true

      const latestMessages = latestMessagesRaw as PersistedMessage[]
      const senderIds = [...new Set(latestMessages.map((message) => String(message.senderId)))]
      const senders = senderIds.length > 0 ? await repository.findUsersByIds(senderIds) : []
      const usersById = new Map(users.map((user) => {
        const summary = toChatUserSummary(user)
        return [summary.id, summary] as const
      }))
      const sendersById = new Map(senders.map((user) => {
        const summary = toChatUserSummary(user)
        return [summary.id, summary] as const
      }))
      const latestAttachments = await loadAttachmentsFor(latestMessages)
      const latestMessageByConversationId = new Map(latestMessages.map((message) => [
        String(message.conversationId),
        toLastMessageSummary(message, sendersById.get(String(message.senderId)), userId, latestAttachments),
      ] as const))
      const unreadByConversationId = new Map(
        unreadRows.map((row) => [row.conversationId, row.unreadCount] as const),
      )
      const rawUsersById = new Map(users.map((user) => [String((user as PersistedUser)._id), user] as const))
      const deletedIds = await findDeletedUserIds(participantIds.filter((id) => !usersById.has(id)))

      return typedFriendships.flatMap((friendship) => {
        const participantId = otherUserId(friendship, userId)
        const lastMessage = latestMessageByConversationId.get(String(friendship._id))
        const isDeleted = deletedIds.has(participantId) && Boolean(lastMessage)
        const participant = isDeleted ? deletedParticipant(participantId) : usersById.get(participantId)
        const rawParticipant = isDeleted ? {} : participant ? rawUsersById.get(participant.id) : undefined
        if (!participant || !rawParticipant) return []
        const isSelf = participantId === userId
        const { participantReadAt } = readDatesForUser(friendship, userId)
        const visibility = visibilityByUserId.get(participantId)
        return [toConversationSummary(friendship, participant, rawParticipant, {
          lastMessage,
          isHidden: !lastMessage && isHiddenForUser(friendship, userId),
          viewerUserId: userId,
          unreadCount: isSelf ? 0 : (unreadByConversationId.get(String(friendship._id)) ?? 0),
          participantLastReadAt: isSelf ? null : participantReadAt,
          showActivityStatus: isSelf ? true : (viewerShowActivity && (visibility?.showActivityStatus ?? true)),
          showReadReceipts: isSelf ? false : (viewerShowRead && (visibility?.showReadReceipts ?? true)),
        })]
      })
    },

    async openSelfConversation(userId: string): Promise<DirectConversationSummary> {
      const user = await repository.findActiveUserById(userId)
      if (!user) {
        throw new AppError(403, 'ACTIVE_ACCOUNT_REQUIRED', 'Tài khoản không thể sử dụng chức năng này.')
      }
      if (!repository.findOrCreateSelfConversation) {
        throw new AppError(501, 'NOT_IMPLEMENTED', 'Chức năng chưa sẵn sàng.')
      }
      const friendshipRaw = await repository.findOrCreateSelfConversation(userId)
      const friendship = friendshipRaw as PersistedFriendship
      const latestMessages = await repository.findLatestMessagesByConversationIds([String(friendship._id)], userId)
      const latest = (latestMessages as PersistedMessage[])[0]
      const selfSummary = toChatUserSummary(user)
      return toConversationSummary(friendship, selfSummary, user, {
        lastMessage: latest
          ? toLastMessageSummary(latest, selfSummary, userId, await loadAttachmentsFor([latest]))
          : undefined,
        unreadCount: 0,
        showActivityStatus: true,
        showReadReceipts: false,
      })
    },

    async getConversation(userId: string, conversationId: string): Promise<DirectConversationSummary> {
      const friendship = await requireConversation(conversationId, userId)
      const participantId = otherUserId(friendship, userId)
      const [participant, visibilityByUserId] = await Promise.all([
        repository.findActiveUserById(participantId),
        getVisibilityByUserIds([userId, participantId]),
      ])
      if (!participant) {
        if ((await findDeletedUserIds([participantId])).has(participantId)) {
          return toConversationSummary(friendship, deletedParticipant(participantId), {}, { showReadReceipts: false, showActivityStatus: false })
        }
        throw new AppError(404, 'DIRECT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện.')
      }
      const isSelf = participantId === userId
      const { participantReadAt } = readDatesForUser(friendship, userId)
      const viewerVisibility = visibilityByUserId.get(userId)
      const viewerShowActivity = viewerVisibility?.showActivityStatus ?? true
      const viewerShowRead = viewerVisibility?.showReadReceipts ?? true
      const visibility = visibilityByUserId.get(participantId)
      return toConversationSummary(friendship, toChatUserSummary(participant), participant, {
        viewerUserId: userId,
        participantLastReadAt: isSelf ? null : participantReadAt,
        showActivityStatus: isSelf ? true : (viewerShowActivity && (visibility?.showActivityStatus ?? true)),
        showReadReceipts: isSelf ? false : (viewerShowRead && (visibility?.showReadReceipts ?? true)),
      })
    },

    async assertParticipant(userId: string, conversationId: string): Promise<void> {
      await requireConversation(conversationId, userId)
    },

    async getMessages(
      userId: string,
      conversationId: string,
      rawCursor: unknown,
      rawAnchor?: unknown,
    ): Promise<DirectChatMessagePage> {
      await requireConversation(conversationId, userId)
      const cursor = parseCursor(rawCursor)
      const anchorId = parseAnchor(rawAnchor)
      if (cursor && anchorId) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Chỉ được dùng một mốc phân trang tin nhắn.')
      }
      let anchor: MessageCursor | undefined
      if (anchorId) {
        const rawMessage = await repository.findMessageById(conversationId, anchorId)
        const message = rawMessage as PersistedMessage | null
        if (!message?.createdAt || isDeletedForViewer(message, userId)) {
          throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
        }
        anchor = { createdAt: message.createdAt, id: String(message._id) }
      }
      const rawMessages = await repository.findMessages(conversationId, {
        viewerUserId: userId,
        ...(cursor ? { cursor } : {}),
        ...(anchor ? { anchor } : {}),
        limit: CHAT_MESSAGE_PAGE_SIZE + 1,
      })
      const hasMore = rawMessages.length > CHAT_MESSAGE_PAGE_SIZE
      const page = rawMessages.slice(0, CHAT_MESSAGE_PAGE_SIZE) as PersistedMessage[]
      const nextCursor = hasMore && page.length > 0 ? createCursor(page[page.length - 1]!) : null
      return { messages: await mapMessages([...page].reverse(), conversationId, undefined, userId), nextCursor }
    },

    async createMessage(
      userId: string,
      conversationId: string,
      rawInput: unknown,
      file?: Express.Multer.File,
    ): Promise<{ message: DirectChatMessageItem; created: boolean; participantId: string }> {
      const input: CreateChatMessageInput = validateCreateChatMessage(rawInput, {
        hasAttachment: Boolean(file),
      })
      const validatedFileMeta = file ? chatAttachmentStorageService.validateFile(file) : null
      const friendship = await requireConversation(conversationId, userId)
      requireFriendship(friendship)
      const sender = await repository.findActiveUserById(userId)
      if (!sender) {
        throw new AppError(403, 'ACTIVE_ACCOUNT_REQUIRED', 'Tài khoản không thể sử dụng chức năng này.')
      }
      const recipientId = otherUserId(friendship, userId)
      if (recipientId !== userId && !(await repository.findActiveUserById(recipientId)) && (await findDeletedUserIds([recipientId])).has(recipientId)) {
        throw new AppError(403, 'RECIPIENT_DELETED', 'Tài khoản này đã bị xóa, không thể gửi tin nhắn.')
      }

      const existing = await repository.findByClientMessageId(conversationId, userId, input.clientMessageId)
      if (existing) {
        const senderSummary = toChatUserSummary(sender)
        const [existingItem] = await mapMessages(
          [existing],
          conversationId,
          new Map([[senderSummary.id, senderSummary]]),
        )
        return {
          message: existingItem!,
          created: false,
          participantId: otherUserId(friendship, userId),
        }
      }

      const uploadedAttachment = file && validatedFileMeta
        ? await chatAttachmentsService.uploadAndPersistAttachment({
          ownerId: userId,
          conversationType: 'direct',
          conversationId,
          file,
          meta: validatedFileMeta,
        })
        : null

      if (input.replyToMessageId) {
        const replyTargetRaw = await repository.findMessageById(conversationId, input.replyToMessageId)
        const replyTarget = replyTargetRaw as PersistedMessage | null
        if (!replyTarget || isDeletedForViewer(replyTarget, userId)) {
          throw new AppError(404, 'CHAT_REPLY_TARGET_NOT_FOUND', 'Không tìm thấy tin nhắn cần trả lời.')
        }
        if (replyTarget.isDeletedByAdmin || replyTarget.isRecalled) {
          throw new AppError(409, 'CHAT_REPLY_TARGET_REMOVED', 'Không thể trả lời tin nhắn đã bị gỡ.')
        }
      }

      let rawMessage: unknown
      let created = true
      try {
        rawMessage = await repository.createMessage({
          conversationId,
          senderId: userId,
          clientMessageId: input.clientMessageId,
          content: input.content,
          ...(uploadedAttachment ? { attachmentId: uploadedAttachment.attachment.id } : {}),
          ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
        })
        const activityAt = (rawMessage as PersistedMessage).createdAt ?? new Date()
        await Promise.all([
          repository.touchConversation(conversationId, activityAt),
          repository.markConversationAsRead?.(conversationId, userSideInConversation(friendship, userId), activityAt),
        ])
      } catch (error) {
        if (uploadedAttachment) {
          await uploadedAttachment.rollback()
        }
        if (!isDuplicateKeyError(error)) throw error
        rawMessage = await repository.findByClientMessageId(conversationId, userId, input.clientMessageId)
        if (!rawMessage) throw error
        created = false
      }

      const senderSummary = toChatUserSummary(sender)
      const preloadedUsers = new Map([[senderSummary.id, senderSummary]])
      const [messageItem] = await mapMessages([rawMessage], conversationId, preloadedUsers)
      if (!messageItem) {
        throw new AppError(500, 'CHAT_MESSAGE_DATA_INVALID', 'Không thể đọc dữ liệu tin nhắn.')
      }

      const participantId = otherUserId(friendship, userId)
      if (created) {
        dashboardRealtimeHub.emitToUser(participantId, 'dashboard:message-changed', {
          action: 'created',
          conversationType: 'direct',
          conversationId,
        })
      }

      return {
        message: messageItem,
        created,
        participantId,
      }
    },

    async createGroupInvitationMessage(input: {
      inviterId: string
      inviteeId: string
      invitationId: string
      groupId: string
      groupName: string
      invitedAt: Date
    }): Promise<{ message: DirectChatMessageItem; participantId: string } | null> {
      const previous = (await repository.findMessagesByInvitationId?.(input.invitationId) ?? []) as PersistedMessage[]
      if (previous.some((message) => message.createdAt && message.createdAt >= input.invitedAt)) return null
      const friendship = await repository.openStrangerConversation?.(
        input.inviterId, input.inviteeId, now(),
      ) as PersistedFriendship | null | undefined
      if (!friendship) return null
      const conversationId = String(friendship._id)
      const rawMessage = await repository.createMessage({
        conversationId,
        senderId: input.inviterId,
        clientMessageId: randomUUID(),
        content: `Mời bạn tham gia nhóm “${input.groupName}”.`,
        groupInvitation: {
          invitationId: input.invitationId,
          groupId: input.groupId,
          groupName: input.groupName,
        },
      })
      const activityAt = (rawMessage as PersistedMessage).createdAt ?? now()
      await Promise.all([
        repository.touchConversation(conversationId, activityAt),
        repository.markConversationAsRead?.(
          conversationId, userSideInConversation(friendship, input.inviterId), activityAt,
        ),
      ])
      const [message] = await mapMessages([rawMessage], conversationId)
      dashboardRealtimeHub.emitToUser(input.inviteeId, 'dashboard:message-changed', {
        action: 'created',
        conversationType: 'direct',
        conversationId,
      })
      return { message: message!, participantId: input.inviteeId }
    },

    async getInvitationMessages(invitationId: string): Promise<DirectChatMessageItem[]> {
      const rows = (await repository.findMessagesByInvitationId?.(invitationId) ?? []) as PersistedMessage[]
      const items = await Promise.all(rows.map((row) => mapMessages([row], String(row.conversationId))))
      return items.flat()
    },

    async editMessage(
      userId: string,
      conversationId: string,
      messageId: string,
      rawInput: unknown,
    ): Promise<{ message: DirectChatMessageItem; participantId: string }> {
      const { content } = validateUpdateChatMessage(rawInput)
      const friendship = await requireConversation(conversationId, userId)
      requireMessageObjectId(messageId)
      const existing = await repository.findMessageById(conversationId, messageId) as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (String(existing.senderId) !== userId) {
        throw new AppError(403, 'CHAT_MESSAGE_EDIT_FORBIDDEN', 'Bạn chỉ có thể chỉnh sửa tin nhắn của chính mình.')
      }
      if (existing.isDeletedByAdmin || existing.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Không thể chỉnh sửa tin nhắn đã bị gỡ hoặc thu hồi.')
      }
      if (existing.groupInvitation) {
        throw new AppError(409, 'CHAT_MESSAGE_NOT_EDITABLE', 'Không thể chỉnh sửa lời mời vào nhóm.')
      }
      const updated = await repository.updateMessageContent?.(conversationId, messageId, content, new Date())
      if (!updated) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      const [item] = await mapMessages([updated], conversationId)
      return { message: item!, participantId: otherUserId(friendship, userId) }
    },

    async recallMessage(
      userId: string,
      conversationId: string,
      messageId: string,
    ): Promise<{ message: DirectChatMessageItem; participantId: string }> {
      const friendship = await requireConversation(conversationId, userId)
      requireMessageObjectId(messageId)
      const existing = await repository.findMessageById(conversationId, messageId) as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (String(existing.senderId) !== userId) {
        throw new AppError(403, 'CHAT_MESSAGE_RECALL_FORBIDDEN', 'Bạn chỉ có thể thu hồi tin nhắn của chính mình.')
      }
      if (existing.isDeletedByAdmin || existing.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Tin nhắn này đã được thu hồi hoặc gỡ bỏ trước đó.')
      }
      const currentTime = now()
      if (
        !existing.createdAt
        || currentTime.getTime() - existing.createdAt.getTime() > CHAT_MESSAGE_RECALL_WINDOW_MS
      ) {
        throw new AppError(
          400,
          'CHAT_MESSAGE_RECALL_EXPIRED',
          'Chỉ có thể thu hồi tin nhắn với mọi người trong vòng 12 giờ kể từ lúc gửi.',
        )
      }
      const updated = await repository.recallMessage?.(conversationId, messageId, currentTime)
      if (!updated) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      const [item] = await mapMessages([updated], conversationId, undefined, userId)
      return { message: item!, participantId: otherUserId(friendship, userId) }
    },

    async deleteMessageForMe(
      userId: string,
      conversationId: string,
      messageId: string,
    ): Promise<{ messageId: string }> {
      await requireConversation(conversationId, userId)
      requireMessageObjectId(messageId)
      const existing = await repository.findMessageById(conversationId, messageId) as PersistedMessage | null
      if (!existing || existing.isDeletedByAdmin) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      await repository.deleteMessageForUser?.(conversationId, messageId, userId)
      return { messageId }
    },

    async clearHistoryForMe(userId: string, conversationId: string): Promise<ChatConversationClearedEvent> {
      const friendship = await requireConversation(conversationId, userId)
      const clearedAt = now()
      await repository.clearHistoryForUser?.(
        conversationId, userSideInConversation(friendship, userId), userId, clearedAt,
      )
      dashboardRealtimeHub.emitToUser(userId, 'dashboard:message-changed', {
        action: 'read',
        conversationType: 'direct',
        conversationId,
      })
      return { conversationType: 'direct', conversationId, clearedAt: clearedAt.toISOString() }
    },

    async getPinnedMessages(userId: string, conversationId: string): Promise<ChatPinnedMessageItem[]> {
      await requireConversation(conversationId, userId)
      const rows = (await repository.findPinnedMessages?.(conversationId, userId) ?? []) as PersistedMessage[]
      const userIds = rows.flatMap((item) => [
        String(item.senderId),
        ...(item.pinnedById ? [String(item.pinnedById)] : []),
      ])
      const usersById = await resolveUsersByIds(userIds)
      const attachments = await loadAttachmentsFor(rows)
      return rows.map((row) => toPinnedMessageItem(row, usersById, attachments))
    },

    async pinMessage(
      userId: string,
      conversationId: string,
      messageId: string,
    ): Promise<{ pinnedMessage: ChatPinnedMessageItem; actor: ChatUserSummary }> {
      requireFriendship(await requireConversation(conversationId, userId))
      requireMessageObjectId(messageId)
      const existing = await repository.findMessageById(conversationId, messageId) as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (existing.isDeletedByAdmin || existing.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Không thể ghim tin nhắn đã bị gỡ hoặc thu hồi.')
      }
      if (existing.isPinned) {
        throw new AppError(409, 'CHAT_MESSAGE_ALREADY_PINNED', 'Tin nhắn đang được ghim.')
      }
      const updated = await repository.pinMessage?.(conversationId, messageId, userId, new Date()) as PersistedMessage | null
      if (!updated) {
        throw new AppError(409, 'CHAT_MESSAGE_ALREADY_PINNED', 'Tin nhắn đang được ghim.')
      }
      const usersById = await resolveUsersByIds([String(updated.senderId), userId])
      const actor = usersById.get(userId) ?? fallbackChatUserSummary(userId)
      return { pinnedMessage: toPinnedMessageItem(updated, usersById, await loadAttachmentsFor([updated])), actor }
    },

    async unpinMessage(
      userId: string,
      conversationId: string,
      messageId: string,
    ): Promise<{ messageId: string; actor: ChatUserSummary }> {
      await requireConversation(conversationId, userId)
      requireMessageObjectId(messageId)
      const existing = await repository.findMessageById(conversationId, messageId) as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (!existing.isPinned) {
        throw new AppError(409, 'CHAT_MESSAGE_NOT_PINNED', 'Tin nhắn chưa được ghim.')
      }
      const updated = await repository.unpinMessage?.(conversationId, messageId) as PersistedMessage | null
      if (!updated) {
        throw new AppError(409, 'CHAT_MESSAGE_NOT_PINNED', 'Tin nhắn chưa được ghim.')
      }
      const usersById = await resolveUsersByIds([userId])
      const actor = usersById.get(userId) ?? fallbackChatUserSummary(userId)
      return { messageId, actor }
    },

    async getArchive(userId: string, conversationId: string): Promise<ChatArchiveResponse> {
      await requireConversation(conversationId, userId)
      const [rows, attachmentRows] = await Promise.all([
        repository.findArchiveSourceMessages?.(conversationId, userId) ?? [],
        repository.findArchiveAttachmentMessages?.(conversationId, userId) ?? [],
      ]) as [PersistedMessage[], PersistedMessage[]]
      const [attachments, usersById] = await Promise.all([
        loadAttachmentsFor(attachmentRows),
        resolveUsersByIds([...rows, ...attachmentRows].map((item) => String(item.senderId))),
      ])
      return buildArchiveResponse(rows, attachmentRows, attachments, usersById)
    },

    async toggleReaction(
      userId: string,
      conversationId: string,
      messageId: string,
      rawInput: unknown,
    ): Promise<DirectMessageReactionUpdatedEvent> {
      const { emoji } = validateToggleChatMessageReaction(rawInput)
      requireFriendship(await requireConversation(conversationId, userId))
      requireMessageObjectId(messageId)

      const existingRaw = await repository.findMessageById(conversationId, messageId)
      const existing = existingRaw as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (existing.isDeletedByAdmin || existing.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Tin nhắn này đã bị gỡ hoặc thu hồi.')
      }

      const currentReaction = findUserReaction(existing.reactions, userId)
      const updatedRaw = currentReaction === emoji
        ? await repository.removeReaction?.(conversationId, messageId, userId)
        : await repository.setReaction?.(conversationId, messageId, userId, emoji)

      if (!updatedRaw) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      const updated = updatedRaw as PersistedMessage
      if (updated.isDeletedByAdmin || updated.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Tin nhắn này đã bị gỡ hoặc thu hồi.')
      }

      return {
        conversationId,
        messageId,
        reactions: toReactionSummaries(updated.reactions),
      }
    },

    async markAsRead(
      userId: string,
      conversationId: string,
    ): Promise<{ readAt: string; participantId: string; isStranger: boolean; shareReadReceipt: boolean }> {
      const friendship = await requireConversation(conversationId, userId)
      const readAt = new Date()
      await repository.markConversationAsRead?.(conversationId, userSideInConversation(friendship, userId), readAt)
      dashboardRealtimeHub.emitToUser(userId, 'dashboard:message-changed', {
        action: 'read',
        conversationType: 'direct',
        conversationId,
      })
      const participantId = otherUserId(friendship, userId)
      const visibilityMap = await getVisibilityByUserIds([userId, participantId])
      const viewerShowRead = visibilityMap.get(userId)?.showReadReceipts ?? true
      const recipientShowRead = visibilityMap.get(participantId)?.showReadReceipts ?? true
      return {
        readAt: readAt.toISOString(),
        participantId,
        isStranger: isStrangerConversation(friendship),
        shareReadReceipt: !isStrangerConversation(friendship) && viewerShowRead && recipientShowRead,
      }
    },
  }
}

export const directConversationsService = createDirectConversationsService(directConversationsRepository)
