import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import type { Response } from 'express'

interface RemoteFile {
  originalName: string
  mimeType: string
  streamResponse: globalThis.Response
}

export const sendRemoteFile = async (
  response: Response,
  file: RemoteFile,
  dispositionType: 'inline' | 'attachment',
): Promise<void> => {
  const asciiFallback = file.originalName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_')
  const encodedName = encodeURIComponent(file.originalName)

  response.setHeader('Content-Type', file.mimeType)
  response.setHeader(
    'Content-Disposition',
    `${dispositionType}; filename="${asciiFallback || 'attachment'}"; filename*=UTF-8''${encodedName}`,
  )
  response.setHeader('Cache-Control', 'private, max-age=300')

  if (file.streamResponse.body) {
    Readable.fromWeb(file.streamResponse.body as unknown as WebReadableStream).pipe(response)
    return
  }

  response.send(Buffer.from(await file.streamResponse.arrayBuffer()))
}
