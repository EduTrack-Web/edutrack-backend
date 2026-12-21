import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  formatOfficialHolidayIssues,
  type OfficialHolidayDataFile,
  type OfficialHolidayDatasetResult,
  validateOfficialHolidayDataset,
} from '@/modules/calendar/validations/official-holiday-dataset.validation.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.resolve(__dirname, '../../src/modules/calendar/data/official-holidays')

const yearFile = (year: number, overrides: Record<string, unknown> = {}, fileName = `${year}.json`): OfficialHolidayDataFile => ({
  fileName,
  rawText: JSON.stringify({
    year,
    status: 'confirmed',
    source: { name: 'Văn phòng Chính phủ', verifiedBy: 'EduTrack Team' },
    holidays: [{ key: 'new_year', solarDate: `${year}-01-01`, name: 'Tết Dương lịch', calendarType: 'solar', isDayOff: true }],
    ...overrides,
  }),
})

const expectIssues = (result: OfficialHolidayDatasetResult): string[] => {
  assert.equal(result.ok, false)
  return result.ok ? [] : formatOfficialHolidayIssues(result.issues)
}

test('accepts the committed official holiday files', async () => {
  const fileNames = (await readdir(DATA_DIR)).filter((name) => name.endsWith('.json')).sort()
  const files = await Promise.all(
    fileNames.map(async (fileName) => ({ fileName, rawText: await readFile(path.join(DATA_DIR, fileName), 'utf8') })),
  )

  const result = validateOfficialHolidayDataset(files)

  assert.equal(result.ok, true, result.ok ? '' : formatOfficialHolidayIssues(result.issues).join('\n'))
  assert.equal(result.ok && result.files.length, fileNames.length)
})

test('accepts distinct, correctly named years', () => {
  const result = validateOfficialHolidayDataset([yearFile(2025), yearFile(2026)])
  assert.equal(result.ok, true)
})

test('rejects a file whose name does not match its year', () => {
  const lines = expectIssues(validateOfficialHolidayDataset([yearFile(2025, {}, '2026.json')]))
  assert.ok(lines.some((line) => line.startsWith('2026.json:') && line.includes('year=2025')), lines.join('\n'))
})

test('rejects the same year declared in two files', () => {
  const lines = expectIssues(validateOfficialHolidayDataset([yearFile(2025), yearFile(2025, {}, '2025-copy.json')]))
  assert.ok(lines.some((line) => line.includes('Năm 2025 đã được khai báo trong 2025.json')), lines.join('\n'))
  assert.ok(lines.some((line) => line.startsWith('2025-copy.json:') && line.includes('<năm>.json')), lines.join('\n'))
})

test('reports the file name and field for record-level errors', () => {
  const invalidDate = yearFile(2026, {
    holidays: [{ key: 'tet', solarDate: '2026-02-30', name: 'Tết', calendarType: 'lunar', isDayOff: true }],
  })
  const lines = expectIssues(validateOfficialHolidayDataset([invalidDate]))
  assert.ok(lines.some((line) => line.startsWith('2026.json: holidays.0.solarDate - ')), lines.join('\n'))
})

test('reports malformed JSON with its file name', () => {
  const lines = expectIssues(validateOfficialHolidayDataset([{ fileName: '2026.json', rawText: '{ "year": 2026, ' }]))
  assert.ok(lines.some((line) => line.startsWith('2026.json: JSON không hợp lệ')), lines.join('\n'))
})

test('collects issues from every invalid file instead of stopping at the first', () => {
  const result = validateOfficialHolidayDataset([
    yearFile(2025, { status: 'published' }),
    { fileName: '2026.json', rawText: 'not json' },
    yearFile(2027),
  ])
  assert.equal(result.ok, false)
  assert.deepEqual(result.ok ? [] : result.issues.map((issue) => issue.fileName), ['2025.json', '2026.json'])
})

test('rejects an empty dataset', () => {
  const lines = expectIssues(validateOfficialHolidayDataset([]))
  assert.ok(lines.some((line) => line.includes('Không tìm thấy file dữ liệu ngày lễ nào')), lines.join('\n'))
})
