import { chatAttachmentStorageService } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { validateCreateChatMessage } from '@/modules/chat/validations/chat-messages.validation.js'

export interface ChatMessageBatchPart {
  input: unknown
  file?: Express.Multer.File
}

// Mỗi tệp là một tin nhắn; kiểm tra hết cả lô trước khi gửi tin đầu tiên.
export const splitChatMessageBatch = (
  body: unknown,
  files: readonly Express.Multer.File[],
): ChatMessageBatchPart[] => {
  if (files.length <= 1) return [{ input: body, ...(files[0] ? { file: files[0] } : {}) }]
  const base = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
  const parts = files.map((file, index) => ({
    file,
    input: index === 0 ? base : { clientMessageId: `${String(base.clientMessageId ?? '')}_${index}` },
  }))
  for (const part of parts) {
    validateCreateChatMessage(part.input, { hasAttachment: true })
    chatAttachmentStorageService.validateFile(part.file)
  }
  return parts
}
