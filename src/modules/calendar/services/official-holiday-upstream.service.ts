import type { OfficialHolidayEntry } from '@/modules/calendar/types/calendar.types.js'
import {
  type ValidatedOfficialHolidayYearInput,
  validateOfficialHolidayYearInput,
} from '@/modules/calendar/validations/official-holiday.validation.js'

/**
 * Reference source for draft proposals: the `vietnamese-days` npm package served by jsDelivr.
 * Pinned to one version so a new release cannot silently change the payload format.
 */
export const UPSTREAM_PACKAGE_VERSION = '1.5.4'
const UPSTREAM_TIMEOUT_MS = 10_000
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export const buildUpstreamHolidayUrl = (year: number): string =>
  `https://cdn.jsdelivr.net/npm/vietnamese-days@${UPSTREAM_PACKAGE_VERSION}/dist/years/${year}.json`

/** The upstream payload does not have the shape this parser was written for. */
export class UpstreamHolidaySchemaError extends Error {
  public constructor(message: string) {
    super(message)
    this.name = 'UpstreamHolidaySchemaError'
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `"New Year's Day"` -> `"new_year_s_day"`, matching the `^[a-z0-9_]+$` key rule. */
const toEntryKey = (englishName: string): string => {
  const slug = englishName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return `upstream_${slug || 'holiday'}`
}

/**
 * Parses `{ holidays: { "YYYY-MM-DD": "English name,Tên tiếng Việt,<statutory day count>" } }`.
 * Every date listed under `holidays` is a day off. The Vietnamese name is kept, like in the confirmed files.
 * Throws {@link UpstreamHolidaySchemaError} when the payload or any value has an unexpected shape,
 * so a format change fails the run instead of producing an empty proposal.
 */
export const parseUpstreamHolidayPayload = (payload: unknown): OfficialHolidayEntry[] => {
  if (!isPlainObject(payload) || !isPlainObject(payload.holidays)) {
    throw new UpstreamHolidaySchemaError('Upstream payload phải là object có trường "holidays" dạng object.')
  }

  return Object.entries(payload.holidays)
    .sort(([leftDate], [rightDate]) => leftDate.localeCompare(rightDate))
    .map(([solarDate, rawValue]) => {
      if (!ISO_DATE_PATTERN.test(solarDate)) {
        throw new UpstreamHolidaySchemaError(`Ngày upstream "${solarDate}" không đúng định dạng YYYY-MM-DD.`)
      }
      // "English,Tiếng Việt,N": English is the first part, N the last; the Vietnamese name may contain commas.
      const parts = typeof rawValue === 'string' ? rawValue.split(',') : []
      const englishName = parts[0]?.trim() ?? ''
      const vietnameseName = parts.slice(1, -1).join(',').trim()
      if (parts.length < 3 || !englishName || !vietnameseName) {
        throw new UpstreamHolidaySchemaError(
          `Giá trị upstream cho ${solarDate} phải có dạng "English,Tiếng Việt,N"; nhận được ${JSON.stringify(rawValue)}.`,
        )
      }
      return {
        key: toEntryKey(englishName),
        solarDate,
        name: vietnameseName,
        calendarType: 'solar' as const,
        isDayOff: true,
      }
    })
}

/** Builds a `status: "draft"` year record and runs it through the same validator as the committed files. */
export const buildDraftHolidayYear = (
  year: number,
  holidays: OfficialHolidayEntry[],
): ValidatedOfficialHolidayYearInput =>
  validateOfficialHolidayYearInput({
    year,
    status: 'draft',
    source: {
      name: `vietnamese-days@${UPSTREAM_PACKAGE_VERSION} - cần đối chiếu văn bản Chính phủ trước khi chuyển confirmed`,
      referenceUrl: buildUpstreamHolidayUrl(year),
    },
    holidays,
  })

export type UpstreamHolidayFetchResult =
  | { status: 'not_found' }
  | { status: 'ok'; payload: unknown }

/** Fetches one year. HTTP 404 means "no data for this year yet"; any other non-2xx status is an error. */
export const fetchUpstreamHolidayPayload = async (
  year: number,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamHolidayFetchResult> => {
  const url = buildUpstreamHolidayUrl(year)
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
  if (response.status === 404) return { status: 'not_found' }
  if (!response.ok) throw new Error(`Upstream ${url} trả về HTTP ${response.status}.`)
  return { status: 'ok', payload: await response.json() }
}
