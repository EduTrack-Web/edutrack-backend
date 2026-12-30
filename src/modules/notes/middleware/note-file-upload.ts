import type { RequestHandler } from 'express'
import multer from 'multer'

import { NOTE_FILE_MAX_SIZE_BYTES } from '@/modules/notes/config/notes.config.js'
import { noteFileTooLarge } from '@/modules/notes/services/note-file-storage.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: NOTE_FILE_MAX_SIZE_BYTES, files: 1 } })

export const uploadNoteFile: RequestHandler = (request, response, next) => {
  upload.single('file')(request, response, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') next(noteFileTooLarge())
    else if (error) next(new AppError(400, 'NOTE_FILE_REQUEST_INVALID', 'Không thể đọc tệp tải lên. Vui lòng thử lại.'))
    else next()
  })
}
