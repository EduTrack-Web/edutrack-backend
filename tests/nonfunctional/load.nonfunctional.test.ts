import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { type ChildProcess, fork } from 'node:child_process'
import { cpus } from 'node:os'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

/** Mặc định đúng mức NFR-07; đổi biến này chỉ để khảo sát, kết quả báo cáo dùng 200. */
const USERS = Number(process.env.EDUTRACK_PERF_USERS ?? 200)
const DURATION_MS = 20_000
const [EVENTS, NOTES] = [50, 30]
const skip = skipWithoutMongo || (process.env.EDUTRACK_RUN_PERF === '1' ? false : 'Đo tải chỉ chạy riêng khi đặt EDUTRACK_RUN_PERF=1')

/** Tải cục bộ: 200 người dùng ảo, mỗi người lặp lịch → ghi chú → tổng quan, nghỉ 0,5–1,5 giây giữa hai yêu cầu. */
describe(`Phi chức năng – thời gian phản hồi với ${USERS} người dùng đồng thời`, { skip }, () => {
  let child: ChildProcess
  let target: { baseUrl: string; tokens: string[] }

  before(async () => {
    child = fork(fileURLToPath(new URL('../support/perf-server.ts', import.meta.url)), [USERS, EVENTS, NOTES].map(String), { execArgv: ['--import', 'tsx'] })
    target = await new Promise((resolve, reject) => {
      child.once('message', (message) => resolve(message as typeof target))
      child.once('exit', (code) => reject(new Error(`Máy chủ đo tải thoát sớm: ${code}`)))
    })
  })
  after(async () => {
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.disconnect()
    await exited
  })

  it('[NFR-07] p95 của tra cứu lịch, ghi chú và tổng quan ≤ 500 ms, không có lỗi', { timeout: 60_000 }, async (context) => {
    const from = new Date(Date.now() - 15 * 86_400_000).toISOString()
    const to = new Date(Date.now() + 15 * 86_400_000).toISOString()
    const paths = [`/calendar/events?from=${from}&to=${to}`, '/notes', '/dashboard/stats?preset=month']
    const samples: Record<string, number[]> = Object.fromEntries(paths.map((path) => [path, []]))
    let failures = 0
    const request = async (path: string, token: string): Promise<number> => {
      const startedAt = performance.now()
      const response = await fetch(`${target.baseUrl}${path}`, { headers: { cookie: `edutrack_access=${token}` } })
      await response.arrayBuffer()
      if (response.status !== 200) failures += 1
      return performance.now() - startedAt
    }
    const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))
    for (const path of paths) await request(path, target.tokens[0]!)
    const endsAt = Date.now() + DURATION_MS
    await Promise.all(target.tokens.map(async (token, index) => {
      await pause(Math.random() * 1_000)
      for (let step = index; Date.now() < endsAt; step += 1) {
        const path = paths[step % paths.length]!
        samples[path]!.push(await request(path, token))
        await pause(500 + Math.random() * 1_000)
      }
    }))
    const p95 = (values: number[]) => percentile(values, 0.95)
    const all = Object.values(samples).flat()
    context.diagnostic(`CPU ${cpus()[0]?.model} × ${cpus().length}; ${USERS} người dùng; ${all.length} yêu cầu; ${Math.round(all.length / (DURATION_MS / 1_000))} yêu cầu/giây; lỗi ${failures}`)
    for (const [path, values] of [...Object.entries(samples), ['TỔNG', all] as const]) {
      context.diagnostic(`${path.split('?')[0]}: n=${values.length} p50=${Math.round(percentile(values, 0.5))}ms p95=${Math.round(p95(values))}ms max=${Math.round(Math.max(...values))}ms`)
    }
    assert.equal(failures, 0)
    for (const path of paths) assert.ok(p95(samples[path]!) <= 500, `${path}: ${p95(samples[path]!)} ms`)
  })
})

const percentile = (values: number[], ratio: number) => [...values].sort((left, right) => left - right)[Math.ceil(values.length * ratio) - 1]!
