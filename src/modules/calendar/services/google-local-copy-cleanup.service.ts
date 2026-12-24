import { EventModel } from '@/modules/calendar/models/event.model.js'
import { GoogleCalendarIntegrationModel } from '@/modules/calendar/models/google-calendar-integration.model.js'
import { GoogleEventMappingModel } from '@/modules/calendar/models/google-event-mapping.model.js'
import { googleCalendarRepository } from '@/modules/calendar/repositories/google-calendar.repository.js'

export interface GoogleLocalCopyCleanupReport {
  /** Bản sao trên Google sẽ xoá (hoặc đã xếp hàng xoá khi `apply`). */
  copies: number
  /** Ánh xạ chưa từng đẩy lên Google, chỉ cần bỏ trong database. */
  neverPushed: number
  /** Không xoá được vì tài khoản mất quyền ghi hoặc cần kết nối lại. */
  skippedNoAccess: number
  /** Sự kiện đã bị xoá trên EduTrack nên không xác định được nguồn; chỉ xử lý khi `includeDeleted`. */
  skippedDeletedEvents: number
}

/**
 * Xoá khỏi Google Lịch các bản sao mà EduTrack từng đẩy lên, giữ nguyên sự kiện trên EduTrack.
 * Chỉ đụng tới ánh xạ do EduTrack tạo (`idempotencyKey` bắt đầu bằng `edutrack-`); sự kiện lấy từ Google không bị động tới.
 */
export async function cleanupGoogleLocalCopies(options: {
  apply: boolean
  includeDeleted?: boolean
}): Promise<GoogleLocalCopyCleanupReport> {
  const report: GoogleLocalCopyCleanupReport = { copies: 0, neverPushed: 0, skippedNoAccess: 0, skippedDeletedEvents: 0 }
  const mappings = GoogleEventMappingModel.find({ idempotencyKey: /^edutrack-/, status: { $ne: 'pending_delete' } })
    .lean()
    .cursor()

  for await (const mapping of mappings) {
    const event = await EventModel.findById(mapping.eduTrackEventId).select('syncOrigin').lean()
    if (event?.syncOrigin === 'google') continue
    if (!event && !options.includeDeleted) {
      report.skippedDeletedEvents += 1
      continue
    }

    if (mapping.googleEventId.startsWith('pending:')) {
      report.neverPushed += 1
      if (options.apply) await googleCalendarRepository.deleteMappingById(mapping._id)
      continue
    }

    const connected = await GoogleCalendarIntegrationModel.exists({ _id: mapping.integrationId, status: 'connected' })
    if (!mapping.canEdit || !connected) {
      report.skippedNoAccess += 1
      continue
    }

    report.copies += 1
    if (!options.apply) continue

    // `pending_delete` chặn đồng bộ chiều về xử lý bản sao trong lúc chờ worker xoá.
    await googleCalendarRepository.updateMappingById(mapping._id, { status: 'pending_delete' })
    await googleCalendarRepository.enqueueJob({
      userId: String(mapping.userId),
      integrationId: String(mapping.integrationId),
      calendarConnectionId: String(mapping.calendarConnectionId),
      mappingId: String(mapping._id),
      eventId: String(mapping.eduTrackEventId),
      jobType: 'event_delete',
    })
    await EventModel.updateOne(
      { _id: mapping.eduTrackEventId },
      { $unset: { googleEventId: 1, googleAccountSub: 1, googleCalendarId: 1, googleEtag: 1, googleUpdatedAt: 1, lastSyncedAt: 1 } },
      { timestamps: false },
    )
  }

  return report
}
