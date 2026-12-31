import type { RequestHandler } from 'express'

import { chatAttachmentsService } from '@/modules/chat/services/chat-attachments.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { sendRemoteFile } from '@/shared/utils/send-file.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const pathValue = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

export const getChatAttachment: RequestHandler = async (request, response) => {
  const result = await chatAttachmentsService.fetchAuthorizedAttachment(
    userIdFrom(response.locals),
    pathValue(request.params.attachmentId),
  )

  const dispositionType =
    request.query.download === '1' || result.resourceType !== 'image' ? 'attachment' : 'inline'
  await sendRemoteFile(response, result, dispositionType)
}
