/**
 * Chặn CI báo xanh giả: đọc báo cáo TAP của node:test, thất bại nếu có test fail, todo,
 * hoặc bị bỏ qua (ngoại trừ test tải NFR-07 chỉ chạy trong workflow riêng khi đặt EDUTRACK_RUN_PERF=1).
 */
import { readFileSync } from 'node:fs'

const file = process.argv[2] ?? 'reports/node/results.tap'
const tap = readFileSync(file, 'utf8')
const allowedSkip = /EDUTRACK_RUN_PERF/
const skipped = tap.split('\n').filter((line) => /^\s*ok \d+ .*# SKIP/.test(line) && !allowedSkip.test(line))
const todo = tap.split('\n').filter((line) => /^\s*(not )?ok \d+ .*# TODO/.test(line))
const total = (name) => Number(tap.match(new RegExp(`^# ${name} (\\d+)`, 'm'))?.[1] ?? NaN)
const summary = { tests: total('tests'), pass: total('pass'), fail: total('fail'), skipped: total('skipped'), todo: total('todo') }
console.log('Tổng kết node:test', JSON.stringify(summary))
const allowed = tap.split('\n').filter((line) => /# SKIP/.test(line) && allowedSkip.test(line))
if (allowed.length) console.log(`Báo cáo riêng: ${allowed.length} mục đo tải bỏ qua có chủ đích (chạy ở workflow perf-nfr07).`)
const problems = [
  ...(Number.isNaN(summary.tests) ? ['không đọc được tổng kết'] : []),
  ...(summary.fail > 0 ? [`${summary.fail} test thất bại`] : []),
  ...skipped.map((line) => `bị bỏ qua: ${line.trim()}`),
  ...todo.map((line) => `còn todo: ${line.trim()}`),
]
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
