import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { createNoteAccessRequestsService } from '@/modules/notes/services/note-access-requests.service.js'
import { createNoteCommentsService } from '@/modules/notes/services/note-comments.service.js'
import { validateNoteImageReferences } from '@/modules/notes/validation/note-content.validation.js'
import { env } from '@/config/env.js'
import { AppError } from '@/shared/errors/app-error.js'

const ownerId = new Types.ObjectId().toString()
const viewerId = new Types.ObjectId().toString()
const commenterId = new Types.ObjectId().toString()
const strangerId = new Types.ObjectId().toString()
const noteId = new Types.ObjectId().toString()
const commentId = new Types.ObjectId().toString()
const requestId = new Types.ObjectId().toString()

test('comments service allows comment/edit/owner, blocks view-only, and broadcasts realtime events', async () => {
  const emittedCreated: string[] = []
  const emittedDeleted: string[] = []
  const service = createNoteCommentsService({
    comments: {
      findByNoteId: async () => [],
      findByIdInNote: async () => ({
        _id: commentId,
        noteId,
        authorId: commenterId,
        content: 'Góp ý mới',
        createdAt: new Date('2026-11-29T07:00:00.000Z'),
      }),
      create: async (_nId, authorId, content, quote = '') => ({
        _id: commentId,
        noteId,
        authorId: { _id: authorId, fullName: 'Minh', username: 'minh' },
        content,
        quote,
        createdAt: new Date('2026-11-29T07:00:00.000Z'),
      }),
      deleteById: async () => ({ deletedCount: 1 }),
      deleteByNoteId: async () => ({ deletedCount: 1 }),
    },
    getNoteAccess: async (userId) => {
      if (userId === commenterId) {
        return {
          note: { _id: noteId, ownerId },
          access: { role: 'comment', canEdit: false, canComment: true, canManageAccess: true, isSharedWithMe: true },
        }
      }
      if (userId === viewerId) {
        return {
          note: { _id: noteId, ownerId },
          access: { role: 'view', canEdit: false, canComment: false, canManageAccess: true, isSharedWithMe: true },
        }
      }
      return null
    },
    emitCreated: (_nId, comment) => emittedCreated.push(comment.id),
    emitDeleted: (_nId, deletedId) => emittedDeleted.push(deletedId),
  })

  await assert.rejects(
    service.createComment(viewerId, noteId, { content: 'Không được phép' }),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'NOTE_COMMENT_FORBIDDEN',
  )

  const created = await service.createComment(commenterId, noteId, {
    content: '  Góp ý mới  ',
    quote: '  Đoạn nội dung   được chọn  ',
  })
  assert.equal(created.content, 'Góp ý mới')
  assert.equal(created.quote, 'Đoạn nội dung được chọn')
  assert.equal(created.canDelete, true)
  assert.deepEqual(emittedCreated, [commentId])

  await assert.rejects(
    service.createComment(commenterId, noteId, { content: '', quote: 'a'.repeat(301) }),
    (error: unknown) => (
      error instanceof AppError
      && error.statusCode === 422
      && Boolean(error.fieldErrors?.content)
      && Boolean(error.fieldErrors?.quote)
    ),
  )

  await assert.rejects(
    service.deleteComment(viewerId, noteId, commentId),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'NOTE_COMMENT_DELETE_FORBIDDEN',
  )

  await service.deleteComment(commenterId, noteId, commentId)
  assert.deepEqual(emittedDeleted, [commentId])
})

test('access requests notify owner, upgrade permissions on approval, and reject redundant requests', async () => {
  const notifications: Array<{ userId: string; title: string }> = []
  const grantedShares: Array<{ userId: string; permission: string }> = []

  const service = createNoteAccessRequestsService({
    requests: {
      findPendingByNoteId: async () => [],
      findByIdInNote: async () => ({
        _id: requestId,
        noteId,
        requesterId: { _id: strangerId, fullName: 'An', username: 'an' },
        requestedPermission: 'edit',
        message: 'Cho mình xin quyền sửa',
        status: 'pending',
        createdAt: new Date('2026-11-29T07:00:00.000Z'),
      }),
      upsertPending: async (_nId, requesterId, requestedPermission, message) => ({
        _id: requestId,
        noteId,
        requesterId: { _id: requesterId, fullName: 'An', username: 'an' },
        requestedPermission,
        message,
        status: 'pending',
        createdAt: new Date('2026-11-29T07:00:00.000Z'),
      }),
      updateStatus: async (_nId, _rId, status) => ({
        _id: requestId,
        noteId,
        requesterId: { _id: strangerId, fullName: 'An', username: 'an' },
        requestedPermission: 'edit',
        message: 'Cho mình xin quyền sửa',
        status,
        createdAt: new Date('2026-11-29T07:00:00.000Z'),
      }),
      deleteByNoteId: async () => ({ deletedCount: 1 }),
    },
    findActiveNote: async () => ({ _id: noteId, ownerId, title: 'Đề cương' }),
    getNoteAccess: async (userId) => {
      if (userId === ownerId) {
        return {
          note: { _id: noteId, ownerId, title: 'Đề cương' },
          access: { role: 'owner', canEdit: true, canComment: true, canManageAccess: true, isSharedWithMe: false },
        }
      }
      if (userId === viewerId) {
        return {
          note: { _id: noteId, ownerId, title: 'Đề cương' },
          access: { role: 'view', canEdit: false, canComment: false, canManageAccess: true, isSharedWithMe: true },
        }
      }
      return null
    },
    findUserById: async () => ({ _id: strangerId, fullName: 'An', username: 'an' }),
    upsertShare: async (_nId, targetId, permission) => {
      grantedShares.push({ userId: targetId, permission })
      return {}
    },
    notify: async (input) => {
      notifications.push({ userId: input.userId, title: input.title })
    },
  })

  const created = await service.createRequest(strangerId, noteId, { message: 'Cho mình xem với' })
  assert.equal(created.requestedPermission, 'view')
  assert.equal(notifications[0]?.userId, ownerId)

  await assert.rejects(
    service.createRequest(viewerId, noteId, { requestedPermission: 'view' }),
    (error: unknown) => error instanceof AppError && error.statusCode === 409 && error.code === 'NOTE_ACCESS_ALREADY_GRANTED',
  )

  const editRequest = await service.createRequest(viewerId, noteId, { requestedPermission: 'edit' })
  assert.equal(editRequest.requestedPermission, 'edit')

  const approved = await service.respondToRequest(ownerId, noteId, requestId, { decision: 'approved', permission: 'comment' })
  assert.equal(approved.status, 'approved')
  assert.deepEqual(grantedShares, [{ userId: strangerId, permission: 'comment' }])
  assert.equal(notifications[notifications.length - 1]?.userId, strangerId)
})

test('validateNoteImageReferences rejects path traversal and mismatched Cloudinary URLs', () => {
  const mutableEnv = env as { cloudinaryCloudName: string | undefined }
  const previousCloudName = mutableEnv.cloudinaryCloudName
  mutableEnv.cloudinaryCloudName = 'demo-cloud'
  try {
    const validDoc = {
      type: 'doc',
      content: [{
        type: 'image',
        attrs: {
          src: `https://res.cloudinary.com/demo-cloud/image/upload/v1700000000/edutrack/notes/${ownerId}/sample_1.png`,
          publicId: `edutrack/notes/${ownerId}/sample_1`,
        },
      }],
    }
    assert.doesNotThrow(() => validateNoteImageReferences(validDoc, ownerId))

    const traversalDoc = {
      type: 'doc',
      content: [{
        type: 'image',
        attrs: {
          src: `https://res.cloudinary.com/demo-cloud/image/upload/v1/edutrack/notes/${ownerId}/../other/secret.png`,
          publicId: `edutrack/notes/${ownerId}/../other/secret`,
        },
      }],
    }
    assert.throws(
      () => validateNoteImageReferences(traversalDoc, ownerId),
      (error: unknown) => error instanceof AppError && error.code === 'INVALID_NOTE_CONTENT',
    )
  } finally {
    mutableEnv.cloudinaryCloudName = previousCloudName
  }
})
