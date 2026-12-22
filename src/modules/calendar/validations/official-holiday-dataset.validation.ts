import { AppError } from '@/shared/errors/app-error.js'
import {
  type ValidatedOfficialHolidayYearInput,
  validateOfficialHolidayYearInput,
} from '@/modules/calendar/validations/official-holiday.validation.js'

/** Raw content of one `official-holidays/<year>.json` file, before parsing. */
export interface OfficialHolidayDataFile {
  fileName: string
  rawText: string
}

export interface ValidatedOfficialHolidayFile {
  fileName: string
  data: ValidatedOfficialHolidayYearInput
}

export interface OfficialHolidayFileIssue {
  fileName: string
  message: string
  fieldErrors?: Readonly<Record<string, string>>
}

export type OfficialHolidayDatasetResult =
  | { ok: true; files: ValidatedOfficialHolidayFile[] }
  | { ok: false; issues: OfficialHolidayFileIssue[] }

const DATA_FILE_NAME_PATTERN = /^(\d{4})\.json$/
const EMPTY_DATASET_LABEL = '(official-holidays)'

const parseJson = (file: OfficialHolidayDataFile): { ok: true; value: unknown } | { ok: false; message: string } => {
  try {
    return { ok: true, value: JSON.parse(file.rawText) }
  } catch (error: unknown) {
    return { ok: false, message: `JSON không hợp lệ: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}

/**
 * Validates every official holiday file on its own, then the dataset as a whole:
 * the file name must be `<year>.json` matching the `year` field, and a year may appear only once.
 * Collects every issue instead of stopping at the first one, so a CI run reports all of them.
 */
export const validateOfficialHolidayDataset = (
  files: readonly OfficialHolidayDataFile[],
): OfficialHolidayDatasetResult => {
  const issues: OfficialHolidayFileIssue[] = []
  const validatedFiles: ValidatedOfficialHolidayFile[] = []
  const fileNameByYear = new Map<number, string>()

  if (files.length === 0) {
    issues.push({ fileName: EMPTY_DATASET_LABEL, message: 'Không tìm thấy file dữ liệu ngày lễ nào.' })
  }

  for (const file of files) {
    const fileNameMatch = DATA_FILE_NAME_PATTERN.exec(file.fileName)
    if (!fileNameMatch) {
      issues.push({ fileName: file.fileName, message: 'Tên file phải có dạng <năm>.json, ví dụ 2026.json.' })
    }

    const parsed = parseJson(file)
    if (!parsed.ok) {
      issues.push({ fileName: file.fileName, message: parsed.message })
      continue
    }

    let data: ValidatedOfficialHolidayYearInput
    try {
      data = validateOfficialHolidayYearInput(parsed.value)
    } catch (error: unknown) {
      if (!(error instanceof AppError)) throw error
      issues.push({ fileName: file.fileName, message: error.message, fieldErrors: error.fieldErrors })
      continue
    }

    if (fileNameMatch && Number(fileNameMatch[1]) !== data.year) {
      issues.push({
        fileName: file.fileName,
        message: `Tên file không khớp với year=${data.year}; file phải tên ${data.year}.json.`,
      })
    }

    const firstFileName = fileNameByYear.get(data.year)
    if (firstFileName) {
      issues.push({ fileName: file.fileName, message: `Năm ${data.year} đã được khai báo trong ${firstFileName}.` })
    } else {
      fileNameByYear.set(data.year, file.fileName)
    }

    validatedFiles.push({ fileName: file.fileName, data })
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, files: validatedFiles }
}

/** One line per issue and per field error, e.g. `2026.json: holidays.0.solarDate - Ngày ... không thuộc năm 2026.` */
export const formatOfficialHolidayIssues = (issues: readonly OfficialHolidayFileIssue[]): string[] =>
  issues.flatMap((issue) => {
    const fieldLines = Object.entries(issue.fieldErrors ?? {}).map(
      ([field, message]) => `${issue.fileName}: ${field} - ${message}`,
    )
    return [`${issue.fileName}: ${issue.message}`, ...fieldLines]
  })
