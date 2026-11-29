import { adminStatsRepository } from '@/modules/admin/repositories/admin-stats.repository.js'
import type {
  AdminStatsOverview,
  AdminStatsQuery,
} from '@/modules/admin/types/admin-stats.types.js'

const escapeCsvCell = (value: string | number): string => {
  const raw = String(value)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`
  }
  return safe
}

const csvRow = (cells: ReadonlyArray<string | number>): string =>
  cells.map(escapeCsvCell).join(',')

export const adminStatsService = {
  getOverview: (query: AdminStatsQuery): Promise<AdminStatsOverview> =>
    adminStatsRepository.getOverview(query),

  exportCsv: async (query: AdminStatsQuery): Promise<{ filename: string; content: string }> => {
    const overview = await adminStatsRepository.getOverview(query)

    const lines: string[] = [
      csvRow(['Báo cáo thống kê hệ thống EduTrack']),
      csvRow(['Từ ngày', overview.range.from, 'Đến ngày', overview.range.to]),
      '',
      csvRow(['Nhóm chỉ số', 'Chỉ số', 'Giá trị']),
      csvRow(['Người dùng', 'Tổng tài khoản', overview.users.total]),
      csvRow(['Người dùng', 'Đang hoạt động', overview.users.active]),
      csvRow(['Người dùng', 'Chờ xác minh', overview.users.pending]),
      csvRow(['Người dùng', 'Đã bị khóa', overview.users.locked]),
      csvRow(['Người dùng', 'Đăng ký mới trong kỳ', overview.users.newInPeriod]),
      csvRow(['Người dùng', 'Hoạt động trong kỳ', overview.users.activeInPeriod]),
      csvRow(['Tính năng', 'Sự kiện tạo mới', overview.features.eventsCreated]),
      csvRow(['Tính năng', 'Công việc tạo mới', overview.features.tasksCreated]),
      csvRow(['Tính năng', 'Công việc đã hoàn thành', overview.features.tasksCompleted]),
      csvRow(['Tính năng', 'Tỷ lệ hoàn thành công việc (%)', overview.features.taskCompletionRate]),
      csvRow(['Tính năng', 'Ghi chú tạo mới', overview.features.notesCreated]),
      csvRow(['Tính năng', 'Tin nhắn đã gửi', overview.features.messagesSent]),
      csvRow(['Kiểm duyệt', 'Báo cáo phát sinh trong kỳ', overview.moderation.totalReportsInPeriod]),
      csvRow(['Kiểm duyệt', 'Báo cáo đang chờ xử lý', overview.moderation.pendingReportsTotal]),
      csvRow(['Kiểm duyệt', 'Báo cáo đã xử lý trong kỳ', overview.moderation.resolvedInPeriod]),
      csvRow(['Kiểm duyệt', 'Báo cáo không vi phạm trong kỳ', overview.moderation.dismissedInPeriod]),
      '',
      csvRow(['Thời gian', 'Người dùng mới', 'Sự kiện', 'Công việc', 'Ghi chú', 'Tin nhắn']),
      ...overview.timeseries.map((point) =>
        csvRow([
          point.key,
          point.newUsers,
          point.events,
          point.tasks,
          point.notes,
          point.messages,
        ]),
      ),
    ]

    return {
      filename: `edutrack-stats-${overview.range.from}-to-${overview.range.to}.csv`,
      content: `\uFEFF${lines.join('\r\n')}`,
    }
  },
}
