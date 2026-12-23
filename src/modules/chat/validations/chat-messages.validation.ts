import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  CHAT_MESSAGE_CLIENT_ID_MAX_LENGTH,
  CHAT_MESSAGE_CLIENT_ID_MIN_LENGTH,
  CHAT_MESSAGE_MAX_MENTIONS,
  CHAT_MESSAGE_REACTION_EMOJIS,
  CHAT_MESSAGE_TEXT_MAX_LENGTH,
  CHAT_POLL_MAX_OPTIONS,
  CHAT_POLL_MIN_OPTIONS,
  CHAT_POLL_OPTION_MAX_LENGTH,
  CHAT_POLL_QUESTION_MAX_LENGTH,
  type ChatMessageReactionEmoji,
} from '@/modules/chat/config/chat.config.js'
import type { ChatMessagePoll } from '@/modules/chat/types/chat.types.js'

export interface CreateChatMessageInput {
  content: string
  clientMessageId: string
  poll?: ChatMessagePoll
  replyToMessageId?: string
  mentionUserIds: string[]
}

export interface UpdateChatMessageInput {
  content: string
}

export interface ToggleChatMessageReactionInput {
  emoji: ChatMessageReactionEmoji
}

const clientMessageIdPattern = /^[A-Za-z0-9_-]+$/u
const reactionEmojiSet = new Set<string>(CHAT_MESSAGE_REACTION_EMOJIS)

export const validateCreateChatMessage = (
  rawInput: unknown,
  options: { hasAttachment?: boolean } = {},
): CreateChatMessageInput => {
  const input = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput)
    ? rawInput as Record<string, unknown>
    : {}
  const fieldErrors: Record<string, string> = {}

  let poll: ChatMessagePoll | undefined
  if (input.poll !== undefined && input.poll !== null) {
    if (typeof input.poll !== 'object' || Array.isArray(input.poll)) {
      fieldErrors.poll = 'Thông tin bình chọn không hợp lệ.'
    } else {
      const candidatePoll = input.poll as Record<string, unknown>
      const question = typeof candidatePoll.question === 'string'
        ? candidatePoll.question.trim().replace(/\s+/gu, ' ')
        : ''
      const allowsMultiple = Boolean(candidatePoll.allowsMultiple)
      const rawOptions = Array.isArray(candidatePoll.options) ? candidatePoll.options : []
      const cleanedOptions: string[] = []
      const seenOptions = new Set<string>()
      let hasDuplicateOption = false
      for (const opt of rawOptions) {
        if (typeof opt !== 'string') continue
        const trimmed = opt.trim().replace(/\s+/gu, ' ')
        if (!trimmed) continue
        const key = trimmed.toLowerCase()
        if (seenOptions.has(key)) {
          hasDuplicateOption = true
        } else {
          seenOptions.add(key)
          cleanedOptions.push(trimmed)
        }
      }
      if (!question || Array.from(question).length > CHAT_POLL_QUESTION_MAX_LENGTH) {
        fieldErrors.poll = `Câu hỏi bình chọn phải từ 1 đến ${CHAT_POLL_QUESTION_MAX_LENGTH} ký tự.`
      } else if (
        cleanedOptions.length < CHAT_POLL_MIN_OPTIONS
        || cleanedOptions.length > CHAT_POLL_MAX_OPTIONS
        || cleanedOptions.some((opt) => Array.from(opt).length > CHAT_POLL_OPTION_MAX_LENGTH)
      ) {
        fieldErrors.poll = `Cần từ ${CHAT_POLL_MIN_OPTIONS} đến ${CHAT_POLL_MAX_OPTIONS} lựa chọn hợp lệ (tối đa ${CHAT_POLL_OPTION_MAX_LENGTH} ký tự).`
      } else if (hasDuplicateOption) {
        // US-64.AC2: phương án trùng bị từ chối, không loại âm thầm.
        fieldErrors.poll = 'Các lựa chọn bình chọn không được trùng nhau.'
      } else {
        poll = {
          question,
          allowsMultiple,
          isClosed: false,
          options: cleanedOptions.map((text, idx) => ({
            id: `opt_${idx + 1}`,
            text,
            voterIds: [],
          })),
        }
      }
    }
  }

  const rawContent = typeof input.content === 'string' ? input.content.trim() : ''
  const content = rawContent || (poll ? poll.question : '')
  const contentLength = Array.from(content).length
  if (!content && !poll && !options.hasAttachment) {
    fieldErrors.content = 'Vui lòng nhập nội dung tin nhắn hoặc đính kèm tệp.'
  } else if (contentLength > CHAT_MESSAGE_TEXT_MAX_LENGTH) {
    fieldErrors.content = `Nội dung tin nhắn không được vượt quá ${CHAT_MESSAGE_TEXT_MAX_LENGTH.toLocaleString('vi-VN')} ký tự.`
  }

  const clientMessageId = typeof input.clientMessageId === 'string' ? input.clientMessageId.trim() : ''
  if (
    clientMessageId.length < CHAT_MESSAGE_CLIENT_ID_MIN_LENGTH
    || clientMessageId.length > CHAT_MESSAGE_CLIENT_ID_MAX_LENGTH
    || !clientMessageIdPattern.test(clientMessageId)
  ) {
    fieldErrors.clientMessageId = 'Mã gửi tin nhắn không hợp lệ.'
  }

  let replyToMessageId: string | undefined
  if (input.replyToMessageId !== undefined && input.replyToMessageId !== null && input.replyToMessageId !== '') {
    if (typeof input.replyToMessageId !== 'string' || !isValidObjectId(input.replyToMessageId.trim())) {
      fieldErrors.replyToMessageId = 'Tin nhắn cần trả lời không hợp lệ.'
    } else {
      replyToMessageId = input.replyToMessageId.trim()
    }
  }

  const mentionUserIds: string[] = []
  if (input.mentionUserIds !== undefined && input.mentionUserIds !== null) {
    if (!Array.isArray(input.mentionUserIds)) {
      fieldErrors.mentionUserIds = 'Danh sách thành viên được nhắc tên không hợp lệ.'
    } else {
      const seen = new Set<string>()
      let hasInvalidMention = false
      for (const item of input.mentionUserIds) {
        if (typeof item !== 'string' || !isValidObjectId(item.trim())) {
          hasInvalidMention = true
          break
        }
        const normalizedId = item.trim()
        if (!seen.has(normalizedId)) {
          seen.add(normalizedId)
          mentionUserIds.push(normalizedId)
        }
      }
      if (hasInvalidMention) {
        fieldErrors.mentionUserIds = 'Danh sách thành viên được nhắc tên không hợp lệ.'
      } else if (mentionUserIds.length > CHAT_MESSAGE_MAX_MENTIONS) {
        fieldErrors.mentionUserIds = `Chỉ có thể nhắc tên tối đa ${CHAT_MESSAGE_MAX_MENTIONS} thành viên mỗi tin nhắn.`
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu tin nhắn không hợp lệ.', fieldErrors)
  }

  return {
    content,
    clientMessageId,
    ...(poll ? { poll } : {}),
    ...(replyToMessageId ? { replyToMessageId } : {}),
    mentionUserIds,
  }
}

export const validatePollVoteInput = (rawInput: unknown): { optionIds: string[] } => {
  const input = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput)
    ? rawInput as Record<string, unknown>
    : {}
  if (!Array.isArray(input.optionIds)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Lựa chọn bình chọn không hợp lệ.', {
      optionIds: 'Lựa chọn bình chọn không hợp lệ.',
    })
  }
  const optionIds = [...new Set(
    input.optionIds
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean),
  )]
  return { optionIds }
}

export const validateUpdateChatMessage = (rawInput: unknown): UpdateChatMessageInput => {
  const input = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput)
    ? rawInput as Record<string, unknown>
    : {}
  const content = typeof input.content === 'string' ? input.content.trim() : ''
  const contentLength = Array.from(content).length
  if (!content) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu tin nhắn không hợp lệ.', {
      content: 'Nội dung tin nhắn không được để trống.',
    })
  }
  if (contentLength > CHAT_MESSAGE_TEXT_MAX_LENGTH) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu tin nhắn không hợp lệ.', {
      content: `Nội dung tin nhắn không được vượt quá ${CHAT_MESSAGE_TEXT_MAX_LENGTH.toLocaleString('vi-VN')} ký tự.`,
    })
  }
  return { content }
}

export const validateToggleChatMessageReaction = (rawInput: unknown): ToggleChatMessageReactionInput => {
  const input = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput)
    ? rawInput as Record<string, unknown>
    : {}
  const emoji = typeof input.emoji === 'string' ? input.emoji.trim() : ''
  if (!reactionEmojiSet.has(emoji)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Biểu tượng cảm xúc không hợp lệ.', {
      emoji: 'Biểu tượng cảm xúc không được hỗ trợ.',
    })
  }
  return { emoji: emoji as ChatMessageReactionEmoji }
}
