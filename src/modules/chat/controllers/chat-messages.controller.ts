import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import {
  CHAT_SOCKET_SERVER_KEY,
  publishChatMessage,
  publishChatMessagePinUpdated,
  publishChatMessagePoll,
  publishChatMessageReaction,
  publishChatMessageUpdated,
  publishConversationCleared,
  publishConversationUpdated,
  type ChatSocketServer,
} from '@/modules/chat/realtime/chat.realtime.js'
import { chatAttachmentsFrom } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { splitChatMessageBatch } from '@/modules/chat/services/chat-message-batch.js'
import { formatMessageSidebarPreview } from '@/modules/chat/services/chat-message-helpers.js'
import { chatMessagesService } from '@/modules/chat/services/chat-messages.service.js'
import type { ChatMessageItem } from '@/modules/chat/types/chat.types.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

export const getChatGroupMessages: RequestHandler = async (request, response) => {
  const page = await chatMessagesService.getMessages(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    request.query.cursor,
    request.query.anchor,
  )
  response.json({ success: true, data: page })
}

export const createChatGroupMessage: RequestHandler = async (request, response) => {
  const senderId = userIdFrom(response.locals)
  const groupId = pathValue(request.params.groupId)
  const messages: ChatMessageItem[] = []
  let hasCreated = false
  for (const part of splitChatMessageBatch(request.body, chatAttachmentsFrom(request))) {
    const result = await chatMessagesService.createMessage(senderId, groupId, part.input, part.file)
    messages.push(result.message)
    hasCreated ||= result.created
    if (result.created) {
      const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
      if (io) {
        publishChatMessage(io, result.message)
        publishConversationUpdated(io, result.memberUserIds, {
          conversationType: 'group',
          conversationId: result.message.groupId,
          ...(result.groupName ? { conversationName: result.groupName } : {}),
          lastMessage: {
            id: result.message.id,
            ...(result.message.attachment ? { attachment: result.message.attachment } : {}),
            content: formatMessageSidebarPreview(
              result.message.content,
              result.message.poll,
            ),
            sender: result.message.sender,
            isOwn: false,
            createdAt: result.message.createdAt,
          },
          updatedAt: result.message.createdAt,
          ...(result.message.mentions && result.message.mentions.length > 0
            ? { mentionedUserIds: result.message.mentions.map((member) => member.id) }
            : {}),
        })
      }
    }
  }
  response.status(hasCreated ? 201 : 200).json({
    success: true,
    data: { message: messages[0], messages },
  })
}

export const editChatGroupMessage: RequestHandler = async (request, response) => {
  const groupId = pathValue(request.params.groupId)
  const message = await chatMessagesService.editMessage(
    userIdFrom(response.locals),
    groupId,
    pathValue(request.params.messageId),
    request.body,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessageUpdated(io, {
      conversationType: 'group',
      conversationId: groupId,
      message,
    })
  }
  response.json({ success: true, data: { message } })
}

export const recallChatGroupMessage: RequestHandler = async (request, response) => {
  const groupId = pathValue(request.params.groupId)
  const message = await chatMessagesService.recallMessage(
    userIdFrom(response.locals),
    groupId,
    pathValue(request.params.messageId),
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessageUpdated(io, {
      conversationType: 'group',
      conversationId: groupId,
      message,
    })
  }
  response.json({ success: true, data: { message } })
}

export const deleteChatGroupMessageForMe: RequestHandler = async (request, response) => {
  const result = await chatMessagesService.deleteMessageForMe(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    pathValue(request.params.messageId),
  )
  response.json({ success: true, data: result })
}

export const clearChatGroupHistoryForMe: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const cleared = await chatMessagesService.clearHistoryForMe(userId, pathValue(request.params.groupId))
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishConversationCleared(io, userId, cleared)
  response.json({ success: true, data: cleared })
}

export const getChatGroupPinnedMessages: RequestHandler = async (request, response) => {
  const pinnedMessages = await chatMessagesService.getPinnedMessages(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
  )
  response.json({ success: true, data: { pinnedMessages } })
}

export const pinChatGroupMessage: RequestHandler = async (request, response) => {
  const groupId = pathValue(request.params.groupId)
  const messageId = pathValue(request.params.messageId)
  const { pinnedMessage, actor } = await chatMessagesService.pinMessage(
    userIdFrom(response.locals),
    groupId,
    messageId,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessagePinUpdated(io, {
      conversationType: 'group',
      conversationId: groupId,
      messageId,
      isPinned: true,
      actor,
      pinnedMessage,
    })
  }
  response.status(201).json({ success: true, data: { pinnedMessage } })
}

export const unpinChatGroupMessage: RequestHandler = async (request, response) => {
  const groupId = pathValue(request.params.groupId)
  const messageId = pathValue(request.params.messageId)
  const { actor } = await chatMessagesService.unpinMessage(
    userIdFrom(response.locals),
    groupId,
    messageId,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishChatMessagePinUpdated(io, {
      conversationType: 'group',
      conversationId: groupId,
      messageId,
      isPinned: false,
      actor,
    })
  }
  response.json({ success: true, data: { messageId } })
}

export const getChatGroupArchive: RequestHandler = async (request, response) => {
  const archive = await chatMessagesService.getArchive(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
  )
  response.json({ success: true, data: archive })
}

export const toggleChatGroupMessageReaction: RequestHandler = async (request, response) => {
  const result = await chatMessagesService.toggleReaction(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    pathValue(request.params.messageId),
    request.body,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishChatMessageReaction(io, result)
  response.json({ success: true, data: result })
}

export const voteChatGroupPoll: RequestHandler = async (request, response) => {
  const result = await chatMessagesService.votePoll(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    pathValue(request.params.messageId),
    request.body,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishChatMessagePoll(io, result)
  response.json({ success: true, data: result })
}

export const closeChatGroupPoll: RequestHandler = async (request, response) => {
  const result = await chatMessagesService.closePoll(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    pathValue(request.params.messageId),
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishChatMessagePoll(io, result)
  response.json({ success: true, data: result })
}
