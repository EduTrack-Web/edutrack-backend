import { type ChildProcess, fork, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { cpus, totalmem } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const label = process.argv[2] ?? 'run'
const users = Number(process.env.VUS ?? 200)
const k6 = process.env.K6_BIN ?? 'k6'
const outDir = 'reports/k6'
await mkdir(outDir, { recursive: true })

const instances = Math.max(1, Number(process.env.INSTANCES ?? 1))
const serverScript = fileURLToPath(new URL('../tests/support/perf-server.ts', import.meta.url))
const execArgv = ['--import', 'tsx', ...(process.env.PROFILE === '1' ? ['--cpu-prof', `--cpu-prof-dir=${outDir}/profile`] : [])]
type Ready = { baseUrl: string; tokens: string[]; dbName: string }
const start = (args: string[], env: NodeJS.ProcessEnv = process.env) => {
  const child: ChildProcess = fork(serverScript, args, { execArgv, env })
  const ready = new Promise<Ready>((resolve, reject) => {
    child.once('message', (message) => resolve(message as Ready))
    child.once('exit', (code) => reject(new Error(`Máy chủ đo tải thoát sớm: ${code}`)))
  })
  return { child, ready }
}
const seeder = start([String(users), '50', '30'])
const first = await seeder.ready
const extra = Array.from({ length: instances - 1 }, () => start(['0', '0', '0', 'serve-only'], { ...process.env, EDUTRACK_TEST_DB_NAME: first.dbName }))
const target = { baseUrls: [first.baseUrl, ...(await Promise.all(extra.map((item) => item.ready))).map((item) => item.baseUrl)], tokens: first.tokens }
const targetFile = resolve(outDir, `.target-${process.pid}.json`)
await writeFile(targetFile, JSON.stringify(target))
console.log(`[k6] ${cpus()[0]?.model} × ${cpus().length}, RAM ${(totalmem() / 2 ** 30).toFixed(1)} GB, Node ${process.version}, ${users} người dùng, ${instances} tiến trình API`)
let code = 1
try {
  const run = spawn(k6, ['run', '--quiet', 'perf/k6/nfr07.js'], {
    stdio: 'inherit', env: { ...process.env, TARGET_FILE: targetFile, LABEL: label, SUMMARY_DIR: resolve(outDir), VUS: String(users), INSTANCES: String(instances) },
  })
  ;[code] = await once(run, 'exit') as [number]
} finally {
  await rm(targetFile, { force: true })
  for (const item of [...extra, seeder]) {
    const exited = once(item.child, 'exit')
    item.child.disconnect()
    await exited
  }
}
process.exit(code)
