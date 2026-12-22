import 'dotenv/config'

import { connectDatabase, disconnectDatabase } from '@/config/database.js'
import { env } from '@/config/env.js'
import { loadOfficialHolidayDataFiles, OFFICIAL_HOLIDAY_DATA_DIR } from '@/jobs/official-holiday-data.js'
import { officialHolidayYearRepository } from '@/modules/calendar/repositories/official-holiday-year.repository.js'
import {
  formatOfficialHolidayIssues,
  type ValidatedOfficialHolidayFile,
  validateOfficialHolidayDataset,
} from '@/modules/calendar/validations/official-holiday-dataset.validation.js'

const parseCliArgs = (): {
  rollbackYear?: number
  targetVersion?: number
} => {
  const args = process.argv.slice(2)
  // Refuse the removed flag: ignoring it would turn a former dry check into a real database write.
  if (args.includes('--validate-only')) {
    throw new Error('--validate-only đã bị bỏ. Dùng "npm run holidays:validate" để chỉ kiểm tra dữ liệu.')
  }
  const rollbackIndex = args.indexOf('--rollback')
  if (rollbackIndex !== -1) {
    const yearArg = Number(args[rollbackIndex + 1])
    const versionArg = Number(args[rollbackIndex + 2])
    if (!Number.isInteger(yearArg) || !Number.isInteger(versionArg)) {
      throw new Error('Cú pháp rollback: --rollback <year> <targetVersion>')
    }
    return { rollbackYear: yearArg, targetVersion: versionArg }
  }
  return {}
}

const loadValidatedHolidayFiles = async (): Promise<ValidatedOfficialHolidayFile[]> => {
  const result = validateOfficialHolidayDataset(await loadOfficialHolidayDataFiles())
  if (!result.ok) {
    const details = formatOfficialHolidayIssues(result.issues).map((line) => `  - ${line}`).join('\n')
    throw new Error(`Dữ liệu ngày lễ không hợp lệ (${result.issues.length} lỗi):\n${details}`)
  }
  return result.files
}

const run = async (): Promise<void> => {
  const { rollbackYear, targetVersion } = parseCliArgs()
  const validatedFiles = await loadValidatedHolidayFiles()

  console.info(`Validated ${validatedFiles.length} official holiday file(s) in ${OFFICIAL_HOLIDAY_DATA_DIR}`)

  if (!env.mongoUri) throw new Error('MONGODB_URI is required')
  await connectDatabase(env.mongoUri)

  try {
    if (rollbackYear !== undefined && targetVersion !== undefined) {
      const rolledBack = await officialHolidayYearRepository.rollbackYearToVersion(
        rollbackYear,
        targetVersion,
      )
      console.info(`Rolled back year ${rollbackYear} to version ${targetVersion} (new version: ${rolledBack.version})`)
      return
    }

    let syncedCount = 0
    for (const { fileName, data } of validatedFiles) {
      if (data.status !== 'confirmed') {
        console.info(`Skipped ${fileName} (status=${data.status}; only confirmed files sync to DB)`)
        continue
      }
      const saved = await officialHolidayYearRepository.upsertYear(data)
      syncedCount += 1
      console.info(`Synced ${fileName}: year=${saved.year}, status=${saved.status}, version=${saved.version}`)
    }
    console.info(`Official holiday sync completed (${syncedCount} confirmed year(s) synced).`)
  } finally {
    await disconnectDatabase()
  }
}

void run().catch((error: unknown) => {
  console.error('Official holiday sync failed:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
