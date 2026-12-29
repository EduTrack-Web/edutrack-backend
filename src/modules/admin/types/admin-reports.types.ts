import type { UserRole, UserStatus } from '@/modules/auth/types/auth.types.js'
import type {
  ReportReasonCategory,
  ReportTargetType,
} from '@/modules/chat/validations/chat-reports.validation.js'

export type ViolationReportStatus = 'pending' | 'resolved' | 'dismissed'
export type ViolationReportStatusFilter = 'all' | ViolationReportStatus
export type ViolationReportReasonFilter = 'all' | ReportReasonCategory
export type ViolationResolutionAction = 'dismiss' | 'delete_content' | 'warn_user' | 'lock_user'

export interface AdminReportsQuery {
  page: number
  limit: number
  status: ViolationReportStatusFilter
  reasonCategory: ViolationReportReasonFilter
}

export interface ReportUserBrief {
  id: string
  fullName: string
  username: string
  email: string
  role?: UserRole
  status?: UserStatus
}

export interface ReportReporterDetail {
  user: ReportUserBrief
  reasonCategory: ReportReasonCategory
  description?: string
  reportedAt: string
}

export interface ReportContextMessage {
  id: string
  senderName: string
  senderUsername: string
  content: string
  createdAt: string
  isTarget: boolean
  isDeletedByAdmin: boolean
}

export interface AdminReportListItem {
  id: string
  targetType: ReportTargetType
  targetId: string
  conversationId?: string
  contentSnapshot: string
  messageCreatedAt: string
  status: ViolationReportStatus
  reportCount: number
  primaryReasonCategory: ReportReasonCategory
  contentDeleted: boolean
  actionTaken: 'none' | ViolationResolutionAction
  resolutionNote?: string
  resolvedAt?: string
  createdAt: string
  reportedUser: ReportUserBrief
  reportersCount: number
}

export interface AdminReportDetail extends AdminReportListItem {
  reporters: ReportReporterDetail[]
  resolvedBy?: ReportUserBrief
  priorViolationsCount: number
  contextMessages: ReportContextMessage[]
}

export interface AdminReportsSummary {
  total: number
  pending: number
  resolved: number
  dismissed: number
}

export interface AdminReportsListResult {
  items: AdminReportListItem[]
  pagination: {
    page: number
    limit: number
    totalItems: number
    totalPages: number
  }
  summary: AdminReportsSummary
}

export type BulkViolationResolutionAction = 'dismiss' | 'delete_content' | 'warn_user'

export interface ResolveViolationReportInput {
  action: ViolationResolutionAction
  resolutionNote?: string
  deleteContent: boolean
  lockReason?: string
}

export interface BulkResolveViolationReportsInput {
  reportIds: string[]
  action: BulkViolationResolutionAction
  resolutionNote?: string
  deleteContent: boolean
}

export interface BulkResolveViolationReportsResult {
  resolvedCount: number
  skippedCount: number
  failedCount: number
  processedIds: string[]
}
