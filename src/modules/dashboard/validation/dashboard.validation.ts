import { AppError } from '@/shared/errors/app-error.js'

export interface DashboardDateRange {
  startDate: Date
  endDate: Date
}

export const INVALID_DATE_RANGE_MESSAGE = 'Khoảng thời gian không hợp lệ'

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/
const VN_OFFSET_MS = 7 * 60 * 60 * 1000

const getVietnamCalendarParts = (date: Date) => {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  }
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

const parseDateValue = (raw: string, isEndOfDay: boolean): Date | null => {
  const match = DATE_ONLY_REGEX.exec(raw)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const check = new Date(Date.UTC(year, month - 1, day))
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null
    }
    const suffix = isEndOfDay ? 'T23:59:59.999+07:00' : 'T00:00:00.000+07:00'
    return new Date(`${raw}${suffix}`)
  }

  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export const parseDashboardDateRange = (
  query: Record<string, unknown>,
  now = new Date(),
): DashboardDateRange => {
  const rawStart = typeof query.startDate === 'string' ? query.startDate.trim() : ''
  const rawEnd = typeof query.endDate === 'string' ? query.endDate.trim() : ''
  const rawYear = typeof query.year === 'string' ? query.year.trim() : ''
  const rawQuarter = typeof query.quarter === 'string' ? query.quarter.trim() : ''
  const rawPreset = typeof query.preset === 'string' ? query.preset.trim() : ''

  if (rawPreset === 'today') {
    const { year, month, day } = getVietnamCalendarParts(now)
    const dateKey = `${year}-${pad2(month)}-${pad2(day)}`
    return {
      startDate: new Date(`${dateKey}T00:00:00.000+07:00`),
      endDate: new Date(`${dateKey}T23:59:59.999+07:00`),
    }
  }

  if (rawPreset === '7days') {
    const startDate = new Date(now)
    const endDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
    return { startDate, endDate }
  }

  if (rawPreset === 'month') {
    const { year, month } = getVietnamCalendarParts(now)
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return {
      startDate: new Date(`${year}-${pad2(month)}-01T00:00:00.000+07:00`),
      endDate: new Date(`${year}-${pad2(month)}-${pad2(lastDay)}T23:59:59.999+07:00`),
    }
  }

  if (rawPreset === 'quarter') {
    const { year, month } = getVietnamCalendarParts(now)
    const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1
    const quarterEndMonth = quarterStartMonth + 2
    const lastDay = new Date(Date.UTC(year, quarterEndMonth, 0)).getUTCDate()
    return {
      startDate: new Date(`${year}-${pad2(quarterStartMonth)}-01T00:00:00.000+07:00`),
      endDate: new Date(`${year}-${pad2(quarterEndMonth)}-${pad2(lastDay)}T23:59:59.999+07:00`),
    }
  }

  if (rawPreset) {
    throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
  }

  if (rawQuarter) {
    const quarter = Number(rawQuarter)
    if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
      throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
    }
    const targetYear = rawYear ? Number(rawYear) : getVietnamCalendarParts(now).year
    if (!Number.isInteger(targetYear) || targetYear < 1970 || targetYear > 2100) {
      throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
    }
    const startMonth = (quarter - 1) * 3 + 1
    const endMonth = startMonth + 2
    const lastDay = new Date(Date.UTC(targetYear, endMonth, 0)).getUTCDate()
    return {
      startDate: new Date(`${targetYear}-${pad2(startMonth)}-01T00:00:00.000+07:00`),
      endDate: new Date(`${targetYear}-${pad2(endMonth)}-${pad2(lastDay)}T23:59:59.999+07:00`),
    }
  }

  if (rawYear) {
    const year = Number(rawYear)
    if (!Number.isInteger(year) || year < 1970 || year > 2100) {
      throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
    }
    return {
      startDate: new Date(`${year}-01-01T00:00:00.000+07:00`),
      endDate: new Date(`${year}-12-31T23:59:59.999+07:00`),
    }
  }

  if (rawStart || rawEnd) {
    if (!rawStart || !rawEnd) {
      throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
    }
    const startDate = parseDateValue(rawStart, false)
    const endDate = parseDateValue(rawEnd, true)
    if (!startDate || !endDate || startDate > endDate) {
      throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
    }
    return { startDate, endDate }
  }

  const startDate = new Date(now)
  const endDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  return { startDate, endDate }
}

/**
 * Validates and normalizes `year` (1970..2100) and optional `month` (1..12)
 * query parameters for the activity-log endpoint.
 */
export const parseActivityLogQuery = (
  query: Record<string, unknown>,
  now = new Date(),
): { year: number; month?: number } => {
  const defaultYear = getVietnamCalendarParts(now).year
  const rawYear = typeof query.year === 'string' ? query.year.trim() : ''
  const year = rawYear ? Number(rawYear) : defaultYear
  if (!Number.isInteger(year) || year < 1970 || year > 2100) {
    throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
  }

  const rawMonth = typeof query.month === 'string' ? query.month.trim() : ''
  if (!rawMonth) {
    return { year }
  }
  const month = Number(rawMonth)
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new AppError(400, 'INVALID_DATE_RANGE', INVALID_DATE_RANGE_MESSAGE)
  }
  return { year, month }
}
