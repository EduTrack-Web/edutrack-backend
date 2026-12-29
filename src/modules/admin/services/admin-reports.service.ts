import { adminReportsRepository } from '@/modules/admin/repositories/admin-reports.repository.js'
import { adminService, ensureActiveAdminActor } from '@/modules/admin/services/admin.service.js'
import type {
  AdminReportDetail,
  AdminReportsListResult,
  AdminReportsQuery,
  BulkResolveViolationReportsInput,
  BulkResolveViolationReportsResult,
  ResolveViolationReportInput,
} from '@/modules/admin/types/admin-reports.types.js'
import { isMessageReport } from '@/modules/chat/validations/chat-reports.validation.js'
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
    await ensureActiveAdminActor(actorId)

    const existing = await adminReportsRepository.findRawReportById(reportId)
    if (!existing) {
      throw new AppError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo vi phạm.')
    }

    if (existing.status !== 'pending') {
      throw new AppError(
        409,
        'REPORT_ALREADY_HANDLED',
        'Báo cáo vi phạm này đã được xử lý trước đó.',
      )
    }

    const reportsMessage = isMessageReport(existing.targetType)
    if (input.action === 'delete_content' && !reportsMessage) {
      throw new AppError(422, 'REPORT_HAS_NO_CONTENT', 'Báo cáo này không gắn với tin nhắn nào để gỡ bỏ.')
    }
    const shouldDeleteContent = reportsMessage && input.action !== 'dismiss' && Boolean(input.deleteContent)
    const claimed = await adminReportsRepository.claimPendingReport(reportId, actorId, {
      status: input.action === 'dismiss' ? 'dismissed' : 'resolved',
      actionTaken: input.action,
      contentDeleted: shouldDeleteContent,
      ...(input.resolutionNote ? { resolutionNote: input.resolutionNote } : {}),
    })

    if (!claimed) {
      throw new AppError(
        409,
        'REPORT_ALREADY_HANDLED',
        'Báo cáo vi phạm này đã được xử lý trước đó.',
      )
    }

    const reportedUserId = String(claimed.reportedUserId)

    try {
      if (input.action === 'lock_user') {
        await adminService.lockUser(
          actorId,
          reportedUserId,
          input.lockReason ?? 'Vi phạm quy tắc cộng đồng qua nội dung tin nhắn.',
        )
      }

      if (shouldDeleteContent && isMessageReport(claimed.targetType)) {
        await adminReportsRepository.markTargetMessageDeleted(
          claimed.targetType,
          String(claimed.targetId),
        )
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
            reportId: String(claimed._id),
            action: input.action,
          },
        })
      }
    } catch (error) {
      await adminReportsRepository.revertReportToPending(reportId)
      throw error
    }

    const updated = await adminReportsRepository.getReportDetail(reportId)
    if (!updated) {
      throw new AppError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo vi phạm.')
    }
    return updated
  },

  bulkResolveReports: async (
    actorId: string,
    input: BulkResolveViolationReportsInput,
  ): Promise<BulkResolveViolationReportsResult> => {
    await ensureActiveAdminActor(actorId)

    let resolvedCount = 0
    let skippedCount = 0
    let failedCount = 0
    const processedIds: string[] = []

    for (const reportId of input.reportIds) {
      try {
        await adminReportsService.resolveReport(actorId, reportId, {
          action: input.action,
          ...(input.resolutionNote ? { resolutionNote: input.resolutionNote } : {}),
          deleteContent: input.deleteContent,
        })
        resolvedCount += 1
        processedIds.push(reportId)
      } catch (error: unknown) {
        if (
          error instanceof AppError &&
          (error.code === 'REPORT_NOT_FOUND' || error.code === 'REPORT_ALREADY_HANDLED')
        ) {
          skippedCount += 1
        } else {
          failedCount += 1
        }
      }
    }

    return {
      resolvedCount,
      skippedCount,
      failedCount,
      processedIds,
    }
  },
}
