import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import type { RequestHandler } from 'express'

import { chatAttachmentsService } from '@/modules/chat/services/chat-attachments.service.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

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
  const asciiFallback = result.originalName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_')
  const encodedName = encodeURIComponent(result.originalName)

  response.setHeader('Content-Type', result.mimeType)
  response.setHeader(
    'Content-Disposition',
    `${dispositionType}; filename="${asciiFallback || 'attachment'}"; filename*=UTF-8''${encodedName}`,
  )
  response.setHeader('Cache-Control', 'private, max-age=300')

  if (result.streamResponse.body) {
    Readable.fromWeb(result.streamResponse.body as unknown as WebReadableStream).pipe(response)
    return
  }

  const buffer = Buffer.from(await result.streamResponse.arrayBuffer())
  response.send(buffer)
}
