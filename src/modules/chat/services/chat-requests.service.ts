import { ChatGroupInvitationModel } from '@/modules/chat/models/chat-group-invitation.model.js'
import { chatPreferencesRepository } from '@/modules/chat/repositories/chat-preferences.repository.js'
import { chatRepository } from '@/modules/chat/repositories/chat.repository.js'
import { chatService } from '@/modules/chat/services/chat.service.js'
import { directConversationsService } from '@/modules/chat/services/direct-conversations.service.js'
import type { DirectChatMessageItem } from '@/modules/chat/types/chat.types.js'
import { notificationRepository } from '@/modules/notifications/repositories/notification.repository.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'

type RequestNotificationType = 'friend_request' | 'group_invitation'

const REQUESTS_LINK = '/chat/requests'

export const chatRequestsService = {
  async countUnseen(userId: string): Promise<number> {
    const [preference, friendRequests] = await Promise.all([
      chatPreferencesRepository.findByUserId(userId),
      chatService.getFriendRequests(userId),
    ])
    const seenAt = preference?.requestsSeenAt?.getTime() ?? 0
    return friendRequests
      .filter((item) => item.direction === 'incoming' && Date.parse(item.createdAt) > seenAt)
      .length
  },

  async markSeen(userId: string): Promise<void> {
    await Promise.all([
      chatPreferencesRepository.markRequestsSeen(userId, new Date()),
      notificationRepository.markTypesAsRead(userId, ['friend_request', 'group_invitation']),
    ])
  },

  async notifyFriendRequest(requesterId: string, recipientId: string, requestId: string): Promise<void> {
    const requester = await chatRepository.findActiveUserById(requesterId)
    if (!requester) return
    await notificationService.createNotification({
      userId: recipientId,
      type: 'friend_request',
      title: `Lời mời kết bạn: ${requester.fullName}`,
      message: `${requester.fullName} (@${requester.username}) đã gửi cho bạn lời mời kết bạn.`,
      link: REQUESTS_LINK,
      metadata: { requestId, senderId: requesterId, senderName: requester.fullName, senderUsername: requester.username },
    })
  },

  async deliverGroupInvitation(
    invitation: { id: string; inviteeId: string; groupId: string; groupName: string },
    inviter: { id: string; fullName: string },
  ): Promise<{ message: DirectChatMessageItem; participantId: string } | null> {
    try {
      const stored = await ChatGroupInvitationModel.findOne({ _id: invitation.id, status: 'pending' }).lean()
      if (!stored) return null
      const result = await directConversationsService.createGroupInvitationMessage({
        inviterId: inviter.id,
        inviteeId: invitation.inviteeId,
        invitationId: invitation.id,
        groupId: invitation.groupId,
        groupName: invitation.groupName,
        invitedAt: stored.updatedAt,
      })
      if (!result) return null
      await notificationRepository.deleteByRequest(invitation.inviteeId, 'group_invitation', invitation.id)
      await notificationService.createNotification({
        userId: invitation.inviteeId,
        type: 'group_invitation',
        title: `Lời mời vào nhóm: ${invitation.groupName}`,
        message: `${inviter.fullName} đã mời bạn tham gia nhóm "${invitation.groupName}".`,
        link: REQUESTS_LINK,
        metadata: {
          requestId: invitation.id,
          senderId: inviter.id,
          senderName: inviter.fullName,
          groupName: invitation.groupName,
        },
      })
      return result
    } catch (error) {
      console.error('[ChatRequestsService] Không gửi được lời mời nhóm:', error)
      return null
    }
  },

  async findInviteeId(invitationId: string): Promise<string | null> {
    const invitation = await ChatGroupInvitationModel.findOne({ _id: invitationId, status: 'pending' })
      .select('inviteeId')
      .lean()
      .catch(() => null)
    return invitation ? String(invitation.inviteeId) : null
  },

  markInvitationsFromSenderRead: (userId: string, senderId: string) =>
    notificationRepository.markSenderAsRead(userId, 'group_invitation', senderId),

  async removeFriendRequestsBetween(userId: string, otherUserId: string): Promise<void> {
    await Promise.all([
      notificationRepository.deleteBySender(userId, 'friend_request', otherUserId),
      notificationRepository.deleteBySender(otherUserId, 'friend_request', userId),
    ])
  },

  markHandled: (userId: string, type: RequestNotificationType, requestId: string) =>
    notificationRepository.markRequestAsRead(userId, type, requestId),

  removeNotification: (userId: string, type: RequestNotificationType, requestId: string) =>
    notificationRepository.deleteByRequest(userId, type, requestId),
}
