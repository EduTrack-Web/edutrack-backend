import { Buffer } from 'node:buffer'

import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  CHAT_MESSAGE_REACTION_EMOJIS,
  CHAT_MESSAGE_REPLY_PREVIEW_MAX_LENGTH,
  type ChatMessageReactionEmoji,
} from '@/modules/chat/config/chat.config.js'
import type {
  ChatMessageAttachment,
  ChatArchiveAttachmentItem,
  ChatArchiveLinkItem,
  ChatArchiveResponse,
  ChatMessageReactionItem,
  ChatPinnedMessageItem,
  ChatUserSummary,
} from '@/modules/chat/types/chat.types.js'

export interface MessageCursor {
  createdAt: Date
  id: string
}

export interface PersistedMessageReaction {
  userId: unknown
  emoji: ChatMessageReactionEmoji
}

export interface PersistedMessageUser {
  _id: unknown
  fullName: string
  username: string
  avatarUrl?: string | null
}

export const parseCursor = (rawCursor: unknown): MessageCursor | undefined => {
  if (rawCursor === undefined || rawCursor === '') return undefined
  if (typeof rawCursor !== 'string' || rawCursor.length > 512) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Cursor tin nhắn không hợp lệ.', {
      cursor: 'Cursor tin nhắn không hợp lệ.',
    })
  }

  try {
    const decoded: unknown = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'))
    if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) throw new Error()
    const candidate = decoded as Record<string, unknown>
    if (typeof candidate.createdAt !== 'string' || typeof candidate.id !== 'string') throw new Error()
    const createdAt = new Date(candidate.createdAt)
    if (Number.isNaN(createdAt.getTime()) || !isValidObjectId(candidate.id)) throw new Error()
    return { createdAt, id: candidate.id }
  } catch {
    throw new AppError(422, 'VALIDATION_ERROR', 'Cursor tin nhắn không hợp lệ.', {
      cursor: 'Cursor tin nhắn không hợp lệ.',
    })
  }
}

export const createCursor = (message: { _id: unknown; createdAt?: Date }): string =>
  Buffer.from(JSON.stringify({
    createdAt: message.createdAt?.toISOString(),
    id: String(message._id),
  })).toString('base64url')

export const parseAnchor = (rawAnchor: unknown): string | undefined => {
  if (rawAnchor === undefined || rawAnchor === '') return undefined
  if (typeof rawAnchor !== 'string' || !isValidObjectId(rawAnchor)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Mốc tin nhắn không hợp lệ.', {
      anchor: 'Mốc tin nhắn không hợp lệ.',
    })
  }
  return rawAnchor
}

export const truncateMessagePreview = (content: string): string => {
  const chars = Array.from(content.trim())
  if (chars.length <= CHAT_MESSAGE_REPLY_PREVIEW_MAX_LENGTH) return chars.join('')
  return `${chars.slice(0, CHAT_MESSAGE_REPLY_PREVIEW_MAX_LENGTH - 1).join('')}…`
}

export const toChatUserSummary = (rawUser: unknown): ChatUserSummary => {
  const user = rawUser as PersistedMessageUser
  return {
    id: String(user._id),
    fullName: user.fullName,
    username: user.username,
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  }
}

export const fallbackChatUserSummary = (userId: string): ChatUserSummary => ({
  id: userId,
  fullName: 'Tài khoản đã xóa',
  username: 'tai-khoan-da-xoa',
})

export const attachmentPreview = (
  message: { attachmentId?: unknown; isRecalled?: boolean; isDeletedByAdmin?: boolean },
  attachments: ReadonlyMap<string, ChatMessageAttachment>,
) => {
  const item = message.attachmentId && !message.isRecalled && !message.isDeletedByAdmin
    ? attachments.get(String(message.attachmentId))
    : undefined
  return item ? { attachment: { kind: item.kind, originalName: item.originalName } } : {}
}

export const toPinnedMessageItem = (
  message: {
    _id: unknown
    senderId: unknown
    content: string
    attachmentId?: unknown
    pinnedById?: unknown
    pinnedAt?: Date | null
    createdAt?: Date
  },
  usersById: ReadonlyMap<string, ChatUserSummary>,
  attachments: ReadonlyMap<string, ChatMessageAttachment> = new Map(),
): ChatPinnedMessageItem => {
  const senderId = String(message.senderId)
  const pinnedById = message.pinnedById ? String(message.pinnedById) : undefined
  return {
    id: String(message._id),
    content: message.content,
    ...attachmentPreview(message, attachments),
    sender: usersById.get(senderId) ?? fallbackChatUserSummary(senderId),
    createdAt: (message.createdAt ?? new Date()).toISOString(),
    pinnedAt: (message.pinnedAt ?? message.createdAt ?? new Date()).toISOString(),
    ...(pinnedById ? { pinnedBy: usersById.get(pinnedById) ?? fallbackChatUserSummary(pinnedById) } : {}),
  }
}

export const toReactionSummaries = (
  rawReactions: readonly PersistedMessageReaction[] | undefined,
): ChatMessageReactionItem[] => {
  if (!rawReactions || rawReactions.length === 0) return []
  const emojiByUserId = new Map<string, ChatMessageReactionEmoji>()
  for (const reaction of rawReactions) {
    if (!CHAT_MESSAGE_REACTION_EMOJIS.includes(reaction.emoji)) continue
    emojiByUserId.set(String(reaction.userId), reaction.emoji)
  }

  const userIdsByEmoji = new Map<ChatMessageReactionEmoji, string[]>()
  for (const [reactorUserId, emoji] of emojiByUserId.entries()) {
    const list = userIdsByEmoji.get(emoji) ?? []
    list.push(reactorUserId)
    userIdsByEmoji.set(emoji, list)
  }

  const summaries: ChatMessageReactionItem[] = []
  for (const emoji of CHAT_MESSAGE_REACTION_EMOJIS) {
    const userIds = userIdsByEmoji.get(emoji)
    if (userIds && userIds.length > 0) {
      summaries.push({ emoji, count: userIds.length, userIds })
    }
  }
  return summaries
}

export const findUserReaction = (
  rawReactions: readonly PersistedMessageReaction[] | undefined,
  userId: string,
): ChatMessageReactionEmoji | undefined => {
  if (!rawReactions) return undefined
  for (let index = rawReactions.length - 1; index >= 0; index -= 1) {
    const reaction = rawReactions[index]
    if (reaction && String(reaction.userId) === userId) {
      return reaction.emoji
    }
  }
  return undefined
}

export const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000

export const formatMessageSidebarPreview = (
  content: string,
  poll?: { question: string } | null,
): string => {
  const trimmed = content.trim()
  if (poll?.question && (!trimmed || trimmed === poll.question)) {
    return `[Bình chọn] ${poll.question}`
  }
  return trimmed
}

const ARCHIVE_URL_REGEX = /(https?:\/\/[^\s]+|\/calendar\/shared\/[A-Za-z0-9_-]+|\/notes\/[0-9a-fA-F]{24})/gu

export interface ArchivableMessage {
  _id: unknown
  senderId: unknown
  content: string
  isDeletedByAdmin?: boolean
  isRecalled?: boolean
  createdAt?: Date
}

export const buildArchiveResponse = (
  rawMessages: readonly ArchivableMessage[],
  attachmentMessages: ReadonlyArray<ArchivableMessage & { attachmentId?: unknown }>,
  attachments: ReadonlyMap<string, ChatMessageAttachment>,
  usersById: ReadonlyMap<string, ChatUserSummary>,
): ChatArchiveResponse => {
  const links: ChatArchiveLinkItem[] = []
  const shared: ChatArchiveAttachmentItem[] = []

  for (const message of attachmentMessages) {
    const attachment = attachments.get(String(message.attachmentId))
    if (message.isDeletedByAdmin || message.isRecalled || !message.createdAt || !attachment) continue
    const senderId = String(message.senderId)
    shared.push({
      messageId: String(message._id),
      attachment,
      sender: usersById.get(senderId) ?? fallbackChatUserSummary(senderId),
      createdAt: message.createdAt.toISOString(),
    })
  }

  for (const message of rawMessages) {
    if (message.isDeletedByAdmin || message.isRecalled || !message.createdAt) continue
    const messageId = String(message._id)
    const senderId = String(message.senderId)
    const sender = usersById.get(senderId) ?? fallbackChatUserSummary(senderId)
    const createdAt = message.createdAt.toISOString()

    const matchedUrls = message.content.match(ARCHIVE_URL_REGEX) ?? []
    for (const rawUrl of new Set(matchedUrls)) {
      links.push({
        messageId,
        url: rawUrl,
        isSharedEvent: rawUrl.includes('/calendar/shared/'),
        sender,
        createdAt,
      })
    }
  }

  return {
    links,
    images: shared.filter((item) => item.attachment.kind === 'image'),
    files: shared.filter((item) => item.attachment.kind === 'file'),
  }
}
