import type { ErrorRequestHandler } from 'express'
import { MulterError } from 'multer'

import { AppError } from '@/shared/errors/app-error.js'

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
    })
    return
  }

  if (error instanceof MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Tệp tải lên vượt quá dung lượng cho phép. Vui lòng chọn tệp nhỏ hơn.'
      : 'Tệp tải lên không hợp lệ.'
    response.status(400).json({
      success: false,
      code: error.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
      message,
    })
    return
  }

  console.error('Unhandled server error', error instanceof Error ? error.message : 'Unknown error')
  response.status(500).json({
    success: false,
    code: 'INTERNAL_SERVER_ERROR',
    message: 'Hệ thống đang gặp sự cố, vui lòng thử lại sau.',
  })
}
