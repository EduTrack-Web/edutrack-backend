import type { OfficialHolidaySource, OfficialHolidayYearRecord } from '@/modules/calendar/types/calendar.types.js'

const verifiedTime = (source?: OfficialHolidaySource): number => Date.parse(source?.verifiedAt ?? '') || 0

/**
 * Dữ liệu mới (trong mã hoặc trên git) chỉ thay bản ghi đang lưu khi được đối chiếu sau bản đó.
 * Phiên bản đã bị rollback vẫn nằm trong previousVersions nên không được tự áp lại.
 */
export const isNewerHolidayData = (
  candidate: { source?: OfficialHolidaySource },
  stored: Pick<OfficialHolidayYearRecord, 'source'> & Partial<Pick<OfficialHolidayYearRecord, 'previousVersions'>>,
): boolean => {
  const candidateTime = verifiedTime(candidate.source)
  return (
    candidateTime > verifiedTime(stored.source) &&
    !(stored.previousVersions ?? []).some((snapshot) => verifiedTime(snapshot.source) === candidateTime)
  )
}
