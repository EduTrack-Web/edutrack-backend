import type { Server as HttpServer } from 'node:http'

import { Server } from 'socket.io'

import { env } from '@/config/env.js'
import { AppError } from '@/shared/errors/app-error.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { verifyAccessToken } from '@/modules/auth/services/token.service.js'
import { formatMessageSidebarPreview } from '@/modules/chat/services/chat-message-helpers.js'
import { chatMessagesService } from '@/modules/chat/services/chat-messages.service.js'
import { chatPreferencesService } from '@/modules/chat/services/chat-preferences.service.js'
import { directConversationsService } from '@/modules/chat/services/direct-conversations.service.js'
import { onNotificationCreated, onNotificationsChanged } from '@/modules/notifications/services/notification.service.js'
import type {
  ChatConversationClearedEvent,
  ChatConversationReadEvent,
  ChatConversationUpdatedEvent,
  ChatGroupInvitationReceivedEvent,
  ChatGroupMembershipAddedEvent,
  ChatGroupMembershipRemovedEvent,
  ChatGroupUpdatedEvent,
  ChatMessageItem,
  ChatMessagePinUpdatedEvent,
  ChatMessagePollUpdatedEvent,
  ChatMessageReactionUpdatedEvent,
  ChatMessageUpdatedEvent,
  ChatPresenceItem,
  ChatRequestsChangedEvent,
  ChatTypingEvent,
  DirectChatMessageItem,
  DirectMessageReactionUpdatedEvent,
  UserProfileUpdatedEvent,
} from '@/modules/chat/types/chat.types.js'

export const CHAT_SOCKET_SERVER_KEY = 'chatSocketServer'
export const CHAT_SOCKET_PATH = '/api/v1/socket.io'

interface JoinGroupPayload {
  groupId: string
}

interface JoinDirectConversationPayload {
  conversationId: string
}

interface TypingPayload {
  conversationType: 'group' | 'direct'
  conversationId: string
}

interface SocketAcknowledgement {
  success: boolean
  code?: string
  message?: string
}

interface ClientToServerEvents {
  'chat:join-group': (
    payload: unknown,
    acknowledge?: (result: SocketAcknowledgement) => void,
  ) => void
  'chat:leave-group': (payload: unknown) => void
  'chat:join-direct-conversation': (
    payload: unknown,
    acknowledge?: (result: SocketAcknowledgement) => void,
  ) => void
  'chat:leave-direct-conversation': (payload: unknown) => void
  'chat:typing-start': (payload: unknown) => void
  'chat:typing-stop': (payload: unknown) => void
}

interface ServerToClientEvents {
  'notification:created': () => void
  'notification:changed': () => void
  'chat:message-created': (message: ChatMessageItem) => void
  'chat:message-updated': (payload: ChatMessageUpdatedEvent) => void
  'chat:message-reaction-updated': (payload: ChatMessageReactionUpdatedEvent) => void
  'chat:message-pin-updated': (payload: ChatMessagePinUpdatedEvent) => void
  'chat:message-poll-updated': (payload: ChatMessagePollUpdatedEvent) => void
  'chat:direct-message-created': (message: DirectChatMessageItem) => void
  'chat:direct-message-reaction-updated': (payload: DirectMessageReactionUpdatedEvent) => void
  'chat:conversation-updated': (payload: ChatConversationUpdatedEvent) => void
  'chat:conversation-read': (payload: ChatConversationReadEvent) => void
  'chat:conversation-cleared': (payload: ChatConversationClearedEvent) => void
  'chat:group-membership-removed': (payload: ChatGroupMembershipRemovedEvent) => void
  'chat:group-updated': (payload: ChatGroupUpdatedEvent) => void
  'chat:group-membership-added': (payload: ChatGroupMembershipAddedEvent) => void
  'chat:group-invitation-received': (payload: ChatGroupInvitationReceivedEvent) => void
  'chat:requests-changed': (payload: ChatRequestsChangedEvent) => void
  'chat:typing': (payload: ChatTypingEvent) => void
  'chat:presence-changed': (presence: ChatPresenceItem) => void
  'user:profile-updated': (payload: UserProfileUpdatedEvent) => void
}

interface SocketData {
  userId: string
  fullName?: string
  joinedRooms?: Set<string>
}

export type ChatSocketServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>

const groupRoom = (groupId: string): string => `chat:group:${groupId}`
const directConversationRoom = (conversationId: string): string => `chat:direct:${conversationId}`
const userRoom = (userId: string): string => `chat:user:${userId}`

const socketIdsByUserId = new Map<string, Set<string>>()
const hiddenPresenceUserIds = new Set<string>()

export const isChatUserOnline = (userId: string): boolean =>
  !hiddenPresenceUserIds.has(userId) && (socketIdsByUserId.get(userId)?.size ?? 0) > 0

export const getOnlineChatUsersCount = (): number => socketIdsByUserId.size

const registerOnlineSocket = (userId: string, socketId: string): boolean => {
  const socketIds = socketIdsByUserId.get(userId) ?? new Set<string>()
  const wasOffline = socketIds.size === 0
  socketIds.add(socketId)
  socketIdsByUserId.set(userId, socketIds)
  return wasOffline
}

const unregisterOnlineSocket = (userId: string, socketId: string): boolean => {
  const socketIds = socketIdsByUserId.get(userId)
  if (!socketIds) return false
  socketIds.delete(socketId)
  if (socketIds.size > 0) return false
  socketIdsByUserId.delete(userId)
  return true
}

const readCookie = (header: string | undefined, name: string): string | undefined => {
  if (!header) return undefined
  for (const pair of header.split(';')) {
    const separatorIndex = pair.indexOf('=')
    if (separatorIndex < 0) continue
    const key = pair.slice(0, separatorIndex).trim()
    if (key !== name) continue
    const value = pair.slice(separatorIndex + 1).trim()
    try {
      return decodeURIComponent(value)
    } catch {
      return undefined
    }
  }
  return undefined
}

const parseJoinPayload = (value: unknown): JoinGroupPayload | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const groupId = (value as Record<string, unknown>).groupId
  return typeof groupId === 'string' ? { groupId } : null
}

const parseDirectConversationPayload = (value: unknown): JoinDirectConversationPayload | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const conversationId = (value as Record<string, unknown>).conversationId
  return typeof conversationId === 'string' ? { conversationId } : null
}

const parseTypingPayload = (value: unknown): TypingPayload | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  if (
    (candidate.conversationType === 'group' || candidate.conversationType === 'direct')
    && typeof candidate.conversationId === 'string'
    && candidate.conversationId.length > 0
  ) {
    return {
      conversationType: candidate.conversationType,
      conversationId: candidate.conversationId,
    }
  }
  return null
}

let activeChatIo: ChatSocketServer | null = null

export const createChatSocketServer = (httpServer: HttpServer): ChatSocketServer => {
  const io: ChatSocketServer = new Server(httpServer, {
    path: CHAT_SOCKET_PATH,
    cors: { origin: env.clientOrigins, credentials: true },
    // CORS không áp dụng cho WebSocket nên phải tự chặn trang web lạ dùng cookie của người dùng.
    allowRequest: ({ headers }, callback) => callback(null, !headers.origin || env.clientOrigins.includes(headers.origin)),
  })
  activeChatIo = io
  onNotificationCreated((userId) => { io.to(userRoom(userId)).emit('notification:created') })
  onNotificationsChanged((userId) => { io.to(userRoom(userId)).emit('notification:changed') })

  io.use(async (socket, next) => {
    const token = readCookie(socket.handshake.headers.cookie, 'edutrack_access')
    if (!token) {
      next(new Error('AUTHENTICATION_REQUIRED'))
      return
    }
    try {
      const payload = verifyAccessToken(token)
      const user = await UserModel.findById(payload.userId).select('status').lean()
      if (!user || user.status !== 'active') {
        next(new Error('ACCOUNT_NOT_ACTIVE'))
        return
      }
      socket.data.userId = payload.userId
      next()
    } catch {
      next(new Error('INVALID_ACCESS_TOKEN'))
    }
  })

  io.on('connection', (socket) => {
    const userId = socket.data.userId
    socket.data.joinedRooms = new Set<string>()
    void socket.join(userRoom(userId))

    const isFirstSocket = registerOnlineSocket(userId, socket.id)
    void Promise.all([
      chatPreferencesService.getVisibilityByUserIds([userId]).catch(() => new Map()),
      UserModel.findById(userId).select('fullName').lean().catch(() => null),
    ]).then(([visibilityMap, userDoc]) => {
      if (userDoc && typeof userDoc === 'object' && 'fullName' in userDoc && typeof userDoc.fullName === 'string') {
        socket.data.fullName = userDoc.fullName
      }
      const showActivity = visibilityMap.get(userId)?.showActivityStatus ?? true
      if (!showActivity) {
        hiddenPresenceUserIds.add(userId)
      } else {
        hiddenPresenceUserIds.delete(userId)
        if (isFirstSocket) {
          emitPresenceToVisibleUsers(io, { userId, isOnline: true })
        }
      }
    })

    socket.on('disconnect', () => {
      if (!unregisterOnlineSocket(userId, socket.id)) return
      const lastActiveAt = new Date()
      if (!hiddenPresenceUserIds.has(userId)) {
        emitPresenceToVisibleUsers(io, {
          userId,
          isOnline: false,
          lastActiveAt: lastActiveAt.toISOString(),
        })
      }
      void UserModel.updateOne(
        { _id: userId },
        { $set: { lastActiveAt } },
      ).catch(() => undefined)
    })

    socket.on('chat:join-group', async (rawPayload, acknowledge) => {
      const payload = parseJoinPayload(rawPayload)
      if (!payload) {
        acknowledge?.({ success: false, code: 'VALIDATION_ERROR', message: 'Nhóm trò chuyện không hợp lệ.' })
        return
      }
      try {
        await chatMessagesService.assertMembership(userId, payload.groupId)
        const room = groupRoom(payload.groupId)
        await socket.join(room)
        socket.data.joinedRooms?.add(room)
        acknowledge?.({ success: true })
      } catch (error) {
        const appError = error instanceof AppError ? error : null
        acknowledge?.({
          success: false,
          code: appError?.code ?? 'CHAT_SOCKET_ERROR',
          message: appError?.message ?? 'Không thể kết nối cuộc trò chuyện.',
        })
      }
    })

    socket.on('chat:leave-group', (rawPayload) => {
      const payload = parseJoinPayload(rawPayload)
      if (payload) {
        const room = groupRoom(payload.groupId)
        socket.data.joinedRooms?.delete(room)
        void socket.leave(room)
      }
    })

    socket.on('chat:join-direct-conversation', async (rawPayload, acknowledge) => {
      const payload = parseDirectConversationPayload(rawPayload)
      if (!payload) {
        acknowledge?.({ success: false, code: 'VALIDATION_ERROR', message: 'Cuộc trò chuyện không hợp lệ.' })
        return
      }
      try {
        await directConversationsService.assertParticipant(userId, payload.conversationId)
        const room = directConversationRoom(payload.conversationId)
        await socket.join(room)
        socket.data.joinedRooms?.add(room)
        acknowledge?.({ success: true })
      } catch (error) {
        const appError = error instanceof AppError ? error : null
        acknowledge?.({
          success: false,
          code: appError?.code ?? 'CHAT_SOCKET_ERROR',
          message: appError?.message ?? 'Không thể kết nối cuộc trò chuyện.',
        })
      }
    })

    socket.on('chat:leave-direct-conversation', (rawPayload) => {
      const payload = parseDirectConversationPayload(rawPayload)
      if (payload) {
        const room = directConversationRoom(payload.conversationId)
        socket.data.joinedRooms?.delete(room)
        void socket.leave(room)
      }
    })

    const emitTyping = (rawPayload: unknown, isTyping: boolean) => {
      const payload = parseTypingPayload(rawPayload)
      if (!payload) return
      const room = payload.conversationType === 'group'
        ? groupRoom(payload.conversationId)
        : directConversationRoom(payload.conversationId)
      if (!socket.data.joinedRooms?.has(room)) return
      socket.to(room).emit('chat:typing', {
        conversationType: payload.conversationType,
        conversationId: payload.conversationId,
        userId,
        fullName: socket.data.fullName ?? 'Thành viên',
        isTyping,
      })
    }

    socket.on('chat:typing-start', (rawPayload) => emitTyping(rawPayload, true))
    socket.on('chat:typing-stop', (rawPayload) => emitTyping(rawPayload, false))
  })

  return io
}

const emitPresenceToVisibleUsers = (
  io: ChatSocketServer,
  payload: { userId: string; isOnline: boolean; lastActiveAt?: string },
): void => {
  for (const [recipientUserId, sockets] of socketIdsByUserId) {
    if (hiddenPresenceUserIds.has(recipientUserId)) continue
    for (const socketId of sockets) {
      io.to(socketId).emit('chat:presence-changed', payload)
    }
  }
}

export const publishUserPresenceVisibility = (
  io: ChatSocketServer | undefined,
  userId: string,
  showActivityStatus: boolean,
): void => {
  if (showActivityStatus) {
    hiddenPresenceUserIds.delete(userId)
    if (io && (socketIdsByUserId.get(userId)?.size ?? 0) > 0) {
      emitPresenceToVisibleUsers(io, { userId, isOnline: true })
    }
  } else {
    hiddenPresenceUserIds.add(userId)
    if (io) {
      emitPresenceToVisibleUsers(io, { userId, isOnline: false })
    }
  }
}

export const publishChatMessage = (io: ChatSocketServer, message: ChatMessageItem): void => {
  io.to(groupRoom(message.groupId)).emit('chat:message-created', message)
}

export const publishChatMessageReaction = (
  io: ChatSocketServer,
  payload: ChatMessageReactionUpdatedEvent,
): void => {
  io.to(groupRoom(payload.groupId)).emit('chat:message-reaction-updated', payload)
}

export const publishDirectChatMessage = (
  io: ChatSocketServer,
  message: DirectChatMessageItem,
): void => {
  io.to(directConversationRoom(message.conversationId)).emit('chat:direct-message-created', message)
}

export const publishDirectMessageReaction = (
  io: ChatSocketServer,
  payload: DirectMessageReactionUpdatedEvent,
): void => {
  io.to(directConversationRoom(payload.conversationId)).emit('chat:direct-message-reaction-updated', payload)
}

export const publishConversationUpdated = (
  io: ChatSocketServer,
  recipientUserIds: readonly string[],
  payload: ChatConversationUpdatedEvent,
): void => {
  for (const recipientId of new Set(recipientUserIds)) {
    io.to(userRoom(recipientId)).emit('chat:conversation-updated', payload)
  }
}

export const publishConversationRead = (
  io: ChatSocketServer,
  recipientUserIds: readonly string[],
  payload: ChatConversationReadEvent,
): void => {
  const room = payload.conversationType === 'group'
    ? groupRoom(payload.conversationId)
    : directConversationRoom(payload.conversationId)
  io.to(room).emit('chat:conversation-read', payload)
  for (const recipientId of new Set(recipientUserIds)) {
    io.to(userRoom(recipientId)).emit('chat:conversation-read', payload)
  }
}

export const publishConversationCleared = (
  io: ChatSocketServer,
  userId: string,
  payload: ChatConversationClearedEvent,
): void => {
  io.to(userRoom(userId)).emit('chat:conversation-cleared', payload)
}

export const publishChatMessageUpdated = (
  io: ChatSocketServer,
  payload: ChatMessageUpdatedEvent,
): void => {
  const room = payload.conversationType === 'group'
    ? groupRoom(payload.conversationId)
    : directConversationRoom(payload.conversationId)
  io.to(room).emit('chat:message-updated', payload)
}

export const publishChatMessagePinUpdated = (
  io: ChatSocketServer,
  payload: ChatMessagePinUpdatedEvent,
): void => {
  const room = payload.conversationType === 'group'
    ? groupRoom(payload.conversationId)
    : directConversationRoom(payload.conversationId)
  io.to(room).emit('chat:message-pin-updated', payload)
}

export const publishChatMessagePoll = (
  io: ChatSocketServer,
  payload: ChatMessagePollUpdatedEvent,
): void => {
  io.to(groupRoom(payload.groupId)).emit('chat:message-poll-updated', payload)
}

export const publishGroupMembershipRemoved = (
  io: ChatSocketServer,
  groupId: string,
  userId: string,
): void => {
  io.in(userRoom(userId)).socketsLeave(groupRoom(groupId))
  io.to(userRoom(userId)).emit('chat:group-membership-removed', { groupId, userId })
}

export const publishGroupUpdated = (
  io: ChatSocketServer | undefined,
  payload: ChatGroupUpdatedEvent,
  memberIds: readonly string[] = [],
): void => {
  io?.to([groupRoom(payload.groupId), ...memberIds.map(userRoom)]).emit('chat:group-updated', payload)
}

export const publishGroupMembershipAdded = (
  io: ChatSocketServer,
  payload: ChatGroupMembershipAddedEvent,
): void => {
  io.to(userRoom(payload.userId)).emit('chat:group-membership-added', payload)
}

export const publishGroupInvitationReceived = (
  io: ChatSocketServer,
  payload: ChatGroupInvitationReceivedEvent,
): void => {
  io.to(userRoom(payload.inviteeId)).emit('chat:group-invitation-received', payload)
}

export const publishChatRequestsChanged = (
  io: ChatSocketServer | undefined,
  recipientUserIds: readonly string[],
  payload: ChatRequestsChangedEvent,
): void => {
  for (const recipientId of new Set(recipientUserIds)) {
    io?.to(userRoom(recipientId)).emit('chat:requests-changed', payload)
  }
}

export const publishNewDirectMessage = (
  io: ChatSocketServer,
  message: DirectChatMessageItem,
  participantId: string,
): void => {
  publishDirectChatMessage(io, message)
  publishConversationUpdated(io, [message.sender.id, participantId], {
    conversationType: 'direct',
    conversationId: message.conversationId,
    lastMessage: {
      id: message.id,
      ...(message.attachment ? { attachment: message.attachment } : {}),
      ...(message.groupInvitation ? { invitedGroupName: message.groupInvitation.groupName } : {}),
      content: formatMessageSidebarPreview(message.content),
      sender: message.sender,
      isOwn: false,
      createdAt: message.createdAt,
    },
    updatedAt: message.createdAt,
  })
}

export const publishUserProfileUpdated = (
  recipientUserIds: readonly string[],
  payload: UserProfileUpdatedEvent,
): void => {
  if (!activeChatIo || recipientUserIds.length === 0) return
  for (const socketId of socketIdsByUserId.get(payload.userId) ?? []) {
    const socket = activeChatIo.sockets.sockets.get(socketId)
    if (socket) socket.data.fullName = payload.fullName
  }
  activeChatIo.to(recipientUserIds.map(userRoom)).emit('user:profile-updated', payload)
}

export const disconnectChatUserSockets = (userId: string): void => {
  activeChatIo?.in(userRoom(userId)).disconnectSockets(true)
}
