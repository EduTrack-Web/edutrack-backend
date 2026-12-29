import { Types } from 'mongoose'

import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import type {
  AdminReportDetail,
  AdminReportListItem,
  AdminReportsQuery,
  AdminReportsSummary,
  ReportContextMessage,
  ReportUserBrief,
  ViolationReportStatus,
  ViolationResolutionAction,
} from '@/modules/admin/types/admin-reports.types.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import type { UserRole, UserStatus } from '@/modules/auth/types/auth.types.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import {
  isMessageReport,
  type ReportReasonCategory,
  type ReportMessageTargetType,
  type ReportTargetType,
} from '@/modules/chat/validations/chat-reports.validation.js'

const REMOVED_MESSAGE_PLACEHOLDER =
  '[Tin nhắn đã bị gỡ bởi quản trị viên do vi phạm quy tắc cộng đồng]'

interface RawReporterEntry {
  userId: Types.ObjectId
  reasonCategory: ReportReasonCategory
  description?: string
  reportedAt: Date
}

interface RawReportDoc {
  _id: Types.ObjectId
  targetType: ReportTargetType
  targetId: Types.ObjectId
  conversationId?: Types.ObjectId
  reportedUserId: Types.ObjectId
  contentSnapshot: string
  messageCreatedAt: Date
  status: ViolationReportStatus
  reporters: RawReporterEntry[]
  reportCount: number
  contentDeleted: boolean
  actionTaken: 'none' | ViolationResolutionAction
  resolutionNote?: string
  resolvedBy?: Types.ObjectId
  resolvedAt?: Date
  createdAt: Date
}

interface RawUserBriefDoc {
  _id: Types.ObjectId
  fullName: string
  username: string
  email: string
  role: UserRole
  status: UserStatus
}

interface RawChatMessageContextDoc {
  _id: Types.ObjectId
  senderId: Types.ObjectId
  content: string
  createdAt: Date
  isDeletedByAdmin?: boolean
}

const fallbackUserBrief = (id: string): ReportUserBrief => ({
  id,
  fullName: 'Người dùng không tồn tại',
  username: 'unknown',
  email: '',
})

const loadUsersMap = async (userIds: string[]): Promise<Map<string, ReportUserBrief>> => {
  const uniqueIds = Array.from(new Set(userIds.filter((id) => Types.ObjectId.isValid(id))))
  if (uniqueIds.length === 0) return new Map()

  const users = await UserModel.find({ _id: { $in: uniqueIds } })
    .select('fullName username email role status')
    .lean<RawUserBriefDoc[]>()

  const map = new Map<string, ReportUserBrief>()
  for (const user of users) {
    map.set(String(user._id), {
      id: String(user._id),
      fullName: user.fullName,
      username: user.username,
      email: user.email,
      role: user.role,
      status: user.status,
    })
  }
  return map
}

const toReportListItem = (
  doc: RawReportDoc,
  usersMap: Map<string, ReportUserBrief>,
): AdminReportListItem => {
  const reportedUserId = String(doc.reportedUserId)
  const primaryReasonCategory = doc.reporters[0]?.reasonCategory ?? 'other'

  return {
    id: String(doc._id),
    targetType: doc.targetType,
    targetId: String(doc.targetId),
    ...(doc.conversationId ? { conversationId: String(doc.conversationId) } : {}),
    contentSnapshot: doc.contentSnapshot,
    messageCreatedAt: doc.messageCreatedAt.toISOString(),
    status: doc.status,
    reportCount: doc.reportCount,
    primaryReasonCategory,
    contentDeleted: doc.contentDeleted,
    actionTaken: doc.actionTaken,
    ...(doc.resolutionNote ? { resolutionNote: doc.resolutionNote } : {}),
    ...(doc.resolvedAt ? { resolvedAt: doc.resolvedAt.toISOString() } : {}),
    createdAt: doc.createdAt.toISOString(),
    reportedUser: usersMap.get(reportedUserId) ?? fallbackUserBrief(reportedUserId),
    reportersCount: doc.reporters.length,
  }
}

const loadContextMessages = async (report: RawReportDoc): Promise<ReportContextMessage[]> => {
  if (!isMessageReport(report.targetType)) return []
  const anchorTime = report.messageCreatedAt
  const targetIdStr = String(report.targetId)

  let beforeDocs: RawChatMessageContextDoc[]
  let afterDocs: RawChatMessageContextDoc[]
  let targetDoc: RawChatMessageContextDoc | null

  if (report.targetType === 'group_message') {
    const [before, target, after] = await Promise.all([
      ChatMessageModel.find({
        groupId: report.conversationId,
        createdAt: { $lt: anchorTime },
      })
        .sort({ createdAt: -1 })
        .limit(3)
        .select('senderId content createdAt isDeletedByAdmin')
        .lean<RawChatMessageContextDoc[]>(),
      ChatMessageModel.findById(report.targetId)
        .select('senderId content createdAt isDeletedByAdmin')
        .lean<RawChatMessageContextDoc | null>(),
      ChatMessageModel.find({
        groupId: report.conversationId,
        createdAt: { $gt: anchorTime },
      })
        .sort({ createdAt: 1 })
        .limit(3)
        .select('senderId content createdAt isDeletedByAdmin')
        .lean<RawChatMessageContextDoc[]>(),
    ])
    beforeDocs = before.reverse()
    targetDoc = target
    afterDocs = after
  } else {
    const [before, target, after] = await Promise.all([
      DirectChatMessageModel.find({
        conversationId: report.conversationId,
        createdAt: { $lt: anchorTime },
      })
        .sort({ createdAt: -1 })
        .limit(3)
        .select('senderId content createdAt isDeletedByAdmin')
        .lean<RawChatMessageContextDoc[]>(),
      DirectChatMessageModel.findById(report.targetId)
        .select('senderId content createdAt isDeletedByAdmin')
        .lean<RawChatMessageContextDoc | null>(),
      DirectChatMessageModel.find({
        conversationId: report.conversationId,
        createdAt: { $gt: anchorTime },
      })
        .sort({ createdAt: 1 })
        .limit(3)
        .select('senderId content createdAt isDeletedByAdmin')
        .lean<RawChatMessageContextDoc[]>(),
    ])
    beforeDocs = before.reverse()
    targetDoc = target
    afterDocs = after
  }

  const combined: RawChatMessageContextDoc[] = [
    ...beforeDocs,
    ...(targetDoc
      ? [targetDoc]
      : [
          {
            _id: report.targetId,
            senderId: report.reportedUserId,
            content: report.contentSnapshot,
            createdAt: report.messageCreatedAt,
            isDeletedByAdmin: report.contentDeleted,
          },
        ]),
    ...afterDocs,
  ]

  const usersMap = await loadUsersMap(combined.map((item) => String(item.senderId)))
  return combined.map((item) => {
    const sender = usersMap.get(String(item.senderId)) ?? fallbackUserBrief(String(item.senderId))
    return {
      id: String(item._id),
      senderName: sender.fullName,
      senderUsername: sender.username,
      content: item.content,
      createdAt: item.createdAt.toISOString(),
      isTarget: String(item._id) === targetIdStr,
      isDeletedByAdmin: Boolean(item.isDeletedByAdmin),
    }
  })
}

export const adminReportsRepository = {
  listReports: async (
    query: AdminReportsQuery,
  ): Promise<{
    items: AdminReportListItem[]
    totalItems: number
    summary: AdminReportsSummary
  }> => {
    const filter: Record<string, unknown> = {}
    if (query.status !== 'all') {
      filter.status = query.status
    }
    if (query.reasonCategory !== 'all') {
      filter['reporters.reasonCategory'] = query.reasonCategory
    }

    const skip = (query.page - 1) * query.limit
    const [docs, totalItems, statusCounts] = await Promise.all([
      ViolationReportModel.find(filter)
        .sort({ status: 1, reportCount: -1, createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .lean<RawReportDoc[]>(),
      ViolationReportModel.countDocuments(filter),
      ViolationReportModel.aggregate<{ _id: ViolationReportStatus; count: number }>([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ])

    const summary: AdminReportsSummary = {
      total: 0,
      pending: 0,
      resolved: 0,
      dismissed: 0,
    }
    for (const row of statusCounts) {
      summary.total += row.count
      if (row._id === 'pending') summary.pending = row.count
      if (row._id === 'resolved') summary.resolved = row.count
      if (row._id === 'dismissed') summary.dismissed = row.count
    }

    const usersMap = await loadUsersMap(docs.map((doc) => String(doc.reportedUserId)))
    const items = docs.map((doc) => toReportListItem(doc, usersMap))

    return { items, totalItems, summary }
  },

  findRawReportById: (reportId: string) => ViolationReportModel.findById(reportId),

  getReportDetail: async (reportId: string): Promise<AdminReportDetail | null> => {
    const doc = await ViolationReportModel.findById(reportId).lean<RawReportDoc | null>()
    if (!doc) return null

    const userIds = [
      String(doc.reportedUserId),
      ...doc.reporters.map((entry) => String(entry.userId)),
      ...(doc.resolvedBy ? [String(doc.resolvedBy)] : []),
    ]

    const [usersMap, priorViolationsCount, contextMessages] = await Promise.all([
      loadUsersMap(userIds),
      ViolationReportModel.countDocuments({
        reportedUserId: doc.reportedUserId,
        status: 'resolved',
        _id: { $ne: doc._id },
      }),
      loadContextMessages(doc),
    ])

    const base = toReportListItem(doc, usersMap)
    const resolvedById = doc.resolvedBy ? String(doc.resolvedBy) : undefined

    return {
      ...base,
      reporters: doc.reporters.map((entry) => {
        const uid = String(entry.userId)
        return {
          user: usersMap.get(uid) ?? fallbackUserBrief(uid),
          reasonCategory: entry.reasonCategory,
          ...(entry.description ? { description: entry.description } : {}),
          reportedAt: entry.reportedAt.toISOString(),
        }
      }),
      ...(resolvedById ? { resolvedBy: usersMap.get(resolvedById) ?? fallbackUserBrief(resolvedById) } : {}),
      priorViolationsCount,
      contextMessages,
    }
  },

  markTargetMessageDeleted: async (
    targetType: ReportMessageTargetType,
    targetId: string,
  ): Promise<void> => {
    const update = {
      $set: {
        content: REMOVED_MESSAGE_PLACEHOLDER,
        isDeletedByAdmin: true,
        deletedByAdminAt: new Date(),
      },
    }
    if (targetType === 'group_message') {
      await ChatMessageModel.findByIdAndUpdate(targetId, update)
    } else {
      await DirectChatMessageModel.findByIdAndUpdate(targetId, update)
    }
  },

  claimPendingReport: async (
    reportId: string,
    actorId: string,
    input: {
      status: 'resolved' | 'dismissed'
      actionTaken: 'dismiss' | 'delete_content' | 'warn_user' | 'lock_user'
      contentDeleted: boolean
      resolutionNote?: string
    },
  ) => {
    if (!Types.ObjectId.isValid(reportId)) return null
    return ViolationReportModel.findOneAndUpdate(
      { _id: reportId, status: 'pending' },
      {
        $set: {
          status: input.status,
          actionTaken: input.actionTaken,
          contentDeleted: input.contentDeleted,
          resolvedBy: new Types.ObjectId(actorId),
          resolvedAt: new Date(),
          ...(input.resolutionNote ? { resolutionNote: input.resolutionNote } : {}),
        },
      },
      { returnDocument: 'after' },
    )
  },

  revertReportToPending: async (reportId: string): Promise<void> => {
    if (!Types.ObjectId.isValid(reportId)) return
    await ViolationReportModel.updateOne(
      { _id: reportId },
      {
        $set: { status: 'pending', contentDeleted: false },
        $unset: {
          actionTaken: '',
          resolutionNote: '',
          resolvedBy: '',
          resolvedAt: '',
        },
      },
    )
  },
}
