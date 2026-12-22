import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { OfficialHolidayDataFile } from '@/modules/calendar/validations/official-holiday-dataset.validation.js'

const COMPILED_DATA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../modules/calendar/data/official-holidays',
)
const SOURCE_DATA_DIR = path.resolve(process.cwd(), 'src/modules/calendar/data/official-holidays')

/** Directory holding `<year>.json` official holiday files, for both `tsx src/...` and compiled `dist/...` runs. */
export const OFFICIAL_HOLIDAY_DATA_DIR = existsSync(COMPILED_DATA_DIR) ? COMPILED_DATA_DIR : SOURCE_DATA_DIR

export const officialHolidayDataFilePath = (year: number): string =>
  path.join(OFFICIAL_HOLIDAY_DATA_DIR, `${year}.json`)

/** Reads every `*.json` file in the data directory, sorted by name, without parsing it. */
export const loadOfficialHolidayDataFiles = async (): Promise<OfficialHolidayDataFile[]> => {
  const fileNames = (await readdir(OFFICIAL_HOLIDAY_DATA_DIR))
    .filter((name) => name.endsWith('.json'))
    .sort()

  return Promise.all(
    fileNames.map(async (fileName) => ({
      fileName,
      rawText: await readFile(path.join(OFFICIAL_HOLIDAY_DATA_DIR, fileName), 'utf8'),
    })),
  )
}
