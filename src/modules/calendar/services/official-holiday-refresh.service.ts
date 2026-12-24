import { env } from '@/config/env.js'
import { BUNDLED_OFFICIAL_HOLIDAYS } from '@/modules/calendar/data/bundled-official-holidays.js'
import {
  officialHolidayYearRepository,
  type OfficialHolidayYearRepository,
} from '@/modules/calendar/repositories/official-holiday-year.repository.js'
import { isNewerHolidayData } from '@/modules/calendar/services/official-holiday-precedence.js'
import { vietnameseHolidaysService } from '@/modules/calendar/services/vietnamese-holidays.service.js'
import { validateOfficialHolidayYearInput } from '@/modules/calendar/validations/official-holiday.validation.js'

const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 5_000

interface RefreshOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  now?: () => number
  repository?: OfficialHolidayYearRepository
  onUpdated?: (year: number) => void
}

/**
 * Khi người dùng mở lịch, kiểm tra (tối đa 12 giờ một lần cho mỗi năm) file `<năm>.json` trên nhánh main.
 * Cờ "đã cập nhật" là `source.verifiedAt`: mới hơn bản đang dùng thì lưu vào MongoDB.
 */
export class OfficialHolidayRefreshService {
  private readonly checkedAt = new Map<number, number>()

  public constructor(private readonly options: RefreshOptions = {}) {}

  public async refreshIfStale(year: number): Promise<boolean> {
    const baseUrl = this.options.baseUrl ?? env.holidayDataBaseUrl
    const now = (this.options.now ?? Date.now)()
    if (!baseUrl || now - (this.checkedAt.get(year) ?? -Infinity) < CHECK_INTERVAL_MS) return false
    this.checkedAt.set(year, now)

    try {
      const response = await (this.options.fetchImpl ?? fetch)(`${baseUrl}/${year}.json`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (!response.ok) return false
      const data = validateOfficialHolidayYearInput(await response.json())
      if (data.year !== year || data.status !== 'confirmed') return false

      const repository = this.options.repository ?? officialHolidayYearRepository
      const [stored] = await repository.findConfirmedByYears([year])
      const current = stored ?? BUNDLED_OFFICIAL_HOLIDAYS.get(year)
      if (current?.source && !isNewerHolidayData(data, { ...current, source: current.source })) return false

      await repository.upsertYear(data)
      ;(this.options.onUpdated ?? ((updated) => vietnameseHolidaysService.invalidateYear(updated)))(year)
      console.info(`[OfficialHolidayRefresh] Updated holidays of ${year} from the repository.`)
      return true
    } catch (error: unknown) {
      console.warn(
        '[OfficialHolidayRefresh] Could not check holiday updates:',
        error instanceof Error ? error.message : 'Unknown error',
      )
      return false
    }
  }

  /** Không chặn yêu cầu đang xử lý; dữ liệu mới xuất hiện ở lần tải sau. */
  public refreshRange(from: unknown, to: unknown): void {
    const first = Number(String(from).slice(0, 4))
    const last = Number(String(to).slice(0, 4))
    for (let year = first; year <= last && year - first < 3; year += 1) void this.refreshIfStale(year)
  }
}

export const officialHolidayRefreshService = new OfficialHolidayRefreshService()
