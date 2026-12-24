import { isolatedMongoUri, realFetch, skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { randomBytes } from 'node:crypto'
import { Types } from 'mongoose'

// Cấu hình OAuth giả đặt trước khi `env.ts` được nạp (nạp động bên dưới); không có lời gọi nào tới Google.
process.env.GOOGLE_CALENDAR_CLIENT_ID = 'test-calendar-client'
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'test-calendar-secret'
process.env.GOOGLE_CALENDAR_CALLBACK_URL = 'http://127.0.0.1/api/v1/calendar/google/callback'
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('hex')

const { clientFor, connectTestDatabase, dropTestDatabase, seedUser, startTestServer } = await import('../support/test-context.js')
const { UserModel } = await import('@/modules/auth/models/user.model.js')
const { GoogleCalendarIntegrationModel } = await import('@/modules/calendar/models/google-calendar-integration.model.js')

describe('Mời liên kết Google Lịch sau khi liên kết Google', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  before(async () => {
    assert.ok(isolatedMongoUri)
    await connectTestDatabase()
    server = await startTestServer()
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const linkedUser = async (googleSub: string) => {
    const user = await seedUser()
    await UserModel.updateOne({ _id: user.id }, { googleId: googleSub })
    return { user, api: clientFor(server.baseUrl, user) }
  }
  const offer = async (api: ReturnType<typeof clientFor>) => (await api.get('/calendar/google/link-offer')).body.data.available
  const authorizationUrl = async (api: ReturnType<typeof clientFor>, body: Record<string, unknown>) =>
    new URL((await api.post('/calendar/google/authorizations', body)).body.data.authorizationUrl)

  it('chỉ mời khi đã liên kết Google và lịch của Gmail đó chưa được nối', async () => {
    assert.equal(await offer(clientFor(server.baseUrl, await seedUser())), false)
    const { user, api } = await linkedUser('sub-offer')
    assert.equal(await offer(api), true)
    await GoogleCalendarIntegrationModel.collection.insertOne({ userId: new Types.ObjectId(user.id), googleSub: 'sub-offer', status: 'connected' })
    assert.equal(await offer(api), false)
  })

  it('chọn sẵn đúng Gmail vừa liên kết, còn luồng thêm tài khoản thường vẫn cho chọn', async () => {
    const { api } = await linkedUser('sub-hint')
    const hinted = await authorizationUrl(api, { mode: 'add', fromAccountLink: true })
    assert.equal(hinted.searchParams.get('login_hint'), 'sub-hint')
    assert.equal(hinted.searchParams.get('prompt'), 'consent')
    const manual = await authorizationUrl(api, { mode: 'add' })
    assert.equal(manual.searchParams.get('login_hint'), null)
    assert.equal(manual.searchParams.get('prompt'), 'consent select_account')
  })

  it('từ chối cấp quyền lịch: báo lỗi và liên kết đăng nhập Google vẫn còn', async () => {
    const { user, api } = await linkedUser('sub-denied')
    const state = (await authorizationUrl(api, { mode: 'add', fromAccountLink: true })).searchParams.get('state')!
    const response = await realFetch(`${server.baseUrl}/calendar/google/callback?error=access_denied&state=${encodeURIComponent(state)}`, { redirect: 'manual' })
    const location = new URL(response.headers.get('location')!)
    assert.equal(location.searchParams.get('googleSyncError'), 'GOOGLE_CALENDAR_PERMISSION_DENIED')
    assert.equal(location.searchParams.get('fromLink'), '1')
    assert.equal((await UserModel.findById(user.id).select('+googleId').lean())?.googleId, 'sub-denied')
    assert.equal(await GoogleCalendarIntegrationModel.countDocuments({ googleSub: 'sub-denied' }), 0)
  })
})
