import { OtpModel } from '@/modules/auth/models/otp.model.js'
import { SessionModel } from '@/modules/auth/models/session.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import type { OtpPurpose } from '@/modules/auth/types/auth.types.js'

export const authRepository = {
  findUserByEmail: (email: string, includeSecrets = false) =>
    UserModel.findOne({ email }).select(includeSecrets ? '+passwordHash +failedLoginAttempts +lockUntil +googleId' : ''),

  findUserByIdentifier: (identifier: string) =>
    UserModel.findOne({ $or: [{ email: identifier }, { username: identifier }] }).select(
      '+passwordHash +failedLoginAttempts +lockUntil +googleId',
    ),

  findUserByGoogleId: (googleId: string) => UserModel.findOne({ googleId }).select('+googleId'),

  findUserById: (userId: string, includePasswordHash = false) =>
    UserModel.findById(userId).select(includePasswordHash ? '+passwordHash' : ''),

  activateUserById: (userId: string) =>
    UserModel.findByIdAndUpdate(userId, { status: 'active', emailVerified: true }, { returnDocument: 'after' }),

  usernameExists: (username: string) => UserModel.exists({ username }),

  createUser: (data: Record<string, unknown>) => UserModel.create(data),

  invalidateOtps: (userId: string, purpose: OtpPurpose) =>
    OtpModel.updateMany({ userId, purpose, usedAt: { $exists: false } }, { $set: { usedAt: new Date() } }),

  latestOtp: (userId: string, purpose: OtpPurpose) =>
    OtpModel.findOne({ userId, purpose }).sort({ createdAt: -1 }).select('+codeHash'),

  countRecentOtps: (userId: string, purpose: OtpPurpose, since: Date) =>
    OtpModel.countDocuments({ userId, purpose, createdAt: { $gte: since } }),

  createOtp: (data: { userId: string; purpose: OtpPurpose; codeHash: string; expiresAt: Date }) =>
    OtpModel.create(data),

  findOtpById: (id: string) => OtpModel.findById(id).select('+codeHash'),

  reserveOtpAttempt: (id: string, maxAttempts: number) =>
    OtpModel.findOneAndUpdate({ _id: id, attempts: { $lt: maxAttempts } }, { $inc: { attempts: 1 } }, { returnDocument: 'after' }),

  consumeOtp: (id: string) =>
    OtpModel.findOneAndUpdate({ _id: id, usedAt: { $exists: false } }, { $set: { usedAt: new Date() } }, { returnDocument: 'after' }),

  recordFailedLogin: (userId: string) =>
    UserModel.findByIdAndUpdate(userId, { $inc: { failedLoginAttempts: 1 } }, { returnDocument: 'after' }).select('+failedLoginAttempts'),

  lockLogin: (userId: string, until: Date) =>
    UserModel.updateOne({ _id: userId }, { $set: { lockUntil: until, failedLoginAttempts: 0 } }),

  createSession: (data: Record<string, unknown>) => SessionModel.create(data),

  findSessionByHash: (tokenHash: string) => SessionModel.findOne({ tokenHash }).select('+tokenHash'),

  revokeSessionByHash: (tokenHash: string) =>
    SessionModel.updateOne({ tokenHash, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } }),

  revokeOtherSessions: (userId: string, currentSessionId?: string) => {
    const filter = currentSessionId
      ? { userId, revokedAt: { $exists: false }, _id: { $ne: currentSessionId } }
      : { userId, revokedAt: { $exists: false } }
    return SessionModel.updateMany(filter, { $set: { revokedAt: new Date() } })
  },

  trimExcessActiveSessions: async (userId: string, maxActive: number) => {
    const excess = await SessionModel.find({
      userId,
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    })
      .sort({ lastUsedAt: -1, createdAt: -1 })
      .skip(maxActive)
      .select('_id')
      .lean()

    if (excess.length === 0) return
    const ids = excess.map((item) => item._id)
    await SessionModel.updateMany({ _id: { $in: ids } }, { $set: { revokedAt: new Date() } })
  },
}
