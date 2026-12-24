import assert from 'node:assert/strict'
import test from 'node:test'

import { isNewerHolidayData } from '@/modules/calendar/services/official-holiday-precedence.js'
import { OfficialHolidayRefreshService } from '@/modules/calendar/services/official-holiday-refresh.service.js'

const file = (verifiedAt: string) => ({
  year: 2027,
  status: 'confirmed',
  source: { name: 'Thông báo', verifiedBy: 'Team', verifiedAt },
  holidays: [{ key: 'new_year_break_1', solarDate: '2027-01-02', name: 'Nghỉ Tết Dương lịch', calendarType: 'solar', isDayOff: true }],
})
const stored = (verifiedAt: string, previous: string[] = []) => ({
  source: { name: 'Cũ', verifiedAt },
  previousVersions: previous.map((value) => ({ source: { name: 'v', verifiedAt: value } })),
})

test('dữ liệu chỉ thay bản đang lưu khi mới hơn và chưa từng bị rollback', () => {
  const candidate = file('2026-12-24T00:00:00.000Z')
  assert.equal(isNewerHolidayData(candidate, stored('2026-11-26T00:00:00.000Z') as never), true)
  assert.equal(isNewerHolidayData(candidate, stored('2026-12-24T00:00:00.000Z') as never), false)
  assert.equal(isNewerHolidayData(candidate, stored('2026-11-26T00:00:00.000Z', ['2026-12-24T00:00:00.000Z']) as never), false)
})

test('mở lịch kiểm tra git tối đa 12 giờ một lần và chỉ lưu khi có bản mới', async () => {
  let now = 0
  let fetched = 0
  const saved: unknown[] = []
  let verifiedAt = '2026-12-24T00:00:00.000Z'
  const service = new OfficialHolidayRefreshService({
    baseUrl: 'https://example.test/holidays',
    now: () => now,
    fetchImpl: (async () => {
      fetched += 1
      return new Response(JSON.stringify(file(verifiedAt)))
    }) as typeof fetch,
    repository: {
      findConfirmedByYears: async () => [stored('2026-11-26T00:00:00.000Z')],
      upsertYear: async (input: unknown) => saved.push(input),
    } as never,
    onUpdated: () => undefined,
  })

  assert.equal(await service.refreshIfStale(2027), true)
  assert.equal(await service.refreshIfStale(2027), false)
  assert.equal(fetched, 1)

  now = 13 * 60 * 60 * 1000
  verifiedAt = '2026-11-01T00:00:00.000Z'
  assert.equal(await service.refreshIfStale(2027), false)
  assert.equal(fetched, 2)
  assert.equal(saved.length, 1)
})
