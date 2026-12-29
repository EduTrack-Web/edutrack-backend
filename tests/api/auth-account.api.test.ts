import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import bcrypt from 'bcrypt'

import { OtpModel } from '@/modules/auth/models/otp.model.js'
import { SessionModel } from '@/modules/auth/models/session.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { hashToken } from '@/modules/auth/services/token.service.js'
import {
  ApiClient, clientFor, connectTestDatabase, dropTestDatabase, latestOtpFor, seedUser, startTestServer, VALID_PASSWORD,
} from '../support/test-context.js'

describe('API xác thực và tài khoản (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let baseUrl = ''
  let stop: () => Promise<void> = async () => {}

  before(async () => {
    await connectTestDatabase()
    ;({ baseUrl, stop } = await startTestServer())
  })
  after(async () => {
    await stop()
    await dropTestDatabase()
  })

  test('[US-01.AC1][US-01.AC2][NFR-01] đăng ký tạo tài khoản chờ xác minh, băm mật khẩu/OTP rồi kích hoạt bằng OTP', async () => {
    const client = new ApiClient(baseUrl)
    const email = 'dang.ky@edutrack.test'
    const created = await client.post('/auth/registrations', {
      fullName: 'Nguyễn Văn Đạt', email: ' Dang.Ky@EduTrack.test ', password: VALID_PASSWORD, confirmPassword: VALID_PASSWORD,
    })
    assert.equal(created.status, 201, created.text)
    const stored = await UserModel.findOne({ email }).select('+passwordHash').lean()
    assert.equal(stored?.status, 'pending')
    assert.match(String(stored?.username), /^nguyen-van-dat-\d{4}$/)
    assert.equal(bcrypt.getRounds(String(stored?.passwordHash)), 12)
    assert.doesNotMatch(created.text, /passwordHash|codeHash|ValidPass/)

    const code = latestOtpFor(email)
    const otp = await OtpModel.findById(created.body.data.otpId).select('+codeHash').lean()
    assert.equal(bcrypt.getRounds(String(otp?.codeHash)), 10)
    assert.equal(created.text.includes(code), false)
    const lifetime = Number(otp?.expiresAt) - Number(otp?.createdAt)
    assert.ok(Math.abs(lifetime - 10 * 60_000) < 5_000, `OTP sống ${lifetime} ms`)

    const verified = await client.post('/auth/registration-verifications', { otpId: created.body.data.otpId, code })
    assert.equal(verified.status, 200, verified.text)
    assert.equal((await UserModel.findOne({ email }).lean())?.status, 'active')
  })

  test('[US-01.AC3] đăng ký sai trả đồng thời lỗi từng trường và email trùng trả 409, không tạo tài khoản', async () => {
    const client = new ApiClient(baseUrl)
    const existing = await seedUser()
    const total = await UserModel.countDocuments()
    const invalid = await client.post('/auth/registrations', { fullName: 'A', email: 'sai', password: 'yeu', confirmPassword: 'khac' })
    assert.equal(invalid.status, 422)
    assert.deepEqual(Object.keys(invalid.body.fieldErrors).sort(), ['confirmPassword', 'email', 'fullName', 'password'])
    const duplicated = await client.post('/auth/registrations', {
      fullName: 'Trùng Email', email: existing.email.toUpperCase(), password: VALID_PASSWORD, confirmPassword: VALID_PASSWORD,
    })
    assert.equal(duplicated.status, 409)
    assert.ok(duplicated.body.fieldErrors.email)
    assert.equal(await UserModel.countDocuments(), total)
  })

  test('[US-02.AC1][US-03.AC1][US-03.AC2][NFR-01][NFR-03] đăng nhập cấp cookie 15 phút/7 ngày, đăng xuất thu hồi phiên', async () => {
    const user = await seedUser()
    const client = new ApiClient(baseUrl)
    const login = await client.post('/auth/sessions', { identifier: user.username, password: VALID_PASSWORD })
    assert.equal(login.status, 200, login.text)
    const access = login.setCookies.find((item) => item.startsWith('edutrack_access=')) ?? ''
    const refresh = login.setCookies.find((item) => item.startsWith('edutrack_refresh=')) ?? ''
    assert.match(access, /Max-Age=900;.*HttpOnly/)
    assert.match(refresh, /Max-Age=604800;.*HttpOnly/)
    const refreshToken = client.cookies.get('edutrack_refresh') ?? ''
    assert.equal(login.text.includes(refreshToken), false)
    const session = await SessionModel.findOne({ userId: user.id }).select('+tokenHash').lean()
    assert.equal(session?.tokenHash, hashToken(refreshToken))
    assert.match(String(session?.tokenHash), /^[0-9a-f]{64}$/)
    assert.equal((await client.get('/auth/sessions/current')).status, 200)

    const logout = await client.delete('/auth/sessions/current')
    assert.equal(logout.status, 200, logout.text)
    assert.equal(client.cookies.has('edutrack_access'), false)
    assert.ok((await SessionModel.findOne({ userId: user.id }).lean())?.revokedAt)
    client.cookies.set('edutrack_refresh', refreshToken)
    const replay = await client.patch('/auth/sessions/current')
    assert.equal(replay.status, 401)
    assert.equal(replay.body.code, 'INVALID_REFRESH_TOKEN')
  })

  test('[NFR-03] phiên nghỉ quá lâu bị thu hồi khi xin làm mới, phiên còn dùng vẫn được xoay vòng', async () => {
    const user = await seedUser()
    const client = new ApiClient(baseUrl)
    await client.post('/auth/sessions', { identifier: user.username, password: VALID_PASSWORD })
    const setLastUsed = (minutes: number) =>
      SessionModel.updateMany({ userId: user.id, revokedAt: { $exists: false } }, { lastUsedAt: new Date(Date.now() - minutes * 60_000) })
    await setLastUsed(44)
    assert.equal((await client.patch('/auth/sessions/current')).status, 200)
    await setLastUsed(51)
    const idle = await client.patch('/auth/sessions/current')
    assert.equal(idle.status, 401)
    assert.equal(idle.body.code, 'SESSION_IDLE_TIMEOUT')
    assert.equal(await SessionModel.countDocuments({ userId: user.id, revokedAt: { $exists: false } }), 0)
  })

  test('[US-02.AC9][US-02.AC10][NFR-04] sai thông tin không lộ tài khoản và khóa 15 phút sau 5 lần sai', async () => {
    const user = await seedUser()
    const client = new ApiClient(baseUrl)
    const unknown = await client.post('/auth/sessions', { identifier: 'khong-ton-tai', password: 'Wrong@123' })
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const wrong = await client.post('/auth/sessions', { identifier: user.email, password: 'Wrong@123' })
      assert.equal(wrong.status, 401)
      assert.deepEqual(wrong.body, unknown.body)
    }
    const locked = await client.post('/auth/sessions', { identifier: user.email, password: VALID_PASSWORD })
    assert.equal(locked.status, 429)
    assert.equal(locked.body.code, 'LOGIN_TEMPORARILY_LOCKED')
    const stored = await UserModel.findById(user.id).select('+lockUntil').lean()
    const remaining = Number(stored?.lockUntil) - Date.now()
    assert.ok(remaining > 14.5 * 60_000 && remaining <= 15 * 60_000, `Còn khóa ${remaining} ms`)
    assert.equal(await SessionModel.countDocuments({ userId: user.id }), 0)
  })

  test('[US-04.AC1][US-04.AC2][US-04.AC3] quên mật khẩu: OTP sai giữ mật khẩu cũ, OTP đúng đổi và thu hồi mọi phiên', async () => {
    const user = await seedUser()
    await SessionModel.create([1, 2].map((item) => ({
      userId: user.id, tokenHash: `reset-${item}`, expiresAt: new Date(Date.now() + 60_000), lastUsedAt: new Date(),
    })))
    const client = new ApiClient(baseUrl)
    const requested = await client.post('/auth/password-reset-requests', { email: user.email })
    assert.equal(requested.status, 200, requested.text)
    const code = latestOtpFor(user.email)
    const payload = { otpId: requested.body.data.otpId, newPassword: 'Another@22', confirmPassword: 'Another@22' }
    const wrong = await client.post('/auth/password-resets', { ...payload, code: code === '000000' ? '111111' : '000000' })
    assert.equal(wrong.status, 400)
    assert.equal(wrong.body.code, 'OTP_INCORRECT')
    const passwordHash = async () => String((await UserModel.findById(user.id).select('+passwordHash').lean())?.passwordHash)
    assert.equal(await bcrypt.compare(VALID_PASSWORD, await passwordHash()), true)
    const done = await client.post('/auth/password-resets', { ...payload, code })
    assert.equal(done.status, 200, done.text)
    assert.equal(await bcrypt.compare('Another@22', await passwordHash()), true)
    assert.equal(await SessionModel.countDocuments({ userId: user.id, revokedAt: null }), 0)
  })

  test('[US-06.AC1][US-06.AC2][US-06.AC4][US-06.AC5] đổi mật khẩu giữ hoặc thu hồi phiên khác đúng lựa chọn', async () => {
    const user = await seedUser()
    const client = clientFor(baseUrl, user)
    client.cookies.set('edutrack_refresh', 'phien-hien-tai')
    await SessionModel.create(['phien-hien-tai', 'phien-khac'].map((token) => ({
      userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000), lastUsedAt: new Date(),
    })))
    const active = () => SessionModel.countDocuments({ userId: user.id, revokedAt: null })
    const change = (currentPassword: string, newPassword: string, extra = {}) =>
      client.put('/users/me/password', { currentPassword, newPassword, confirmPassword: newPassword, ...extra })

    const wrong = await change('Sai@12345', 'Another@22')
    assert.equal(wrong.status, 422)
    assert.ok(wrong.body.fieldErrors.currentPassword)
    const invalid = await change(VALID_PASSWORD, 'yeu', { confirmPassword: 'lech' })
    assert.equal(invalid.status, 422)
    assert.ok(invalid.body.fieldErrors.newPassword && invalid.body.fieldErrors.confirmPassword)
    assert.equal((await change(VALID_PASSWORD, 'Another@22', { logoutOtherDevices: false })).status, 200)
    assert.equal(await active(), 2)
    assert.equal((await change('Another@22', 'Another@33', { logoutOtherDevices: true })).status, 200)
    assert.equal(await active(), 1)
    assert.ok(await SessionModel.exists({ tokenHash: hashToken('phien-hien-tai'), revokedAt: null }))
  })

  test('[US-08.AC1][US-08.AC2][US-08.AC4] phiên hiện tại xếp đầu, không tự thu hồi, thu hồi được phiên khác', async () => {
    const user = await seedUser()
    const client = clientFor(baseUrl, user)
    client.cookies.set('edutrack_refresh', 'phien-1')
    await SessionModel.create([1, 2, 3].map((item) => ({
      userId: user.id, tokenHash: hashToken(`phien-${item}`), expiresAt: new Date(Date.now() + 60_000),
      lastUsedAt: new Date(Date.now() + item * 1_000),
    })))
    const list = (await client.get('/users/me/sessions')).body.data.sessions as Array<{ id: string; isCurrent: boolean }>
    assert.deepEqual(list.map((item) => item.isCurrent), [true, false, false])
    const own = await client.delete(`/users/me/sessions/${list[0]?.id}`)
    assert.equal(own.status, 400)
    assert.equal(own.body.code, 'CANNOT_REVOKE_CURRENT_SESSION')
    assert.equal((await client.delete(`/users/me/sessions/${list[1]?.id}`)).status, 200)
    assert.equal(await SessionModel.countDocuments({ userId: user.id, revokedAt: null }), 2)
    assert.equal((await client.delete('/users/me/sessions')).status, 200)
    assert.equal(await SessionModel.countDocuments({ userId: user.id, revokedAt: null }), 1)
  })

  test('[US-09.AC1][US-09.AC2][US-09.AC4][US-02.AC3] bật/tắt 2FA và đăng nhập 2FA chưa cấp phiên', async () => {
    const user = await seedUser()
    const client = clientFor(baseUrl, user)
    const enabled = async () => (await UserModel.findById(user.id).lean())?.twoFactorEnabled
    const sent = await client.post('/users/me/two-factor-challenges')
    assert.equal(sent.status, 200, sent.text)
    const { otpId } = sent.body.data
    const code = latestOtpFor(user.email)
    const wrong = await client.put('/users/me/two-factor-authentication', { otpId, code: code === '000000' ? '111111' : '000000' })
    assert.equal(wrong.status, 400)
    assert.equal(await enabled(), false)
    assert.equal((await client.put('/users/me/two-factor-authentication', { otpId, code })).status, 200)
    assert.equal(await enabled(), true)

    const login = await new ApiClient(baseUrl).post('/auth/sessions', { identifier: user.email, password: VALID_PASSWORD })
    assert.equal(login.status, 202)
    assert.equal(login.body.data.requiresTwoFactor, true)
    assert.equal(login.setCookies.some((item) => item.startsWith('edutrack_access=')), false)
    assert.equal(await SessionModel.countDocuments({ userId: user.id }), 0)

    assert.equal((await client.delete('/users/me/two-factor-authentication', { password: 'Sai@12345' })).status, 422)
    assert.equal(await enabled(), true)
    assert.equal((await client.delete('/users/me/two-factor-authentication', { password: VALID_PASSWORD })).status, 200)
    assert.equal(await enabled(), false)
  })

  test('[US-12.AC1][US-12.AC3][US-12.AC4] xóa tài khoản: sai mật khẩu và admin bị từ chối, đúng thì xóa kèm phiên', async () => {
    const admin = await seedUser({ role: 'admin' })
    const denied = await clientFor(baseUrl, admin).delete('/users/me', { password: VALID_PASSWORD })
    assert.equal(denied.status, 403)
    assert.ok(await UserModel.exists({ _id: admin.id }))
    const user = await seedUser()
    await SessionModel.create({ userId: user.id, tokenHash: 'xoa-1', expiresAt: new Date(Date.now() + 60_000), lastUsedAt: new Date() })
    const client = clientFor(baseUrl, user)
    assert.equal((await client.delete('/users/me', { password: 'Sai@12345', confirmText: 'DELETE' })).status, 422)
    assert.ok(await UserModel.exists({ _id: user.id }))
    assert.equal((await client.delete('/users/me', { password: VALID_PASSWORD, confirmText: 'DELETE' })).status, 200)
    assert.equal(await UserModel.exists({ _id: user.id }), null)
    assert.equal(await SessionModel.countDocuments({ userId: user.id }), 0)
  })

  test('[US-12.AC4] máy chủ từ chối xóa khi cụm từ xác nhận không khớp', async () => {
    const user = await seedUser()
    for (const confirmText of ['cum tu sai', '', undefined]) {
      const result = await clientFor(baseUrl, user).delete('/users/me', { password: VALID_PASSWORD, confirmText })
      assert.equal(result.status, 422)
      assert.ok(result.body.fieldErrors.confirmText)
    }
    assert.ok(await UserModel.exists({ _id: user.id }))
    assert.equal((await clientFor(baseUrl, user).delete('/users/me', { password: VALID_PASSWORD, confirmText: user.username.toUpperCase() })).status, 200)
  })
})
