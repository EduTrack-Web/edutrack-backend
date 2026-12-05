import assert from 'node:assert/strict'
import test from 'node:test'

import { AppError } from '@/shared/errors/app-error.js'
import {
  createChatPreferencesService,
  type ChatPreferencesRepositoryContract,
} from '@/modules/chat/services/chat-preferences.service.js'

const createRepo = (
  overrides: Partial<ChatPreferencesRepositoryContract> = {},
): ChatPreferencesRepositoryContract => ({
  findByUserId: async () => null,
  findByUserIds: async () => [],
  upsertByUserId: async (userId, update) => ({
    userId,
    showActivityStatus: update.showActivityStatus ?? true,
    showReadReceipts: update.showReadReceipts ?? true,
    soundEnabled: update.soundEnabled ?? true,
    messageBannerEnabled: update.messageBannerEnabled ?? true,
    emailVisibility: update.emailVisibility ?? 'friends',
    phoneVisibility: update.phoneVisibility ?? 'friends',
    genderVisibility: update.genderVisibility ?? 'friends',
    dateOfBirthVisibility: update.dateOfBirthVisibility ?? 'friends',
  }),
  ...overrides,
})

test('defaults chat preferences to enabled when no record exists', async () => {
  const service = createChatPreferencesService(createRepo())
  assert.deepEqual(await service.getPreferences('u1'), {
    showActivityStatus: true,
    showReadReceipts: true,
    soundEnabled: true,
    messageBannerEnabled: true,
    emailVisibility: 'friends',
    phoneVisibility: 'friends',
    genderVisibility: 'friends',
    dateOfBirthVisibility: 'friends',
  })
})

test('validates boolean flags and profile visibility and persists updated privacy preferences', async () => {
  const service = createChatPreferencesService(createRepo())

  await assert.rejects(
    service.updatePreferences('u1', {
      showActivityStatus: 'yes',
      showReadReceipts: 123,
      soundEnabled: 'nope',
      emailVisibility: 'public',
    }),
    (error: unknown) => error instanceof AppError
      && error.code === 'VALIDATION_ERROR'
      && Boolean(error.fieldErrors?.showActivityStatus)
      && Boolean(error.fieldErrors?.showReadReceipts)
      && Boolean(error.fieldErrors?.soundEnabled)
      && Boolean(error.fieldErrors?.emailVisibility),
  )

  const updated = await service.updatePreferences('u1', {
    showActivityStatus: false,
    showReadReceipts: false,
    soundEnabled: false,
    messageBannerEnabled: false,
    emailVisibility: 'everyone',
    phoneVisibility: 'private',
  })
  assert.deepEqual(updated, {
    showActivityStatus: false,
    showReadReceipts: false,
    soundEnabled: false,
    messageBannerEnabled: false,
    emailVisibility: 'everyone',
    phoneVisibility: 'private',
    genderVisibility: 'friends',
    dateOfBirthVisibility: 'friends',
  })
})
