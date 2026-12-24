import type { OfficialHolidaySource, OfficialHolidayYearRecord } from '@/modules/calendar/types/calendar.types.js'

const verifiedTime = (source?: OfficialHolidaySource): number => Date.parse(source?.verifiedAt ?? '') || 0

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
