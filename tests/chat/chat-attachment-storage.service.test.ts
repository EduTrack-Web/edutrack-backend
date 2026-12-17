import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  CHAT_ATTACHMENT_MAX_BYTES,
  chatAttachmentStorageService,
} from '@/modules/chat/services/chat-attachment-storage.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const makeMulterFile = (overrides: Partial<Express.Multer.File>): Express.Multer.File => ({
  fieldname: 'file',
  originalname: 'sample.png',
  encoding: '7bit',
  mimetype: 'image/png',
  size: 16,
  destination: '',
  filename: '',
  path: '',
  buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
  stream: undefined as unknown as Express.Multer.File['stream'],
  ...overrides,
})

describe('chatAttachmentStorageService.validateFile', () => {
  test('accepts valid PNG, PDF, and DOCX files when extension, MIME type, size, and signature match', () => {
    const pngMeta = chatAttachmentStorageService.validateFile(makeMulterFile({}))
    assert.equal(pngMeta.mimeType, 'image/png')
    assert.equal(pngMeta.resourceType, 'image')

    const pdfMeta = chatAttachmentStorageService.validateFile(
      makeMulterFile({
        originalname: 'notes.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7\n'),
      }),
    )
    assert.equal(pdfMeta.mimeType, 'application/pdf')
    assert.equal(pdfMeta.resourceType, 'raw')

    const docxBuffer = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from('word/document.xml', 'ascii'),
    ])
    const docxMeta = chatAttachmentStorageService.validateFile(
      makeMulterFile({
        originalname: 'assignment.docx',
        mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: docxBuffer,
        size: docxBuffer.length,
      }),
    )
    assert.equal(
      docxMeta.mimeType,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )
  })

  test('rejects files whose MIME type mismatches the extension even when binary signature matches', () => {
    assert.throws(
      () =>
        chatAttachmentStorageService.validateFile(
          makeMulterFile({
            originalname: 'photo.png',
            mimetype: 'text/plain',
          }),
        ),
      (err: unknown) => err instanceof AppError && err.code === 'UNSUPPORTED_ATTACHMENT_TYPE',
    )
  })

  test('rejects files whose binary signature mismatches the extension and MIME type', () => {
    assert.throws(
      () =>
        chatAttachmentStorageService.validateFile(
          makeMulterFile({
            originalname: 'fake.pdf',
            mimetype: 'application/pdf',
            buffer: Buffer.from('not-a-pdf'),
          }),
        ),
      (err: unknown) => err instanceof AppError && err.code === 'ATTACHMENT_SIGNATURE_MISMATCH',
    )
  })

  test('rejects empty files and files exceeding 25MB', () => {
    assert.throws(
      () =>
        chatAttachmentStorageService.validateFile(
          makeMulterFile({
            size: 0,
            buffer: Buffer.alloc(0),
          }),
        ),
      (err: unknown) => err instanceof AppError && err.code === 'INVALID_ATTACHMENT',
    )

    assert.throws(
      () =>
        chatAttachmentStorageService.validateFile(
          makeMulterFile({
            size: CHAT_ATTACHMENT_MAX_BYTES + 1,
          }),
        ),
      (err: unknown) => err instanceof AppError && err.code === 'ATTACHMENT_TOO_LARGE',
    )
  })
})
