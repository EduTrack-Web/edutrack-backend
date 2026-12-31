import assert from 'node:assert/strict'
import test from 'node:test'
import bcrypt from 'bcrypt'
import { Types } from 'mongoose'

process.env.RESEND_API_KEY ??= 're_test_account_key'
process.env.RESEND_FROM_EMAIL ??= 'noreply@test.edutrack.local'

globalThis.fetch = (async () => new Response(JSON.stringify({ id: 'email-ok' }), { status: 200 })) as typeof fetch

const [{ accountRepository }, { accountService }, { authRepository }, { AppError }, { accountDeletionService }] = await Promise.all([
  import('@/modules/account/repositories/account.repository.js'),
  import('@/modules/account/services/account.service.js'),
  import('@/modules/auth/repositories/auth.repository.js'),
  import('@/shared/errors/app-error.js'),
  import('@/modules/account/services/account-deletion.service.js'),
])

type AccountUserDoc = NonNullable<Awaited<ReturnType<typeof accountRepository.findById>>>
type ActiveSession = Awaited<ReturnType<typeof accountRepository.findActiveSessions>>[number]
type AuthOtpDoc = NonNullable<Awaited<ReturnType<typeof authRepository.findOtpById>>>

const makeUser = (overrides: Record<string, unknown> = {}): AccountUserDoc =>
  ({
    _id: new Types.ObjectId(),
    fullName: 'Trần Thị Bình',
    username: 'binh_2026',
    email: 'binh@example.com',
    passwordHash: undefined,
    avatarUrl: undefined,
    phone: undefined,
    userType: 'student',
    gender: undefined,
    dateOfBirth: undefined,
    organization: 'HCMUTE',
    fieldOfStudy: 'CNTT',
    profileCompleted: true,
    role: 'user',
    status: 'active',
    emailVerified: true,
    twoFactorEnabled: false,
    lastUsernameChangedAt: undefined,
    googleId: undefined,
    save: async () => undefined,
    ...overrides,
  }) as unknown as AccountUserDoc

test('getProfile returns security summary flags and updateProfile updates fields, unsets blanks, and enforces cooldown', async (t) => {
  const userId = new Types.ObjectId().toString()
  t.mock.method(accountRepository, 'findUserWithSecrets', async () => null)
  await assert.rejects(
    accountService.getProfile(userId),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'USER_NOT_FOUND',
  )

  t.mock.method(accountRepository, 'findUserWithSecrets', async () =>
    makeUser({
      _id: userId,
      passwordHash: 'hashed',
      googleId: 'g-1',
      lastUsernameChangedAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000),
    }),
  )
  const profile = await accountService.getProfile(userId)
  assert.equal(profile.hasPassword, true)
  assert.equal(profile.isGoogleLinked, true)
  assert.equal(profile.canChangeUsername, true)
  assert.equal(profile.daysUntilNextUsernameChange, 0)

  let capturedUnsets: Record<string, 1> | undefined
  t.mock.method(accountRepository, 'findById', async () => makeUser({ _id: userId, username: 'binh_2026' }))
  t.mock.method(accountRepository, 'updateUser', async (_id: string, updates: Record<string, unknown>, unsets?: Record<string, 1>) => {
    capturedUnsets = unsets
    return makeUser({ _id: userId, fullName: String(updates.fullName ?? 'Trần Thị Bình') })
  })
  const updated = await accountService.updateProfile(userId, { fullName: 'Bình Mới', gender: '', dateOfBirth: '' })
  assert.equal(updated.fullName, 'Bình Mới')
  assert.deepEqual(capturedUnsets, { gender: 1, dateOfBirth: 1 })

  t.mock.method(accountRepository, 'findById', async () =>
    makeUser({ _id: userId, username: 'binh_2026', lastUsernameChangedAt: new Date() }),
  )
  await assert.rejects(
    accountService.updateProfile(userId, { username: 'binh_new' }),
    (err: unknown) => err instanceof AppError && err.code === 'USERNAME_CHANGE_COOLDOWN',
  )
})

test('checkUsernameAvailability validates format and checks conflicts across users', async (t) => {
  const userId = new Types.ObjectId().toString()
  const bad = await accountService.checkUsernameAvailability(userId, 'có dấu')
  assert.equal(bad.available, false)

  t.mock.method(accountRepository, 'findByUsername', async () => makeUser({ _id: new Types.ObjectId() }))
  const taken = await accountService.checkUsernameAvailability(userId, 'someone_else')
  assert.equal(taken.available, false)

  t.mock.method(accountRepository, 'findByUsername', async () => makeUser({ _id: userId }))
  const own = await accountService.checkUsernameAvailability(userId, 'Binh_2026')
  assert.equal(own.available, true)
})

test('changePassword verifies current password, rejects reuse, allows initial set for Google-only, and logs out other devices', async (t) => {
  const userId = new Types.ObjectId().toString()
  const currentHash = await bcrypt.hash('OldPass@1', 10)

  t.mock.method(accountRepository, 'findUserWithPassword', async () => makeUser({ _id: userId, passwordHash: currentHash }))
  await assert.rejects(
    accountService.changePassword(userId, { newPassword: 'NewPass@2', confirmPassword: 'NewPass@2' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 422 && Boolean(err.fieldErrors?.currentPassword),
  )

  await assert.rejects(
    accountService.changePassword(userId, { currentPassword: 'Wrong@1', newPassword: 'NewPass@2', confirmPassword: 'NewPass@2' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 422 && Boolean(err.fieldErrors?.currentPassword),
  )

  await assert.rejects(
    accountService.changePassword(userId, { currentPassword: 'OldPass@1', newPassword: 'OldPass@1', confirmPassword: 'OldPass@1' }),
    (err: unknown) => err instanceof AppError && err.code === 'PASSWORD_REUSED',
  )

  let revokedWithHash: string | undefined
  const googleOnlyUser = makeUser({ _id: userId, passwordHash: undefined })
  t.mock.method(accountRepository, 'findUserWithPassword', async () => googleOnlyUser)
  t.mock.method(accountRepository, 'revokeOtherSessions', async (_uid: string, hash?: string) => {
    revokedWithHash = hash
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }
  })

  await accountService.changePassword(userId, { newPassword: 'NewPass@2', confirmPassword: 'NewPass@2', logoutOtherDevices: true }, 'current-refresh-token')
  assert.ok(revokedWithHash)
  assert.equal(await bcrypt.compare('NewPass@2', String(googleOnlyUser.passwordHash)), true)
})

test('session management sorts current session first and prevents revoking the active session', async (t) => {
  const userId = new Types.ObjectId().toString()
  const otherId = new Types.ObjectId().toString()
  const currentId = new Types.ObjectId().toString()
  const { hashToken } = await import('@/modules/auth/services/token.service.js')
  const currentHash = hashToken('active-refresh')

  t.mock.method(accountRepository, 'findActiveSessions', async () => [
    { _id: otherId, tokenHash: 'other-hash', userAgent: 'Phone', ipAddress: '1.1.1.1', lastUsedAt: new Date(), createdAt: new Date() } as unknown as ActiveSession,
    { _id: currentId, tokenHash: currentHash, userAgent: 'Desktop', ipAddress: '2.2.2.2', lastUsedAt: new Date(), createdAt: new Date() } as unknown as ActiveSession,
  ])
  const sessions = await accountService.getActiveSessions(userId, 'active-refresh')
  assert.equal(sessions[0]?.id, currentId)
  assert.equal(sessions[0]?.isCurrent, true)
  assert.equal(sessions[1]?.isCurrent, false)

  await assert.rejects(
    accountService.revokeSessionById(userId, 'not-an-object-id', 'active-refresh'),
    (err: unknown) => err instanceof AppError && err.code === 'SESSION_NOT_FOUND',
  )

  t.mock.method(accountRepository, 'findActiveSessionById', async () => ({ _id: currentId, tokenHash: currentHash } as unknown as ActiveSession))
  await assert.rejects(
    accountService.revokeSessionById(userId, currentId, 'active-refresh'),
    (err: unknown) => err instanceof AppError && err.code === 'CANNOT_REVOKE_CURRENT_SESSION',
  )

  let revokedSessionId = ''
  t.mock.method(accountRepository, 'findActiveSessionById', async () => ({ _id: otherId, tokenHash: 'other-hash' } as unknown as ActiveSession))
  t.mock.method(accountRepository, 'revokeSessionById', async (_uid: string, sid: string) => {
    revokedSessionId = sid
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }
  })
  await accountService.revokeSessionById(userId, otherId, 'active-refresh')
  assert.equal(revokedSessionId, otherId)
})

test('2FA send/enable/disable and Google unlink & account deletion enforce security preconditions', async (t) => {
  const userId = new Types.ObjectId().toString()
  const otpHash = await bcrypt.hash('112233', 10)
  const passwordHash = await bcrypt.hash('Pass@123', 10)

  t.mock.method(authRepository, 'latestOtp', async () => null)
  t.mock.method(authRepository, 'countRecentOtps', async () => 0)
  t.mock.method(authRepository, 'invalidateOtps', async () => ({ acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null }))
  t.mock.method(authRepository, 'createOtp', async () => ({ _id: new Types.ObjectId() } as unknown as AuthOtpDoc))

  const twoFaUser = makeUser({ _id: userId, twoFactorEnabled: false })
  t.mock.method(accountRepository, 'findById', async () => twoFaUser)
  const sent = await accountService.send2faOtp(userId)
  assert.ok(sent.otpId)

  t.mock.method(authRepository, 'findOtpById', async () => ({
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(userId),
    purpose: 'toggle-2fa',
    codeHash: otpHash,
    expiresAt: new Date(Date.now() + 60_000),
    attempts: 0,
    save: async () => undefined,
  } as unknown as AuthOtpDoc))
  t.mock.method(authRepository, 'reserveOtpAttempt', async () => ({}) as unknown as AuthOtpDoc)
  t.mock.method(authRepository, 'consumeOtp', async () => ({}) as unknown as AuthOtpDoc)
  await accountService.enable2fa(userId, 'otp-id', '112233')
  assert.equal(twoFaUser.twoFactorEnabled, true)

  const secretUser = makeUser({ _id: userId, twoFactorEnabled: true, passwordHash, googleId: 'g-1' })
  t.mock.method(accountRepository, 'findUserWithSecrets', async () => secretUser)
  await assert.rejects(
    accountService.disable2fa(userId, { password: 'WrongPassword' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 422 && Boolean(err.fieldErrors?.password),
  )
  await accountService.disable2fa(userId, { password: 'Pass@123' })
  assert.equal(secretUser.twoFactorEnabled, false)

  t.mock.method(accountRepository, 'findUserWithSecrets', async () => makeUser({ _id: userId, googleId: 'g-1', passwordHash: undefined }))
  await assert.rejects(
    accountService.unlinkGoogle(userId),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'PASSWORD_REQUIRED',
  )

  t.mock.method(accountRepository, 'findUserWithSecrets', async () => makeUser({ _id: userId, role: 'admin', passwordHash }))
  await assert.rejects(
    accountService.deleteAccount(userId, { password: 'Pass@123' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'ADMIN_CANNOT_BE_DELETED',
  )

  let deletedUserId = ''
  t.mock.method(accountRepository, 'findUserWithSecrets', async () => makeUser({ _id: userId, role: 'user', passwordHash }))
  t.mock.method(accountDeletionService, 'purge', async () => {})
  t.mock.method(accountRepository, 'deleteUserAndData', async (uid: string) => {
    deletedUserId = uid
  })
  await assert.rejects(
    accountService.deleteAccount(userId, { password: 'Pass@123', confirmText: 'xin xoa' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 422 && Boolean(err.fieldErrors?.confirmText),
  )
  assert.equal(deletedUserId, '')
  await accountService.deleteAccount(userId, { password: 'Pass@123', confirmText: ' Xóa Tài Khoản ' })
  assert.equal(deletedUserId, userId)
})
