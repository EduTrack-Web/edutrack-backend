/**
 * Điều khiển Chrome thật qua Chrome DevTools Protocol bằng WebSocket có sẵn của Node, không cần cài thêm framework.
 * Cần `EDUTRACK_TEST_FRONTEND_DIR` (thư mục mã nguồn frontend đã `npm ci`) và Chrome; thiếu một trong hai thì test SKIP.
 */
import { skipWithoutMongo } from './isolated-env.js'

import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const frontendDir = process.env.EDUTRACK_TEST_FRONTEND_DIR && resolve(process.env.EDUTRACK_TEST_FRONTEND_DIR)
const chromePath = [process.env.EDUTRACK_TEST_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome']
  .find((path) => path && existsSync(path))

export const skipWithoutBrowser: string | false = skipWithoutMongo
  || (!frontendDir || !existsSync(join(frontendDir, 'node_modules/vite')) ? 'Thiếu EDUTRACK_TEST_FRONTEND_DIR nên chưa thực thi' : false)
  || (!chromePath ? 'Không tìm thấy Chrome (EDUTRACK_TEST_CHROME) nên chưa thực thi' : false)
if (process.env.EDUTRACK_REQUIRE_FULL_SUITE === '1' && skipWithoutBrowser) {
  throw new Error(`EDUTRACK_REQUIRE_FULL_SUITE=1 nhưng E2E không chạy được: ${skipWithoutBrowser}`)
}

const until = async <T>(read: () => Promise<T> | T, what: string, timeoutMs = 10_000): Promise<NonNullable<T>> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > deadline) assert.fail(`Quá ${timeoutMs} ms: ${what}`)
    await new Promise((done) => setTimeout(done, 40))
  }
}

const finished = (child: ChildProcess): Promise<void> => new Promise((done) => {
  if (child.exitCode !== null || child.signalCode !== null) done()
  else child.once('exit', () => done())
})

type Json = Record<string, unknown>

export class Page {
  readonly errors: string[] = []
  constructor(
    private readonly send: (method: string, params?: Json) => Promise<Json>,
    private readonly webUrl: string,
  ) {}

  command = (method: string, params?: Json) => this.send(method, params)

  async evaluate<T>(expression: string): Promise<T> {
    const reply = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }) as
      { result: { value: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)
    return reply.result.value
  }

  /** Đợi biểu thức đúng; trang đang chuyển hướng thì thử lại. */
  waitFor = (expression: string, timeoutMs?: number) => until(async () => {
    try { return await this.evaluate<boolean>(`Boolean(${expression})`) } catch { return false }
  }, expression, timeoutMs)

  async goto(path: string): Promise<void> {
    await this.send('Page.navigate', { url: `${this.webUrl}${path}` })
    await this.waitFor(`document.readyState === 'complete' && document.querySelector('#root')?.children.length`)
  }

  waitPath = (path: string) => this.waitFor(`location.pathname === ${JSON.stringify(path)}`)
  waitText = (text: string) => this.waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`)
  text = (selector: string) => this.evaluate<string | null>(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`)

  /** Nhập bằng sự kiện bàn phím của trình duyệt sau khi chọn toàn bộ nội dung cũ. */
  async fill(selector: string, value: string): Promise<void> {
    const target = JSON.stringify(selector)
    await this.waitFor(`document.querySelector(${target})`)
    await this.evaluate(`(() => { const el = document.querySelector(${target}); el.focus(); el.select ? el.select() : document.execCommand('selectAll') })()`)
    if (value) await this.send('Input.insertText', { text: value })
    else {
      for (const type of ['keyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    }
  }

  async press(key: string, code: string, windowsVirtualKeyCode: number, text?: string): Promise<void> {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, ...(text ? { text } : {}) })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode })
  }

  /** Bấm chuột thật vào giữa phần tử đang hiển thị và không bị che. */
  async click(find: string): Promise<void> {
    const point = await until(async () => this.evaluate<{ x: number; y: number } | null>(`(() => {
      const el = ${find}
      if (!el || el.disabled) return null
      el.scrollIntoView({ block: 'center' })
      const box = el.getBoundingClientRect()
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      const top = document.elementFromPoint(x, y)
      return box.width && top && (el.contains(top) || top.contains(el)) ? { x, y } : null
    })()`).catch(() => null), `không bấm được ${find}`)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
    }
  }

  clickSelector = (selector: string) => this.click(`document.querySelector(${JSON.stringify(selector)})`)
  /** Bấm nút/liên kết đang hiển thị có đúng nhãn chữ hoặc aria-label; `within` giới hạn vùng tìm. */
  clickText = (label: string, within = 'document') => this.click(`[...(${within}).querySelectorAll('button, a')].filter((el) => el.offsetParent !== null
    && (el.innerText.trim() === ${JSON.stringify(label)} || el.getAttribute('aria-label') === ${JSON.stringify(label)})).at(-1)`)

  setCookie = (name: string, value: string) => this.send('Network.setCookie', { name, value, domain: 'localhost', path: '/', httpOnly: true })
  setViewport = (width: number, height = 900) => this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
}

export interface BrowserApp { newPage: () => Promise<Page>; stop: () => Promise<void> }

/** Build frontend trỏ tới API kiểm thử, phục vụ bằng `vite preview`, rồi mở Chrome với hồ sơ tạm. */
export const startBrowserApp = async (webPort: number, apiPort: number): Promise<BrowserApp> => {
  assert.ok(frontendDir && chromePath)
  const workDir = await mkdtemp(join(tmpdir(), 'edutrack-e2e-'))
  const vite = join(frontendDir, 'node_modules/vite/bin/vite.js')
  const dist = join(workDir, 'dist')
  const webUrl = `http://localhost:${webPort}`
  // Vite mới khóa theo dự án: các file test chạy song song phải bỏ khóa (bản cũ không có cờ này).
  const cli = await readFile(join(frontendDir, 'node_modules/vite/dist/node/cli.js'), 'utf8')
  const bypassLock = cli.includes('--bypass-lock') ? ['--bypass-lock'] : []
  const build = spawn(process.execPath, [vite, 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error', ...bypassLock], {
    cwd: frontendDir, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production', VITE_API_BASE_URL: `http://localhost:${apiPort}/api/v1` },
  })
  await finished(build)
  assert.equal(build.exitCode, 0, 'Build frontend thất bại')
  const preview = spawn(process.execPath, [vite, 'preview', '--outDir', dist, '--port', String(webPort), '--strictPort', ...bypassLock], { cwd: frontendDir, stdio: 'ignore' })
  const profile = join(workDir, 'profile')
  const chrome = spawn(chromePath, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--lang=vi', 'about:blank',
  ], { stdio: 'ignore' })

  const stop = async (): Promise<void> => {
    const exits = [finished(preview), finished(chrome)]
    preview.kill()
    chrome.kill()
    await Promise.all(exits)
    await rm(workDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
  }

  try {
    await until(async () => (await fetch(webUrl).catch(() => null))?.ok, 'frontend preview chưa sẵn sàng')
    assert.equal(preview.exitCode, null, `Cổng ${webPort} đang bị tiến trình khác dùng`)
    const [port, wsPath] = (await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => ''), 'Chrome chưa sẵn sàng')).split('\n')
    const socket = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`)
    await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail })
    let sequence = 0
    const pending = new Map<number, { done: (value: Json) => void; fail: (error: Error) => void }>()
    const pages = new Map<string, Page>()
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as { id?: number; result: Json; error?: { message: string }; method?: string; params: Json; sessionId?: string }
      if (message.id !== undefined) {
        const waiter = pending.get(message.id)
        pending.delete(message.id)
        if (message.error) waiter?.fail(new Error(message.error.message))
        else waiter?.done(message.result)
      } else if (message.method === 'Runtime.exceptionThrown') {
        pages.get(message.sessionId ?? '')?.errors.push(JSON.stringify(message.params.exceptionDetails).slice(0, 500))
      }
    }
    const send = (method: string, params: Json = {}, sessionId?: string) => new Promise<Json>((done, fail) => {
      sequence += 1
      pending.set(sequence, { done, fail })
      socket.send(JSON.stringify({ id: sequence, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
    return {
      stop,
      /** Mỗi trang có ngữ cảnh riêng (cookie, localStorage tách biệt) như một trình duyệt khác. */
      newPage: async () => {
        const { browserContextId } = await send('Target.createBrowserContext')
        const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }) as { sessionId: string }
        const page = new Page((method, params) => send(method, params, sessionId), webUrl)
        pages.set(sessionId, page)
        await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map((method) => page.command(method)))
        // Test không phụ thuộc mạng ngoài và không gửi số liệu giả vào Google Analytics.
        await page.command('Network.setBlockedURLs', { urls: ['*googletagmanager.com*', '*google-analytics.com*'] })
        await page.setViewport(1440)
        // Giao diện mặc định theo hệ thống; cố định tiếng Việt cho lần mở đầu, không ghi đè lựa chọn về sau.
        await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.getItem('edutrack-language') ?? localStorage.setItem('edutrack-language', 'VI')` })
        return page
      },
    }
  } catch (error) {
    await stop()
    throw error
  }
}
