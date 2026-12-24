import assert from 'node:assert/strict'
import test from 'node:test'

import {
  validateChangePassword,
  validateProfileSetup,
  validateUpdateProfile,
  validateUsernameFormat,
} from '@/modules/account/validations/account.validation.js'
import { AppError } from '@/shared/errors/app-error.js'

test('validateUsernameFormat accepts boundary lengths and rejects whitespace, accents, and invalid symbols', () => {
  assert.equal(validateUsernameFormat('a_1'), null)
  assert.equal(validateUsernameFormat('a'.repeat(30)), null)
  assert.ok(validateUsernameFormat('   '))
  assert.ok(validateUsernameFormat('an nguyễn')?.includes('khoảng trắng và dấu'))
  assert.ok(validateUsernameFormat('an nguyen')?.includes('khoảng trắng'))
  assert.ok(validateUsernameFormat('nguyễn')?.includes('dấu'))
  assert.ok(validateUsernameFormat('ab')?.includes('3 đến 30'))
  assert.ok(validateUsernameFormat('a'.repeat(31))?.includes('3 đến 30'))
  assert.ok(validateUsernameFormat('alice.2026'))
})

test('validateUpdateProfile sanitizes valid inputs and rejects non-object or invalid fields simultaneously', () => {
  assert.throws(
    () => validateUpdateProfile(null),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'INVALID_BODY',
  )

  const sanitized = validateUpdateProfile({
    fullName: '  Nguyễn Văn An  ',
    username: 'AN_2026',
    phone: ' 0912345678 ',
    gender: '',
    dateOfBirth: ' 2004-02-29 ',
    userType: 'student',
    organization: '  HCMUTE  ',
    fieldOfStudy: '  CNTT  ',
  })
  assert.equal(sanitized.fullName, 'Nguyễn Văn An')
  assert.equal(sanitized.username, 'an_2026')
  assert.equal(sanitized.phone, '0912345678')
  assert.equal(sanitized.gender, '')
  assert.equal(sanitized.dateOfBirth, '2004-02-29')

  assert.throws(
    () =>
      validateUpdateProfile({
        fullName: 'A',
        username: 'bad name',
        phone: '0123456789',
        dateOfBirth: '2026-02-30',
        gender: 'invalid',
        userType: 'alien',
        organization: 'x'.repeat(101),
        fieldOfStudy: 'y'.repeat(101),
      }),
    (err: unknown) =>
      err instanceof AppError
      && err.statusCode === 422
      && Boolean(err.fieldErrors?.fullName)
      && Boolean(err.fieldErrors?.username)
      && Boolean(err.fieldErrors?.phone)
      && Boolean(err.fieldErrors?.dateOfBirth),
  )

  assert.throws(
    () => validateUpdateProfile({ dateOfBirth: '1899-12-31' }),
    (err: unknown) => err instanceof AppError && Boolean(err.fieldErrors?.dateOfBirth),
  )
  assert.throws(
    () => validateUpdateProfile({ dateOfBirth: '2999-01-01' }),
    (err: unknown) => err instanceof AppError && Boolean(err.fieldErrors?.dateOfBirth),
  )
})

test('validateProfileSetup validates optional onboarding fields and rejects oversized values', () => {
  assert.throws(
    () => validateProfileSetup('not-an-object'),
    (err: unknown) => err instanceof AppError && err.code === 'INVALID_BODY',
  )

  const ok = validateProfileSetup({
    userType: 'teacher',
    username: 'Teacher_01',
    organization: '  ĐH Huế  ',
    fieldOfStudy: '  KTPM  ',
  })
  assert.equal(ok.userType, 'teacher')
  assert.equal(ok.username, 'teacher_01')

  assert.throws(
    () =>
      validateProfileSetup({
        userType: 'invalid',
        username: 'ab',
        organization: 'o'.repeat(101),
        fieldOfStudy: 'f'.repeat(101),
      }),
    (err: unknown) =>
      err instanceof AppError
      && Boolean(err.fieldErrors?.userType)
      && Boolean(err.fieldErrors?.username)
      && Boolean(err.fieldErrors?.organization)
      && Boolean(err.fieldErrors?.fieldOfStudy),
  )
})

test('validateChangePassword enforces password policy for password accounts and Google-only accounts', () => {
  assert.throws(
    () => validateChangePassword(null),
    (err: unknown) => err instanceof AppError && err.code === 'INVALID_BODY',
  )

  assert.throws(
    () => validateChangePassword({ currentPassword: '', newPassword: 'weak', confirmPassword: 'other' }, true),
    (err: unknown) =>
      err instanceof AppError
      && err.statusCode === 422
      && Boolean(err.fieldErrors?.currentPassword)
      && Boolean(err.fieldErrors?.newPassword)
      && Boolean(err.fieldErrors?.confirmPassword),
  )

  const googleOnly = validateChangePassword(
    { newPassword: 'StrongPass@1', confirmPassword: 'StrongPass@1', logoutOtherDevices: true },
    false,
  )
  assert.equal(googleOnly.currentPassword, undefined)
  assert.equal(googleOnly.logoutOtherDevices, true)
})
