import type { NextFunction, Request, Response } from 'express'
import multer, { type StorageEngine } from 'multer'
import path from 'node:path'

import { cloudinary, isCloudinaryConfigured } from '@/shared/config/cloudinary.config.js'
import { AppError } from '@/shared/errors/app-error.js'

export const CHAT_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024
export const CHAT_ATTACHMENT_MAX_TOTAL_BYTES = 50 * 1024 * 1024
export const CHAT_ATTACHMENT_MAX_COUNT = 10

export interface ValidatedAttachmentMeta {
  extension: string
  mimeType: string
  resourceType: 'image' | 'raw'
  originalName: string
  sizeBytes: number
}

interface AllowedExtensionRule {
  mimeType: string
  acceptedMimeTypes: readonly string[]
  requireExplicitMime: boolean
  resourceType: 'image' | 'raw'
}

const ALLOWED_EXTENSION_MAP: Readonly<Record<string, AllowedExtensionRule>> = {
  '.jpg': {
    mimeType: 'image/jpeg',
    acceptedMimeTypes: ['image/jpeg', 'image/pjpeg'],
    requireExplicitMime: true,
    resourceType: 'image',
  },
  '.jpeg': {
    mimeType: 'image/jpeg',
    acceptedMimeTypes: ['image/jpeg', 'image/pjpeg'],
    requireExplicitMime: true,
    resourceType: 'image',
  },
  '.png': {
    mimeType: 'image/png',
    acceptedMimeTypes: ['image/png'],
    requireExplicitMime: true,
    resourceType: 'image',
  },
  '.webp': {
    mimeType: 'image/webp',
    acceptedMimeTypes: ['image/webp'],
    requireExplicitMime: true,
    resourceType: 'image',
  },
  '.gif': {
    mimeType: 'image/gif',
    acceptedMimeTypes: ['image/gif'],
    requireExplicitMime: true,
    resourceType: 'image',
  },
  '.pdf': {
    mimeType: 'application/pdf',
    acceptedMimeTypes: ['application/pdf'],
    requireExplicitMime: true,
    resourceType: 'raw',
  },
  '.docx': {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    acceptedMimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    requireExplicitMime: false,
    resourceType: 'raw',
  },
  '.pptx': {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    acceptedMimeTypes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    requireExplicitMime: false,
    resourceType: 'raw',
  },
}

const isJpegBuffer = (buf: Buffer): boolean =>
  buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff

const isPngBuffer = (buf: Buffer): boolean =>
  buf.length >= 8 &&
  buf[0] === 0x89 &&
  buf[1] === 0x50 &&
  buf[2] === 0x4e &&
  buf[3] === 0x47 &&
  buf[4] === 0x0d &&
  buf[5] === 0x0a &&
  buf[6] === 0x1a &&
  buf[7] === 0x0a

const isWebpBuffer = (buf: Buffer): boolean =>
  buf.length >= 12 &&
  buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
  buf.subarray(8, 12).toString('ascii') === 'WEBP'

const isGifBuffer = (buf: Buffer): boolean => {
  if (buf.length < 6) return false
  const header = buf.subarray(0, 6).toString('ascii')
  return header === 'GIF87a' || header === 'GIF89a'
}

const isPdfBuffer = (buf: Buffer): boolean =>
  buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-'

const isZipContainer = (buf: Buffer): boolean =>
  buf.length >= 4 &&
  buf[0] === 0x50 &&
  buf[1] === 0x4b &&
  (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)

const matchesExtensionSignature = (ext: string, buf: Buffer): boolean => {
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return isJpegBuffer(buf)
    case '.png':
      return isPngBuffer(buf)
    case '.webp':
      return isWebpBuffer(buf)
    case '.gif':
      return isGifBuffer(buf)
    case '.pdf':
      return isPdfBuffer(buf)
    case '.docx':
      return isZipContainer(buf) && buf.includes(Buffer.from('word/', 'ascii'))
    case '.pptx':
      return isZipContainer(buf) && buf.includes(Buffer.from('ppt/', 'ascii'))
    default:
      return false
  }
}

const decodeMulterFileName = (rawName: string): string => {
  if (!rawName) return ''
  let hasHighLatin1 = false
  for (let i = 0; i < rawName.length; i += 1) {
    const code = rawName.charCodeAt(i)
    if (code > 0xff) return rawName.normalize('NFC')
    if (code >= 0x80) hasHighLatin1 = true
  }
  if (!hasHighLatin1) return rawName
  const decoded = Buffer.from(rawName, 'latin1').toString('utf8')
  return decoded.includes('\uFFFD') ? rawName : decoded.normalize('NFC')
}

const sanitizeFileName = (rawName: string): string => {
  const decoded = decodeMulterFileName(rawName)
  const base = path.basename(decoded || 'tep-dinh-kem').replace(/[\r\n\0]/g, '').trim()
  return (base || 'tep-dinh-kem').slice(0, 255)
}

const attachmentError = (code: string, message: string): AppError =>
  new AppError(422, code, message, { file: message })

const fileTooLarge = (): AppError =>
  attachmentError('ATTACHMENT_TOO_LARGE', 'Dung lượng tệp không được vượt quá 50MB.')

const totalTooLarge = (): AppError =>
  attachmentError('ATTACHMENTS_TOTAL_TOO_LARGE', 'Tổng dung lượng các tệp trong một lần gửi không được vượt quá 50MB.')

const tooManyAttachments = (): AppError =>
  attachmentError('TOO_MANY_ATTACHMENTS', `Chỉ được gửi tối đa ${CHAT_ATTACHMENT_MAX_COUNT} tệp trong một lần.`)

const receivedBytes = new WeakMap<object, number>()

// Đếm dồn dung lượng ngay khi nhận để không giữ quá 50MB trong bộ nhớ.
const boundedMemoryStorage: StorageEngine = {
  _handleFile(request, file, callback) {
    const chunks: Buffer[] = []
    let size = 0
    let isRejected = false
    file.stream.on('data', (chunk: Buffer) => {
      if (isRejected) return
      const total = (receivedBytes.get(request) ?? 0) + chunk.length
      receivedBytes.set(request, total)
      size += chunk.length
      if (total > CHAT_ATTACHMENT_MAX_TOTAL_BYTES) {
        isRejected = true
        chunks.length = 0
        callback(size > CHAT_ATTACHMENT_MAX_BYTES ? fileTooLarge() : totalTooLarge())
        return
      }
      chunks.push(chunk)
    })
    file.stream.on('error', (error: Error) => { if (!isRejected) callback(error) })
    file.stream.on('end', () => { if (!isRejected) callback(null, { buffer: Buffer.concat(chunks, size), size }) })
  },
  _removeFile(_request, file, callback) {
    delete (file as Partial<Express.Multer.File>).buffer
    callback(null)
  },
}

const multerUpload = multer({
  storage: boundedMemoryStorage,
  limits: { fileSize: CHAT_ATTACHMENT_MAX_BYTES },
}).fields([{ name: 'file', maxCount: 1 }, { name: 'files', maxCount: CHAT_ATTACHMENT_MAX_COUNT }])

export const chatAttachmentsFrom = (request: Request): Express.Multer.File[] => {
  if (!request.files || Array.isArray(request.files)) return []
  return [...(request.files.file ?? []), ...(request.files.files ?? [])]
}

const toAttachmentError = (error: unknown): unknown => {
  if (error instanceof AppError) return error
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    return fileTooLarge()
  }
  if (error instanceof multer.MulterError && error.code === 'LIMIT_UNEXPECTED_FILE' && error.field === 'files') {
    return tooManyAttachments()
  }
  return new AppError(422, 'INVALID_ATTACHMENT', 'Không thể đọc tệp tải lên. Vui lòng thử lại.', {
    file: 'Không thể đọc tệp tải lên.',
  })
}

export const parseOptionalChatAttachment = (
  request: Request,
  response: Response,
  next: NextFunction,
): void => {
  if (!request.is('multipart/form-data')) {
    next()
    return
  }

  multerUpload(request, response, (error: unknown) => {
    if (error) next(toAttachmentError(error))
    else if (chatAttachmentsFrom(request).length > CHAT_ATTACHMENT_MAX_COUNT) next(tooManyAttachments())
    else next()
  })
}

export const chatAttachmentStorageService = {
  validateFile(file: Express.Multer.File): ValidatedAttachmentMeta {
    if (!file.buffer || file.size <= 0) {
      throw new AppError(422, 'INVALID_ATTACHMENT', 'Tệp đính kèm rỗng hoặc không hợp lệ.', {
        file: 'Tệp đính kèm rỗng hoặc không hợp lệ.',
      })
    }
    if (file.size > CHAT_ATTACHMENT_MAX_BYTES) {
      throw new AppError(422, 'ATTACHMENT_TOO_LARGE', 'Dung lượng tệp không được vượt quá 50MB.', {
        file: 'Dung lượng tệp không được vượt quá 50MB.',
      })
    }

    const originalName = sanitizeFileName(file.originalname)
    const ext = path.extname(originalName).toLowerCase()
    const allowed = ALLOWED_EXTENSION_MAP[ext]
    if (!allowed) {
      throw new AppError(
        422,
        'UNSUPPORTED_ATTACHMENT_TYPE',
        'Định dạng tệp không được hỗ trợ. Chỉ chấp nhận hình ảnh, PDF, DOCX hoặc PPTX.',
        {
          file: 'Định dạng tệp không được hỗ trợ. Chỉ chấp nhận hình ảnh, PDF, DOCX hoặc PPTX.',
        },
      )
    }

    const normalizedMime = (file.mimetype ?? '').trim().toLowerCase()
    const isFallbackBinaryMime = !normalizedMime || normalizedMime === 'application/octet-stream'
    const isMimeAllowed = allowed.requireExplicitMime
      ? allowed.acceptedMimeTypes.includes(normalizedMime)
      : isFallbackBinaryMime || allowed.acceptedMimeTypes.includes(normalizedMime)
    if (!isMimeAllowed) {
      throw new AppError(
        422,
        'UNSUPPORTED_ATTACHMENT_TYPE',
        'Định dạng tệp không được hỗ trợ. Chỉ chấp nhận hình ảnh, PDF, DOCX hoặc PPTX.',
        {
          file: 'Định dạng tệp không được hỗ trợ. Chỉ chấp nhận hình ảnh, PDF, DOCX hoặc PPTX.',
        },
      )
    }

    if (!matchesExtensionSignature(ext, file.buffer)) {
      throw new AppError(
        422,
        'ATTACHMENT_SIGNATURE_MISMATCH',
        'Tệp không hợp lệ hoặc phần mở rộng không khớp định dạng thực tế.',
        {
          file: 'Tệp không hợp lệ hoặc phần mở rộng không khớp định dạng thực tế.',
        },
      )
    }

    return {
      extension: ext,
      mimeType: allowed.mimeType,
      resourceType: allowed.resourceType,
      originalName,
      sizeBytes: file.size,
    }
  },

  async uploadFile(
    file: Express.Multer.File,
    meta: ValidatedAttachmentMeta,
  ): Promise<{ publicId: string; url: string; resourceType: 'image' | 'raw' }> {
    if (!isCloudinaryConfigured) {
      throw new AppError(
        503,
        'ATTACHMENT_STORAGE_NOT_CONFIGURED',
        'Dịch vụ lưu trữ tệp chưa được cấu hình.',
      )
    }

    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: 'edutrack/chat-attachments',
          resource_type: meta.resourceType,
          use_filename: false,
          unique_filename: true,
        },
        (error, result) => {
          if (error || !result?.public_id || !result.secure_url) {
            reject(
              new AppError(
                502,
                'ATTACHMENT_UPLOAD_FAILED',
                'Không thể tải tệp lên dịch vụ lưu trữ. Vui lòng thử lại.',
              ),
            )
            return
          }
          resolve({
            publicId: result.public_id,
            url: result.secure_url,
            resourceType: meta.resourceType,
          })
        },
      )
      uploadStream.end(file.buffer)
    })
  },

  async deleteFile(publicId: string, resourceType: 'image' | 'raw'): Promise<void> {
    if (!isCloudinaryConfigured || !publicId) return
    try {
      await cloudinary.uploader.destroy(publicId, { resource_type: resourceType })
    } catch {
      // Best-effort cleanup
    }
  },
}
