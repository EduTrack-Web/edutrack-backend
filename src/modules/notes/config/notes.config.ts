export const NOTE_DEFAULT_TITLE = 'Ghi chú không tiêu đề'
export const NOTE_TITLE_MAX_LENGTH = 200
export const NOTE_CONTENT_MAX_BYTES = 500 * 1024
export const NOTE_CONTENT_MAX_DEPTH = 20
export const NOTE_CONTENT_MAX_NODES = 10_000
export const NOTE_CONTENT_FORMAT = 2
export const NOTE_INDENT_MAX = 6
export const NOTE_LINK_MAX_LENGTH = 2_048
export const NOTE_FORMULA_MAX_LENGTH = 2_000
export const NOTE_TABLE_MAX_ROWS = 100
export const NOTE_TABLE_MAX_COLUMNS = 20

export const NOTE_TRASH_RETENTION_DAYS = 30
export const NOTE_TRASH_RETENTION_MS = NOTE_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000
export const NOTE_PURGE_BATCH_SIZE = 50

export const NOTE_TAG_NAME_MAX_LENGTH = 50
export const NOTE_TAG_MAX_PER_NOTE = 10
export const NOTE_TAG_DEFAULT_COLOR = '#548383'
export const NOTE_TAG_COLOR_PATTERN = /^#[0-9a-f]{6}$/i

export const NOTE_FOLDER_NAME_MAX_LENGTH = 60
export const NOTE_FOLDER_MAX_DEPTH = 5
export const NOTE_FOLDER_MAX_COUNT = 200
export const NOTE_BULK_MAX_COUNT = 200

export const NOTE_LIST_VIEW_VALUES = ['all', 'tags', 'folders'] as const
export type NoteListView = (typeof NOTE_LIST_VIEW_VALUES)[number]

export const NOTE_SEARCH_QUERY_MAX_LENGTH = 100
export const NOTE_SHARE_SEARCH_MIN_LENGTH = 2
export const NOTE_SHARE_SEARCH_LIMIT = 10

export const NOTE_BACKGROUND_VALUES = ['default', 'white', 'navy', 'blue', 'mint', 'yellow', 'rose', 'lavender'] as const
export type NoteBackground = (typeof NOTE_BACKGROUND_VALUES)[number]

export const NOTE_IMAGE_MAX_SIZE_MB = 10
export const NOTE_IMAGE_MAX_SIZE_BYTES = NOTE_IMAGE_MAX_SIZE_MB * 1024 * 1024
export const NOTE_IMAGE_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const NOTE_IMAGE_ALLOWED_FORMATS = ['jpg', 'jpeg', 'png', 'webp'] as const

export const NOTE_IMAGE_ERROR_MESSAGES = {
  tooLarge: `Dung lượng ảnh không được vượt quá ${NOTE_IMAGE_MAX_SIZE_MB} MB.`,
  unsupportedType: 'Ảnh phải có định dạng JPEG, PNG hoặc WebP.',
  invalidContent: 'Nội dung tệp không khớp với định dạng ảnh được hỗ trợ.',
} as const

export const NOTE_FILE_MAX_SIZE_MB = 10
export const NOTE_FILE_MAX_SIZE_BYTES = NOTE_FILE_MAX_SIZE_MB * 1024 * 1024
export const NOTE_FILE_MAX_PER_NOTE = 30
export const NOTE_FILE_MIME_TYPES: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

export type NoteImageMimeType = (typeof NOTE_IMAGE_ALLOWED_MIME_TYPES)[number]
export type NoteImageFormat = (typeof NOTE_IMAGE_ALLOWED_FORMATS)[number]
