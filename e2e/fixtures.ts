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

/** Tạo người dùng thử nghiệm trực tiếp trong database cô lập. */
export const seedUser = (overrides: Record<string, unknown> = {}): Promise<Seeded> => post('/users', { overrides })
export const befriend = (a: SeededUser, b: SeededUser): Promise<{ id: string }> => post('/friends', { a, b })
export const findDocs = <T = Record<string, unknown>>(model: string, filter: Record<string, unknown>): Promise<T[]> => post(`/db/${model}`, { filter })
/** Một tài liệu duy nhất khớp bộ lọc; báo lỗi rõ nếu không có. */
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

/** Gắn access token do API ký vào ngữ cảnh trình duyệt; không tốn hạn mức đăng nhập. */
export const signIn = async (context: BrowserContext, seeded: Seeded): Promise<void> => {
  await context.addCookies([{ name: 'edutrack_access', value: seeded.token, domain: 'localhost', path: '/', httpOnly: true }])
}

/** Gọi API thật bằng phiên của người dùng (kèm CSRF) để chuẩn bị dữ liệu nhanh. */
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

interface Fixtures {
  /** Trang của một người dùng mới đã đăng nhập; lỗi JavaScript trên trang làm test thất bại. */
  member: { page: Page; seeded: Seeded }
}

export const test = base.extend<Fixtures>({
  // Test không phụ thuộc mạng ngoài và không gửi số liệu giả vào Google Analytics.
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
