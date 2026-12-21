import { loadOfficialHolidayDataFiles, OFFICIAL_HOLIDAY_DATA_DIR } from '@/jobs/official-holiday-data.js'
import {
  formatOfficialHolidayIssues,
  validateOfficialHolidayDataset,
} from '@/modules/calendar/validations/official-holiday-dataset.validation.js'

/**
 * `npm run holidays:validate`: checks the official holiday JSON files only.
 * Needs no environment variables and never touches the database. Exits 1 on any issue.
 */
const run = async (): Promise<void> => {
  const result = validateOfficialHolidayDataset(await loadOfficialHolidayDataFiles())

  if (!result.ok) {
    console.error(`Official holiday validation failed: ${result.issues.length} issue(s) in ${OFFICIAL_HOLIDAY_DATA_DIR}`)
    for (const line of formatOfficialHolidayIssues(result.issues)) console.error(`  - ${line}`)
    process.exitCode = 1
    return
  }

  console.info(`Validated ${result.files.length} official holiday file(s) in ${OFFICIAL_HOLIDAY_DATA_DIR}`)
}

void run().catch((error: unknown) => {
  console.error('Official holiday validation crashed:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
