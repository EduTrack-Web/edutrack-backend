import { createHash, randomBytes } from 'node:crypto'

import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'

export const CONTROL = 'http://127.0.0.1:5194'
export const API = 'http://localhost:5198/api/v1'
export const VALID_PASSWORD = 'ValidPass@1'

export interface SeededUser { id: string; username: string; email: string; fullName: string; role: string }
export interface Seeded { user: SeededUser; token: string }

const post = async <T>(path: string, body: unknown): Promise<T> => {
  const response = await fetch(`${CONTROL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}

export const seedUser = (overrides: Record<string, unknown> = {}): Promise<Seeded> => post('/users', { overrides })
export const befriend = (a: SeededUser, b: SeededUser): Promise<{ id: string }> => post('/friends', { a, b })
export const findDocs = <T = Record<string, unknown>>(model: string, filter: Record<string, unknown>): Promise<T[]> => post(`/db/${model}`, { filter })
export const findOne = async <T = Record<string, unknown>>(model: string, filter: Record<string, unknown>): Promise<T> => {
  const [doc] = await findDocs<T>(model, filter)
  if (!doc) throw new Error(`Không tìm thấy ${model} ${JSON.stringify(filter)}`)
  return doc
}
export const insertDoc = <T = Record<string, unknown>>(model: string, doc: Record<string, unknown>): Promise<T> => post(`/db/${model}`, { doc })
export const updateDocs = (model: string, where: Record<string, unknown>, update: Record<string, unknown>): Promise<unknown> => post(`/db/${model}`, { where, update })
export const latestOtp = async (email: string): Promise<string> => {
  const response = await fetch(`${CONTROL}/otp?email=${encodeURIComponent(email)}`)
  return ((await response.json()) as { code: string }).code
}

export const signIn = async (context: BrowserContext, seeded: Seeded): Promise<void> => {
  await context.addCookies([{ name: 'edutrack_access', value: seeded.token, domain: 'localhost', path: '/', httpOnly: true }])
}

export const signInWithRefresh = async (context: BrowserContext, seeded: Seeded): Promise<void> => {
  const token = randomBytes(24).toString('hex')
  await insertDoc('Session', {
    userId: seeded.user.id, tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 7 * 86_400_000), lastUsedAt: new Date(),
  })
  await signIn(context, seeded)
  await context.addCookies([{ name: 'edutrack_refresh', value: token, domain: 'localhost', path: '/', httpOnly: true }])
}
export const expireAccess = (context: BrowserContext): Promise<void> => context.clearCookies({ name: 'edutrack_access' })
export const dropSockets = (userId: string): Promise<unknown> => post('/drop-sockets', { userId })

export const apiAs = async (seeded: Seeded) => {
  const csrf = await fetch(`${API}/auth/csrf-token`)
  const csrfCookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  const csrfToken = csrfCookie.match(/edutrack_csrf=([^;]+)/)?.[1] ?? ''
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken, cookie: `${csrfCookie}; edutrack_access=${seeded.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : undefined }
  }
  return { get: (p: string) => call('GET', p), post: (p: string, b?: unknown) => call('POST', p, b), put: (p: string, b?: unknown) => call('PUT', p, b), patch: (p: string, b?: unknown) => call('PATCH', p, b), delete: (p: string, b?: unknown) => call('DELETE', p, b) }
}

export const selectToLineStart = async (page: Page): Promise<void> => {
  await page.keyboard.press('Shift+Home')
  // Nút này chỉ hiện khi trình soạn thảo đã ghi nhận vùng chọn.
  await expect(page.getByRole('button', { name: 'Nhận xét đoạn này' })).toBeVisible()
}

export const saveNoteByLeaving = async (page: Page): Promise<void> => {
  const noteUrl = page.url()
  await page.getByRole('button', { name: 'Trở lại danh sách ghi chú' }).click()
  const save = page.getByRole('dialog', { name: 'Nội dung chưa được lưu' }).getByRole('button', { name: 'Lưu', exact: true })
  await expect(save.or(page.getByRole('heading', { name: 'Ghi chú', level: 1 }))).toBeVisible()
  if (await save.isVisible()) await save.click()
  await expect(page).toHaveURL(/\/notes$/)
  await page.goto(noteUrl)
}

interface Fixtures {
  member: { page: Page; seeded: Seeded }
}

export const test = base.extend<Fixtures>({
  context: async ({ context }, use) => {
    await context.route(/googletagmanager\.com|google-analytics\.com/, (route) => route.abort())
    await use(context)
  },
  member: async ({ context, page }, use) => {
    const seeded = await seedUser()
    await signIn(context, seeded)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await use({ page, seeded })
    expect(errors, 'Lỗi JavaScript trên trang').toEqual([])
  },
})

export { expect }
