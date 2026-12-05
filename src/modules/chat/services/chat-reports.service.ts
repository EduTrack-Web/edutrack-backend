import type { Types } from 'mongoose'

import { chatMessagesRepository } from '@/modules/chat/repositories/chat-messages.repository.js'
import {
  chatReportsRepository,
  type PersistedMessageSnapshot,
} from '@/modules/chat/repositories/chat-reports.repository.js'
import { directConversationsRepository } from '@/modules/chat/repositories/direct-conversations.repository.js'
import type { CreateMessageReportInput } from '@/modules/chat/validations/chat-reports.validation.js'
import { AppError } from '@/shared/errors/app-error.js'

export const chatReportsService = {
  reportMessage: async (reporterId: string, input: CreateMessageReportInput) => {
    let message: PersistedMessageSnapshot | null = null
    let conversationId: Types.ObjectId | null = null

    if (input.targetType === 'group_message') {
      const groupMessage = await chatReportsRepository.findGroupMessageById(input.messageId)
      if (!groupMessage || !groupMessage.groupId) {
        throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn cần báo cáo.')
      }
      const membership = await chatMessagesRepository.findMembership(
        String(groupMessage.groupId),
        reporterId,
      )
      if (!membership) {
        throw new AppError(403, 'FORBIDDEN_CHAT_REPORT', 'Bạn không có quyền báo cáo tin nhắn này.')
      }
      message = groupMessage
      conversationId = groupMessage.groupId
    } else {
      const directMessage = await chatReportsRepository.findDirectMessageById(input.messageId)
      if (!directMessage || !directMessage.conversationId) {
        throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn cần báo cáo.')
      }
      const conversation = await directConversationsRepository.findAcceptedConversationById(
        String(directMessage.conversationId),
        reporterId,
      )
      if (!conversation) {
        throw new AppError(403, 'FORBIDDEN_CHAT_REPORT', 'Bạn không có quyền báo cáo tin nhắn này.')
      }
      message = directMessage
      conversationId = directMessage.conversationId
    }

    if (message.isDeletedByAdmin || message.isRecalled) {
      throw new AppError(
        409,
        'MESSAGE_ALREADY_REMOVED',
        message.isRecalled
          ? 'Tin nhắn này đã được người gửi thu hồi.'
          : 'Tin nhắn này đã bị quản trị viên gỡ bỏ.',
      )
    }

    if (String(message.senderId) === reporterId) {
      throw new AppError(
        400,
        'CANNOT_REPORT_OWN_MESSAGE',
        'Bạn không thể tự báo cáo tin nhắn của chính mình.',
      )
    }

    const existingPending = await chatReportsRepository.findPendingReport(
      input.targetType,
      input.messageId,
    )

    if (existingPending) {
      const alreadyReported = existingPending.reporters.some(
        (entry) => String(entry.userId) === reporterId,
      )
      if (alreadyReported) {
        throw new AppError(
          409,
          'ALREADY_REPORTED',
          'Bạn đã gửi báo cáo cho tin nhắn này và đang chờ quản trị viên xử lý.',
        )
      }

      const reportCount = await chatReportsRepository.appendReporterToPendingReport(
        existingPending._id,
        {
          userId: reporterId,
          reasonCategory: input.reasonCategory,
          description: input.description,
        },
      )

      return {
        reportId: String(existingPending._id),
        reportCount,
      }
    }

    const created = await chatReportsRepository.createPendingReport({
      targetType: input.targetType,
      targetId: input.messageId,
      conversationId,
      reportedUserId: message.senderId,
      contentSnapshot: message.content,
      messageCreatedAt: message.createdAt ?? new Date(),
      reporterId,
      reasonCategory: input.reasonCategory,
      description: input.description,
    })

    return {
      reportId: String(created._id),
      reportCount: 1,
    }
  },
}
