import { OtpModel } from '@/modules/auth/models/otp.model.js'
import { SessionModel } from '@/modules/auth/models/session.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'

export const accountRepository = {
  findById: (userId: string) => UserModel.findById(userId),

  findUserWithPassword: (userId: string) => UserModel.findById(userId).select('+passwordHash'),

  findUserWithSecrets: (userId: string) => UserModel.findById(userId).select('+passwordHash +googleId'),

  findByUsername: (username: string) =>
    UserModel.findOne({ username: username.toLowerCase() }),

  findByGoogleId: (googleId: string) =>
    UserModel.findOne({ googleId }).select('+googleId'),

  updateUser: (userId: string, updates: Record<string, unknown>, unsets?: Record<string, 1>) =>
    UserModel.findByIdAndUpdate(
      userId,
      {
        ...(Object.keys(updates).length > 0 ? { $set: updates } : {}),
        ...(unsets && Object.keys(unsets).length > 0 ? { $unset: unsets } : {}),
      },
      { returnDocument: 'after', runValidators: true },
    ),

  findUsersWithLegacyGoogleAvatar: () =>
    UserModel.find({ avatarUrl: /googleusercontent\.com/i }).select('avatarUrl').cursor(),

  setAvatarUrl: (userId: string, avatarUrl?: string) =>
    UserModel.findByIdAndUpdate(
      userId,
      avatarUrl ? { $set: { avatarUrl } } : { $unset: { avatarUrl: 1 } },
      { returnDocument: 'after' },
    ),

  unlinkGoogle: (userId: string) =>
    UserModel.findByIdAndUpdate(userId, { $unset: { googleId: 1 } }, { returnDocument: 'after' }),

  linkGoogle: (userId: string, googleId: string) =>
    UserModel.findByIdAndUpdate(userId, { $set: { googleId } }, { returnDocument: 'after' }),

  findActiveSessions: (userId: string) =>
    SessionModel.find({
      userId,
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .sort({ lastUsedAt: -1 })
      .select('+tokenHash')
      .lean(),

  findActiveSessionById: (userId: string, sessionId: string) =>
    SessionModel.findOne({
      _id: sessionId,
      userId,
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .select('+tokenHash')
      .lean(),

  revokeSessionById: (userId: string, sessionId: string) =>
    SessionModel.updateOne(
      { _id: sessionId, userId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    ),

  revokeOtherSessions: (userId: string, currentTokenHash?: string) => {
    const filter = currentTokenHash
      ? { userId, revokedAt: { $exists: false }, tokenHash: { $ne: currentTokenHash } }
      : { userId, revokedAt: { $exists: false } }
    return SessionModel.updateMany(filter, { $set: { revokedAt: new Date() } })
  },

  deleteUserAndData: async (userId: string) => {
    await Promise.all([
      UserModel.findByIdAndDelete(userId),
      SessionModel.deleteMany({ userId }),
      OtpModel.deleteMany({ userId }),
    ])
  },
}
