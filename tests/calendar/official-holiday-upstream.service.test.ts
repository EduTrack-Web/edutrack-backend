import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildDraftHolidayYear,
  buildUpstreamHolidayUrl,
  fetchUpstreamHolidayPayload,
  parseUpstreamHolidayPayload,
  UPSTREAM_PACKAGE_VERSION,
  UpstreamHolidaySchemaError,
} from '@/modules/calendar/services/official-holiday-upstream.service.js'

// Excerpt of the real vietnamese-days@1.5.4 payload for 2026 (dist/years/2026.json).
const UPSTREAM_2026_EXCERPT = {
  holidays: {
    '2026-01-02': "New Year's Day,Tết Dương lịch,1",
    '2026-01-01': "New Year's Day,Tết Dương lịch,1",
    '2026-02-17': 'Tet Holiday,Tết Nguyên đán,5',
    '2026-04-30': 'Reunification Day,Ngày Giải phóng miền Nam,1',
    '2026-09-02': 'Independence Day,Ngày Quốc khánh,2',
  },
  workdays: {},
  inLieuDays: {},
}

test('parses the upstream object-map format into day-off entries sorted by date', () => {
  const entries = parseUpstreamHolidayPayload(UPSTREAM_2026_EXCERPT)

  assert.equal(entries.length, 5)
  assert.deepEqual(entries[0], {
    key: 'upstream_new_year_s_day',
    solarDate: '2026-01-01',
    name: 'Tết Dương lịch',
    calendarType: 'solar',
    isDayOff: true,
  })
  assert.deepEqual(entries.map((entry) => entry.solarDate), [
    '2026-01-01',
    '2026-01-02',
    '2026-02-17',
    '2026-04-30',
    '2026-09-02',
  ])
  assert.equal(entries[3]?.name, 'Ngày Giải phóng miền Nam')
})

test('keeps commas that belong to the Vietnamese name', () => {
  const [entry] = parseUpstreamHolidayPayload({ holidays: { '2026-11-24': 'Culture Day,Ngày Văn hóa, Việt Nam,1' } })
  assert.equal(entry?.name, 'Ngày Văn hóa, Việt Nam')
})

test('returns no entries for an empty holidays map', () => {
  assert.deepEqual(parseUpstreamHolidayPayload({ holidays: {} }), [])
})

test('rejects payloads with an unexpected shape instead of returning nothing', () => {
  const invalidPayloads: unknown[] = [
    null,
    [],
    { holidays: [] },
    { holidays: [{ date: '2026-01-01', name: 'Tết Dương lịch' }] },
    { days: {} },
  ]
  for (const payload of invalidPayloads) {
    assert.throws(() => parseUpstreamHolidayPayload(payload), UpstreamHolidaySchemaError, JSON.stringify(payload))
  }
})

test('rejects values or dates that do not follow the upstream format', () => {
  assert.throws(() => parseUpstreamHolidayPayload({ holidays: { '2026-01-01': 'Tết Dương lịch' } }), UpstreamHolidaySchemaError)
  assert.throws(() => parseUpstreamHolidayPayload({ holidays: { '2026-01-01': 1 } }), UpstreamHolidaySchemaError)
  assert.throws(() => parseUpstreamHolidayPayload({ holidays: { '01/01/2026': "New Year's Day,Tết,1" } }), UpstreamHolidaySchemaError)
})

test('builds a draft year that passes the official holiday validator', () => {
  const draft = buildDraftHolidayYear(2026, parseUpstreamHolidayPayload(UPSTREAM_2026_EXCERPT))

  assert.equal(draft.status, 'draft')
  assert.equal(draft.year, 2026)
  assert.equal(draft.holidays.length, 5)
  assert.equal(draft.source.referenceUrl, buildUpstreamHolidayUrl(2026))
})

test('draft validation rejects upstream dates that belong to another year', () => {
  const entries = parseUpstreamHolidayPayload({ holidays: { '2025-12-31': "New Year's Eve,Giao thừa,1" } })
  assert.throws(() => buildDraftHolidayYear(2026, entries))
})

test('pins the upstream package version in the URL', () => {
  assert.equal(
    buildUpstreamHolidayUrl(2027),
    `https://cdn.jsdelivr.net/npm/vietnamese-days@${UPSTREAM_PACKAGE_VERSION}/dist/years/2027.json`,
  )
})

const fakeFetch = (status: number, body: unknown = {}): typeof fetch =>
  (async () => new Response(JSON.stringify(body), { status })) as typeof fetch

test('treats HTTP 404 as "no upstream data yet"', async () => {
  assert.deepEqual(await fetchUpstreamHolidayPayload(2030, fakeFetch(404)), { status: 'not_found' })
})

test('returns the parsed body on HTTP 200', async () => {
  assert.deepEqual(await fetchUpstreamHolidayPayload(2026, fakeFetch(200, UPSTREAM_2026_EXCERPT)), {
    status: 'ok',
    payload: UPSTREAM_2026_EXCERPT,
  })
})

test('fails on other HTTP errors instead of skipping the year', async () => {
  await assert.rejects(
    fetchUpstreamHolidayPayload(2026, fakeFetch(503), { maxAttempts: 2, retryDelayMs: 0 }),
    /HTTP 503/,
  )
})

test('retries transient HTTP 503 and network errors up to maxAttempts and succeeds when recovered', async () => {
  let calls = 0
  const flakyFetch: typeof fetch = async () => {
    calls += 1
    if (calls === 1) throw new TypeError('transient network failure')
    if (calls === 2) return new Response('unavailable', { status: 503 })
    return new Response(JSON.stringify(UPSTREAM_2026_EXCERPT), { status: 200 })
  }

  const result = await fetchUpstreamHolidayPayload(2026, flakyFetch, { maxAttempts: 3, retryDelayMs: 0 })
  assert.equal(calls, 3)
  assert.deepEqual(result, { status: 'ok', payload: UPSTREAM_2026_EXCERPT })
})

test('does not retry non-retryable HTTP 4xx errors', async () => {
  let calls = 0
  const badRequestFetch: typeof fetch = async () => {
    calls += 1
    return new Response('bad request', { status: 400 })
  }

  await assert.rejects(fetchUpstreamHolidayPayload(2026, badRequestFetch, { maxAttempts: 3, retryDelayMs: 0 }), /HTTP 400/)
  assert.equal(calls, 1)
})
