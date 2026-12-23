import { isolatedMongoUri, isTestDatabaseName, realFetch, sentEmails } from './isolated-env.js'

import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import bcrypt from 'bcrypt'
import mongoose from 'mongoose'

import { createApp } from '@/app.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { CHAT_SOCKET_SERVER_KEY, createChatSocketServer } from '@/modules/chat/realtime/chat.realtime.js'
import { registerDashboardRealtime } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import { registerNotesRealtime } from '@/modules/notes/realtime/notes.realtime.js'
import { createAccessToken } from '@/modules/auth/services/token.service.js'

export const VALID_PASSWORD = 'ValidPass@1'

export const latestOtpFor = (email: string): string => {
  const mail = sentEmails.filter((item) => item.to === email).at(-1)
  const code = mail?.text.match(/\b\d{6}\b/)?.[0]
  assert.ok(code, `Chưa ghi nhận email OTP gửi tới ${email}`)
  return code
}

export const connectTestDatabase = async (): Promise<void> => {
  assert.ok(isolatedMongoUri, 'Thiếu EDUTRACK_TEST_MONGO_URI')
  await mongoose.connect(isolatedMongoUri, { serverSelectionTimeoutMS: 5_000 })
  assert.ok(isTestDatabaseName(mongoose.connection.name), 'Từ chối chạy ngoài database kiểm thử')
  await Promise.all(Object.values(mongoose.models).map((item) => item.init()))
}

export const dropTestDatabase = async (): Promise<void> => {
  if (mongoose.connection.readyState === 1 && isTestDatabaseName(mongoose.connection.name)) {
    await mongoose.connection.dropDatabase()
  }
  await mongoose.disconnect()
}

/** `realtime` gắn Socket.IO giống `src/server.ts` để kiểm thử cập nhật tức thời. */
export const startTestServer = async (port = 0, realtime = false): Promise<{ baseUrl: string; server: Server; stop: () => Promise<void> }> => {
  const app = createApp()
  const server = createServer(app)
  const io = realtime ? createChatSocketServer(server) : undefined
  if (io) {
    registerNotesRealtime(io)
    registerDashboardRealtime(io)
    app.set(CHAT_SOCKET_SERVER_KEY, io)
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const { port: actual } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${actual}/api/v1`,
    server,
    stop: () => new Promise((resolve) => {
      io?.disconnectSockets(true)
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

export interface ApiResult {
  status: number
  headers: Headers
  setCookies: string[]
  /** Body JSON; để kiểu lỏng vì test khẳng định trực tiếp trên hợp đồng API. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any
  text: string
}

/** Client HTTP có cookie jar, tự lấy CSRF token giống trình duyệt. */
export class ApiClient {
  readonly cookies = new Map<string, string>()

  constructor(private readonly baseUrl: string) {}

  async call(method: string, path: string, body?: unknown, options: { csrf?: boolean } = {}): Promise<ApiResult> {
    if (method !== 'GET' && options.csrf !== false && !this.cookies.has('edutrack_csrf')) {
      await this.call('GET', '/auth/csrf-token')
    }
    const headers = new Headers()
    if (this.cookies.size) headers.set('cookie', [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; '))
    if (method !== 'GET' && options.csrf !== false) headers.set('x-csrf-token', this.cookies.get('edutrack_csrf') ?? '')
    const isForm = body instanceof FormData
    if (body !== undefined && !isForm) headers.set('content-type', 'application/json')
    const response = await realFetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      redirect: 'manual',
      ...(body === undefined ? {} : { body: isForm ? body : JSON.stringify(body) }),
    })
    const setCookies = response.headers.getSetCookie()
    for (const cookie of setCookies) {
      const pair = cookie.split(';')[0] ?? ''
      const at = pair.indexOf('=')
      if (pair.slice(at + 1)) this.cookies.set(pair.slice(0, at), pair.slice(at + 1))
      else this.cookies.delete(pair.slice(0, at))
    }
    const text = await response.text()
    let parsed: unknown = null
    try { parsed = JSON.parse(text) } catch { /* phản hồi không phải JSON */ }
    return { status: response.status, headers: response.headers, setCookies, body: parsed, text }
  }

  get = (path: string) => this.call('GET', path)
  post = (path: string, body?: unknown) => this.call('POST', path, body)
  put = (path: string, body?: unknown) => this.call('PUT', path, body)
  patch = (path: string, body?: unknown) => this.call('PATCH', path, body)
  delete = (path: string, body?: unknown) => this.call('DELETE', path, body)
}

let sequence = 0
const seededHash = bcrypt.hash(VALID_PASSWORD, 12)

export interface SeededUser { id: string; username: string; email: string; fullName: string; role: string }

export const seedUser = async (overrides: Record<string, unknown> = {}): Promise<SeededUser> => {
  sequence += 1
  const user = await UserModel.create({
    fullName: `Người Dùng ${sequence}`,
    username: `tester-${sequence}`,
    email: `tester${sequence}@edutrack.test`,
    passwordHash: await seededHash,
    status: 'active',
    emailVerified: true,
    profileCompleted: true,
    ...overrides,
  })
  return { id: String(user._id), username: user.username, email: user.email, fullName: user.fullName, role: user.role }
}

/** Client đã xác thực bằng access token do chính tokenService ký, không tốn hạn mức đăng nhập. */
export const clientFor = (baseUrl: string, user: SeededUser): ApiClient => {
  const client = new ApiClient(baseUrl)
  client.cookies.set('edutrack_access', createAccessToken(user.id, user.role))
  return client
}
