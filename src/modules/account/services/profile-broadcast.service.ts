import { profileAudienceRepository } from '@/modules/account/repositories/profile-audience.repository.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { publishUserProfileUpdated } from '@/modules/chat/realtime/chat.realtime.js'
import { notesRealtimeHub } from '@/modules/notes/realtime/notes.realtime.js'

const broadcast = async (userId: string): Promise<void> => {
  const user = await UserModel.findById(userId).select('fullName username avatarUrl').lean()
  if (!user) return
  const profile = { userId, fullName: user.fullName, username: user.username, avatarUrl: user.avatarUrl ?? null }
  notesRealtimeHub.updateViewerProfile(profile)
  publishUserProfileUpdated(await profileAudienceRepository.findUserIds(userId), profile)
}

export const broadcastProfileUpdate = (userId: string): void => {
  void broadcast(userId).catch((error: unknown) => {
    console.error('[Profile] Không gửi được hồ sơ mới:', error instanceof Error ? error.message : 'Unknown error')
  })
}
