/**
 * NFR-07: 200 người dùng đồng thời, p95 thời gian phản hồi của tra cứu lịch, ghi chú và tổng quan ≤ 500 ms.
 * Chỉ chạy với máy chủ và database kiểm thử cô lập do perf/run-k6.ts dựng; KHÔNG trỏ tới production.
 */
import http from 'k6/http'
import { check, sleep } from 'k6'

const target = JSON.parse(open(__ENV.TARGET_FILE))
const VUS = Number(__ENV.VUS || 200)
const HOLD = __ENV.HOLD || '60s'

export const options = {
  scenarios: {
    nfr07: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '15s', target: VUS },
        { duration: HOLD, target: VUS },
        { duration: '5s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    'http_req_duration{api:calendar}': ['p(95)<=500'],
    'http_req_duration{api:notes}': ['p(95)<=500'],
    'http_req_duration{api:dashboard}': ['p(95)<=500'],
    http_req_failed: ['rate==0'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
}

const day = 86_400_000
const paths = [
  ['calendar', () => `/calendar/events?from=${new Date(Date.now() - 15 * day).toISOString()}&to=${new Date(Date.now() + 15 * day).toISOString()}`],
  ['notes', () => '/notes'],
  ['dashboard', () => '/dashboard/stats?preset=month'],
]

export default function () {
  const token = target.tokens[(__VU - 1) % target.tokens.length]
  const baseUrl = target.baseUrls[(__VU - 1) % target.baseUrls.length]
  const [api, path] = paths[(__ITER + __VU) % paths.length]
  const response = http.get(`${baseUrl}${path()}`, { headers: { cookie: `edutrack_access=${token}` }, tags: { api } })
  check(response, { 'status 200': (r) => r.status === 200 })
  sleep(0.5 + Math.random())
}

export function handleSummary(data) {
  const out = __ENV.SUMMARY_DIR || 'reports/k6'
  const metric = (name) => data.metrics[name]?.values ?? {}
  const row = (label, values) => `| ${label} | ${values.count ?? '—'} | ${Math.round(values.med ?? 0)} | ${Math.round(values['p(95)'] ?? 0)} | ${Math.round(values['p(99)'] ?? 0)} | ${Math.round(values.max ?? 0)} |`
  const lines = [
    `# k6 NFR-07 (${__ENV.LABEL || 'run'})`,
    '',
    `VUs tối đa: ${VUS}; tiến trình API: ${__ENV.INSTANCES || 1}; giữ tải: ${HOLD}; tổng yêu cầu: ${metric('http_reqs').count}; throughput: ${(metric('http_reqs').rate ?? 0).toFixed(1)} req/s; tỉ lệ lỗi: ${((metric('http_req_failed').rate ?? 0) * 100).toFixed(2)}%`,
    '',
    '| Nhóm API | med (ms) | p95 (ms) | p99 (ms) | max (ms) |'.replace('| Nhóm API |', '| Nhóm API | n |'),
    '|---|---|---|---|---|---|',
    ...['calendar', 'notes', 'dashboard'].map((api) => row(api, { ...metric(`http_req_duration{api:${api}}`), count: undefined })),
    row('Tất cả', { ...metric('http_req_duration'), count: metric('http_reqs').count }),
    '',
    `Ngưỡng: ${Object.entries(data.metrics).filter(([, m]) => m.thresholds).map(([name, m]) => `${name} ${Object.values(m.thresholds).every((t) => t.ok) ? 'ĐẠT' : 'KHÔNG ĐẠT'}`).join('; ')}`,
  ]
  return {
    stdout: `${lines.join('\n')}\n`,
    [`${out}/${__ENV.LABEL || 'run'}-summary.json`]: JSON.stringify(data, null, 2),
    [`${out}/${__ENV.LABEL || 'run'}-summary.md`]: `${lines.join('\n')}\n`,
  }
}
