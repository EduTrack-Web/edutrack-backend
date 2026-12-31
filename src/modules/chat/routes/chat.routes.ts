import type { RequestHandler } from 'express'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import multer, { MulterError } from 'multer'
import { AppError } from '@/shared/errors/app-error.js'
import { authenticate } from '@/shared/middleware/authenticate.js'
import { requireCsrf } from '@/shared/middleware/csrf.js'
import {
  acceptFriendRequest,
  blockUser,
  declineFriendRequest,
  getBlockedUsers,
  getChannels,
  getChatUserProfile,
  getFriendRequests,
  getUnseenChatRequestCount,
  markChatRequestsSeen,
  getFriends,
  revokeFriendRequest,
  searchFriendUsers,
  sendFriendRequest,
  unblockUser,
} from '@/modules/chat/controllers/chat.controller.js'
import {
  acceptChatGroupInvitation,
  addChatGroupMembers,
  approveChatGroupJoinRequest,
  cancelChatGroupInvitation,
  createChatGroup,
  createChatGroupInviteLink,
  declineChatGroupInvitation,
  getChatGroup,
  getChatGroups,
  getMyGroupInvitations,
  joinChatGroupByInvite,
  leaveChatGroup,
  markChatGroupAsRead,
  previewChatGroupInvite,
  rejectChatGroupJoinRequest,
  removeChatGroupMember,
  updateChatGroup,
  updateChatGroupMemberRole,
  uploadChatGroupAvatar,
} from '@/modules/chat/controllers/chat-groups.controller.js'
import {
  clearChatGroupHistoryForMe,
  closeChatGroupPoll,
  createChatGroupMessage,
  deleteChatGroupMessageForMe,
  editChatGroupMessage,
  getChatGroupArchive,
  getChatGroupMessages,
  getChatGroupPinnedMessages,
  pinChatGroupMessage,
  recallChatGroupMessage,
  toggleChatGroupMessageReaction,
  unpinChatGroupMessage,
  voteChatGroupPoll,
} from '@/modules/chat/controllers/chat-messages.controller.js'
import {
  getChatPreferences,
  markChatComposerGuideSeen,
  updateChatPreferences,
} from '@/modules/chat/controllers/chat-preferences.controller.js'
import {
  clearDirectConversationHistoryForMe,
  createDirectConversationMessage,
  deleteDirectConversationMessageForMe,
  editDirectConversationMessage,
  getDirectConversation,
  getDirectConversationArchive,
  getDirectConversationMessages,
  getDirectConversationPinnedMessages,
  getDirectConversations,
  markDirectConversationAsRead,
  openSelfDirectConversation,
  pinDirectConversationMessage,
  recallDirectConversationMessage,
  toggleDirectConversationMessageReaction,
  unpinDirectConversationMessage,
} from '@/modules/chat/controllers/direct-conversations.controller.js'
import { searchChatMessages } from '@/modules/chat/controllers/chat-search.controller.js'
import { reportChatMessage, reportChatSubject } from '@/modules/chat/controllers/chat-reports.controller.js'
import { getChatAttachment } from '@/modules/chat/controllers/chat-attachments.controller.js'
import { parseOptionalChatAttachment } from '@/modules/chat/services/chat-attachment-storage.service.js'

export const chatRouter = Router()
const uploadGroupAvatar = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new AppError(422, 'INVALID_FILE_TYPE', 'Định dạng ảnh không được hỗ trợ. Vui lòng chọn JPG, PNG hoặc WebP.'))
    }
  },
})

const uploadGroupAvatarMiddleware: RequestHandler = (request, response, next) => {
  uploadGroupAvatar.single('avatar')(request, response, (error: unknown) => {
    if (error instanceof MulterError) {
      next(
        new AppError(
          400,
          error.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
          error.code === 'LIMIT_FILE_SIZE'
            ? 'Ảnh tải lên tối đa 10MB. Vui lòng chọn ảnh có dung lượng nhỏ hơn.'
            : 'Tệp tải lên không hợp lệ.',
        ),
      )
      return
    }
    next(error)
  })
}
const chatSearchLimiter = rateLimit({
  windowMs: 60 * 1_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      code: 'CHAT_SEARCH_RATE_LIMITED',
      message: 'Bạn tìm kiếm quá nhanh. Vui lòng thử lại sau.',
    })
  },
})

chatRouter.use(authenticate)
chatRouter.get('/messages', chatSearchLimiter, searchChatMessages)
chatRouter.post('/messages/report', requireCsrf, reportChatMessage)
chatRouter.post('/reports', requireCsrf, reportChatSubject)
chatRouter.get('/groups', getChatGroups)
chatRouter.post('/groups', requireCsrf, createChatGroup)
chatRouter.get('/groups/:groupId', getChatGroup)
chatRouter.patch('/groups/:groupId', requireCsrf, updateChatGroup)
chatRouter.put('/groups/:groupId/avatar', requireCsrf, uploadGroupAvatarMiddleware, uploadChatGroupAvatar)
chatRouter.post('/groups/:groupId/members', requireCsrf, addChatGroupMembers)
chatRouter.delete('/groups/:groupId/members/me', requireCsrf, leaveChatGroup)
chatRouter.patch('/groups/:groupId/members/:memberId', requireCsrf, updateChatGroupMemberRole)
chatRouter.delete('/groups/:groupId/members/:memberId', requireCsrf, removeChatGroupMember)
chatRouter.delete('/groups/:groupId/invitations/:invitationId', requireCsrf, cancelChatGroupInvitation)
chatRouter.post('/groups/:groupId/join-requests/:requestId/approve', requireCsrf, approveChatGroupJoinRequest)
chatRouter.post('/groups/:groupId/join-requests/:requestId/reject', requireCsrf, rejectChatGroupJoinRequest)
chatRouter.post('/groups/:groupId/read', requireCsrf, markChatGroupAsRead)
chatRouter.delete('/groups/:groupId/history/me', requireCsrf, clearChatGroupHistoryForMe)
chatRouter.get('/groups/:groupId/pinned-messages', getChatGroupPinnedMessages)
chatRouter.get('/groups/:groupId/archive', getChatGroupArchive)
chatRouter.get('/groups/:groupId/messages', getChatGroupMessages)
chatRouter.post('/groups/:groupId/messages', requireCsrf, parseOptionalChatAttachment, createChatGroupMessage)
chatRouter.patch('/groups/:groupId/messages/:messageId', requireCsrf, editChatGroupMessage)
chatRouter.delete('/groups/:groupId/messages/:messageId', requireCsrf, recallChatGroupMessage)
chatRouter.delete('/groups/:groupId/messages/:messageId/me', requireCsrf, deleteChatGroupMessageForMe)
chatRouter.post('/groups/:groupId/messages/:messageId/pin', requireCsrf, pinChatGroupMessage)
chatRouter.delete('/groups/:groupId/messages/:messageId/pin', requireCsrf, unpinChatGroupMessage)
chatRouter.put('/groups/:groupId/messages/:messageId/reaction', requireCsrf, toggleChatGroupMessageReaction)
chatRouter.put('/groups/:groupId/messages/:messageId/poll/votes', requireCsrf, voteChatGroupPoll)
chatRouter.post('/groups/:groupId/messages/:messageId/poll/close', requireCsrf, closeChatGroupPoll)
chatRouter.post('/groups/:groupId/invite-links', requireCsrf, createChatGroupInviteLink)
chatRouter.get('/group-invitations', getMyGroupInvitations)
chatRouter.post('/group-invitations/:invitationId/acceptance', requireCsrf, acceptChatGroupInvitation)
chatRouter.delete('/group-invitations/:invitationId', requireCsrf, declineChatGroupInvitation)
chatRouter.get('/group-invitations/:token', previewChatGroupInvite)
chatRouter.post('/group-invitations/:token/membership', requireCsrf, joinChatGroupByInvite)
chatRouter.get('/direct-conversations', getDirectConversations)
chatRouter.post('/direct-conversations/self', requireCsrf, openSelfDirectConversation)
chatRouter.get('/direct-conversations/:conversationId', getDirectConversation)
chatRouter.post('/direct-conversations/:conversationId/read', requireCsrf, markDirectConversationAsRead)
chatRouter.delete('/direct-conversations/:conversationId/history/me', requireCsrf, clearDirectConversationHistoryForMe)
chatRouter.get('/direct-conversations/:conversationId/pinned-messages', getDirectConversationPinnedMessages)
chatRouter.get('/direct-conversations/:conversationId/archive', getDirectConversationArchive)
chatRouter.get('/direct-conversations/:conversationId/messages', getDirectConversationMessages)
chatRouter.post('/direct-conversations/:conversationId/messages', requireCsrf, parseOptionalChatAttachment, createDirectConversationMessage)
chatRouter.get('/attachments/:attachmentId', getChatAttachment)
chatRouter.patch('/direct-conversations/:conversationId/messages/:messageId', requireCsrf, editDirectConversationMessage)
chatRouter.delete('/direct-conversations/:conversationId/messages/:messageId', requireCsrf, recallDirectConversationMessage)
chatRouter.delete('/direct-conversations/:conversationId/messages/:messageId/me', requireCsrf, deleteDirectConversationMessageForMe)
chatRouter.post('/direct-conversations/:conversationId/messages/:messageId/pin', requireCsrf, pinDirectConversationMessage)
chatRouter.delete('/direct-conversations/:conversationId/messages/:messageId/pin', requireCsrf, unpinDirectConversationMessage)
chatRouter.put('/direct-conversations/:conversationId/messages/:messageId/reaction', requireCsrf, toggleDirectConversationMessageReaction)
chatRouter.get('/preferences', getChatPreferences)
chatRouter.patch('/preferences', requireCsrf, updateChatPreferences)
chatRouter.post('/composer-guide/seen', requireCsrf, markChatComposerGuideSeen)
chatRouter.get('/channels', getChannels)
chatRouter.get('/friendships', getFriends)
chatRouter.get('/friend-candidates', searchFriendUsers)
chatRouter.get('/users/:userId/profile', getChatUserProfile)
chatRouter.get('/friend-requests', getFriendRequests)
chatRouter.post('/friend-requests', requireCsrf, sendFriendRequest)
chatRouter.post('/friend-requests/:requestId/acceptance', requireCsrf, acceptFriendRequest)
chatRouter.delete('/received-friend-requests/:requestId', requireCsrf, declineFriendRequest)
chatRouter.delete('/sent-friend-requests/:requestId', requireCsrf, revokeFriendRequest)
chatRouter.get('/requests/unseen-count', getUnseenChatRequestCount)
chatRouter.post('/requests/seen', requireCsrf, markChatRequestsSeen)
chatRouter.get('/blocked-users', getBlockedUsers)
chatRouter.post('/blocked-users', requireCsrf, blockUser)
chatRouter.delete('/blocked-users/:userId', requireCsrf, unblockUser)
