import type { AdminStatsQuery, StatsPreset } from '@/modules/admin/types/admin-stats.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const VALID_PRESETS = new Set<StatsPreset>(['7d', '30d', '90d', '365d', 'custom'])
const MAX_RANGE_DAYS = 365
const DAY_MS = 24 * 60 * 60 * 1000
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/

const formatDateOnlyVN = (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)

const parseStartOfDayVN = (dateStr: string): Date => new Date(`${dateStr}T00:00:00.000+07:00`)
const parseEndOfDayVN = (dateStr: string): Date => new Date(`${dateStr}T23:59:59.999+07:00`)

export const parseAdminStatsQuery = (query: Record<string, unknown>): AdminStatsQuery => {
  const rawPreset = typeof query.preset === 'string' ? query.preset.trim() : '30d'
  const preset: StatsPreset = VALID_PRESETS.has(rawPreset as StatsPreset)
    ? (rawPreset as StatsPreset)
    : '30d'

  const rawFrom = typeof query.from === 'string' ? query.from.trim() : ''
  const rawTo = typeof query.to === 'string' ? query.to.trim() : ''

  let fromDateString: string
  let toDateString: string

  if (preset === 'custom' || (rawFrom && rawTo)) {
    const fieldErrors: Record<string, string> = {}

    if (!DATE_ONLY_REGEX.test(rawFrom)) {
      fieldErrors.from = 'Ngày bắt đầu không đúng định dạng YYYY-MM-DD.'
    }
    if (!DATE_ONLY_REGEX.test(rawTo)) {
      fieldErrors.to = 'Ngày kết thúc không đúng định dạng YYYY-MM-DD.'
    }

    if (Object.keys(fieldErrors).length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Khoảng thời gian thống kê không hợp lệ.', fieldErrors)
    }

    const testFrom = parseStartOfDayVN(rawFrom)
    const testTo = parseEndOfDayVN(rawTo)

    if (Number.isNaN(testFrom.getTime())) {
      fieldErrors.from = 'Ngày bắt đầu không hợp lệ.'
    }
    if (Number.isNaN(testTo.getTime())) {
      fieldErrors.to = 'Ngày kết thúc không hợp lệ.'
    }

    if (Object.keys(fieldErrors).length === 0 && testFrom.getTime() > testTo.getTime()) {
      fieldErrors.from = 'Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.'
      fieldErrors.to = 'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.'
    }

    const diffDays = Math.floor((testTo.getTime() - testFrom.getTime()) / DAY_MS) + 1
    if (Object.keys(fieldErrors).length === 0 && diffDays > MAX_RANGE_DAYS) {
      fieldErrors.to = `Khoảng thời gian thống kê tối đa là ${MAX_RANGE_DAYS} ngày.`
    }

    if (Object.keys(fieldErrors).length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Khoảng thời gian thống kê không hợp lệ.', fieldErrors)
    }

    fromDateString = rawFrom
    toDateString = rawTo
  } else {
    const presetDaysMap: Readonly<Record<Exclude<StatsPreset, 'custom'>, number>> = {
      '7d': 7,
      '30d': 30,
      '90d': 90,
      '365d': 365,
    }
    const lookbackDays = presetDaysMap[preset]
    const now = new Date()
    toDateString = formatDateOnlyVN(now)
    const startDate = new Date(now.getTime() - (lookbackDays - 1) * DAY_MS)
    fromDateString = formatDateOnlyVN(startDate)
  }

  const from = parseStartOfDayVN(fromDateString)
  const to = parseEndOfDayVN(toDateString)
  const days = Math.max(1, Math.floor((to.getTime() - from.getTime()) / DAY_MS) + 1)
  const granularity = days <= 45 ? 'day' : 'month'

  return {
    preset: rawFrom && rawTo ? 'custom' : preset,
    from,
    to,
    fromDateString,
    toDateString,
    granularity,
    days,
  }
}
