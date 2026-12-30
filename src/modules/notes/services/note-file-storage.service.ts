import path from 'node:path'

import { NOTE_FILE_MAX_SIZE_MB, NOTE_FILE_MIME_TYPES } from '@/modules/notes/config/notes.config.js'
import { cloudinary, isCloudinaryConfigured } from '@/shared/config/cloudinary.config.js'
import { AppError } from '@/shared/errors/app-error.js'
import { isPdfBuffer, isZipContainer, sanitizeFileName } from '@/shared/utils/upload-file.js'

const FILE_FETCH_TIMEOUT_MS = 15_000

export interface UploadedNoteFile {
  buffer: Buffer
  originalname: string
  size: number
}

export interface ValidatedNoteFile {
  originalName: string
  mimeType: string
  sizeBytes: number
  resourceType: 'raw' | 'video'
}

const officeFolders: Readonly<Record<string, string>> = { '.docx': 'word/', '.pptx': 'ppt/', '.xlsx': 'xl/' }

const matchesSignature = (extension: string, buffer: Buffer): boolean => {
  if (extension === '.pdf') return isPdfBuffer(buffer)
  if (extension === '.mp4') return buffer.subarray(4, 8).toString('ascii') === 'ftyp'
  if (extension === '.webm') {
    return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && buffer.subarray(0, 64).includes('webm')
  }
  const folder = officeFolders[extension]
  return folder !== undefined && isZipContainer(buffer) && buffer.includes(folder)
}

const fileError = (code: string, message: string): AppError => new AppError(422, code, message, { file: message })

export const noteFileTooLarge = (): AppError =>
  fileError('NOTE_FILE_TOO_LARGE', `Dung lượng tệp không được vượt quá ${NOTE_FILE_MAX_SIZE_MB} MB.`)

export const noteFileStorageService = {
  validate(file: UploadedNoteFile | undefined): ValidatedNoteFile {
    if (!file || file.size <= 0) throw fileError('NOTE_FILE_REQUIRED', 'Vui lòng chọn tệp để tải lên.')
    const originalName = sanitizeFileName(file.originalname)
    const extension = path.extname(originalName).toLowerCase()
    const mimeType = NOTE_FILE_MIME_TYPES[extension]
    if (!mimeType) {
      throw fileError('NOTE_FILE_TYPE_NOT_SUPPORTED', 'Chỉ nhận tệp PDF, DOCX, PPTX, XLSX và video MP4, WebM.')
    }
    if (!matchesSignature(extension, file.buffer)) {
      throw fileError('NOTE_FILE_CONTENT_INVALID', 'Nội dung tệp không khớp với phần đuôi của tên tệp.')
    }
    return { originalName, mimeType, sizeBytes: file.size, resourceType: mimeType.startsWith('video/') ? 'video' : 'raw' }
  },

  async upload(buffer: Buffer, resourceType: 'raw' | 'video'): Promise<{ publicId: string; url: string }> {
    if (!isCloudinaryConfigured) {
      throw new AppError(503, 'NOTE_FILE_STORAGE_NOT_CONFIGURED', 'Dịch vụ lưu trữ tệp chưa được cấu hình.')
    }
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: 'edutrack/note-files', resource_type: resourceType, use_filename: false, unique_filename: true },
        (error, result) => {
          if (error || !result?.public_id || !result.secure_url) {
            reject(new AppError(502, 'NOTE_FILE_UPLOAD_FAILED', 'Không thể tải tệp lên lúc này. Vui lòng thử lại.'))
            return
          }
          resolve({ publicId: result.public_id, url: result.secure_url })
        },
      )
      stream.end(buffer)
    })
  },

  async download(url: string): Promise<globalThis.Response> {
    const unavailable = () => new AppError(502, 'NOTE_FILE_FETCH_FAILED', 'Không thể tải tệp lúc này. Vui lòng thử lại.')
    let upstream: globalThis.Response
    try {
      upstream = await fetch(url, { signal: AbortSignal.timeout(FILE_FETCH_TIMEOUT_MS) })
    } catch {
      throw unavailable()
    }
    if (!upstream.ok) throw unavailable()
    return upstream
  },

  async remove(publicId: string, resourceType: 'raw' | 'video'): Promise<void> {
    if (isCloudinaryConfigured) await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true })
  },
}
