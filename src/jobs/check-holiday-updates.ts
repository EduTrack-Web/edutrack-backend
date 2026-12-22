import { existsSync } from 'node:fs'
import { appendFile, readFile, writeFile } from 'node:fs/promises'

import { officialHolidayDataFilePath } from '@/jobs/official-holiday-data.js'
import {
  buildDraftHolidayYear,
  fetchUpstreamHolidayPayload,
  parseUpstreamHolidayPayload,
} from '@/modules/calendar/services/official-holiday-upstream.service.js'
import {
  LUNAR_SUPPORTED_MAX_YEAR,
  LUNAR_SUPPORTED_MIN_YEAR,
} from '@/modules/calendar/validations/lunar-calendar.validation.js'

/**
 * `npm run holidays:check-updates [-- --year <YYYY>] [-- --dry-run] [-- --force]`
 *
 * For each target year that is not confirmed locally, fetches the upstream reference data and writes
 * `official-holidays/<year>.json` as a `status: "draft"` proposal for human review.
 * Existing draft files are preserved unless `--force` is passed so manual review edits are not lost.
 * Target years: `--year`, else the `TARGET_YEAR` env variable, else the current and next UTC year.
 * Writes `changed=true|false` to `$GITHUB_OUTPUT` when that variable is set; runs the same way locally.
 * Exits 1 on invalid input, network or HTTP errors, and upstream payloads it cannot parse.
 */

interface CliOptions {
  years: number[]
  dryRun: boolean
  force: boolean
}

const parseTargetYear = (rawYear: string): number => {
  const year = Number(rawYear)
  if (!Number.isInteger(year) || year < LUNAR_SUPPORTED_MIN_YEAR || year > LUNAR_SUPPORTED_MAX_YEAR) {
    throw new Error(
      `Năm "${rawYear}" không hợp lệ; cần số nguyên từ ${LUNAR_SUPPORTED_MIN_YEAR} đến ${LUNAR_SUPPORTED_MAX_YEAR}.`,
    )
  }
  return year
}

const parseCliOptions = (args: readonly string[], targetYearEnv: string | undefined): CliOptions => {
  let rawYear = targetYearEnv?.trim() || undefined
  let dryRun = false
  let force = false

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--force') {
      force = true
    } else if (arg === '--year') {
      rawYear = args[index + 1]
      if (rawYear === undefined) throw new Error('Thiếu giá trị cho --year.')
      index += 1
    } else {
      throw new Error(`Tham số không được hỗ trợ: ${arg}`)
    }
  }

  if (rawYear !== undefined) return { years: [parseTargetYear(rawYear)], dryRun, force }
  const currentYear = new Date().getUTCFullYear()
  return { years: [currentYear, currentYear + 1], dryRun, force }
}

const readExistingFile = async (filePath: string): Promise<string | null> =>
  existsSync(filePath) ? readFile(filePath, 'utf8') : null

const readStatus = (rawText: string): unknown => {
  const parsed: unknown = JSON.parse(rawText)
  return typeof parsed === 'object' && parsed !== null ? (parsed as { status?: unknown }).status : undefined
}

/** Returns true when the year's draft file was (or, with --dry-run, would be) created or changed. */
const checkYear = async (year: number, dryRun: boolean, force: boolean): Promise<boolean> => {
  const filePath = officialHolidayDataFilePath(year)
  const existingText = await readExistingFile(filePath)

  if (existingText !== null && readStatus(existingText) === 'confirmed') {
    console.info(`[${year}] Already confirmed locally; skipped.`)
    return false
  }

  if (existingText !== null && !force) {
    console.info(`[${year}] Existing draft found locally; skipped to preserve manual review edits (pass --force to overwrite).`)
    return false
  }

  const fetched = await fetchUpstreamHolidayPayload(year)
  if (fetched.status === 'not_found') {
    console.info(`[${year}] No upstream data yet (HTTP 404).`)
    return false
  }

  const holidays = parseUpstreamHolidayPayload(fetched.payload)
  if (holidays.length === 0) {
    console.info(`[${year}] Upstream lists no days off yet.`)
    return false
  }

  const draftText = `${JSON.stringify(buildDraftHolidayYear(year, holidays), null, 2)}\n`
  if (draftText === existingText) {
    console.info(`[${year}] Draft proposal already up to date (${holidays.length} day(s) off).`)
    return false
  }

  if (dryRun) {
    console.info(`[${year}] Would write draft proposal with ${holidays.length} day(s) off to ${filePath} (dry run).`)
    return true
  }

  await writeFile(filePath, draftText, 'utf8')
  console.info(`[${year}] Wrote draft proposal with ${holidays.length} day(s) off to ${filePath}.`)
  return true
}

const run = async (): Promise<void> => {
  const { years, dryRun, force } = parseCliOptions(process.argv.slice(2), process.env.TARGET_YEAR)

  let changed = false
  for (const year of years) {
    // Sequential on purpose: one request at a time keeps the log in year order.
    changed = (await checkYear(year, dryRun, force)) || changed
  }

  console.info(`Holiday update check finished: changed=${changed}`)
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`)
  }
}

void run().catch((error: unknown) => {
  console.error('Holiday update check failed:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
