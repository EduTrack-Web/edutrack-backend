import { promises as fs } from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcrypt'
import { AVATAR_CLOUDINARY_FOLDER, AVATAR_IMAGE_SIZE_PX, buildAvatarPublicId } from '@/shared/config/avatar-storage.config.js'
import { cloudinary, isCloudinaryConfigured } from '@/shared/config/cloudinary.config.js'
import { AppError } from '@/shared/errors/app-error.js'
import { issueOtp, verifyOtp } from '@/modules/auth/services/auth.service.js'
import { hashToken } from '@/modules/auth/services/token.service.js'
import type { SafeUser } from '@/modules/auth/types/auth.types.js'
import { accountRepository } from '@/modules/account/repositories/account.repository.js'
import type {
  ChangePasswordDto,
  DeleteAccountDto,
  Disable2faDto,
  ProfileSetupDto,
  ProfileSetupUserResponse,
  SessionItemResponse,
  UpdateProfileDto,
  UserProfileResponse,
} from '@/modules/account/types/account.types.js'
import { validateUsernameFormat } from '@/modules/account/validations/account.validation.js'
import { detectImageFormat, MIME_FOR_IMAGE_FORMAT } from '@/shared/services/image-signature.js'

const USERNAME_COOLDOWN_DAYS = 14
const USERNAME_COOLDOWN_MS = USERNAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000

const calculateUsernameCooldown = (lastChangedAt?: Date | null): { canChange: boolean; daysRemaining: number } => {
  if (!lastChangedAt) {
    return { canChange: true, daysRemaining: 0 }
  }

  const elapsedMs = Date.now() - new Date(lastChangedAt).getTime()
  if (elapsedMs >= USERNAME_COOLDOWN_MS) {
    return { canChange: true, daysRemaining: 0 }
  }

  const daysRemaining = Math.ceil((USERNAME_COOLDOWN_MS - elapsedMs) / (24 * 60 * 60 * 1000))
  return { canChange: false, daysRemaining }
}

const DELETE_CONFIRM_PHRASES = new Set(['delete', 'xoa', 'xóa', 'xoa tai khoan', 'xóa tài khoản'])

/** Cụm từ xác nhận xóa tài khoản theo US-12: tên đăng nhập hoặc một cụm cố định, không phân biệt hoa thường. */
export const isDeleteConfirmationValid = (confirmText: string | undefined, username: string | undefined): boolean => {
  const normalized = (confirmText ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase()
  if (!normalized) return false
  return DELETE_CONFIRM_PHRASES.has(normalized) || (Boolean(username) && normalized === username!.toLowerCase())
}

const isMongoDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000

const prepareUsernameUpdate = async (params: {
  userId: string
  currentUsername: string
  nextUsername?: string
  lastUsernameChangedAt?: Date | null
  enforceCooldown: boolean
}): Promise<{ username: string; lastUsernameChangedAt: Date } | null> => {
  const { userId, currentUsername, nextUsername, lastUsernameChangedAt, enforceCooldown } = params
  if (!nextUsername || nextUsername === currentUsername) {
    return null
  }
  // Giới hạn 3–30 ký tự áp dụng cho tên do người dùng đặt; chỉ tên tự sinh đang dùng mới được giữ nguyên (BR-03).
  const formatError = validateUsernameFormat(nextUsername)
  if (formatError) {
    throw new AppError(422, 'VALIDATION_ERROR', formatError, { username: formatError })
  }

  if (enforceCooldown) {
    const { canChange, daysRemaining } = calculateUsernameCooldown(lastUsernameChangedAt)
    if (!canChange) {
      throw new AppError(
        400,
        'USERNAME_CHANGE_COOLDOWN',
        `Bạn chỉ có thể đổi tên đăng nhập sau ${daysRemaining} ngày nữa.`,
        { username: `Chưa thể đổi tên đăng nhập. Vui lòng chờ ${daysRemaining} ngày nữa.` },
      )
    }
  }

  const existingUser = await accountRepository.findByUsername(nextUsername)
  if (existingUser && String(existingUser._id) !== userId) {
    throw new AppError(
      409,
      'USERNAME_ALREADY_EXISTS',
      'Tên đăng nhập đã được sử dụng. Vui lòng chọn tên khác.',
      { username: 'Tên đăng nhập đã được sử dụng. Vui lòng chọn tên khác.' },
    )
  }

  return {
    username: nextUsername,
    lastUsernameChangedAt: new Date(),
  }
}

const persistUserUpdates = async (
  userId: string,
  updates: Record<string, unknown>,
  unsets?: Record<string, 1>,
) => {
  try {
    return await accountRepository.updateUser(userId, updates, unsets)
  } catch (error: unknown) {
    if (isMongoDuplicateKeyError(error)) {
      throw new AppError(
        409,
        'USERNAME_ALREADY_EXISTS',
        'Tên đăng nhập đã được sử dụng. Vui lòng chọn tên khác.',
        { username: 'Tên đăng nhập đã được sử dụng. Vui lòng chọn tên khác.' },
      )
    }
    throw error
  }
}

export const accountService = {
  async getProfile(userId: string): Promise<UserProfileResponse> {
    const user = await accountRepository.findUserWithSecrets(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
    }

    const { canChange, daysRemaining } = calculateUsernameCooldown(user.lastUsernameChangedAt)

    return {
      id: String(user._id),
      fullName: user.fullName,
      username: user.username,
      email: user.email,
      avatarUrl: user.avatarUrl ?? undefined,
      phone: user.phone ?? undefined,
      userType: (user.userType as SafeUser['userType']) ?? undefined,
      gender: (user.gender as SafeUser['gender']) ?? undefined,
      dateOfBirth: user.dateOfBirth ? new Date(user.dateOfBirth).toISOString().slice(0, 10) : undefined,
      organization: user.organization ?? undefined,
      fieldOfStudy: user.fieldOfStudy ?? undefined,
      profileCompleted: Boolean(user.profileCompleted),
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerified,
      twoFactorEnabled: user.twoFactorEnabled,
      lastUsernameChangedAt: user.lastUsernameChangedAt,
      canChangeUsername: canChange,
      daysUntilNextUsernameChange: daysRemaining,
      hasPassword: Boolean(user.passwordHash),
      isGoogleLinked: Boolean(user.googleId),
    }
  },

  async updateProfile(userId: string, input: UpdateProfileDto): Promise<UserProfileResponse> {
    const user = await accountRepository.findById(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
    }

    const updates: Record<string, unknown> = {}
    const unsets: Record<string, 1> = {}

    // 1. Xử lý đổi tên hiển thị
    if (input.fullName !== undefined) {
      updates.fullName = input.fullName
    }

    // 2. Xử lý đổi số điện thoại
    if (input.phone !== undefined) {
      updates.phone = input.phone
    }

    // 3. Xử lý đổi avatarUrl trực tiếp (nếu có)
    if (input.avatarUrl !== undefined) {
      updates.avatarUrl = input.avatarUrl
    }

    // 4. Xử lý đổi vai trò người dùng (userType)
    if (input.userType !== undefined) {
      updates.userType = input.userType
    }

    // 5. Xử lý đổi giới tính (gender)
    if (input.gender !== undefined) {
      if (input.gender === '') {
        unsets.gender = 1
      } else {
        updates.gender = input.gender
      }
    }

    // 6. Xử lý đổi ngày sinh (dateOfBirth)
    if (input.dateOfBirth !== undefined) {
      if (input.dateOfBirth === '') {
        unsets.dateOfBirth = 1
      } else {
        updates.dateOfBirth = new Date(`${input.dateOfBirth}T00:00:00.000Z`)
      }
    }

    // 7. Xử lý đổi đơn vị / trường học (organization)
    if (input.organization !== undefined) {
      updates.organization = input.organization
    }

    // 8. Xử lý đổi lĩnh vực / chuyên ngành (fieldOfStudy)
    if (input.fieldOfStudy !== undefined) {
      updates.fieldOfStudy = input.fieldOfStudy
    }

    // 7. Xử lý đổi Username
    const usernameUpdate = await prepareUsernameUpdate({
      userId,
      currentUsername: user.username,
      nextUsername: input.username,
      lastUsernameChangedAt: user.lastUsernameChangedAt,
      enforceCooldown: true,
    })
    if (usernameUpdate) {
      updates.username = usernameUpdate.username
      updates.lastUsernameChangedAt = usernameUpdate.lastUsernameChangedAt
    }

    const updatedUser = await persistUserUpdates(userId, updates, unsets)
    if (!updatedUser) {
      throw new AppError(500, 'UPDATE_FAILED', 'Không thể cập nhật thông tin lúc này.')
    }

    const cooldown = calculateUsernameCooldown(updatedUser.lastUsernameChangedAt)

    return {
      id: String(updatedUser._id),
      fullName: updatedUser.fullName,
      username: updatedUser.username,
      email: updatedUser.email,
      avatarUrl: updatedUser.avatarUrl ?? undefined,
      phone: updatedUser.phone ?? undefined,
      userType: (updatedUser.userType as SafeUser['userType']) ?? undefined,
      gender: (updatedUser.gender as SafeUser['gender']) ?? undefined,
      dateOfBirth: updatedUser.dateOfBirth ? new Date(updatedUser.dateOfBirth).toISOString().slice(0, 10) : undefined,
      organization: updatedUser.organization ?? undefined,
      fieldOfStudy: updatedUser.fieldOfStudy ?? undefined,
      profileCompleted: Boolean(updatedUser.profileCompleted),
      role: updatedUser.role,
      status: updatedUser.status,
      emailVerified: updatedUser.emailVerified,
      twoFactorEnabled: updatedUser.twoFactorEnabled,
      lastUsernameChangedAt: updatedUser.lastUsernameChangedAt,
      canChangeUsername: cooldown.canChange,
      daysUntilNextUsernameChange: cooldown.daysRemaining,
    }
  },

  async checkUsernameAvailability(userId: string, username: string): Promise<{ available: boolean; message?: string }> {
    const formatError = validateUsernameFormat(username)
    if (formatError) {
      return {
        available: false,
        message: formatError,
      }
    }

    const normalized = username.trim().toLowerCase()

    const existing = await accountRepository.findByUsername(normalized)
    if (existing && String(existing._id) !== userId) {
      return {
        available: false,
        message: 'Tên đăng nhập này đã được sử dụng.',
      }
    }

    return {
      available: true,
      message: 'Tên đăng nhập khả dụng.',
    }
  },

  async setupProfile(userId: string, input: ProfileSetupDto): Promise<ProfileSetupUserResponse> {
    const user = await accountRepository.findById(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
    }

    const updates: Record<string, unknown> = {
      profileCompleted: true,
    }

    if (input.userType) {
      updates.userType = input.userType
    }

    if (input.organization !== undefined) {
      updates.organization = input.organization
    }

    if (input.fieldOfStudy !== undefined) {
      updates.fieldOfStudy = input.fieldOfStudy
    }

    // Chỉ miễn cooldown đổi username khi user đang trong quá trình onboarding lần đầu
    const usernameUpdate = await prepareUsernameUpdate({
      userId,
      currentUsername: user.username,
      nextUsername: input.username,
      lastUsernameChangedAt: user.lastUsernameChangedAt,
      enforceCooldown: Boolean(user.profileCompleted),
    })
    if (usernameUpdate) {
      updates.username = usernameUpdate.username
      updates.lastUsernameChangedAt = usernameUpdate.lastUsernameChangedAt
    }

    const updatedUser = await persistUserUpdates(userId, updates)
    if (!updatedUser) {
      throw new AppError(500, 'SETUP_FAILED', 'Không thể hoàn thiện hồ sơ lúc này.')
    }

    // Trả về tối giản các trường phục vụ hoàn tất onboarding, tránh lộ thông tin bảo mật/tài khoản không cần thiết
    return {
      id: String(updatedUser._id),
      fullName: updatedUser.fullName,
      username: updatedUser.username,
      userType: (updatedUser.userType as SafeUser['userType']) ?? undefined,
      organization: updatedUser.organization ?? undefined,
      fieldOfStudy: updatedUser.fieldOfStudy ?? undefined,
      profileCompleted: true,
    }
  },

  async uploadAvatar(userId: string, file: Express.Multer.File): Promise<{ avatarUrl: string }> {
    const user = await accountRepository.findById(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
    }
    const detected = detectImageFormat(file.buffer)
    if (!detected || MIME_FOR_IMAGE_FORMAT[detected] !== file.mimetype.toLowerCase()) {
      throw new AppError(415, 'IMAGE_CONTENT_INVALID', 'Nội dung tệp không phải ảnh JPEG, PNG hoặc WebP hợp lệ.')
    }

    let finalAvatarUrl: string

    // Nếu Cloudinary đã được cấu hình -> tải lên Cloudinary
    if (isCloudinaryConfigured) {
      finalAvatarUrl = await new Promise<string>((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          {
            folder: AVATAR_CLOUDINARY_FOLDER,
            public_id: buildAvatarPublicId(userId),
            overwrite: true,
            invalidate: true,
            transformation: [{
              width: AVATAR_IMAGE_SIZE_PX,
              height: AVATAR_IMAGE_SIZE_PX,
              crop: 'fill',
              gravity: 'face',
            }],
          },
          (error, result) => {
            if (error || !result) {
              reject(new AppError(502, 'CLOUDINARY_UPLOAD_FAILED', 'Không thể tải ảnh lên Cloudinary lúc này.'))
            } else {
              resolve(result.secure_url)
            }
          },
        )
        uploadStream.end(file.buffer)
      })
    } else {
      // Fallback khi chạy Local Dev chưa cấu hình Cloudinary: lưu file vào public/uploads/avatars
      const uploadsDir = path.resolve(process.cwd(), 'public', 'uploads', 'avatars')
      await fs.mkdir(uploadsDir, { recursive: true })

      const ext = path.extname(file.originalname) || '.png'
      const fileName = `avatar_${userId}_${Date.now()}${ext}`
      const filePath = path.join(uploadsDir, fileName)

      await fs.writeFile(filePath, file.buffer)
      finalAvatarUrl = `/uploads/avatars/${fileName}`
    }

    await accountRepository.updateUser(userId, { avatarUrl: finalAvatarUrl })

    return { avatarUrl: finalAvatarUrl }
  },

  async changePassword(userId: string, input: ChangePasswordDto, currentRefreshToken?: string): Promise<{ message: string }> {
    const user = await accountRepository.findUserWithPassword(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
    }

    // 1. Kiểm tra mật khẩu cũ nếu tài khoản đã có mật khẩu
    if (user.passwordHash) {
      if (!input.currentPassword) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng nhập mật khẩu hiện tại.', {
          currentPassword: 'Vui lòng nhập mật khẩu hiện tại.',
        })
      }
      const isCurrentMatch = await bcrypt.compare(input.currentPassword, user.passwordHash)
      if (!isCurrentMatch) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Mật khẩu hiện tại không chính xác.', {
          currentPassword: 'Mật khẩu hiện tại không chính xác.',
        })
      }

      // Mật khẩu mới không được trùng mật khẩu cũ
      const isSameAsOld = await bcrypt.compare(input.newPassword, user.passwordHash)
      if (isSameAsOld) {
        throw new AppError(422, 'PASSWORD_REUSED', 'Mật khẩu mới phải khác mật khẩu hiện tại.', {
          newPassword: 'Mật khẩu mới không được trùng với mật khẩu hiện tại.',
        })
      }
    }

    // 2. Hash mật khẩu mới và lưu
    user.passwordHash = await bcrypt.hash(input.newPassword, 12)
    await user.save()

    // 3. Đăng xuất các thiết bị khác nếu người dùng chọn
    if (input.logoutOtherDevices) {
      const currentHash = currentRefreshToken ? hashToken(currentRefreshToken) : undefined
      await accountRepository.revokeOtherSessions(userId, currentHash)
    }

    return { message: 'Đổi mật khẩu thành công.' }
  },

  async getActiveSessions(userId: string, currentRefreshToken?: string): Promise<SessionItemResponse[]> {
    const sessions = await accountRepository.findActiveSessions(userId)
    const currentHash = currentRefreshToken ? hashToken(currentRefreshToken) : undefined

    const mapped = sessions.map((session) => ({
      id: String(session._id),
      userAgent: session.userAgent || 'Thiết bị không xác định',
      ipAddress: session.ipAddress || 'Không rõ IP',
      lastUsedAt: session.lastUsedAt,
      createdAt: session.createdAt,
      isCurrent: Boolean(currentHash && session.tokenHash === currentHash),
    }))

    return mapped.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))
  },

  async revokeSessionById(
    userId: string,
    sessionId: string,
    currentRefreshToken?: string,
  ): Promise<{ message: string }> {
    const { isValidObjectId } = await import('mongoose')
    if (!isValidObjectId(sessionId)) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Phiên đăng nhập không tồn tại hoặc đã kết thúc.')
    }

    const session = await accountRepository.findActiveSessionById(userId, sessionId)
    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Phiên đăng nhập không tồn tại hoặc đã kết thúc.')
    }

    const currentHash = currentRefreshToken ? hashToken(currentRefreshToken) : undefined
    if (currentHash && session.tokenHash === currentHash) {
      throw new AppError(400, 'CANNOT_REVOKE_CURRENT_SESSION', 'Không thể đăng xuất phiên hiện tại từ mục này.')
    }

    await accountRepository.revokeSessionById(userId, sessionId)
    return { message: 'Đã đăng xuất khỏi thiết bị đã chọn.' }
  },

  async revokeOtherSessions(userId: string, currentRefreshToken?: string): Promise<{ message: string }> {
    const currentHash = currentRefreshToken ? hashToken(currentRefreshToken) : undefined
    await accountRepository.revokeOtherSessions(userId, currentHash)
    return { message: 'Đã đăng xuất khỏi tất cả các thiết bị khác.' }
  },

  async send2faOtp(userId: string): Promise<{ otpId: string; message: string }> {
    const user = await accountRepository.findById(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản.')
    }
    const otpId = await issueOtp(userId, user.email, 'toggle-2fa')
    return { otpId, message: 'Mã xác thực OTP đã được gửi đến email của bạn.' }
  },

  async enable2fa(userId: string, otpId: string, code: string): Promise<{ message: string }> {
    const user = await accountRepository.findById(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản.')
    }
    if (user.twoFactorEnabled) {
      return { message: 'Xác thực 2 bước đã được kích hoạt trước đó.' }
    }
    await verifyOtp(otpId, code, 'toggle-2fa')
    user.twoFactorEnabled = true
    await user.save()
    return { message: 'Kích hoạt xác thực 2 bước (2FA) thành công.' }
  },

  async disable2fa(userId: string, input: Disable2faDto): Promise<{ message: string }> {
    const user = await accountRepository.findUserWithSecrets(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản.')
    }
    if (!user.twoFactorEnabled) {
      return { message: 'Xác thực 2 bước hiện đang tắt.' }
    }

    if (user.passwordHash) {
      if (!input.password) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng nhập mật khẩu xác nhận.', {
          password: 'Vui lòng nhập mật khẩu xác nhận.',
        })
      }
      const isMatch = await bcrypt.compare(input.password, user.passwordHash)
      if (!isMatch) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Mật khẩu xác nhận không chính xác.', {
          password: 'Mật khẩu xác nhận không chính xác.',
        })
      }
    } else {
      const otpCode = (input.code || input.otp)?.trim()
      if (!input.otpId || !otpCode) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng nhập mã OTP để xác nhận tắt 2FA.', {
          code: 'Vui lòng nhập mã OTP để xác nhận tắt 2FA.',
        })
      }
      await verifyOtp(input.otpId, otpCode, 'toggle-2fa')
    }

    user.twoFactorEnabled = false
    await user.save()
    return { message: 'Đã tắt xác thực 2 bước (2FA) thành công.' }
  },

  async unlinkGoogle(userId: string): Promise<{ message: string }> {
    const user = await accountRepository.findUserWithSecrets(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản.')
    }
    if (!user.googleId) {
      throw new AppError(400, 'GOOGLE_NOT_LINKED', 'Tài khoản chưa được liên kết với Google.')
    }
    if (!user.passwordHash) {
      throw new AppError(
        400,
        'PASSWORD_REQUIRED',
        'Không thể hủy liên kết Google vì tài khoản chưa thiết lập mật khẩu. Vui lòng tạo mật khẩu trước khi hủy liên kết.',
      )
    }
    await accountRepository.unlinkGoogle(userId)
    return { message: 'Đã hủy liên kết tài khoản Google thành công.' }
  },

  async sendDeleteAccountOtp(userId: string): Promise<{ otpId: string; message: string }> {
    const user = await accountRepository.findById(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản.')
    }
    if (user.role === 'admin') {
      throw new AppError(403, 'ADMIN_CANNOT_BE_DELETED', 'Không thể xóa tài khoản Quản trị viên hệ thống.')
    }
    const otpId = await issueOtp(userId, user.email, 'delete-account')
    return { otpId, message: 'Mã xác nhận xóa tài khoản đã được gửi đến email của bạn.' }
  },

  async deleteAccount(userId: string, input: DeleteAccountDto): Promise<{ message: string }> {
    const user = await accountRepository.findUserWithSecrets(userId)
    if (!user || user.status !== 'active') {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản.')
    }
    if (user.role === 'admin') {
      throw new AppError(403, 'ADMIN_CANNOT_BE_DELETED', 'Không thể xóa tài khoản Quản trị viên hệ thống.')
    }

    if (!isDeleteConfirmationValid(input.confirmText, user.username)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Cụm từ xác nhận chưa khớp.', {
        confirmText: 'Nhập tên đăng nhập hoặc DELETE/xóa/xóa tài khoản để xác nhận.',
      })
    }

    if (user.passwordHash) {
      if (!input.password) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng nhập mật khẩu hiện tại để xác nhận xóa tài khoản.', {
          password: 'Vui lòng nhập mật khẩu hiện tại để xác nhận xóa tài khoản.',
        })
      }
      const isMatch = await bcrypt.compare(input.password, user.passwordHash)
      if (!isMatch) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Mật khẩu xác nhận không chính xác.', {
          password: 'Mật khẩu xác nhận không chính xác.',
        })
      }
    } else {
      const otpCode = (input.code || input.otp)?.trim()
      if (!input.otpId || !otpCode) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng nhập mã OTP để xác nhận xóa tài khoản.', {
          code: 'Vui lòng nhập mã OTP để xác nhận xóa tài khoản.',
        })
      }
      await verifyOtp(input.otpId, otpCode, 'delete-account')
    }

    await accountRepository.deleteUserAndData(userId)
    return { message: 'Tài khoản của bạn đã được xóa vĩnh viễn thành công.' }
  },
}
