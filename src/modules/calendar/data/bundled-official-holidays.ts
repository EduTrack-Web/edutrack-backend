// Lịch nghỉ lễ, Tết chính thức lưu cứng trong mã nguồn. Thêm năm mới: thêm `<năm>.json` rồi import vào đây.
import year2024 from './official-holidays/2024.json' with { type: 'json' }
import year2025 from './official-holidays/2025.json' with { type: 'json' }
import year2026 from './official-holidays/2026.json' with { type: 'json' }
import year2027 from './official-holidays/2027.json' with { type: 'json' }
import { validateOfficialHolidayYearInput } from '@/modules/calendar/validations/official-holiday.validation.js'
import type { OfficialHolidayYearRecord } from '@/modules/calendar/types/calendar.types.js'

export type BundledOfficialHolidayYear = Pick<OfficialHolidayYearRecord, 'status' | 'holidays'> &
  Partial<Pick<OfficialHolidayYearRecord, 'source'>>

export const BUNDLED_OFFICIAL_HOLIDAYS: ReadonlyMap<number, BundledOfficialHolidayYear> = new Map(
  [year2024, year2025, year2026, year2027].map((raw) => {
    const { year, status, holidays, source } = validateOfficialHolidayYearInput(raw)
    return [year, { status, holidays, source }] as const
  }),
)
