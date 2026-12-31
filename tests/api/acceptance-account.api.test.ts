import { isolatedMongoUri, skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import bcrypt from 'bcrypt'

process.env.GOOGLE_CLIENT_ID = 'test-login-client'
process.env.GOOGLE_CLIENT_SECRET = 'test-login-secret'
process.env.GOOGLE_CALLBACK_URL = 'http://127.0.0.1/api/v1/auth/google/callback'

const { ApiClient, clientFor, connectTestDatabase, dropTestDatabase, latestOtpFor, seedUser, startTestServer, VALID_PASSWORD } = await import('../support/test-context.js')
const { OtpModel } = await import('@/modules/auth/models/otp.model.js')
const { SessionModel } = await import('@/modules/auth/models/session.model.js')
const { UserModel } = await import('@/modules/auth/models/user.model.js')

let googleProfile: Record<string, unknown> = {}
let googleTokenFailure: 'invalid_grant' | 'network' | null = null
const blockedFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname === 'oauth2.googleapis.com') {
    if (googleTokenFailure === 'network') throw new TypeError('network down')
    if (googleTokenFailure) return Response.json({ error: googleTokenFailure }, { status: 400 })
    return Response.json({ access_token: 'google-access' })
  }
  if (url.hostname === 'openidconnect.googleapis.com') return Response.json(googleProfile)
  return blockedFetch(input, init)
}

describe('Tiêu chí chấp nhận – xác thực và tài khoản', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  before(async () => {
    assert.ok(isolatedMongoUri)
    await connectTestDatabase()
    server = await startTestServer()
  })
  after(async () => {
    await server?.stop()
    await dropTestDatabase()
  })

  const anonymous = () => new ApiClient(server.baseUrl)
  const sessionsOf = (userId: string) => SessionModel.countDocuments({ userId })
  const passwordless = (extra: Record<string, unknown> = {}) => seedUser({ passwordHash: undefined, googleId: `g-${Math.random()}`, ...extra })
  const secrets = (userId: string) => UserModel.findById(userId).select('+passwordHash +googleId').lean()
  const clearOtps = (userId: string) => OtpModel.deleteMany({ userId })

  const google = async (client: InstanceType<typeof ApiClient>, sub: string, email: string, action: 'login' | 'link' = 'login') => {
    googleProfile = { sub, email, name: 'Người Dùng Google', email_verified: true }
    const start = await client.get(`/auth/google/authorizations${action === 'link' ? '?action=link' : ''}`)
    assert.equal(start.status, 302, start.text)
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!
    const done = await client.get(`/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`)
    assert.equal(done.status, 302, done.text)
    return new URL(done.headers.get('location')!)
  }

  test('[US-02.AC3] tài khoản bật 2FA: mật khẩu đúng chưa cấp phiên, nhập đúng OTP mới cấp', async () => {
    const user = await seedUser({ twoFactorEnabled: true })
    const client = anonymous()
    const login = await client.post('/auth/sessions', { identifier: user.email, password: VALID_PASSWORD })
    assert.equal(login.status, 202, login.text)
    assert.equal(login.body.data.requiresTwoFactor, true)
    assert.equal(client.cookies.has('edutrack_access'), false)
    assert.equal(await sessionsOf(user.id), 0)
    const verified = await client.post('/auth/two-factor-verifications', { otpId: login.body.data.otpId, code: latestOtpFor(user.email) })
    assert.equal(verified.status, 200, verified.text)
    assert.ok(client.cookies.has('edutrack_access'))
    assert.equal(await sessionsOf(user.id), 1)
  })

  test('[US-02.AC7] tài khoản chờ xác minh đăng nhập đúng: gửi lại OTP đăng ký, không cấp phiên', async () => {
    const user = await seedUser({ status: 'pending', emailVerified: false })
    const client = anonymous()
    const login = await client.post('/auth/sessions', { identifier: user.username, password: VALID_PASSWORD })
    assert.equal(login.status, 202, login.text)
    assert.equal(login.body.data.requiresVerification, true)
    assert.equal(await sessionsOf(user.id), 0)
    const verified = await client.post('/auth/registration-verifications', { otpId: login.body.data.otpId, code: latestOtpFor(user.email) })
    assert.equal(verified.status, 200, verified.text)
    assert.equal((await UserModel.findById(user.id).lean())?.status, 'active')
  })

  test('[US-02.AC8] tài khoản bị khóa không đăng nhập được và không có phiên', async () => {
    const user = await seedUser({ status: 'locked' })
    const client = anonymous()
    const login = await client.post('/auth/sessions', { identifier: user.email, password: VALID_PASSWORD })
    assert.equal(login.status, 423, login.text)
    assert.equal(login.body.code, 'ACCOUNT_LOCKED')
    assert.equal(client.cookies.has('edutrack_access'), false)
    assert.equal(await sessionsOf(user.id), 0)
  })

  test('[US-02.AC4][US-02.AC5] đăng nhập Google: lần đầu tạo tài khoản hoạt động không cần OTP, lần sau vào tổng quan khi đã xong hồ sơ', async () => {
    const email = 'google.moi@edutrack.test'
    const first = anonymous()
    const firstTarget = await google(first, 'sub-new', email)
    assert.equal(firstTarget.pathname, '/onboarding')
    const created = await UserModel.findOne({ email }).lean()
    assert.equal(created?.status, 'active')
    assert.equal(created?.emailVerified, true)
    assert.equal(await OtpModel.countDocuments({ userId: created?._id }), 0)
    assert.ok(first.cookies.has('edutrack_access'))

    await UserModel.updateOne({ _id: created?._id }, { profileCompleted: true })
    const again = anonymous()
    assert.equal((await google(again, 'sub-new', email)).pathname, '/dashboard')
    assert.equal(await sessionsOf(String(created?._id)), 2)
    assert.equal(await UserModel.countDocuments({ email }), 1)
  })

  test('[US-02.AC6] email Google trùng tài khoản chưa liên kết: từ chối tự liên kết', async () => {
    const user = await seedUser()
    const client = anonymous()
    const target = await google(client, 'sub-other', user.email)
    assert.equal(target.pathname, '/login')
    assert.equal(target.searchParams.get('oauthError'), 'GOOGLE_LINK_REQUIRED')
    assert.equal(client.cookies.has('edutrack_access'), false)
    assert.equal((await secrets(user.id))?.googleId, undefined)
  })

  test('[US-10.AC1][US-10.AC2] liên kết Google thành công; Google đã thuộc người khác thì giữ nguyên', async () => {
    const owner = await seedUser()
    const linked = await google(clientFor(server.baseUrl, owner), 'sub-link', owner.email, 'link')
    assert.equal(linked.searchParams.get('oauthSuccess'), 'GOOGLE_LINKED')
    assert.equal((await secrets(owner.id))?.googleId, 'sub-link')
    const profile = await clientFor(server.baseUrl, owner).get('/users/me')
    assert.equal(profile.body.data.user.isGoogleLinked, true)

    const other = await seedUser()
    const refused = await google(clientFor(server.baseUrl, other), 'sub-link', other.email, 'link')
    assert.equal(refused.pathname, '/account')
    assert.equal(refused.searchParams.get('oauthError'), 'GOOGLE_ALREADY_LINKED')
    assert.equal((await secrets(other.id))?.googleId, undefined)
    assert.equal((await secrets(owner.id))?.googleId, 'sub-link')
  })

  test('[US-10.AC1] sửa mã người dùng trong state hoặc đổi phiên giữa chừng: không gắn Google vào tài khoản người khác', async () => {
    const victim = await seedUser()
    const attacker = await seedUser()
    const start = async (client: InstanceType<typeof ApiClient>, action: 'login' | 'link') => {
      googleProfile = { sub: 'sub-attacker', email: attacker.email, name: 'Kẻ xấu', email_verified: true }
      const response = await client.get(`/auth/google/authorizations${action === 'link' ? '?action=link' : ''}`)
      return new URL(response.headers.get('location')!).searchParams.get('state')!
    }
    const finish = async (client: InstanceType<typeof ApiClient>, state: string) => {
      const done = await client.get(`/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`)
      return new URL(done.headers.get('location')!)
    }
    const forge = (state: string) => {
      const payload = JSON.parse(Buffer.from(state, 'base64url').toString('utf8')) as Record<string, unknown>
      return Buffer.from(JSON.stringify({ ...payload, action: `link:${victim.id}` })).toString('base64url')
    }

    const signedIn = clientFor(server.baseUrl, attacker)
    const visitor = anonymous()
    const cases = [
      [signedIn, forge(await start(signedIn, 'link'))],
      [visitor, forge(await start(visitor, 'login'))],
    ] as const
    for (const [client, state] of cases) {
      const target = await finish(client, state)
      assert.equal(target.pathname, '/account')
      assert.equal(target.searchParams.get('oauthError'), 'GOOGLE_AUTH_SESSION_EXPIRED')
      assert.equal((await secrets(victim.id))?.googleId, undefined)
    }

    const switched = clientFor(server.baseUrl, victim)
    const state = await start(switched, 'link')
    switched.cookies.set('edutrack_access', clientFor(server.baseUrl, attacker).cookies.get('edutrack_access')!)
    assert.equal((await finish(switched, state)).searchParams.get('oauthError'), 'GOOGLE_AUTH_SESSION_EXPIRED')

    const signedOut = clientFor(server.baseUrl, victim)
    const pending = await start(signedOut, 'link')
    signedOut.cookies.delete('edutrack_access')
    assert.equal((await finish(signedOut, pending)).searchParams.get('oauthError'), 'GOOGLE_AUTH_SESSION_EXPIRED')
    assert.equal((await secrets(victim.id))?.googleId, undefined)
    assert.equal((await secrets(attacker.id))?.googleId, undefined)
  })

  test('[US-10.AC3] Google hết hạn hoặc gián đoạn khi liên kết: báo lỗi, liên kết không đổi', async () => {
    const user = await seedUser()
    for (const [failure, code] of [['invalid_grant', 'GOOGLE_AUTH_SESSION_EXPIRED'], ['network', 'GOOGLE_PROVIDER_UNAVAILABLE']] as const) {
      googleTokenFailure = failure
      const target = await google(clientFor(server.baseUrl, user), 'sub-broken', user.email, 'link')
      assert.equal(target.pathname, '/account')
      assert.equal(target.searchParams.get('oauthError'), code)
      assert.equal((await secrets(user.id))?.googleId, undefined)
    }
    googleTokenFailure = null
  })

  test('[US-11.AC1] hủy liên kết: Google không đăng nhập được nữa, mật khẩu vẫn dùng được', async () => {
    const user = await seedUser({ googleId: 'sub-unlink' })
    const done = await clientFor(server.baseUrl, user).delete('/users/me/google-link')
    assert.equal(done.status, 200, done.text)
    assert.equal((await secrets(user.id))?.googleId, undefined)
    const viaGoogle = await google(anonymous(), 'sub-unlink', user.email)
    assert.equal(viaGoogle.searchParams.get('oauthError'), 'GOOGLE_LINK_REQUIRED')
    for (const identifier of [user.email, user.username]) {
      assert.equal((await anonymous().post('/auth/sessions', { identifier, password: VALID_PASSWORD })).status, 200)
    }
  })

  test('[US-11.AC2] chưa có mật khẩu thì không hủy được liên kết', async () => {
    const user = await passwordless({ googleId: 'sub-keep' })
    const refused = await clientFor(server.baseUrl, user).delete('/users/me/google-link')
    assert.equal(refused.status, 400, refused.text)
    assert.equal(refused.body.code, 'PASSWORD_REQUIRED')
    assert.equal((await secrets(user.id))?.googleId, 'sub-keep')
  })

  test('[US-05.AC1] lưu đồng thời mọi trường hồ sơ, đúng biên 50 và 100 ký tự', async () => {
    const user = await seedUser()
    const api = clientFor(server.baseUrl, user)
    const input = {
      fullName: 'A'.repeat(50), phone: '0912345678', dateOfBirth: '2000-01-02', gender: 'female',
      userType: 'student', organization: 'B'.repeat(100), fieldOfStudy: 'Công nghệ phần mềm',
    }
    const saved = await api.patch('/users/me', input)
    assert.equal(saved.status, 200, saved.text)
    const shown = (await api.get('/users/me')).body.data.user
    for (const [key, value] of Object.entries(input)) assert.equal(shown[key], value, key)
  })

  test('[US-05.AC7] nhiều trường sai trả đủ lỗi cùng lúc và không lưu', async () => {
    const user = await seedUser()
    const refused = await clientFor(server.baseUrl, user).patch('/users/me', {
      fullName: 'A'.repeat(51), phone: '123', dateOfBirth: '2999-01-01', organization: 'B'.repeat(101),
    })
    assert.equal(refused.status, 422, refused.text)
    assert.deepEqual(Object.keys(refused.body.fieldErrors).sort(), ['dateOfBirth', 'fullName', 'organization', 'phone'])
    assert.equal((await UserModel.findById(user.id).lean())?.fullName, user.fullName)
  })

  test('[US-06.AC3] tài khoản Google đặt mật khẩu lần đầu không cần mật khẩu hiện tại', async () => {
    const user = await passwordless()
    const done = await clientFor(server.baseUrl, user).put('/users/me/password', { newPassword: 'NewPass@123', confirmPassword: 'NewPass@123' })
    assert.equal(done.status, 200, done.text)
    const hash = String((await secrets(user.id))?.passwordHash)
    assert.equal(bcrypt.getRounds(hash), 12)
    assert.equal(await bcrypt.compare('NewPass@123', hash), true)
    assert.equal((await anonymous().post('/auth/sessions', { identifier: user.email, password: 'NewPass@123' })).status, 200)
  })

  test('[US-09.AC3][US-09.AC4] tài khoản không mật khẩu tắt 2FA bằng OTP; OTP hết hạn giữ nguyên trạng thái', async () => {
    const user = await passwordless({ twoFactorEnabled: true })
    const api = clientFor(server.baseUrl, user)
    const challenge = await api.post('/users/me/two-factor-challenges')
    assert.equal(challenge.status, 200, challenge.text)
    const { otpId } = challenge.body.data
    const code = latestOtpFor(user.email)
    await OtpModel.updateOne({ _id: otpId }, { expiresAt: new Date(Date.now() - 1_000) })
    const expired = await api.delete('/users/me/two-factor-authentication', { otpId, code })
    assert.equal(expired.body.code, 'OTP_EXPIRED')
    assert.equal((await UserModel.findById(user.id).lean())?.twoFactorEnabled, true)

    await clearOtps(user.id)
    const fresh = (await api.post('/users/me/two-factor-challenges')).body.data.otpId
    const done = await api.delete('/users/me/two-factor-authentication', { otpId: fresh, code: latestOtpFor(user.email) })
    assert.equal(done.status, 200, done.text)
    assert.equal((await UserModel.findById(user.id).lean())?.twoFactorEnabled, false)
  })

  test('[US-12.AC1] xóa tài khoản có mật khẩu: mất tài khoản, phiên, OTP và cookie', async () => {
    const user = await seedUser({ twoFactorEnabled: true })
    const client = anonymous()
    const login = await client.post('/auth/sessions', { identifier: user.email, password: VALID_PASSWORD })
    await client.post('/auth/two-factor-verifications', { otpId: login.body.data.otpId, code: latestOtpFor(user.email) })
    assert.ok(await OtpModel.countDocuments({ userId: user.id }))
    assert.ok(await sessionsOf(user.id))
    const done = await client.delete('/users/me', { password: VALID_PASSWORD, confirmText: 'Xóa Tài Khoản' })
    assert.equal(done.status, 200, done.text)
    assert.equal(client.cookies.has('edutrack_access'), false)
    assert.equal(client.cookies.has('edutrack_refresh'), false)
    assert.equal(await UserModel.countDocuments({ _id: user.id }), 0)
    assert.equal(await sessionsOf(user.id), 0)
    assert.equal(await OtpModel.countDocuments({ userId: user.id }), 0)
  })

  test('[US-12.AC2][US-12.AC4] tài khoản không mật khẩu: OTP sai, hết hạn hay cụm từ sai thì giữ lại; đúng thì xóa', async () => {
    const user = await passwordless()
    const api = clientFor(server.baseUrl, user)
    const request = async () => (await api.post('/users/me/deletion-verifications')).body.data.otpId as string
    const otpId = await request()
    const code = latestOtpFor(user.email)
    const wrong = await api.delete('/users/me', { otpId, code: code === '000000' ? '111111' : '000000', confirmText: 'DELETE' })
    assert.equal(wrong.body.code, 'OTP_INCORRECT')
    const phrase = await api.delete('/users/me', { otpId, code, confirmText: 'đồng ý' })
    assert.equal(phrase.status, 422)
    await OtpModel.updateOne({ _id: otpId }, { expiresAt: new Date(Date.now() - 1_000) })
    assert.equal((await api.delete('/users/me', { otpId, code, confirmText: 'DELETE' })).body.code, 'OTP_EXPIRED')
    assert.equal(await UserModel.countDocuments({ _id: user.id }), 1)

    await clearOtps(user.id)
    const fresh = await request()
    const done = await api.delete('/users/me', { otpId: fresh, code: latestOtpFor(user.email), confirmText: 'delete' })
    assert.equal(done.status, 200, done.text)
    assert.equal(await UserModel.countDocuments({ _id: user.id }), 0)
    assert.equal(await OtpModel.countDocuments({ userId: user.id }), 0)
  })
})
