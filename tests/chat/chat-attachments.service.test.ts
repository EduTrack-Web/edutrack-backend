import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { ChatAttachmentModel } from '@/modules/chat/models/chat-attachment.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { UserBlockModel } from '@/modules/chat/models/user-block.model.js'
import { chatAttachmentStorageService } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { chatAttachmentsService, toChatMessageAttachment } from '@/modules/chat/services/chat-attachments.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const leanResult = <T>(value: T) => ({ lean: async () => value })

test('toChatMessageAttachment and uploadAndPersistAttachment handle persistence and rollback on failure', async (t) => {
  assert.equal(toChatMessageAttachment(null), undefined)
  const attId = new Types.ObjectId()
  const mapped = toChatMessageAttachment({
    _id: attId,
    originalName: 'slides.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    resourceType: 'raw',
  })
  assert.deepEqual(mapped, {
    id: attId.toString(),
    originalName: 'slides.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    kind: 'file',
  })

  let deletedPublicId = ''
  t.mock.method(chatAttachmentStorageService, 'uploadFile', async () => ({
    publicId: 'edutrack/chat-attachments/att-1',
    resourceType: 'image' as const,
    url: 'https://res.cloudinary.com/demo/image/upload/att-1.png',
  }))
  t.mock.method(chatAttachmentStorageService, 'deleteFile', async (pubId: string) => {
    deletedPublicId = pubId
  })

  // DB failure rolls back Cloudinary upload immediately.
  t.mock.method(ChatAttachmentModel, 'create', async () => {
    throw new Error('Mongo duplicate')
  })
  await assert.rejects(
    chatAttachmentsService.uploadAndPersistAttachment({
      ownerId: new Types.ObjectId().toString(),
      conversationType: 'group',
      conversationId: new Types.ObjectId().toString(),
      file: { originalname: 'a.png', mimetype: 'image/png', size: 10, buffer: Buffer.from([]) } as Express.Multer.File,
      meta: { originalName: 'a.png', mimeType: 'image/png', extension: '.png', sizeBytes: 10, resourceType: 'image' },
    }),
    (err: unknown) => err instanceof AppError && err.statusCode === 500 && err.code === 'ATTACHMENT_PERSIST_FAILED',
  )
  assert.equal(deletedPublicId, 'edutrack/chat-attachments/att-1')

  // Success returns rollback callback cleaning DB + Cloudinary.
  deletedPublicId = ''
  let deletedFromDb = false
  t.mock.method(ChatAttachmentModel, 'create', async () => ({
    toObject: () => ({
      _id: attId,
      originalName: 'a.png',
      mimeType: 'image/png',
      sizeBytes: 10,
      resourceType: 'image',
    }),
  }))
  t.mock.method(ChatAttachmentModel, 'deleteOne', async () => {
    deletedFromDb = true
    return { acknowledged: true, deletedCount: 1 }
  })
  const uploaded = await chatAttachmentsService.uploadAndPersistAttachment({
    ownerId: new Types.ObjectId().toString(),
    conversationType: 'group',
    conversationId: new Types.ObjectId().toString(),
    file: { originalname: 'a.png', mimetype: 'image/png', size: 10, buffer: Buffer.from([]) } as Express.Multer.File,
    meta: { originalName: 'a.png', extension: '.png', mimeType: 'image/png', sizeBytes: 10, resourceType: 'image' },
  })
  assert.equal(uploaded.attachment.kind, 'image')
  await uploaded.rollback()
  assert.equal(deletedFromDb, true)
  assert.equal(deletedPublicId, 'edutrack/chat-attachments/att-1')
})

test('fetchAuthorizedAttachment enforces group/direct/block permissions and proxies upstream streams', async (t) => {
  const userId = new Types.ObjectId().toString()
  const otherId = new Types.ObjectId().toString()
  const attId = new Types.ObjectId().toString()
  const convId = new Types.ObjectId().toString()

  await assert.rejects(
    chatAttachmentsService.fetchAuthorizedAttachment(userId, 'bad-id'),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'ATTACHMENT_NOT_FOUND',
  )

  t.mock.method(ChatAttachmentModel, 'findById', () => leanResult(null) as never)
  await assert.rejects(
    chatAttachmentsService.fetchAuthorizedAttachment(userId, attId),
    (err: unknown) => err instanceof AppError && err.code === 'ATTACHMENT_NOT_FOUND',
  )

  // Group non-member blocked.
  t.mock.method(ChatAttachmentModel, 'findById', () =>
    leanResult({
      _id: attId,
      conversationType: 'group',
      conversationId: convId,
      url: 'https://res.cloudinary.com/demo/raw/upload/doc.pdf',
      originalName: 'doc.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 100,
      resourceType: 'raw',
    }) as never,
  )
  t.mock.method(ChatGroupModel, 'findOne', () => leanResult({ _id: convId }) as never)
  t.mock.method(ChatGroupMemberModel, 'findOne', () => leanResult(null) as never)
  await assert.rejects(
    chatAttachmentsService.fetchAuthorizedAttachment(userId, attId),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'ATTACHMENT_ACCESS_DENIED',
  )

  // Direct blocked pair denied.
  t.mock.method(ChatAttachmentModel, 'findById', () =>
    leanResult({
      _id: attId,
      conversationType: 'direct',
      conversationId: convId,
      url: 'https://res.cloudinary.com/demo/raw/upload/doc.pdf',
      originalName: 'doc.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 100,
      resourceType: 'raw',
    }) as never,
  )
  t.mock.method(FriendshipModel, 'findOne', () => leanResult({ _id: convId, userAId: userId, userBId: otherId }) as never)
  t.mock.method(UserBlockModel, 'findOne', () => leanResult({ _id: new Types.ObjectId() }) as never)
  await assert.rejects(
    chatAttachmentsService.fetchAuthorizedAttachment(userId, attId),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'ATTACHMENT_ACCESS_DENIED',
  )

  // Valid unblocked direct access proxies upstream 200.
  t.mock.method(UserBlockModel, 'findOne', () => leanResult(null) as never)
  t.mock.method(globalThis, 'fetch', async () => new Response('pdf-bytes', { status: 200 }))
  const proxied = await chatAttachmentsService.fetchAuthorizedAttachment(userId, attId)
  assert.equal(proxied.originalName, 'doc.pdf')
  assert.equal(await proxied.streamResponse.text(), 'pdf-bytes')

  // Upstream 404 maps to ATTACHMENT_NOT_FOUND.
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }))
  await assert.rejects(
    chatAttachmentsService.fetchAuthorizedAttachment(userId, attId),
    (err: unknown) => err instanceof AppError && err.statusCode === 404,
  )
})
