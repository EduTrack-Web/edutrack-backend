import assert from 'node:assert/strict'
import test from 'node:test'

import { AppError } from '@/shared/errors/app-error.js'
import { accountRepository } from '@/modules/account/repositories/account.repository.js'
import { accountService } from '@/modules/account/services/account.service.js'

const makeUserDoc = (overrides: Record<string, unknown> = {}) => ({
  _id: 'user-1',
  fullName: 'Nguyen Van A',
  username: 'nguyen-a-1234',
  email: 'a@example.com',
  avatarUrl: 'https://cdn.example.com/avatar.png',
  phone: '0912345678',
  role: 'user',
  userType: 'student',
  organization: 'HCMUTE',
  fieldOfStudy: 'IT',
  profileCompleted: false,
  status: 'active',
  emailVerified: true,
  twoFactorEnabled: false,
  lastUsernameChangedAt: null,
  passwordHash: 'secret-hash',
  googleId: 'google-sub-123',
  ...overrides,
})

test('setupProfile returns only minimal onboarding fields and omits sensitive security metadata', async (t) => {
  const existing = makeUserDoc()
  const updated = makeUserDoc({
    username: 'alice_2026',
    profileCompleted: true,
    userType: 'teacher',
    organization: 'HCMUTE',
  })

  t.mock.method(accountRepository, 'findById', async () => existing)
  t.mock.method(accountRepository, 'findByUsername', async () => null)
  t.mock.method(accountRepository, 'updateUser', async () => updated)

  const result = await accountService.setupProfile('user-1', {
    username: 'alice_2026',
    userType: 'teacher',
    organization: 'HCMUTE',
  })

  assert.deepEqual(result, {
    id: 'user-1',
    fullName: 'Nguyen Van A',
    username: 'alice_2026',
    userType: 'teacher',
    organization: 'HCMUTE',
    fieldOfStudy: 'IT',
    profileCompleted: true,
  })

  const record = result as unknown as Record<string, unknown>
  for (const sensitiveKey of [
    'hasPassword',
    'isGoogleLinked',
    'twoFactorEnabled',
    'emailVerified',
    'status',
    'role',
    'phone',
    'email',
    'lastUsernameChangedAt',
    'canChangeUsername',
    'daysUntilNextUsernameChange',
  ]) {
    assert.equal(sensitiveKey in record, false, `Response must not expose ${sensitiveKey}`)
  }
})

test('setupProfile enforces 14-day username cooldown once onboarding is already completed', async (t) => {
  const completedUser = makeUserDoc({
    profileCompleted: true,
    lastUsernameChangedAt: new Date(),
  })

  t.mock.method(accountRepository, 'findById', async () => completedUser)

  await assert.rejects(
    () => accountService.setupProfile('user-1', { username: 'another_name' }),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 400 &&
      error.code === 'USERNAME_CHANGE_COOLDOWN',
  )
})

test('setupProfile maps duplicate key race condition on username to 409 conflict', async (t) => {
  const existing = makeUserDoc()

  t.mock.method(accountRepository, 'findById', async () => existing)
  t.mock.method(accountRepository, 'findByUsername', async () => null)
  t.mock.method(accountRepository, 'updateUser', async () => {
    throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
  })

  await assert.rejects(
    () => accountService.setupProfile('user-1', { username: 'race_name' }),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 409 &&
      error.code === 'USERNAME_ALREADY_EXISTS',
  )
})
