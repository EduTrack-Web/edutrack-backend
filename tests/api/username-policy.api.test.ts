import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { clientFor, connectTestDatabase, dropTestDatabase, seedUser, startTestServer } from '../support/test-context.js'

/** Biên 2/3/30/31 và các phân vùng tương đương theo US-05.AC6, US-07.AC3, BR-03. */
const VALID_NAMES = ['abc', 'a'.repeat(30), 'an-nguyen', 'an_nguyen', '123', '---', 'AnNguyen09']
const INVALID_NAMES = [
  'ab', 'a'.repeat(31), '   ', ' abc', 'abc ', 'an nguyen', 'an\tnguyen', 'nguyễn', 'ĐẠT-01', 'Ánh01', 'nguye\u0302n',
  'an.nguyen', 'an@nguyen', 'an+01', 'an/01', 'an😀01', 'имя01',
]

describe('Quy tắc tên đăng nhập trên ba endpoint thật', { skip: skipWithoutMongo }, () => {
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

  test('[US-05.AC6] PATCH /users/me chấp nhận/từ chối đúng biên và phân vùng, tên sai không ghi vào CSDL', async () => {
    for (const username of VALID_NAMES) {
      const user = await seedUser()
      const result = await clientFor(baseUrl, user).patch('/users/me', { username })
      assert.equal(result.status, 200, `${JSON.stringify(username)}: ${result.text}`)
      assert.equal((await UserModel.findById(user.id).lean())?.username, username.toLowerCase())
      await UserModel.deleteOne({ _id: user.id })
    }
    const user = await seedUser()
    for (const username of ['', ...INVALID_NAMES]) {
      const result = await clientFor(baseUrl, user).patch('/users/me', { username })
      assert.equal(result.status, 422, `${JSON.stringify(username)}: ${result.text}`)
      assert.ok(result.body.fieldErrors.username, JSON.stringify(username))
    }
    assert.equal((await UserModel.findById(user.id).lean())?.username, user.username)
  })

  test('[US-07.AC3] PATCH /users/me/profile-completion dùng cùng quy tắc và giữ trạng thái chưa hoàn tất khi sai', async () => {
    for (const username of VALID_NAMES) {
      const user = await seedUser({ profileCompleted: false })
      const result = await clientFor(baseUrl, user).patch('/users/me/profile-completion', { username })
      assert.equal(result.status, 200, `${JSON.stringify(username)}: ${result.text}`)
      await UserModel.deleteOne({ _id: user.id })
    }
    const user = await seedUser({ profileCompleted: false })
    for (const username of INVALID_NAMES) {
      const result = await clientFor(baseUrl, user).patch('/users/me/profile-completion', { username })
      assert.equal(result.status, 422, `${JSON.stringify(username)}: ${result.text}`)
      assert.ok(result.body.fieldErrors.username)
    }
    assert.equal((await UserModel.findById(user.id).lean())?.profileCompleted, false)
  })

  test('[US-07.AC3][US-05.AC5] GET /users/username-availability nhất quán về định dạng và phát hiện tên trùng không phân biệt hoa thường', async () => {
    const taken = await seedUser({ username: 'da-co-nguoi' })
    const user = await seedUser()
    const client = clientFor(baseUrl, user)
    const check = async (name: string) => (await client.get(`/users/username-availability?username=${encodeURIComponent(name)}`)).body.data
    for (const username of VALID_NAMES) assert.equal((await check(username)).available, true, username)
    for (const username of INVALID_NAMES.filter((name) => name.trim())) assert.equal((await check(username)).available, false, username)
    assert.equal((await check(taken.username.toUpperCase())).available, false)
    const blank = await client.get('/users/username-availability?username=%20')
    assert.equal(blank.status, 400)
    assert.equal(blank.body.code, 'INVALID_USERNAME')
    const conflict = await client.patch('/users/me', { username: 'DA-CO-NGUOI' })
    assert.equal(conflict.status, 409)
    assert.ok(conflict.body.fieldErrors.username)
  })

  test('[US-05.AC4] đổi tên lần hai trong 14 ngày bị từ chối kèm số ngày chờ, đủ 14 ngày thì được', async () => {
    const user = await seedUser()
    const client = clientFor(baseUrl, user)
    assert.equal((await client.patch('/users/me', { username: 'ten-moi-1' })).status, 200)
    const early = await client.patch('/users/me', { username: 'ten-moi-2' })
    assert.equal(early.status, 400)
    assert.equal(early.body.code, 'USERNAME_CHANGE_COOLDOWN')
    assert.match(early.body.fieldErrors.username, /14 ngày/)
    await UserModel.updateOne({ _id: user.id }, { lastUsernameChangedAt: new Date(Date.now() - 14 * 86_400_000) })
    assert.equal((await client.patch('/users/me', { username: 'ten-moi-2' })).status, 200)
  })

  test('[BR-02][BR-03][US-05.AC1] giữ nguyên tên tự sinh 31–35 ký tự vẫn lưu được hồ sơ', async () => {
    const username = `${'a'.repeat(30)}-1234`
    const user = await seedUser({ username })
    const result = await clientFor(baseUrl, user).patch('/users/me', { fullName: 'Tên Mới', username })
    assert.equal(result.status, 200, result.text)
    const onboarding = await seedUser({ username: `${'b'.repeat(30)}-5678`, profileCompleted: false })
    const setup = await clientFor(baseUrl, onboarding).patch('/users/me/profile-completion', { username: onboarding.username, userType: 'student' })
    assert.equal(setup.status, 200, setup.text)
    assert.equal((await UserModel.findById(onboarding.id).lean())?.profileCompleted, true)
  })

  test('[BR-03][US-05.AC6] ngoại lệ tên tự sinh không cho người dùng tự đặt tên mới dài 31–35 ký tự', async () => {
    const user = await seedUser()
    for (const username of [`${'c'.repeat(30)}-1234`, `${'d'.repeat(27)}-1234`]) {
      const result = await clientFor(baseUrl, user).patch('/users/me', { username })
      assert.equal(result.status, 422, `${username}: ${result.text}`)
      assert.ok(result.body.fieldErrors.username)
    }
    assert.equal((await UserModel.findById(user.id).lean())?.username, user.username)
  })

  test('[US-05.AC7] từ chối số điện thoại chứa ký tự |', async () => {
    const user = await seedUser()
    const result = await clientFor(baseUrl, user).patch('/users/me', { phone: '0|12345678' })
    assert.equal(result.status, 422, result.text)
  })
})
