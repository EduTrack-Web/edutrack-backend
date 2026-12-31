import { AppError } from '@/shared/errors/app-error.js'
import {
  chatPreferencesRepository,
  type ChatPreferencesUpdate,
} from '@/modules/chat/repositories/chat-preferences.repository.js'
import type { ChatPreferences, ChatProfileVisibility } from '@/modules/chat/types/chat.types.js'

const VALID_VISIBILITIES: readonly ChatProfileVisibility[] = ['everyone', 'friends', 'private']

interface PersistedChatPreference {
  userId: unknown
  showActivityStatus?: boolean
  showReadReceipts?: boolean
  soundEnabled?: boolean
  messageBannerEnabled?: boolean
  emailVisibility?: ChatProfileVisibility
  phoneVisibility?: ChatProfileVisibility
  genderVisibility?: ChatProfileVisibility
  dateOfBirthVisibility?: ChatProfileVisibility
  composerGuideSeenAt?: Date | null
}

export interface ChatPreferencesRepositoryContract {
  findByUserId: (userId: string) => PromiseLike<unknown | null>
  findByUserIds: (userIds: readonly string[]) => PromiseLike<unknown[]>
  upsertByUserId: (userId: string, update: ChatPreferencesUpdate) => PromiseLike<unknown | null>
  markComposerGuideSeen?: (userId: string) => PromiseLike<unknown>
}

const DEFAULT_PREFERENCES: ChatPreferences = {
  showActivityStatus: true,
  showReadReceipts: true,
  soundEnabled: true,
  messageBannerEnabled: true,
  emailVisibility: 'friends',
  phoneVisibility: 'friends',
  genderVisibility: 'friends',
  dateOfBirthVisibility: 'friends',
}

const normalizeVisibility = (value: unknown): ChatProfileVisibility =>
  VALID_VISIBILITIES.includes(value as ChatProfileVisibility)
    ? (value as ChatProfileVisibility)
    : 'friends'

const toPreferences = (raw: unknown | null): ChatPreferences => {
  if (!raw) return { ...DEFAULT_PREFERENCES }
  const doc = raw as PersistedChatPreference
  return {
    showActivityStatus: doc.showActivityStatus ?? true,
    showReadReceipts: doc.showReadReceipts ?? true,
    soundEnabled: doc.soundEnabled ?? true,
    messageBannerEnabled: doc.messageBannerEnabled ?? true,
    emailVisibility: normalizeVisibility(doc.emailVisibility),
    phoneVisibility: normalizeVisibility(doc.phoneVisibility),
    genderVisibility: normalizeVisibility(doc.genderVisibility),
    dateOfBirthVisibility: normalizeVisibility(doc.dateOfBirthVisibility),
  }
}

export const createChatPreferencesService = (repository: ChatPreferencesRepositoryContract) => ({
  async getPreferences(userId: string): Promise<ChatPreferences> {
    return toPreferences(await repository.findByUserId(userId))
  },

  async getOwnSettings(userId: string): Promise<{ preferences: ChatPreferences; composerGuideSeen: boolean }> {
    const stored = await repository.findByUserId(userId)
    return {
      preferences: toPreferences(stored),
      composerGuideSeen: Boolean((stored as PersistedChatPreference | null)?.composerGuideSeenAt),
    }
  },

  async markComposerGuideSeen(userId: string): Promise<void> {
    await repository.markComposerGuideSeen?.(userId)
  },

  async updatePreferences(userId: string, rawInput: unknown): Promise<ChatPreferences> {
    const input = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput)
      ? rawInput as Record<string, unknown>
      : {}
    const fieldErrors: Record<string, string> = {}
    const update: ChatPreferencesUpdate = {}

    if (input.showActivityStatus !== undefined) {
      if (typeof input.showActivityStatus !== 'boolean') {
        fieldErrors.showActivityStatus = 'Giá trị trạng thái hoạt động không hợp lệ.'
      } else {
        update.showActivityStatus = input.showActivityStatus
      }
    }

    if (input.showReadReceipts !== undefined) {
      if (typeof input.showReadReceipts !== 'boolean') {
        fieldErrors.showReadReceipts = 'Giá trị trạng thái đã xem không hợp lệ.'
      } else {
        update.showReadReceipts = input.showReadReceipts
      }
    }

    if (input.soundEnabled !== undefined) {
      if (typeof input.soundEnabled !== 'boolean') {
        fieldErrors.soundEnabled = 'Giá trị âm thanh thông báo không hợp lệ.'
      } else {
        update.soundEnabled = input.soundEnabled
      }
    }

    if (input.messageBannerEnabled !== undefined) {
      if (typeof input.messageBannerEnabled !== 'boolean') {
        fieldErrors.messageBannerEnabled = 'Giá trị thanh báo tin nhắn không hợp lệ.'
      } else {
        update.messageBannerEnabled = input.messageBannerEnabled
      }
    }

    const visibilityFields = [
      'emailVisibility',
      'phoneVisibility',
      'genderVisibility',
      'dateOfBirthVisibility',
    ] as const
    for (const field of visibilityFields) {
      if (input[field] !== undefined) {
        if (!VALID_VISIBILITIES.includes(input[field] as ChatProfileVisibility)) {
          fieldErrors[field] = 'Tùy chọn quyền riêng tư không hợp lệ.'
        } else {
          update[field] = input[field] as ChatProfileVisibility
        }
      }
    }

    if (Object.keys(update).length === 0 && Object.keys(fieldErrors).length === 0) {
      fieldErrors.preferences = 'Vui lòng chọn ít nhất một tùy chọn để cập nhật.'
    }

    if (Object.keys(fieldErrors).length > 0) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Cài đặt trò chuyện không hợp lệ.', fieldErrors)
    }

    return toPreferences(await repository.upsertByUserId(userId, update))
  },

  async getVisibilityByUserIds(userIds: readonly string[]): Promise<Map<string, ChatPreferences>> {
    const uniqueIds = [...new Set(userIds.filter(Boolean))]
    const rows = uniqueIds.length > 0 ? await repository.findByUserIds(uniqueIds) : []
    const byUserId = new Map<string, ChatPreferences>()
    for (const row of rows) {
      const doc = row as PersistedChatPreference
      byUserId.set(String(doc.userId), toPreferences(doc))
    }
    return byUserId
  },
})

export const chatPreferencesService = createChatPreferencesService(chatPreferencesRepository)
