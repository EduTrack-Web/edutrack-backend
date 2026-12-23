import type { SafeUser, UserGender, UserType } from '@/modules/auth/types/auth.types.js'

export interface UpdateProfileDto {
  fullName?: string
  username?: string
  phone?: string
  avatarUrl?: string
  userType?: UserType
  gender?: UserGender | ''
  dateOfBirth?: string
  organization?: string
  fieldOfStudy?: string
}

export interface ProfileSetupDto {
  userType?: UserType
  username?: string
  organization?: string
  fieldOfStudy?: string
}

export interface ProfileSetupUserResponse {
  id: string
  fullName: string
  username: string
  userType?: UserType
  organization?: string
  fieldOfStudy?: string
  profileCompleted: boolean
}

export interface UserProfileResponse extends SafeUser {
  lastUsernameChangedAt?: Date | null
  canChangeUsername?: boolean
  daysUntilNextUsernameChange?: number
  hasPassword?: boolean
  isGoogleLinked?: boolean
}

export interface ChangePasswordDto {
  currentPassword?: string
  newPassword: string
  confirmPassword: string
  logoutOtherDevices?: boolean
}

export interface SessionItemResponse {
  id: string
  userAgent?: string
  ipAddress?: string
  lastUsedAt: Date
  createdAt: Date
  isCurrent?: boolean
}

export interface Disable2faDto {
  password?: string
  otpId?: string
  code?: string
  otp?: string
}

export interface DeleteAccountDto {
  password?: string
  otpId?: string
  code?: string
  otp?: string
  /** Cụm từ xác nhận: tên đăng nhập hoặc DELETE/xoa/xóa/xoa tai khoan/xóa tài khoản (US-12). */
  confirmText?: string
}
