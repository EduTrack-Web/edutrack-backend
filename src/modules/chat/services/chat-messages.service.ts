import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  CHAT_GROUP_PERMISSIONS,
  CHAT_MESSAGE_PAGE_SIZE,
  CHAT_MESSAGE_RECALL_WINDOW_MS,
  type ChatGroupRole,
  type ChatMessageReactionEmoji,
} from '@/modules/chat/config/chat.config.js'
import { chatMessagesRepository } from '@/modules/chat/repositories/chat-messages.repository.js'
import { chatAttachmentStorageService } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { chatAttachmentsService, loadAttachmentsFor } from '@/modules/chat/services/chat-attachments.service.js'
import {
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
  truncateMessagePreview,
  buildArchiveResponse,
  type MessageCursor,
  type PersistedMessageReaction,
} from '@/modules/chat/services/chat-message-helpers.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import type {
  ChatArchiveResponse,
  ChatConversationClearedEvent,
  ChatMessageAttachment,
  ChatMessageItem,
  ChatMessagePage,
  ChatMessagePoll,
  ChatMessagePollUpdatedEvent,
  ChatMessageReactionUpdatedEvent,
  ChatMessageReplyPreview,
  ChatPinnedMessageItem,
  ChatUserSummary,
} from '@/modules/chat/types/chat.types.js'
import {
  validateCreateChatMessage,
  validatePollVoteInput,
  validateToggleChatMessageReaction,
  validateUpdateChatMessage,
  type CreateChatMessageInput,
} from '@/modules/chat/validations/chat-messages.validation.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import type { CreateNotificationInput } from '@/modules/notifications/types/notification.types.js'

interface PersistedGroup {
  _id: unknown
  name?: string
  historyVisibility: 'from_join' | 'all'
}

interface PersistedMembership {
  userId?: unknown
  role?: ChatGroupRole
  joinedAt: Date
}

interface PersistedMessage {
  _id: unknown
  groupId: unknown
  senderId: unknown
  clientMessageId: string
  content: string
  attachmentId?: unknown
  poll?: {
    question: string
    allowsMultiple: boolean
    isClosed: boolean
    options: Array<{ id: string; text: string; voterIds: unknown[] }>
  } | null
  replyToMessageId?: unknown
  mentionUserIds?: unknown[]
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

export interface ChatMessagesRepositoryContract {
  findActiveGroupById: (groupId: string) => PromiseLike<unknown | null>
  findMembership: (groupId: string, userId: string) => PromiseLike<unknown | null>
  findActiveMembershipsByUserIds: (groupId: string, userIds: readonly string[]) => PromiseLike<unknown[]>
  findGroupMemberUserIds?: (groupId: string) => PromiseLike<string[]>
  markSenderReadAt?: (groupId: string, userId: string, readAt: Date) => PromiseLike<unknown>
  findActiveUserById: (userId: string) => PromiseLike<unknown | null>
  findActiveUsersByIds: (userIds: readonly string[]) => PromiseLike<unknown[]>
  findUsersByIds: (userIds: readonly string[]) => PromiseLike<unknown[]>
  findMessages: (
    groupId: string,
    options: {
      viewerUserId?: string
      visibleAfter?: Date
      cursor?: MessageCursor
      anchor?: MessageCursor
      limit: number
    },
  ) => PromiseLike<unknown[]>
  findMessageById: (groupId: string, messageId: string, visibleAfter?: Date) => PromiseLike<unknown | null>
  findMessagesByIds: (groupId: string, messageIds: readonly string[]) => PromiseLike<unknown[]>
  createMessage: (input: {
    groupId: string
    senderId: string
    clientMessageId: string
    content: string
    attachmentId?: string
    poll?: ChatMessagePoll
    replyToMessageId?: string
    mentionUserIds?: string[]
  }) => PromiseLike<unknown>
  findByClientMessageId: (
    groupId: string,
    senderId: string,
    clientMessageId: string,
  ) => PromiseLike<unknown | null>
  updateMessageContent?: (
    groupId: string,
    messageId: string,
    content: string,
    editedAt: Date,
  ) => PromiseLike<unknown | null>
  recallMessage?: (groupId: string, messageId: string, recalledAt: Date) => PromiseLike<unknown | null>
  deleteMessageForUser?: (groupId: string, messageId: string, userId: string) => PromiseLike<unknown | null>
  clearHistoryForUser?: (groupId: string, userId: string, clearedAt: Date) => PromiseLike<unknown>
  savePoll?: (groupId: string, messageId: string, poll: ChatMessagePoll) => PromiseLike<unknown | null>
  findPinnedMessages?: (groupId: string, visibleAfter?: Date, viewerUserId?: string) => PromiseLike<unknown[]>
  pinMessage?: (
    groupId: string,
    messageId: string,
    userId: string,
    pinnedAt: Date,
  ) => PromiseLike<unknown | null>
  unpinMessage?: (groupId: string, messageId: string) => PromiseLike<unknown | null>
  findArchiveSourceMessages?: (groupId: string, visibleAfter?: Date, viewerUserId?: string) => PromiseLike<unknown[]>
  findArchiveAttachmentMessages?: (groupId: string, visibleAfter?: Date, viewerUserId?: string) => PromiseLike<unknown[]>
  removeReaction: (groupId: string, messageId: string, userId: string) => PromiseLike<unknown | null>
  setReaction: (
    groupId: string,
    messageId: string,
    userId: string,
    emoji: ChatMessageReactionEmoji,
  ) => PromiseLike<unknown | null>
  touchGroup: (groupId: string, activityAt: Date) => PromiseLike<unknown>
}

export interface ChatMessagesServiceDependencies {
  notifyMentionedUser?: (input: CreateNotificationInput) => Promise<unknown>
  now?: () => Date
}

const requireGroupId = (groupId: string): void => {
  if (!isValidObjectId(groupId)) {
    throw new AppError(404, 'CHAT_GROUP_NOT_FOUND', 'Không tìm thấy nhóm trò chuyện.')
  }
}

const requireMessageObjectId = (messageId: string): void => {
  if (!isValidObjectId(messageId)) {
    throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
  }
}

const isDeletedForViewer = (message: PersistedMessage, viewerUserId?: string): boolean =>
  Boolean(viewerUserId && (message.deletedForUserIds ?? []).some((id) => String(id) === viewerUserId))

const isReplyVisible = (
  replyTarget: PersistedMessage,
  visibleAfter?: Date,
  viewerUserId?: string,
): boolean => {
  if (replyTarget.isDeletedByAdmin || replyTarget.isRecalled) return false
  if (isDeletedForViewer(replyTarget, viewerUserId)) return false
  if (visibleAfter && (!replyTarget.createdAt || replyTarget.createdAt < visibleAfter)) return false
  return true
}

const normalizePoll = (rawPoll: PersistedMessage['poll']): ChatMessagePoll | undefined => {
  if (!rawPoll) return undefined
  return {
    question: rawPoll.question,
    allowsMultiple: Boolean(rawPoll.allowsMultiple),
    isClosed: Boolean(rawPoll.isClosed),
    options: (rawPoll.options ?? []).map((opt) => ({
      id: opt.id,
      text: opt.text,
      voterIds: (opt.voterIds ?? []).map((id) => String(id)),
    })),
  }
}

const toMessageItem = (
  rawMessage: unknown,
  usersById: ReadonlyMap<string, ChatUserSummary>,
  repliesById: ReadonlyMap<string, PersistedMessage>,
  visibleAfter?: Date,
  viewerUserId?: string,
  attachmentsById: ReadonlyMap<string, ChatMessageAttachment> = new Map(),
): ChatMessageItem => {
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
    if (!replyTarget || !isReplyVisible(replyTarget, visibleAfter, viewerUserId)) {
      replyTo = { id: replyId, isUnavailable: true }
    } else {
      const replySenderId = String(replyTarget.senderId)
      replyTo = {
        id: replyId,
        sender: usersById.get(replySenderId) ?? fallbackChatUserSummary(replySenderId),
        contentPreview: formatMessageSidebarPreview(
          replyTarget.content,
          normalizePoll(replyTarget.poll),
        ),
        ...attachmentPreview(replyTarget, attachmentsById),
        isUnavailable: false,
      }
    }
  }

  const mentions = !isRemoved
    ? (message.mentionUserIds ?? []).reduce<ChatUserSummary[]>((acc, rawMentionId) => {
      const mentionId = String(rawMentionId)
      if (!acc.some((item) => item.id === mentionId)) {
        acc.push(usersById.get(mentionId) ?? fallbackChatUserSummary(mentionId))
      }
      return acc
    }, [])
    : []

  const reactions = isRemoved ? [] : toReactionSummaries(message.reactions)
  const poll = isRemoved ? undefined : normalizePoll(message.poll)
  const pinnedBy = !isRemoved && message.isPinned && message.pinnedById
    ? (usersById.get(String(message.pinnedById)) ?? fallbackChatUserSummary(String(message.pinnedById)))
    : undefined

  return {
    id: String(message._id),
    groupId: String(message.groupId),
    clientMessageId: message.clientMessageId,
    content: message.content,
    ...(attachment ? { attachment } : {}),
    ...(poll ? { poll } : {}),
    ...(message.isDeletedByAdmin ? { isDeletedByAdmin: true } : {}),
    ...(message.isRecalled ? { isRecalled: true } : {}),
    ...(message.recalledAt ? { recalledAt: message.recalledAt.toISOString() } : {}),
    ...(message.isEdited ? { isEdited: true } : {}),
    ...(message.editedAt ? { editedAt: message.editedAt.toISOString() } : {}),
    ...(message.isPinned && !isRemoved ? { isPinned: true } : {}),
    ...(message.pinnedAt && !isRemoved ? { pinnedAt: message.pinnedAt.toISOString() } : {}),
    ...(pinnedBy ? { pinnedBy } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(mentions.length > 0 ? { mentions } : {}),
    ...(reactions.length > 0 ? { reactions } : {}),
    sender,
    createdAt: message.createdAt.toISOString(),
  }
}

export const createChatMessagesService = (
  repository: ChatMessagesRepositoryContract,
  dependencies: ChatMessagesServiceDependencies = {},
) => {
  const notifyMentionedUser = dependencies.notifyMentionedUser ?? notificationService.createNotification
  const now = dependencies.now ?? (() => new Date())

  const notifyGroupPinChange = async (
    group: PersistedGroup,
    groupId: string,
    messageId: string,
    actor: ChatUserSummary,
    isPinned: boolean,
    previewText: string,
  ): Promise<void> => {
    try {
      const memberIds = repository.findGroupMemberUserIds
        ? await repository.findGroupMemberUserIds(groupId)
        : []
      const recipientIds = [...new Set(memberIds)].filter((id) => id !== actor.id)
      if (recipientIds.length === 0) return

      const groupName = group.name?.trim() || 'nhóm trò chuyện'
      const actionLabel = isPinned ? 'đã ghim một tin nhắn' : 'đã bỏ ghim một tin nhắn'
      const preview = truncateMessagePreview(previewText) || actionLabel

      await Promise.allSettled(
        recipientIds.map((recipientId) =>
          notifyMentionedUser({
            userId: recipientId,
            type: 'system',
            title: `${actor.fullName} ${actionLabel} trong ${groupName}`,
            message: preview,
            link: `/chat/groups/${groupId}?message=${messageId}`,
            metadata: {
              groupId,
              groupName,
              messageId,
              actorId: actor.id,
              isPinned,
            },
          }),
        ),
      )
    } catch {
      // bỏ qua
    }
  }

  const requireMembership = async (groupId: string, userId: string) => {
    requireGroupId(groupId)
    const [group, membership] = await Promise.all([
      repository.findActiveGroupById(groupId),
      repository.findMembership(groupId, userId),
    ])
    if (!group) throw new AppError(404, 'CHAT_GROUP_NOT_FOUND', 'Không tìm thấy nhóm trò chuyện.')
    if (!membership) {
      throw new AppError(403, 'CHAT_GROUP_MEMBERSHIP_REQUIRED', 'Bạn không còn quyền truy cập nhóm này.')
    }
    return { group: group as PersistedGroup, membership: membership as PersistedMembership }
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

  const mapMessages = async (
    rawMessages: unknown[],
    groupId: string,
    visibleAfter?: Date,
    preloadedUsers?: ReadonlyMap<string, ChatUserSummary>,
    viewerUserId?: string,
  ): Promise<ChatMessageItem[]> => {
    const messages = rawMessages as PersistedMessage[]
    const replyIds = [...new Set(
      messages
        .map((message) => (message.replyToMessageId ? String(message.replyToMessageId) : ''))
        .filter(Boolean),
    )]
    const rawReplies = replyIds.length > 0
      ? await repository.findMessagesByIds(groupId, replyIds)
      : []
    const repliesById = new Map(
      (rawReplies as PersistedMessage[]).map((reply) => [String(reply._id), reply] as const),
    )

    const userIds = new Set<string>()
    for (const message of messages) {
      userIds.add(String(message.senderId))
      if (message.pinnedById) userIds.add(String(message.pinnedById))
      for (const mentionId of message.mentionUserIds ?? []) {
        userIds.add(String(mentionId))
      }
      if (message.replyToMessageId) {
        const replyTarget = repliesById.get(String(message.replyToMessageId))
        if (replyTarget && isReplyVisible(replyTarget, visibleAfter, viewerUserId)) {
          userIds.add(String(replyTarget.senderId))
        }
      }
    }

    const attachmentIds = [...messages, ...repliesById.values()]
      .map((message) => (message as PersistedMessage).attachmentId)
      .filter((id): id is NonNullable<typeof id> => Boolean(id))
      .map((id) => String(id))
    const [usersById, attachmentsById] = await Promise.all([
      resolveUsersByIds(userIds, preloadedUsers),
      attachmentIds.length > 0
        ? chatAttachmentsService.loadAttachmentMap(attachmentIds)
        : Promise.resolve(new Map<string, ChatMessageAttachment>()),
    ])
    return messages.map((message) => toMessageItem(message, usersById, repliesById, visibleAfter, viewerUserId, attachmentsById))
  }

  return {
    async assertMembership(userId: string, groupId: string): Promise<void> {
      await requireMembership(groupId, userId)
    },

    async getMessages(
      userId: string,
      groupId: string,
      rawCursor: unknown,
      rawAnchor?: unknown,
    ): Promise<ChatMessagePage> {
      const { group, membership } = await requireMembership(groupId, userId)
      const cursor = parseCursor(rawCursor)
      const anchorId = parseAnchor(rawAnchor)
      if (cursor && anchorId) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Chỉ được dùng một mốc phân trang tin nhắn.')
      }
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      let anchor: MessageCursor | undefined
      if (anchorId) {
        const rawMessage = await repository.findMessageById(groupId, anchorId, visibleAfter)
        const message = rawMessage as PersistedMessage | null
        if (!message?.createdAt || isDeletedForViewer(message, userId)) {
          throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
        }
        anchor = { createdAt: message.createdAt, id: String(message._id) }
      }
      const rawMessages = await repository.findMessages(groupId, {
        viewerUserId: userId,
        ...(visibleAfter ? { visibleAfter } : {}),
        ...(cursor ? { cursor } : {}),
        ...(anchor ? { anchor } : {}),
        limit: CHAT_MESSAGE_PAGE_SIZE + 1,
      })
      const hasMore = rawMessages.length > CHAT_MESSAGE_PAGE_SIZE
      const page = rawMessages.slice(0, CHAT_MESSAGE_PAGE_SIZE) as PersistedMessage[]
      const nextCursor = hasMore && page.length > 0 ? createCursor(page[page.length - 1]!) : null
      const messages = await mapMessages([...page].reverse(), groupId, visibleAfter, undefined, userId)
      return { messages, nextCursor }
    },

    async createMessage(
      userId: string,
      groupId: string,
      rawInput: unknown,
      file?: Express.Multer.File,
    ): Promise<{ message: ChatMessageItem; created: boolean; memberUserIds: string[]; groupName: string }> {
      const input: CreateChatMessageInput = validateCreateChatMessage(rawInput, {
        hasAttachment: Boolean(file),
      })
      const validatedFileMeta = file ? chatAttachmentStorageService.validateFile(file) : null
      const { group, membership } = await requireMembership(groupId, userId)
      const sender = await repository.findActiveUserById(userId)
      if (!sender) {
        throw new AppError(403, 'ACTIVE_ACCOUNT_REQUIRED', 'Tài khoản không thể sử dụng chức năng này.')
      }

      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const existing = await repository.findByClientMessageId(groupId, userId, input.clientMessageId)
      if (existing) {
        const persistedExisting = existing as PersistedMessage
        await repository.touchGroup(groupId, persistedExisting.createdAt ?? new Date())
        const senderSummary = toChatUserSummary(sender)
        const [existingItem] = await mapMessages(
          [existing],
          groupId,
          visibleAfter,
          new Map([[senderSummary.id, senderSummary]]),
        )
        return {
          message: existingItem!,
          created: false,
          memberUserIds: [],
          groupName: group.name?.trim() || '',
        }
      }

      const uploadedAttachment = file && validatedFileMeta
        ? await chatAttachmentsService.uploadAndPersistAttachment({
          ownerId: userId,
          conversationType: 'group',
          conversationId: groupId,
          file,
          meta: validatedFileMeta,
        })
        : null
      if (input.replyToMessageId) {
        const replyTargetRaw = await repository.findMessageById(groupId, input.replyToMessageId, visibleAfter)
        const replyTarget = replyTargetRaw as PersistedMessage | null
        if (!replyTarget || isDeletedForViewer(replyTarget, userId)) {
          throw new AppError(404, 'CHAT_REPLY_TARGET_NOT_FOUND', 'Không tìm thấy tin nhắn cần trả lời.')
        }
        if (replyTarget.isDeletedByAdmin || replyTarget.isRecalled) {
          throw new AppError(409, 'CHAT_REPLY_TARGET_REMOVED', 'Không thể trả lời tin nhắn đã bị gỡ.')
        }
      }

      const candidateMentionIds = input.mentionUserIds.filter((id) => id !== userId)
      let validatedMentionUserIds: string[] = []
      const preloadedUsers = new Map<string, ChatUserSummary>()
      const senderSummary = toChatUserSummary(sender)
      preloadedUsers.set(senderSummary.id, senderSummary)

      if (candidateMentionIds.length > 0) {
        const [memberRows, activeUserRows] = await Promise.all([
          repository.findActiveMembershipsByUserIds(groupId, candidateMentionIds),
          repository.findActiveUsersByIds(candidateMentionIds),
        ])
        const memberUserIds = new Set(
          (memberRows as PersistedMembership[]).map((item) => String(item.userId)),
        )
        for (const activeUser of activeUserRows) {
          const summary = toChatUserSummary(activeUser)
          if (memberUserIds.has(summary.id)) {
            preloadedUsers.set(summary.id, summary)
          }
        }
        validatedMentionUserIds = candidateMentionIds.filter(
          (id) => memberUserIds.has(id) && preloadedUsers.has(id),
        )
      }

      let rawMessage: unknown
      let created = true
      try {
        rawMessage = await repository.createMessage({
          groupId,
          senderId: userId,
          clientMessageId: input.clientMessageId,
          content: input.content,
          ...(uploadedAttachment ? { attachmentId: uploadedAttachment.attachment.id } : {}),
          ...(input.poll ? { poll: input.poll } : {}),
          ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
          ...(validatedMentionUserIds.length > 0 ? { mentionUserIds: validatedMentionUserIds } : {}),
        })
      } catch (error) {
        if (uploadedAttachment) {
          await uploadedAttachment.rollback()
        }
        if (!isDuplicateKeyError(error)) throw error
        rawMessage = await repository.findByClientMessageId(groupId, userId, input.clientMessageId)
        if (!rawMessage) throw error
        created = false
      }

      const persistedMessage = rawMessage as PersistedMessage
      const activityAt = persistedMessage.createdAt ?? new Date()
      await Promise.all([
        repository.touchGroup(groupId, activityAt),
        repository.markSenderReadAt?.(groupId, userId, activityAt),
      ])

      const [messageItem] = await mapMessages([rawMessage], groupId, visibleAfter, preloadedUsers)
      if (!messageItem) {
        throw new AppError(500, 'CHAT_MESSAGE_DATA_INVALID', 'Không thể đọc dữ liệu tin nhắn.')
      }

      const memberUserIds = created && repository.findGroupMemberUserIds
        ? await repository.findGroupMemberUserIds(groupId)
        : []

      if (created && memberUserIds.length > 0) {
        const recipientIds = memberUserIds.filter((memberId) => memberId !== userId)
        if (recipientIds.length > 0) {
          dashboardRealtimeHub.emitToUsers(recipientIds, 'dashboard:message-changed', {
            action: 'created',
            conversationType: 'group',
            conversationId: groupId,
          })
        }
      }

      if (created && messageItem.mentions && messageItem.mentions.length > 0) {
        const groupName = group.name?.trim() || 'nhóm trò chuyện'
        const preview = truncateMessagePreview(
          formatMessageSidebarPreview(messageItem.content, messageItem.poll)
            .replace(/\/(calendar\/shared|notes)\/[\w-]+/g, '')
            .trim(),
        )
        await Promise.allSettled(
          messageItem.mentions.map((mentionedUser) =>
            notifyMentionedUser({
              userId: mentionedUser.id,
              type: 'chat_mention',
              title: `${senderSummary.fullName} đã nhắc đến bạn trong ${groupName}`,
              message: preview,
              link: `/chat/groups/${groupId}?message=${messageItem.id}`,
              metadata: {
                priority: 'high',
                groupId,
                groupName,
                messageId: messageItem.id,
                senderId: userId,
                senderName: senderSummary.fullName,
              },
            }),
          ),
        )
      }

      return {
        message: messageItem,
        created,
        memberUserIds,
        groupName: group.name?.trim() || '',
      }
    },

    async editMessage(
      userId: string,
      groupId: string,
      messageId: string,
      rawInput: unknown,
    ): Promise<ChatMessageItem> {
      const { content } = validateUpdateChatMessage(rawInput)
      const { group, membership } = await requireMembership(groupId, userId)
      requireMessageObjectId(messageId)
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const existing = await repository.findMessageById(groupId, messageId, visibleAfter) as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (String(existing.senderId) !== userId) {
        throw new AppError(403, 'CHAT_MESSAGE_EDIT_FORBIDDEN', 'Bạn chỉ có thể chỉnh sửa tin nhắn của chính mình.')
      }
      if (existing.isDeletedByAdmin || existing.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Không thể chỉnh sửa tin nhắn đã bị gỡ hoặc thu hồi.')
      }
      if (normalizePoll(existing.poll)) {
        throw new AppError(409, 'CHAT_POLL_NOT_EDITABLE', 'Không thể chỉnh sửa tin nhắn bình chọn.')
      }
      const updated = await repository.updateMessageContent?.(groupId, messageId, content, new Date())
      if (!updated) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      const [item] = await mapMessages([updated], groupId, visibleAfter)
      return item!
    },

    async recallMessage(userId: string, groupId: string, messageId: string): Promise<ChatMessageItem> {
      const { group, membership } = await requireMembership(groupId, userId)
      requireMessageObjectId(messageId)
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const existing = await repository.findMessageById(groupId, messageId, visibleAfter) as PersistedMessage | null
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
      const updated = await repository.recallMessage?.(groupId, messageId, currentTime)
      if (!updated) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      const [item] = await mapMessages([updated], groupId, visibleAfter, undefined, userId)
      return item!
    },

    async deleteMessageForMe(userId: string, groupId: string, messageId: string): Promise<{ messageId: string }> {
      const { group, membership } = await requireMembership(groupId, userId)
      requireMessageObjectId(messageId)
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const existing = await repository.findMessageById(groupId, messageId, visibleAfter) as PersistedMessage | null
      if (!existing || existing.isDeletedByAdmin) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      await repository.deleteMessageForUser?.(groupId, messageId, userId)
      return { messageId }
    },

    async clearHistoryForMe(userId: string, groupId: string): Promise<ChatConversationClearedEvent> {
      await requireMembership(groupId, userId)
      const clearedAt = new Date()
      await repository.clearHistoryForUser?.(groupId, userId, clearedAt)
      dashboardRealtimeHub.emitToUser(userId, 'dashboard:message-changed', {
        action: 'read',
        conversationType: 'group',
        conversationId: groupId,
      })
      return { conversationType: 'group', conversationId: groupId, clearedAt: clearedAt.toISOString() }
    },

    async getPinnedMessages(userId: string, groupId: string): Promise<ChatPinnedMessageItem[]> {
      const { group, membership } = await requireMembership(groupId, userId)
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const rows = (await repository.findPinnedMessages?.(groupId, visibleAfter, userId) ?? []) as PersistedMessage[]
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
      groupId: string,
      messageId: string,
    ): Promise<{ pinnedMessage: ChatPinnedMessageItem; actor: ChatUserSummary }> {
      const { group, membership } = await requireMembership(groupId, userId)
      const role = membership.role ?? 'member'
      if (!CHAT_GROUP_PERMISSIONS[role].canManagePins) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền thực hiện chức năng này.')
      }
      requireMessageObjectId(messageId)
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const existing = await repository.findMessageById(groupId, messageId, visibleAfter) as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (existing.isDeletedByAdmin || existing.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Không thể ghim tin nhắn đã bị gỡ hoặc thu hồi.')
      }
      if (existing.isPinned) {
        throw new AppError(409, 'CHAT_MESSAGE_ALREADY_PINNED', 'Tin nhắn đang được ghim.')
      }
      const updated = await repository.pinMessage?.(groupId, messageId, userId, new Date()) as PersistedMessage | null
      if (!updated) {
        throw new AppError(409, 'CHAT_MESSAGE_ALREADY_PINNED', 'Tin nhắn đang được ghim.')
      }
      const usersById = await resolveUsersByIds([String(updated.senderId), userId])
      const actor = usersById.get(userId) ?? fallbackChatUserSummary(userId)
      const pinnedMessage = toPinnedMessageItem(updated, usersById, await loadAttachmentsFor([updated]))
      await notifyGroupPinChange(
        group,
        groupId,
        messageId,
        actor,
        true,
        formatMessageSidebarPreview(updated.content, normalizePoll(updated.poll)),
      )
      return { pinnedMessage, actor }
    },

    async unpinMessage(
      userId: string,
      groupId: string,
      messageId: string,
    ): Promise<{ messageId: string; actor: ChatUserSummary }> {
      const { group, membership } = await requireMembership(groupId, userId)
      const role = membership.role ?? 'member'
      if (!CHAT_GROUP_PERMISSIONS[role].canManagePins) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền thực hiện chức năng này.')
      }
      requireMessageObjectId(messageId)
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const existing = await repository.findMessageById(groupId, messageId, visibleAfter) as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (!existing.isPinned) {
        throw new AppError(409, 'CHAT_MESSAGE_NOT_PINNED', 'Tin nhắn chưa được ghim.')
      }
      const updated = await repository.unpinMessage?.(groupId, messageId) as PersistedMessage | null
      if (!updated) {
        throw new AppError(409, 'CHAT_MESSAGE_NOT_PINNED', 'Tin nhắn chưa được ghim.')
      }
      const usersById = await resolveUsersByIds([userId])
      const actor = usersById.get(userId) ?? fallbackChatUserSummary(userId)
      await notifyGroupPinChange(
        group,
        groupId,
        messageId,
        actor,
        false,
        formatMessageSidebarPreview(existing.content, normalizePoll(existing.poll)),
      )
      return { messageId, actor }
    },

    async getArchive(userId: string, groupId: string): Promise<ChatArchiveResponse> {
      const { group, membership } = await requireMembership(groupId, userId)
      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const [rows, attachmentRows] = await Promise.all([
        repository.findArchiveSourceMessages?.(groupId, visibleAfter, userId) ?? [],
        repository.findArchiveAttachmentMessages?.(groupId, visibleAfter, userId) ?? [],
      ]) as [PersistedMessage[], PersistedMessage[]]
      const [attachments, usersById] = await Promise.all([
        loadAttachmentsFor(attachmentRows),
        resolveUsersByIds([...rows, ...attachmentRows].map((item) => String(item.senderId))),
      ])
      return buildArchiveResponse(rows, attachmentRows, attachments, usersById)
    },

    async toggleReaction(
      userId: string,
      groupId: string,
      messageId: string,
      rawInput: unknown,
    ): Promise<ChatMessageReactionUpdatedEvent> {
      const { emoji } = validateToggleChatMessageReaction(rawInput)
      const { group, membership } = await requireMembership(groupId, userId)
      requireMessageObjectId(messageId)

      const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
      const existingRaw = await repository.findMessageById(groupId, messageId, visibleAfter)
      const existing = existingRaw as PersistedMessage | null
      if (!existing) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }
      if (existing.isDeletedByAdmin || existing.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Tin nhắn này đã bị gỡ hoặc thu hồi.')
      }

      const currentReaction = findUserReaction(existing.reactions, userId)
      const updatedRaw = currentReaction === emoji
        ? await repository.removeReaction(groupId, messageId, userId)
        : await repository.setReaction(groupId, messageId, userId, emoji)

      if (!updatedRaw) {
        throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
      }

      const updated = updatedRaw as PersistedMessage
      if (updated.isDeletedByAdmin || updated.isRecalled) {
        throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Tin nhắn này đã bị gỡ hoặc thu hồi.')
      }

      return {
        groupId,
        messageId,
        reactions: toReactionSummaries(updated.reactions),
      }
    },

    async votePoll(
      userId: string,
      groupId: string,
      messageId: string,
      rawInput: unknown,
    ): Promise<ChatMessagePollUpdatedEvent> {
      const { optionIds } = validatePollVoteInput(rawInput)
      const { currentPoll } = await requireOpenPoll(userId, groupId, messageId)
      const validOptionIds = new Set(currentPoll.options.map((opt) => opt.id))
      if (optionIds.some((id) => !validOptionIds.has(id))) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Lựa chọn bình chọn không hợp lệ.', {
          optionIds: 'Lựa chọn bình chọn không hợp lệ.',
        })
      }
      if (!currentPoll.allowsMultiple && optionIds.length > 1) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Lựa chọn bình chọn không hợp lệ.', {
          optionIds: 'Bình chọn này chỉ cho phép chọn một phương án.',
        })
      }

      const selectedSet = new Set(optionIds)
      const nextPoll: ChatMessagePoll = {
        ...currentPoll,
        options: currentPoll.options.map((opt) => {
          const remaining = opt.voterIds.filter((id) => id !== userId)
          return {
            ...opt,
            voterIds: selectedSet.has(opt.id) ? [...remaining, userId] : remaining,
          }
        }),
      }
      return persistPollUpdate(groupId, messageId, nextPoll)
    },

    async closePoll(
      userId: string,
      groupId: string,
      messageId: string,
    ): Promise<ChatMessagePollUpdatedEvent> {
      const { membership, existing, currentPoll } = await requireOpenPoll(userId, groupId, messageId)
      const role = membership.role ?? 'member'
      if (String(existing.senderId) !== userId && !CHAT_GROUP_PERMISSIONS[role].canManagePins) {
        throw new AppError(403, 'GROUP_PERMISSION_DENIED', 'Bạn không có quyền kết thúc cuộc bình chọn này.')
      }
      return persistPollUpdate(groupId, messageId, { ...currentPoll, isClosed: true })
    },
  }

  async function requireOpenPoll(userId: string, groupId: string, messageId: string) {
    const { group, membership } = await requireMembership(groupId, userId)
    requireMessageObjectId(messageId)
    const visibleAfter = group.historyVisibility === 'from_join' ? membership.joinedAt : undefined
    const existing = await repository.findMessageById(groupId, messageId, visibleAfter) as PersistedMessage | null
    if (!existing) {
      throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
    }
    if (existing.isDeletedByAdmin || existing.isRecalled) {
      throw new AppError(409, 'MESSAGE_ALREADY_REMOVED', 'Tin nhắn này đã bị gỡ hoặc thu hồi.')
    }
    const currentPoll = normalizePoll(existing.poll)
    if (!currentPoll) {
      throw new AppError(404, 'CHAT_POLL_NOT_FOUND', 'Tin nhắn này không có cuộc bình chọn.')
    }
    if (currentPoll.isClosed) {
      throw new AppError(409, 'CHAT_POLL_CLOSED', 'Cuộc bình chọn đã kết thúc.')
    }
    return { membership, existing, currentPoll }
  }

  async function persistPollUpdate(
    groupId: string,
    messageId: string,
    nextPoll: ChatMessagePoll,
  ): Promise<ChatMessagePollUpdatedEvent> {
    const saved = await repository.savePoll?.(groupId, messageId, nextPoll) as PersistedMessage | null
    if (!saved) {
      throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn.')
    }
    return {
      groupId,
      messageId,
      poll: normalizePoll(saved.poll) ?? nextPoll,
    }
  }
}

export const chatMessagesService = createChatMessagesService(chatMessagesRepository)
