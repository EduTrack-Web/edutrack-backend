import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import {
  CHAT_SOCKET_SERVER_KEY,
  publishConversationRead,
  publishGroupInvitationReceived,
  publishGroupMembershipAdded,
  publishGroupMembershipRemoved,
  type ChatSocketServer,
} from '@/modules/chat/realtime/chat.realtime.js'
import { chatGroupsService } from '@/modules/chat/services/chat-groups.service.js'
import type { ChatGroupSummary } from '@/modules/chat/types/chat.types.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

const toGroupSummary = (group: ChatGroupSummary, role: ChatGroupSummary['role']): ChatGroupSummary => ({
  id: group.id,
  name: group.name,
  description: group.description,
  ...(group.avatarUrl ? { avatarUrl: group.avatarUrl } : {}),
  role,
  memberCount: group.memberCount,
  pendingInvitationCount: group.pendingInvitationCount,
  unreadCount: 0,
  unreadMentionCount: 0,
  historyVisibility: group.historyVisibility,
  inviteLinksEnabled: group.inviteLinksEnabled,
  createdAt: group.createdAt,
  updatedAt: group.updatedAt,
})

export const createChatGroup: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const result = await chatGroupsService.createGroup(userId, request.body)
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    const owner = result.group.members.find((member) => member.user.id === userId)?.user
    const memberSummary = toGroupSummary(result.group, 'member')
    for (const member of result.group.members) {
      if (member.user.id !== userId) {
        publishGroupMembershipAdded(io, { group: memberSummary, userId: member.user.id })
      }
    }
    if (owner) {
      for (const invitation of result.group.invitations) {
        publishGroupInvitationReceived(io, {
          inviteeId: invitation.user.id,
          invitation: {
            id: invitation.id,
            createdAt: invitation.createdAt,
            group: {
              id: result.group.id,
              name: result.group.name,
              description: result.group.description,
              memberCount: result.group.memberCount,
              historyVisibility: result.group.historyVisibility,
            },
            invitedBy: owner,
          },
        })
      }
    }
  }
  response.status(201).json({
    success: true,
    data: result,
    message: 'Tạo nhóm trò chuyện thành công.',
  })
}

export const getChatGroups: RequestHandler = async (_request, response) => {
  const groups = await chatGroupsService.getGroups(userIdFrom(response.locals))
  response.json({ success: true, data: { groups } })
}

export const getChatGroup: RequestHandler = async (request, response) => {
  const group = await chatGroupsService.getGroup(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
  )
  response.json({ success: true, data: { group } })
}

export const updateChatGroup: RequestHandler = async (request, response) => {
  const group = await chatGroupsService.updateGroup(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    request.body,
  )
  response.json({
    success: true,
    data: { group },
    message: 'Đã cập nhật thông tin nhóm.',
  })
}

export const uploadChatGroupAvatar: RequestHandler = async (request, response) => {
  if (!request.file) {
    response.status(400).json({
      success: false,
      code: 'NO_FILE_UPLOADED',
      message: 'Vui lòng chọn một tệp ảnh để tải lên.',
    })
    return
  }
  const group = await chatGroupsService.uploadGroupAvatar(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    request.file,
  )
  response.json({
    success: true,
    data: { group },
    message: 'Đã cập nhật ảnh đại diện nhóm.',
  })
}

export const addChatGroupMembers: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const group = await chatGroupsService.addMembers(
    userId,
    pathValue(request.params.groupId),
    request.body,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    const requestedIds = new Set(
      Array.isArray((request.body as { participantIds?: unknown })?.participantIds)
        ? (request.body as { participantIds: unknown[] }).participantIds.filter((id): id is string => typeof id === 'string')
        : [],
    )
    const actor = group.members.find((member) => member.user.id === userId)?.user
    const memberSummary = toGroupSummary(group, 'member')
    for (const member of group.members) {
      if (member.user.id !== userId && requestedIds.has(member.user.id)) {
        publishGroupMembershipAdded(io, { group: memberSummary, userId: member.user.id })
      }
    }
    if (actor) {
      for (const invitation of group.invitations) {
        if (requestedIds.has(invitation.user.id)) {
          publishGroupInvitationReceived(io, {
            inviteeId: invitation.user.id,
            invitation: {
              id: invitation.id,
              createdAt: invitation.createdAt,
              group: {
                id: group.id,
                name: group.name,
                description: group.description,
                memberCount: group.memberCount,
                historyVisibility: group.historyVisibility,
              },
              invitedBy: actor,
            },
          })
        }
      }
    }
  }
  response.status(201).json({
    success: true,
    data: { group },
    message: 'Đã thêm thành viên / gửi lời mời vào nhóm.',
  })
}

export const updateChatGroupMemberRole: RequestHandler = async (request, response) => {
  const group = await chatGroupsService.updateMemberRole(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    pathValue(request.params.memberId),
    request.body,
  )
  response.json({
    success: true,
    data: { group },
    message: 'Đã cập nhật vai trò thành viên.',
  })
}

export const removeChatGroupMember: RequestHandler = async (request, response) => {
  const groupId = pathValue(request.params.groupId)
  const memberId = pathValue(request.params.memberId)
  const group = await chatGroupsService.removeMember(
    userIdFrom(response.locals),
    groupId,
    memberId,
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishGroupMembershipRemoved(io, groupId, memberId)
  response.json({
    success: true,
    data: { group },
    message: 'Đã xóa thành viên khỏi nhóm.',
  })
}

export const leaveChatGroup: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const groupId = pathValue(request.params.groupId)
  await chatGroupsService.leaveGroup(userId, groupId)
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) publishGroupMembershipRemoved(io, groupId, userId)
  response.json({
    success: true,
    data: null,
    message: 'Bạn đã rời khỏi nhóm trò chuyện.',
  })
}

export const createChatGroupInviteLink: RequestHandler = async (request, response) => {
  const invite = await chatGroupsService.createInviteLink(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
  )
  response.status(201).json({
    success: true,
    data: { invite },
    message: 'Đã tạo liên kết tham gia nhóm mới.',
  })
}

export const previewChatGroupInvite: RequestHandler = async (request, response) => {
  const invite = await chatGroupsService.previewInvite(
    userIdFrom(response.locals),
    pathValue(request.params.token),
  )
  response.json({ success: true, data: { invite } })
}

export const joinChatGroupByInvite: RequestHandler = async (request, response) => {
  const group = await chatGroupsService.joinByInvite(
    userIdFrom(response.locals),
    pathValue(request.params.token),
    request.body,
  )
  if (group.pendingApproval) {
    response.status(202).json({
      success: true,
      data: { pendingApproval: true, group },
      message: 'Đã gửi yêu cầu tham gia nhóm. Vui lòng chờ Trưởng nhóm hoặc Phó nhóm duyệt.',
    })
    return
  }
  response.status(201).json({
    success: true,
    data: { pendingApproval: false, group },
    message: 'Tham gia nhóm thành công.',
  })
}

export const cancelChatGroupInvitation: RequestHandler = async (request, response) => {
  const group = await chatGroupsService.cancelInvitation(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    pathValue(request.params.invitationId),
  )
  response.json({
    success: true,
    data: { group },
    message: 'Đã hủy lời mời tham gia nhóm.',
  })
}

export const approveChatGroupJoinRequest: RequestHandler = async (request, response) => {
  const groupId = pathValue(request.params.groupId)
  const { group, approvedUserId } = await chatGroupsService.approveJoinRequest(
    userIdFrom(response.locals),
    groupId,
    pathValue(request.params.requestId),
  )
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishGroupMembershipAdded(io, {
      group: toGroupSummary(group, 'member'),
      userId: approvedUserId,
    })
  }
  response.json({
    success: true,
    data: { group },
    message: 'Đã duyệt thành viên vào nhóm.',
  })
}

export const rejectChatGroupJoinRequest: RequestHandler = async (request, response) => {
  const group = await chatGroupsService.rejectJoinRequest(
    userIdFrom(response.locals),
    pathValue(request.params.groupId),
    pathValue(request.params.requestId),
  )
  response.json({
    success: true,
    data: { group },
    message: 'Đã từ chối yêu cầu tham gia nhóm.',
  })
}

export const markChatGroupAsRead: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const groupId = pathValue(request.params.groupId)
  const result = await chatGroupsService.markAsRead(userId, groupId)
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (io) {
    publishConversationRead(io, [userId], {
      conversationType: 'group',
      conversationId: groupId,
      userId,
      readAt: result.readAt,
    })
  }
  response.json({ success: true, data: result })
}

export const getMyGroupInvitations: RequestHandler = async (_request, response) => {
  const invitations = await chatGroupsService.getMyInvitations(userIdFrom(response.locals))
  response.json({ success: true, data: { invitations } })
}

export const acceptChatGroupInvitation: RequestHandler = async (request, response) => {
  const group = await chatGroupsService.acceptInvitationById(
    userIdFrom(response.locals),
    pathValue(request.params.invitationId),
  )
  response.status(201).json({
    success: true,
    data: { group },
    message: 'Đã tham gia nhóm trò chuyện.',
  })
}

export const declineChatGroupInvitation: RequestHandler = async (request, response) => {
  await chatGroupsService.declineInvitationById(
    userIdFrom(response.locals),
    pathValue(request.params.invitationId),
  )
  response.json({
    success: true,
    data: null,
    message: 'Đã từ chối lời mời tham gia nhóm.',
  })
}
