import { isValidObjectId } from 'mongoose'

import { NOTE_BULK_MAX_COUNT } from '@/modules/notes/config/notes.config.js'
import { AppError } from '@/shared/errors/app-error.js'

export const requireNoteIds = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0 || value.length > NOTE_BULK_MAX_COUNT
    || !value.every((id): id is string => typeof id === 'string' && isValidObjectId(id))) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      noteIds: `Chỉ chọn được từ 1 đến ${NOTE_BULK_MAX_COUNT} ghi chú mỗi lần.`,
    })
  }
  return [...new Set(value)]
}
