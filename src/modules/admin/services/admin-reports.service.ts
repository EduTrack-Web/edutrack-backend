import { Types } from 'mongoose'

import { adminReportsRepository } from '@/modules/admin/repositories/admin-reports.repository.js'
import { adminService } from '@/modules/admin/services/admin.service.js'
import type {
  AdminReportDetail,
  AdminReportsListResult,
  AdminReportsQuery,
  ResolveViolationReportInput,
} from '@/modules/admin/types/admin-reports.types.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { AppError } from '@/shared/errors/app-error.js'

export const adminReportsService = {
  listReports: async (query: AdminReportsQuery): Promise<AdminReportsListResult> => {
    const { items, totalItems, summary } = await adminReportsRepository.listReports(query)
    const totalPages = Math.max(1, Math.ceil(totalItems / query.limit))
    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages,
      },
      summary,
    }
  },

  getReportDetail: async (reportId: string): Promise<AdminReportDetail> => {
    const detail = await adminReportsRepository.getReportDetail(reportId)
    if (!detail) {
      throw new AppError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo vi phạm.')
    }
    return detail
  },

  resolveReport: async (
    actorId: string,
    reportId: string,
    input: ResolveViolationReportInput,
  ): Promise<AdminReportDetail> => {
    const report = await adminReportsRepository.findRawReportById(reportId)
    if (!report) {
      throw new AppError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo vi phạm.')
    }

    if (report.status !== 'pending') {
      throw new AppError(
        409,
        'REPORT_ALREADY_HANDLED',
        'Báo cáo vi phạm này đã được xử lý trước đó.',
      )
    }

    const reportedUserId = String(report.reportedUserId)

    if (input.action === 'lock_user') {
      await adminService.lockUser(
        actorId,
        reportedUserId,
        input.lockReason ?? 'Vi phạm quy tắc cộng đồng qua nội dung tin nhắn.',
      )
    }

    if (input.action !== 'dismiss' && input.deleteContent) {
      await adminReportsRepository.markTargetMessageDeleted(
        report.targetType,
        String(report.targetId),
      )
      report.contentDeleted = true
    }

    if (input.action === 'warn_user' || (input.action === 'delete_content' && input.resolutionNote)) {
      const message =
        input.resolutionNote ??
        'Tin nhắn của bạn đã bị gỡ bỏ do vi phạm quy tắc cộng đồng. Vui lòng tuân thủ quy định khi trao đổi trên EduTrack.'
      await notificationService.createNotification({
        userId: reportedUserId,
        type: 'system',
        title:
          input.action === 'warn_user'
            ? 'Cảnh báo vi phạm quy tắc cộng đồng'
            : 'Thông báo gỡ bỏ nội dung vi phạm',
        message,
        metadata: {
          reportId: String(report._id),
          action: input.action,
        },
      })
    }

    report.status = input.action === 'dismiss' ? 'dismissed' : 'resolved'
    report.actionTaken = input.action
    if (input.resolutionNote) {
      report.resolutionNote = input.resolutionNote
    }
    report.resolvedBy = new Types.ObjectId(actorId)
    report.resolvedAt = new Date()

    await report.save()

    const updated = await adminReportsRepository.getReportDetail(reportId)
    if (!updated) {
      throw new AppError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo vi phạm.')
    }
    return updated
  },
}
