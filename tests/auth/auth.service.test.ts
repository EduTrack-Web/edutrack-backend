import assert from 'node:assert/strict'
import test from 'node:test'
import bcrypt from 'bcrypt'
import { Types } from 'mongoose'

// Configure test env and stub fetch before importing email-dependent auth service.
process.env.RESEND_API_KEY ??= 're_test_auth_key'
process.env.RESEND_FROM_EMAIL ??= 'noreply@test.edutrack.local'
process.env.JWT_ACCESS_SECRET ??= 'test-jwt-access-secret-32-bytes-ok'

const sentEmailBodies: string[] = []
globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
  if (typeof init?.body === 'string') {
    sentEmailBodies.push(init.body)
  }
  return new Response(JSON.stringify({ id: 'email-ok' }), { status: 200 })
}) as typeof fetch

const [{ env }, { authRepository }, { authService }, { avatarStorageService }, { AppError }] = await Promise.all([
  import('@/config/env.js'),
  import('@/modules/auth/repositories/auth.repository.js'),
  import('@/modules/auth/services/auth.service.js'),
  import('@/shared/services/avatar-storage.service.js'),
  import('@/shared/errors/app-error.js'),
])

const mutableEnv = env as { jwtAccessSecret?: string }
mutableEnv.jwtAccessSecret ??= 'test-jwt-access-secret-32-bytes-ok'

type UserDoc = NonNullable<Awaited<ReturnType<typeof authRepository.findUserById>>>
type OtpDoc = NonNullable<Awaited<ReturnType<typeof authRepository.findOtpById>>>
type SessionDoc = NonNullable<Awaited<ReturnType<typeof authRepository.findSessionByHash>>>

const makeFakeUser = (overrides: Record<string, unknown> = {}): UserDoc =>
  ({
    _id: new Types.ObjectId(),
    fullName: 'Nguyễn Văn An',
    username: 'an-1234',
    email: 'an@example.com',
    passwordHash: undefined,
    avatarUrl: undefined,
    phone: undefined,
    userType: 'student',
    gender: undefined,
    dateOfBirth: undefined,
    organization: undefined,
    fieldOfStudy: undefined,
    profileCompleted: false,
    role: 'user',
    status: 'active',
    emailVerified: true,
    twoFactorEnabled: false,
    failedLoginAttempts: 0,
    lockUntil: undefined,
    googleId: undefined,
    lastLoginAt: undefined,
    save: async () => undefined,
    set(key: string, value: unknown) {
      ;(this as unknown as Record<string, unknown>)[key] = value
    },
    ...overrides,
  }) as unknown as UserDoc

const makeOtpRecord = (userId: string, purpose: string, codeHash: string, overrides: Record<string, unknown> = {}): OtpDoc =>
  ({
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(userId),
    purpose,
    codeHash,
    expiresAt: new Date(Date.now() + 5 * 60_000),
    usedAt: undefined,
    attempts: 0,
    createdAt: new Date(),
    save: async () => undefined,
    ...overrides,
  }) as unknown as OtpDoc

test('register creates pending user, hashes password, and sends verification OTP; rejects duplicates and bad inputs', async (t) => {
  await assert.rejects(
    authService.register({
      fullName: 'A',
      email: 'bad-email',
      password: 'weak',
      confirmPassword: 'other',
    }),
    (err: unknown) =>
      err instanceof AppError
      && err.statusCode === 422
      && Boolean(err.fieldErrors?.fullName)
      && Boolean(err.fieldErrors?.email)
      && Boolean(err.fieldErrors?.password)
      && Boolean(err.fieldErrors?.confirmPassword),
  )

  t.mock.method(authRepository, 'findUserByEmail', async () => makeFakeUser())
  await assert.rejects(
    authService.register({
      fullName: 'Nguyễn Văn An',
      email: 'AN@example.com',
      password: 'ValidPass@1',
      confirmPassword: 'ValidPass@1',
    }),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'EMAIL_EXISTS',
  )

  let createdEmail = ''
  const newUserId = new Types.ObjectId()
  const otpId = new Types.ObjectId()
  t.mock.method(authRepository, 'findUserByEmail', async () => null)
  t.mock.method(authRepository, 'usernameExists', async () => null)
  t.mock.method(authRepository, 'createUser', async (data: Record<string, unknown>) => {
    createdEmail = String(data.email)
    return makeFakeUser({ _id: newUserId, email: createdEmail, status: 'pending', emailVerified: false })
  })
  t.mock.method(authRepository, 'latestOtp', async () => null)
  t.mock.method(authRepository, 'countRecentOtps', async () => 0)
  t.mock.method(authRepository, 'invalidateOtps', async () => ({ acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null }))
  t.mock.method(authRepository, 'createOtp', async () => makeOtpRecord(newUserId.toString(), 'registration', 'hash', { _id: otpId }))

  const res = await authService.register({
    fullName: '  Đỗ Văn Bình  ',
    email: 'BINH@example.com ',
    password: 'ValidPass@1',
    confirmPassword: 'ValidPass@1',
  })

  assert.equal(createdEmail, 'binh@example.com')
  assert.equal(res.user.status, 'pending')
  assert.equal(res.otpId, otpId.toString())
  assert.equal(sentEmailBodies.length >= 1, true)
})

test('verifyRegistration activates pending user on valid OTP and rejects invalid, expired, or locked OTPs', async (t) => {
  const userId = new Types.ObjectId().toString()
  const validHash = await bcrypt.hash('123456', 10)

  t.mock.method(authRepository, 'findOtpById', async () => makeOtpRecord(userId, 'registration', validHash, { expiresAt: new Date(Date.now() - 1000) }))
  await assert.rejects(
    authService.verifyRegistration('otp-1', '123456'),
    (err: unknown) => err instanceof AppError && err.code === 'OTP_EXPIRED',
  )

  t.mock.method(authRepository, 'findOtpById', async () => makeOtpRecord(userId, 'registration', validHash, { attempts: 5 }))
  await assert.rejects(
    authService.verifyRegistration('otp-1', '123456'),
    (err: unknown) => err instanceof AppError && err.statusCode === 429 && err.code === 'OTP_ATTEMPTS_EXCEEDED',
  )

  const wrongOtp = makeOtpRecord(userId, 'registration', validHash, { attempts: 1 })
  t.mock.method(authRepository, 'findOtpById', async () => wrongOtp)
  await assert.rejects(
    authService.verifyRegistration('otp-1', '000000'),
    (err: unknown) => err instanceof AppError && err.code === 'OTP_INCORRECT',
  )
  assert.equal(wrongOtp.attempts, 2)

  const goodOtp = makeOtpRecord(userId, 'registration', validHash)
  t.mock.method(authRepository, 'findOtpById', async () => goodOtp)
  t.mock.method(authRepository, 'activateUserById', async () => makeFakeUser({ _id: userId, status: 'active', emailVerified: true }))

  const activated = await authService.verifyRegistration('otp-1', '123456')
  assert.equal(activated.status, 'active')
  assert.equal(activated.emailVerified, true)
  assert.ok(goodOtp.usedAt instanceof Date)
})

test('login handles lockouts, 5-attempt threshold, pending verification, 2FA challenge, and valid login', async (t) => {
  const passwordHash = await bcrypt.hash('ValidPass@1', 10)
  const userId = new Types.ObjectId().toString()

  t.mock.method(authRepository, 'findUserByIdentifier', async () => null)
  await assert.rejects(
    authService.login('missing@example.com', 'ValidPass@1', {}),
    (err: unknown) => err instanceof AppError && err.statusCode === 401 && err.code === 'INVALID_CREDENTIALS',
  )

  t.mock.method(authRepository, 'findUserByIdentifier', async () => makeFakeUser({ _id: userId, passwordHash, status: 'locked' }))
  await assert.rejects(
    authService.login('an@example.com', 'ValidPass@1', {}),
    (err: unknown) => err instanceof AppError && err.statusCode === 423 && err.code === 'ACCOUNT_LOCKED',
  )

  t.mock.method(authRepository, 'findUserByIdentifier', async () =>
    makeFakeUser({ _id: userId, passwordHash, lockUntil: new Date(Date.now() + 60_000) }),
  )
  await assert.rejects(
    authService.login('an@example.com', 'ValidPass@1', {}),
    (err: unknown) => err instanceof AppError && err.statusCode === 429 && err.code === 'LOGIN_TEMPORARILY_LOCKED',
  )

  // 5th failed attempt locks login for 15 minutes and resets counter.
  const almostLockedUser = makeFakeUser({ _id: userId, passwordHash, failedLoginAttempts: 4 })
  t.mock.method(authRepository, 'findUserByIdentifier', async () => almostLockedUser)
  await assert.rejects(
    authService.login('an@example.com', 'WrongPass@1', {}),
    (err: unknown) => err instanceof AppError && err.code === 'INVALID_CREDENTIALS',
  )
  assert.equal(almostLockedUser.failedLoginAttempts, 0)
  assert.ok(almostLockedUser.lockUntil instanceof Date && almostLockedUser.lockUntil.getTime() > Date.now())

  // Pending user triggers registration OTP.
  t.mock.method(authRepository, 'findUserByIdentifier', async () => makeFakeUser({ _id: userId, passwordHash, status: 'pending' }))
  t.mock.method(authRepository, 'latestOtp', async () => null)
  t.mock.method(authRepository, 'countRecentOtps', async () => 0)
  t.mock.method(authRepository, 'invalidateOtps', async () => ({ acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null }))
  t.mock.method(authRepository, 'createOtp', async () => makeOtpRecord(userId, 'registration', 'hash'))

  const pendingResult = await authService.login('an@example.com', 'ValidPass@1', {})
  assert.equal('requiresVerification' in pendingResult && pendingResult.requiresVerification, true)

  // 2FA enabled triggers login-2fa OTP.
  t.mock.method(authRepository, 'findUserByIdentifier', async () => makeFakeUser({ _id: userId, passwordHash, twoFactorEnabled: true }))
  t.mock.method(authRepository, 'createOtp', async () => makeOtpRecord(userId, 'login-2fa', 'hash'))
  const twoFaResult = await authService.login('an@example.com', 'ValidPass@1', {})
  assert.equal('requiresTwoFactor' in twoFaResult && twoFaResult.requiresTwoFactor, true)

  // Valid login creates session tokens and clears previous failures.
  const activeUser = makeFakeUser({ _id: userId, passwordHash, failedLoginAttempts: 2 })
  t.mock.method(authRepository, 'findUserByIdentifier', async () => activeUser)
  t.mock.method(authRepository, 'createSession', async () => ({ _id: new Types.ObjectId() }) as unknown as SessionDoc)
  t.mock.method(authRepository, 'trimExcessActiveSessions', async () => undefined)

  const okResult = await authService.login('AN@EXAMPLE.COM', 'ValidPass@1', { userAgent: 'Vitest', ipAddress: '127.0.0.1' })
  assert.equal('tokens' in okResult && Boolean(okResult.tokens?.accessToken), true)
  assert.equal(activeUser.failedLoginAttempts, 0)
})

test('verifyTwoFactor, forgotPassword, resendOtp, and resetPassword enforce security rules', async (t) => {
  const userId = new Types.ObjectId().toString()
  const codeHash = await bcrypt.hash('654321', 10)
  const oldPasswordHash = await bcrypt.hash('OldPass@1', 10)

  t.mock.method(authRepository, 'findOtpById', async () => makeOtpRecord(userId, 'login-2fa', codeHash))
  t.mock.method(authRepository, 'findUserById', async () => makeFakeUser({ _id: userId, status: 'locked' }))
  await assert.rejects(
    authService.verifyTwoFactor('otp-2fa', '654321', {}),
    (err: unknown) => err instanceof AppError && err.code === 'ACCOUNT_UNAVAILABLE',
  )

  t.mock.method(authRepository, 'findUserByEmail', async () => null)
  await assert.rejects(
    authService.forgotPassword('missing@example.com'),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'EMAIL_NOT_FOUND',
  )

  t.mock.method(authRepository, 'findUserByEmail', async () => makeFakeUser({ _id: userId, status: 'pending' }))
  await assert.rejects(
    authService.forgotPassword('an@example.com'),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'ACCOUNT_NOT_ACTIVE',
  )

  // Resend cooldown within 10s returns 429.
  t.mock.method(authRepository, 'findOtpById', async () => makeOtpRecord(userId, 'password-reset', codeHash))
  t.mock.method(authRepository, 'findUserById', async () => makeFakeUser({ _id: userId, status: 'active' }))
  t.mock.method(authRepository, 'latestOtp', async () => makeOtpRecord(userId, 'password-reset', codeHash, { createdAt: new Date() }))
  await assert.rejects(
    authService.resendOtp('otp-reset', 'password-reset'),
    (err: unknown) => err instanceof AppError && err.statusCode === 429 && err.code === 'OTP_RESEND_TOO_SOON',
  )

  // Password reuse check & session revocation on valid password reset.
  const resetUser = makeFakeUser({ _id: userId, passwordHash: oldPasswordHash })
  t.mock.method(authRepository, 'findOtpById', async () => makeOtpRecord(userId, 'password-reset', codeHash))
  t.mock.method(authRepository, 'findUserById', async () => resetUser)
  await assert.rejects(
    authService.resetPassword('otp-reset', '654321', 'OldPass@1', 'OldPass@1'),
    (err: unknown) => err instanceof AppError && err.code === 'PASSWORD_REUSED',
  )

  let revokedAll = false
  t.mock.method(authRepository, 'findOtpById', async () => makeOtpRecord(userId, 'password-reset', codeHash))
  t.mock.method(authRepository, 'revokeOtherSessions', async () => {
    revokedAll = true
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }
  })
  await authService.resetPassword('otp-reset', '654321', 'NewPass@2', 'NewPass@2')
  assert.equal(revokedAll, true)
  assert.equal(await bcrypt.compare('NewPass@2', String(resetUser.passwordHash)), true)
})

test('refresh rotates session tokens and rejects revoked or expired tokens; logout revokes session', async (t) => {
  const userId = new Types.ObjectId().toString()

  t.mock.method(authRepository, 'findSessionByHash', async () => null)
  await assert.rejects(
    authService.refresh('bad-token', {}),
    (err: unknown) => err instanceof AppError && err.statusCode === 401 && err.code === 'INVALID_REFRESH_TOKEN',
  )

  const activeSession = {
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(userId),
    tokenHash: 'hash',
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: undefined as Date | undefined,
    save: async () => undefined,
  } as unknown as SessionDoc
  t.mock.method(authRepository, 'findSessionByHash', async () => activeSession)
  t.mock.method(authRepository, 'findUserById', async () => makeFakeUser({ _id: userId, status: 'active' }))
  t.mock.method(authRepository, 'createSession', async () => ({ _id: new Types.ObjectId() }) as unknown as SessionDoc)
  t.mock.method(authRepository, 'trimExcessActiveSessions', async () => undefined)

  const refreshed = await authService.refresh('old-refresh-token', {})
  assert.ok(activeSession.revokedAt instanceof Date)
  assert.ok(refreshed.tokens.refreshToken)

  let logoutRevoked = false
  t.mock.method(authRepository, 'revokeSessionByHash', async () => {
    logoutRevoked = true
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null }
  })
  await authService.logout('some-token')
  assert.equal(logoutRevoked, true)
})

test('loginWithGoogle creates new user, enforces GOOGLE_LINK_REQUIRED on unlinked email, and links Google accounts safely', async (t) => {
  const existingId = new Types.ObjectId().toString()
  t.mock.method(avatarStorageService, 'importGoogleAvatar', async () => undefined)

  // Existing unlinked password email -> 409 GOOGLE_LINK_REQUIRED.
  t.mock.method(authRepository, 'findUserByGoogleId', async () => null)
  t.mock.method(authRepository, 'findUserByEmail', async () => makeFakeUser({ _id: existingId, email: 'taken@example.com' }))
  await assert.rejects(
    authService.loginWithGoogle({ googleId: 'g-1', email: 'TAKEN@example.com', fullName: 'User Taken' }, {}),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'GOOGLE_LINK_REQUIRED',
  )

  // Brand-new Google user -> created active & emailVerified with profileCompleted: false.
  t.mock.method(authRepository, 'findUserByEmail', async () => null)
  t.mock.method(authRepository, 'usernameExists', async () => null)
  t.mock.method(authRepository, 'createUser', async (data: Record<string, unknown>) =>
    makeFakeUser({ ...data, _id: new Types.ObjectId(), profileCompleted: false }),
  )
  t.mock.method(authRepository, 'createSession', async () => ({ _id: new Types.ObjectId() }) as unknown as SessionDoc)
  t.mock.method(authRepository, 'trimExcessActiveSessions', async () => undefined)

  const createdLogin = await authService.loginWithGoogle(
    { googleId: 'g-new', email: 'NEWUSER@example.com', fullName: 'New Google User' },
    {},
  )
  assert.equal(createdLogin.user.email, 'newuser@example.com')
  assert.equal(createdLogin.user.profileCompleted, false)
  assert.equal(createdLogin.user.emailVerified, true)

  // linkGoogleAccount blocks linking a Google account already owned by another user.
  t.mock.method(authRepository, 'findUserByGoogleId', async () => makeFakeUser({ _id: new Types.ObjectId() }))
  await assert.rejects(
    authService.linkGoogleAccount(existingId, { googleId: 'g-other' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'GOOGLE_ALREADY_LINKED',
  )

  const linkTarget = makeFakeUser({ _id: existingId })
  t.mock.method(authRepository, 'findUserByGoogleId', async () => null)
  t.mock.method(authRepository, 'findUserById', async () => linkTarget)
  await authService.linkGoogleAccount(existingId, { googleId: 'g-linked' })
  assert.equal(linkTarget.googleId, 'g-linked')
})
