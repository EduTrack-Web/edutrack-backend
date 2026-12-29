import type { RequestHandler, Response } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import {
  CHAT_SOCKET_SERVER_KEY,
  publishChatRequestsChanged,
  type ChatSocketServer,
} from '@/modules/chat/realtime/chat.realtime.js'
import { chatRequestsService } from '@/modules/chat/services/chat-requests.service.js'
import { chatService } from '@/modules/chat/services/chat.service.js'
import type { ChatRequestsChangedEvent } from '@/modules/chat/types/chat.types.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

const publishFriendRequestChange = (
  response: Response,
  userIds: readonly string[],
  action: ChatRequestsChangedEvent['action'],
): void => publishChatRequestsChanged(
  response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined,
  userIds,
  { kind: 'friend', action },
)

export const getUnseenChatRequestCount: RequestHandler = async (_request, response) => {
  const unseenCount = await chatRequestsService.countUnseen(userIdFrom(response.locals))
  response.json({ success: true, data: { unseenCount } })
}

export const markChatRequestsSeen: RequestHandler = async (_request, response) => {
  await chatRequestsService.markSeen(userIdFrom(response.locals))
  response.json({ success: true, data: { unseenCount: 0 } })
}

export const getChannels: RequestHandler = async (_request, response) => {
  const channels = await chatService.getUserChannels(userIdFrom(response.locals))
  response.json({ success: true, data: { channels } })
}

export const getFriends: RequestHandler = async (request, response) => {
  const friends = await chatService.getFriends(userIdFrom(response.locals), request.query.q)
  response.json({ success: true, data: { friends } })
}

export const searchFriendUsers: RequestHandler = async (request, response) => {
  const users = await chatService.searchUsers(userIdFrom(response.locals), request.query.q)
  response.json({ success: true, data: { users } })
}

export const getChatUserProfile: RequestHandler = async (request, response) => {
  const profile = await chatService.getUserProfile(
    userIdFrom(response.locals),
    pathValue(request.params.userId),
  )
  response.json({ success: true, data: { profile } })
}

export const getFriendRequests: RequestHandler = async (_request, response) => {
  const requests = await chatService.getFriendRequests(userIdFrom(response.locals))
  response.json({ success: true, data: { requests } })
}

export const sendFriendRequest: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const friendRequest = await chatService.sendFriendRequest(userId, request.body)
  await chatRequestsService.notifyFriendRequest(userId, friendRequest.user.id, friendRequest.id)
  publishFriendRequestChange(response, [userId, friendRequest.user.id], 'sent')
  response.status(201).json({
    success: true,
    data: { request: friendRequest },
    message: 'Đã gửi lời mời kết bạn.',
  })
}

export const acceptFriendRequest: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const requestId = pathValue(request.params.requestId)
  const friend = await chatService.acceptFriendRequest(userId, requestId)
  await chatRequestsService.markHandled(userId, 'friend_request', requestId)
  publishFriendRequestChange(response, [userId, friend.id], 'accepted')
  response.json({ success: true, data: { friend }, message: 'Đã chấp nhận lời mời kết bạn.' })
}

export const declineFriendRequest: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const requestId = pathValue(request.params.requestId)
  const { requesterId } = await chatService.declineFriendRequest(userId, requestId)
  await chatRequestsService.markHandled(userId, 'friend_request', requestId)
  publishFriendRequestChange(response, [userId, requesterId], 'declined')
  response.json({ success: true, data: {}, message: 'Đã từ chối lời mời kết bạn.' })
}

export const revokeFriendRequest: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const requestId = pathValue(request.params.requestId)
  const { recipientId } = await chatService.revokeFriendRequest(userId, requestId)
  await chatRequestsService.removeNotification(recipientId, 'friend_request', requestId)
  publishFriendRequestChange(response, [userId, recipientId], 'revoked')
  response.json({ success: true, data: {}, message: 'Đã thu hồi lời mời kết bạn.' })
}

export const getBlockedUsers: RequestHandler = async (_request, response) => {
  const users = await chatService.getBlockedUsers(userIdFrom(response.locals))
  response.json({ success: true, data: { users } })
}

export const blockUser: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const user = await chatService.blockUser(userId, request.body)
  await chatRequestsService.removeFriendRequestsBetween(userId, user.id)
  publishFriendRequestChange(response, [userId, user.id], 'revoked')
  response.status(201).json({
    success: true,
    data: { user },
    message: 'Đã chặn người dùng và hủy quan hệ bạn bè hiện có.',
  })
}

export const unblockUser: RequestHandler = async (request, response) => {
  await chatService.unblockUser(
    userIdFrom(response.locals),
    pathValue(request.params.userId),
  )
  response.json({ success: true, data: {}, message: 'Đã bỏ chặn người dùng.' })
}
