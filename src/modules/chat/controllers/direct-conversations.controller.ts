import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import {
  CHAT_SOCKET_SERVER_KEY,
  isChatUserOnline,
  publishChatMessagePinUpdated,
  publishChatMessageUpdated,
  publishConversationCleared,
  publishConversationRead,
  publishNewDirectMessage,
  publishDirectMessageReaction,
  type ChatSocketServer,
} from '@/modules/chat/realtime/chat.realtime.js'
import { chatAttachmentsFrom } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { splitChatMessageBatch } from '@/modules/chat/services/chat-message-batch.js'
import { chatRequestsService } from '@/modules/chat/services/chat-requests.service.js'
import { directConversationsService } from '@/modules/chat/services/direct-conversations.service.js'
import type { DirectChatMessageItem } from '@/modules/chat/types/chat.types.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

const withCurrentPresence = <T extends { isStranger?: boolean; participant: { id: string; isOnline: boolean } }>(
  conversation: T,
): T => ({
  ...conversation,
  participant: {
    ...conversation.participant,
    isOnline: !conversation.isStranger && isChatUserOnline(conversation.participant.id),
  },
})

export const getDirectConversations: RequestHandler = async (_request, response) => {
  const conversations = await directConversationsService.getConversations(userIdFrom(response.locals))
  response.json({ success: true, data: { conversations: conversations.map(withCurrentPresence) } })
}

export const openSelfDirectConversation: RequestHandler = async (_request, response) => {
  const conversation = await directConversationsService.openSelfConversation(userIdFrom(response.locals))
  response.status(200).json({ success: true, data: { conversation: withCurrentPresence(conversation) } })
}

export const getDirectConversation: RequestHandler = async (request, response) => {
  const conversation = await directConversationsService.getConversation(
    userIdFrom(response.locals),
    pathValue(request.params.conversationId),
  )
  response.json({ success: true, data: { conversation: withCurrentPresence(conversation) } })
}

export const getDirectConversationMessages: RequestHandler = async (request, response) => {
  const page = await directConversationsService.getMessages(
    userIdFrom(response.locals),
    pathValue(request.params.conversationId),
    request.query.cursor,
    request.query.anchor,
  )
  response.json({ success: true, data: page })
}

export const createDirectConversationMessage: RequestHandler = async (request, response) => {
  const senderId = userIdFrom(response.locals)
  const conversationId = pathValue(request.params.conversationId)
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  const messages: DirectChatMessageItem[] = []
  let hasCreated = false
  for (const part of splitChatMessageBatch(request.body, chatAttachmentsFrom(request))) {
    const result = await directConversationsService.createMessage(senderId, conversationId, part.input, part.file)
    messages.push(result.message)
    hasCreated ||= result.created
    if (result.created && io) publishNewDirectMessage(io, result.message, result.participantId)
  }
  response.status(hasCreated ? 201 : 200).json({
    success: true,
    data: { message: messages[0], messages },
  })
}

export const editDirectConversationMessage: RequestHandler = async (request, response) => {
  const conversationId = pathValue(request.params.conversationId)
  const result = await directConversationsService.editMessage(
    userIdFrom(response.locals),
    conversationId,
    pathValue(request.params.messageId),
    request.body,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessageUpdated(io, {
      conversationType: 'direct',
      conversationId,
      message: result.message,
    })
  }
  response.json({ success: true, data: { message: result.message } })
}

export const recallDirectConversationMessage: RequestHandler = async (request, response) => {
  const conversationId = pathValue(request.params.conversationId)
  const result = await directConversationsService.recallMessage(
    userIdFrom(response.locals),
    conversationId,
    pathValue(request.params.messageId),
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessageUpdated(io, {
      conversationType: 'direct',
      conversationId,
      message: result.message,
    })
  }
  response.json({ success: true, data: { message: result.message } })
}

export const deleteDirectConversationMessageForMe: RequestHandler = async (request, response) => {
  const result = await directConversationsService.deleteMessageForMe(
    userIdFrom(response.locals),
    pathValue(request.params.conversationId),
    pathValue(request.params.messageId),
  )
  response.json({ success: true, data: result })
}

export const clearDirectConversationHistoryForMe: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const cleared = await directConversationsService.clearHistoryForMe(userId, pathValue(request.params.conversationId))
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishConversationCleared(io, userId, cleared)
  response.json({ success: true, data: cleared })
}

export const getDirectConversationPinnedMessages: RequestHandler = async (request, response) => {
  const pinnedMessages = await directConversationsService.getPinnedMessages(
    userIdFrom(response.locals),
    pathValue(request.params.conversationId),
  )
  response.json({ success: true, data: { pinnedMessages } })
}

export const pinDirectConversationMessage: RequestHandler = async (request, response) => {
  const conversationId = pathValue(request.params.conversationId)
  const messageId = pathValue(request.params.messageId)
  const { pinnedMessage, actor } = await directConversationsService.pinMessage(
    userIdFrom(response.locals),
    conversationId,
    messageId,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessagePinUpdated(io, {
      conversationType: 'direct',
      conversationId,
      messageId,
      isPinned: true,
      actor,
      pinnedMessage,
    })
  }
  response.status(201).json({ success: true, data: { pinnedMessage } })
}

export const unpinDirectConversationMessage: RequestHandler = async (request, response) => {
  const conversationId = pathValue(request.params.conversationId)
  const messageId = pathValue(request.params.messageId)
  const { actor } = await directConversationsService.unpinMessage(
    userIdFrom(response.locals),
    conversationId,
    messageId,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessagePinUpdated(io, {
      conversationType: 'direct',
      conversationId,
      messageId,
      isPinned: false,
      actor,
    })
  }
  response.json({ success: true, data: { messageId } })
}

export const getDirectConversationArchive: RequestHandler = async (request, response) => {
  const archive = await directConversationsService.getArchive(
    userIdFrom(response.locals),
    pathValue(request.params.conversationId),
  )
  response.json({ success: true, data: archive })
}

export const toggleDirectConversationMessageReaction: RequestHandler = async (request, response) => {
  const result = await directConversationsService.toggleReaction(
    userIdFrom(response.locals),
    pathValue(request.params.conversationId),
    pathValue(request.params.messageId),
    request.body,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishDirectMessageReaction(io, result)
  response.json({ success: true, data: result })
}

export const markDirectConversationAsRead: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const conversationId = pathValue(request.params.conversationId)
  const result = await directConversationsService.markAsRead(userId, conversationId)
  if (result.isStranger) await chatRequestsService.markInvitationsFromSenderRead(userId, result.participantId)
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    const recipients = result.shareReadReceipt ? [userId, result.participantId] : [userId]
    publishConversationRead(io, recipients, {
      conversationType: 'direct',
      conversationId,
      userId,
      readAt: result.readAt,
    })
  }
  response.json({ success: true, data: { readAt: result.readAt } })
}
