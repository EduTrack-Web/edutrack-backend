import type { ErrorRequestHandler } from 'express'
import { MulterError } from 'multer'

import { AppError } from '@/shared/errors/app-error.js'

const BODY_PARSER_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  'entity.too.large': { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Dữ liệu gửi lên vượt quá dung lượng cho phép.' },
  'entity.parse.failed': { status: 400, code: 'INVALID_JSON', message: 'Dữ liệu gửi lên không đúng định dạng.' },
}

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

  const bodyError = BODY_PARSER_ERRORS[(error as { type?: string } | null)?.type ?? '']
  if (bodyError) {
    response.status(bodyError.status).json({ success: false, code: bodyError.code, message: bodyError.message })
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
