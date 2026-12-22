import path from 'node:path'

import type { RequestHandler } from 'express'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import multer, { MulterError } from 'multer'

import { AppError } from '@/shared/errors/app-error.js'
import { authenticate } from '@/shared/middleware/authenticate.js'
import { requireCsrf } from '@/shared/middleware/csrf.js'
import {
  changePassword,
  checkUsername,
  deleteAccount,
  disable2fa,
  enable2fa,
  getProfile,
  getSessions,
  revokeOtherSessions,
  revokeSession,
  send2faOtp,
  sendDeleteAccountOtp,
  setupProfile,
  unlinkGoogle,
  updateProfile,
  uploadAvatar,
} from '@/modules/account/controllers/account.controller.js'

const ALLOWED_AVATAR_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
  'image/avif',
  'image/tiff',
  'image/bmp',
  'image/x-ms-bmp',
  'image/vnd.adobe.photoshop',
  'application/x-photoshop',
  'image/x-adobe-dng',
  'image/x-canon-cr2',
  'image/x-nikon-nef',
  'image/x-sony-arw',
])

const ALLOWED_AVATAR_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.avif',
  '.tif', '.tiff', '.bmp', '.psd', '.dng', '.cr2', '.cr3', '.nef', '.arw', '.raf', '.orf', '.rw2',
])

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB tối đa
  },
  fileFilter: (_req, file, cb) => {
    const mime = file.mimetype.toLowerCase()
    const ext = path.extname(file.originalname).toLowerCase()
    if (ALLOWED_AVATAR_MIMES.has(mime) || ALLOWED_AVATAR_EXTENSIONS.has(ext)) {
      cb(null, true)
    } else {
      cb(new AppError(422, 'INVALID_FILE_TYPE', 'Định dạng ảnh không được hỗ trợ. Vui lòng chọn JPG, PNG, WebP, GIF, HEIC, AVIF, TIFF, BMP, PSD hoặc ảnh RAW.'))
    }
  },
})

const uploadAvatarMiddleware: RequestHandler = (request, response, next) => {
  upload.single('avatar')(request, response, (error: unknown) => {
    if (error instanceof MulterError) {
      next(
        new AppError(
          400,
          error.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
          error.code === 'LIMIT_FILE_SIZE'
            ? 'Ảnh tải lên tối đa 10MB. Vui lòng chọn ảnh có dung lượng nhỏ hơn.'
            : 'Tệp tải lên không hợp lệ.',
        ),
      )
      return
    }
    next(error)
  })
}

const usernameAvailabilityLimiter = rateLimit({
  windowMs: 60 * 1_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      code: 'USERNAME_CHECK_RATE_LIMITED',
      message: 'Bạn đang kiểm tra tên đăng nhập quá nhanh. Vui lòng thử lại sau ít phút.',
    })
  },
})

export const usersRouter = Router()

usersRouter.use(authenticate)
usersRouter.get('/me', getProfile)
usersRouter.patch('/me', requireCsrf, updateProfile)
usersRouter.delete('/me', requireCsrf, deleteAccount)
usersRouter.put('/me/avatar', requireCsrf, uploadAvatarMiddleware, uploadAvatar)
usersRouter.get('/username-availability', usernameAvailabilityLimiter, checkUsername)
usersRouter.patch('/me/profile-completion', requireCsrf, setupProfile)
usersRouter.put('/me/password', requireCsrf, changePassword)
usersRouter.get('/me/sessions', getSessions)
usersRouter.delete('/me/sessions', requireCsrf, revokeOtherSessions)
usersRouter.delete('/me/sessions/:sessionId', requireCsrf, revokeSession)
usersRouter.post('/me/two-factor-challenges', requireCsrf, send2faOtp)
usersRouter.put('/me/two-factor-authentication', requireCsrf, enable2fa)
usersRouter.delete('/me/two-factor-authentication', requireCsrf, disable2fa)
usersRouter.delete('/me/google-link', requireCsrf, unlinkGoogle)
usersRouter.post('/me/deletion-verifications', requireCsrf, sendDeleteAccountOtp)
