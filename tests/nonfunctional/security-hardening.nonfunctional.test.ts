import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { after, before, describe, it } from 'node:test'

import { env } from '@/config/env.js'
import { OtpModel } from '@/modules/auth/models/otp.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { authService } from '@/modules/auth/services/auth.service.js'

import {
  ApiClient, clientFor, connectTestDatabase, dropTestDatabase, seedUser, startTestServer, VALID_PASSWORD,
} from '../support/test-context.js'

const handshake = (baseUrl: string, origin: string | undefined, websocket = false): Promise<number> => new Promise((resolve, reject) => {
  const url = new URL('/api/v1/socket.io/', baseUrl)
  url.search = `EIO=4&transport=${websocket ? 'websocket' : 'polling'}`
  const request = httpRequest(url, {
    headers: {
      ...(origin ? { origin } : {}),
      ...(websocket ? { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64') } : {}),
    },
  })
  request.on('response', (response) => { response.resume(); resolve(response.statusCode ?? 0) })
  request.on('upgrade', (response, socket) => { socket.destroy(); resolve(response.statusCode ?? 0) })
  request.on('error', reject)
  request.end()
})

describe('Phi chức năng – chống tấn công thường gặp', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer(0, true)
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  it('[NFR-02] socket từ chối trang web lạ, kể cả khi mở thẳng WebSocket', async () => {
    for (const websocket of [false, true]) {
      assert.notEqual(await handshake(server.baseUrl, 'https://evil.example', websocket), websocket ? 101 : 200)
      assert.equal(await handshake(server.baseUrl, env.clientOrigins[0], websocket), websocket ? 101 : 200)
    }
    assert.equal(await handshake(server.baseUrl, undefined), 200)
  })

  it('[NFR-04] sau proxy, giới hạn đăng nhập tính theo IP thật của người dùng', async () => {
    const previous = env.nodeEnv
    Object.assign(env, { nodeEnv: 'production' })
    const isolated = await startTestServer()
    try {
      const login = async (clientIp: string, edgeIp: string) => (await fetch(`${isolated.baseUrl}/auth/sessions`, {
        method: 'POST', headers: { 'cf-connecting-ip': clientIp, 'x-forwarded-for': edgeIp },
      })).status
      for (let index = 0; index < 10; index += 1) await login('203.0.113.10', `10.0.0.${index}`)
      assert.equal(await login('203.0.113.10', '10.0.0.99'), 429)
      assert.notEqual(await login('203.0.113.11', '10.0.0.99'), 429)
    } finally {
      Object.assign(env, { nodeEnv: previous })
      await isolated.stop()
    }
  })

  it('[NFR-04] gọi API dồn dập từ một IP bị chặn bằng 429', async () => {
    const previous = env.apiRateLimitPerMinute
    Object.assign(env, { apiRateLimitPerMinute: 20 })
    const isolated = await startTestServer()
    try {
      const statuses = await Promise.all(Array.from({ length: 30 }, async () => (await fetch(`${isolated.baseUrl}/health`)).status))
      assert.equal(statuses.filter((status) => status === 429).length, 10)
    } finally {
      Object.assign(env, { apiRateLimitPerMinute: previous })
      await isolated.stop()
    }
  })

  it('[NFR-04] đoán OTP song song vẫn chỉ được thử 5 lần', async () => {
    const account = await seedUser({ twoFactorEnabled: true })
    const client = new ApiClient(server.baseUrl)
    const login = await client.post('/auth/sessions', { identifier: account.email, password: VALID_PASSWORD })
    const otp = await OtpModel.findOne({ userId: account.id, purpose: 'login-2fa' }).orFail()
    const results = await Promise.all(Array.from({ length: 9 }, () => client.post('/auth/two-factor-verifications', { otpId: String(otp._id), code: 'abcdef' })))
    assert.equal(login.status < 300, true)
    assert.equal(results.filter((result) => (result.body as { code: string }).code === 'OTP_INCORRECT').length, 5)
    assert.equal((await OtpModel.findById(otp._id).orFail()).attempts, 5)
  })

  it('[NFR-04] sai mật khẩu song song vẫn khóa đăng nhập tạm thời', async () => {
    const account = await seedUser()
    await Promise.allSettled(Array.from({ length: 5 }, () => authService.login(account.email, 'SaiMatKhau@1', {})))
    const user = await UserModel.findById(account.id).select('+lockUntil').orFail()
    assert.ok(user.lockUntil && user.lockUntil.getTime() > Date.now())
  })

  it('[NFR-02] tên lịch chứa ký tự của biểu thức chính quy được so khớp nguyên văn', async () => {
    const client = clientFor(server.baseUrl, await seedUser())
    const create = async (name: string) => (await client.post('/calendar/categories', { name, color: '#16A34A' })).status
    assert.equal(await create('Toán (A+)'), 201)
    assert.equal(await create('.*'), 201)
    assert.equal(await create('Lịch ('), 201)
    assert.equal(await create('toán (a+)'), 409)
  })
})
