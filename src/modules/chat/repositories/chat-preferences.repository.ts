import { ChatPreferenceModel } from '@/modules/chat/models/chat-preference.model.js'
import type { ChatProfileVisibility } from '@/modules/chat/types/chat.types.js'

export interface ChatPreferencesUpdate {
  showActivityStatus?: boolean
  showReadReceipts?: boolean
  soundEnabled?: boolean
  messageBannerEnabled?: boolean
  emailVisibility?: ChatProfileVisibility
  phoneVisibility?: ChatProfileVisibility
  genderVisibility?: ChatProfileVisibility
  dateOfBirthVisibility?: ChatProfileVisibility
}

export const chatPreferencesRepository = {
  findByUserId: (userId: string) => ChatPreferenceModel.findOne({ userId }).lean(),

  findByUserIds: (userIds: readonly string[]) =>
    userIds.length > 0
      ? ChatPreferenceModel.find({ userId: { $in: userIds } }).lean()
      : Promise.resolve([]),

  markRequestsSeen: (userId: string, seenAt: Date) =>
    ChatPreferenceModel.updateOne(
      { userId },
      { $max: { requestsSeenAt: seenAt }, $setOnInsert: { userId } },
      { upsert: true, setDefaultsOnInsert: true },
    ),

  markComposerGuideSeen: (userId: string) =>
    ChatPreferenceModel.updateOne(
      { userId },
      { $set: { composerGuideSeenAt: new Date() }, $setOnInsert: { userId } },
      { upsert: true, setDefaultsOnInsert: true },
    ),

  upsertByUserId: (userId: string, update: ChatPreferencesUpdate) =>
    ChatPreferenceModel.findOneAndUpdate(
      { userId },
      { $set: update, $setOnInsert: { userId } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean(),
}
