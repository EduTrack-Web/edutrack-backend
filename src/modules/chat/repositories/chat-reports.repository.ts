import { Types } from 'mongoose'

import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import type {
  ReportReasonCategory,
  ReportTargetType,
} from '@/modules/chat/validations/chat-reports.validation.js'

export interface PersistedMessageSnapshot {
  _id: Types.ObjectId
  senderId: Types.ObjectId
  content: string
  createdAt: Date
  isDeletedByAdmin?: boolean
  isRecalled?: boolean
  groupId?: Types.ObjectId
  conversationId?: Types.ObjectId
  attachmentId?: Types.ObjectId | null
}

export const chatReportsRepository = {
  findGroupMessageById: (messageId: string) =>
    ChatMessageModel.findById(messageId).lean<PersistedMessageSnapshot | null>(),

  findDirectMessageById: (messageId: string) =>
    DirectChatMessageModel.findById(messageId).lean<PersistedMessageSnapshot | null>(),

  findActiveUserById: (userId: string) =>
    UserModel.findOne({ _id: userId, status: 'active' })
      .select('fullName username')
      .lean<{ _id: Types.ObjectId; fullName: string; username: string } | null>(),

  findActiveGroupById: (groupId: string) =>
    ChatGroupModel.findOne({ _id: groupId, status: 'active' })
      .select('name description ownerId')
      .lean<{ _id: Types.ObjectId; name: string; description: string; ownerId: Types.ObjectId } | null>(),

  findPendingReport: (targetType: ReportTargetType, targetId: string) =>
    ViolationReportModel.findOne({
      targetType,
      targetId: new Types.ObjectId(targetId),
      status: 'pending',
    }),

  appendReporterToPendingReport: async (
    reportId: Types.ObjectId,
    entry: {
      userId: string
      reasonCategory: ReportReasonCategory
      description?: string
    },
  ): Promise<number> => {
    const updated = await ViolationReportModel.findByIdAndUpdate(
      reportId,
      {
        $push: {
          reporters: {
            userId: new Types.ObjectId(entry.userId),
            reasonCategory: entry.reasonCategory,
            ...(entry.description ? { description: entry.description } : {}),
            reportedAt: new Date(),
          },
        },
        $inc: { reportCount: 1 },
      },
      { returnDocument: 'after' },
    ).select('reportCount')

    return updated?.reportCount ?? 1
  },

  createPendingReport: (input: {
    targetType: ReportTargetType
    targetId: string
    conversationId?: Types.ObjectId
    reportedUserId: Types.ObjectId
    contentSnapshot: string
    messageCreatedAt: Date
    reporterId: string
    reasonCategory: ReportReasonCategory
    description?: string
  }) =>
    ViolationReportModel.create({
      targetType: input.targetType,
      targetId: new Types.ObjectId(input.targetId),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      reportedUserId: input.reportedUserId,
      contentSnapshot: input.contentSnapshot,
      messageCreatedAt: input.messageCreatedAt,
      status: 'pending',
      reporters: [
        {
          userId: new Types.ObjectId(input.reporterId),
          reasonCategory: input.reasonCategory,
          ...(input.description ? { description: input.description } : {}),
          reportedAt: new Date(),
        },
      ],
      reportCount: 1,
    }),
}
