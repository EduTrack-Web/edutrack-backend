import type { Types } from 'mongoose'

import { chatMessagesRepository } from '@/modules/chat/repositories/chat-messages.repository.js'
import {
  chatReportsRepository,
  type PersistedMessageSnapshot,
} from '@/modules/chat/repositories/chat-reports.repository.js'
import { directConversationsRepository } from '@/modules/chat/repositories/direct-conversations.repository.js'
import { loadAttachmentsFor } from '@/modules/chat/services/chat-attachments.service.js'
import type {
  CreateMessageReportInput,
  CreateSubjectReportInput,
} from '@/modules/chat/validations/chat-reports.validation.js'
import { AppError } from '@/shared/errors/app-error.js'

type NewReport = Omit<Parameters<typeof chatReportsRepository.createPendingReport>[0], 'reporterId'>

const attachmentSnapshot = async (message: PersistedMessageSnapshot): Promise<string> => {
  const attachment = [...(await loadAttachmentsFor([message])).values()][0]
  return attachment
    ? `[${attachment.kind === 'image' ? 'Ảnh' : 'Tệp'}] ${attachment.originalName}`
    : '[Tin nhắn không có nội dung chữ]'
}

const submitReport = async (reporterId: string, report: NewReport, duplicateMessage: string) => {
  const pending = await chatReportsRepository.findPendingReport(report.targetType, report.targetId)
  if (!pending) {
    const created = await chatReportsRepository.createPendingReport({ ...report, reporterId })
    return { reportId: String(created._id), reportCount: 1 }
  }
  if (pending.reporters.some((entry) => String(entry.userId) === reporterId)) {
    throw new AppError(409, 'ALREADY_REPORTED', duplicateMessage)
  }
  const reportCount = await chatReportsRepository.appendReporterToPendingReport(pending._id, {
    userId: reporterId,
    reasonCategory: report.reasonCategory,
    description: report.description,
  })
  return { reportId: String(pending._id), reportCount }
}

export const chatReportsService = {
  reportMessage: async (reporterId: string, input: CreateMessageReportInput) => {
    let message: PersistedMessageSnapshot
    let conversationId: Types.ObjectId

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

    return submitReport(reporterId, {
      targetType: input.targetType,
      targetId: input.messageId,
      conversationId,
      reportedUserId: message.senderId,
      contentSnapshot: message.content.trim() || await attachmentSnapshot(message),
      messageCreatedAt: message.createdAt ?? new Date(),
      reasonCategory: input.reasonCategory,
      description: input.description,
    }, 'Bạn đã gửi báo cáo cho tin nhắn này và đang chờ quản trị viên xử lý.')
  },

  reportSubject: async (reporterId: string, input: CreateSubjectReportInput) => {
    const { targetType, targetId, reasonCategory, description } = input
    const duplicateMessage = targetType === 'user'
      ? 'Bạn đã báo cáo tài khoản này và đang chờ quản trị viên xử lý.'
      : 'Bạn đã báo cáo nhóm này và đang chờ quản trị viên xử lý.'

    if (targetType === 'user') {
      if (targetId === reporterId) {
        throw new AppError(400, 'CANNOT_REPORT_SELF', 'Bạn không thể tự báo cáo chính mình.')
      }
      const target = await chatReportsRepository.findActiveUserById(targetId)
      if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
      return submitReport(reporterId, {
        targetType,
        targetId,
        reportedUserId: target._id,
        contentSnapshot: `${target.fullName} (@${target.username})`,
        messageCreatedAt: new Date(),
        reasonCategory,
        description,
      }, duplicateMessage)
    }

    const [group, membership] = await Promise.all([
      chatReportsRepository.findActiveGroupById(targetId),
      chatMessagesRepository.findMembership(targetId, reporterId),
    ])
    if (!group || !membership) {
      throw new AppError(404, 'CHAT_GROUP_NOT_FOUND', 'Không tìm thấy nhóm trò chuyện.')
    }
    if (String(group.ownerId) === reporterId) {
      throw new AppError(400, 'CANNOT_REPORT_SELF', 'Bạn không thể tự báo cáo nhóm của mình.')
    }
    return submitReport(reporterId, {
      targetType,
      targetId,
      conversationId: group._id,
      reportedUserId: group.ownerId,
      contentSnapshot: [group.name, group.description].filter(Boolean).join('\n'),
      messageCreatedAt: new Date(),
      reasonCategory,
      description,
    }, duplicateMessage)
  },
}
