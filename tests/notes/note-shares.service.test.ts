import assert from 'node:assert/strict'
import test from 'node:test'

import { Types } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  createNoteSharesService,
  type NoteSharesRepositoryContract,
  type NotesAccessRepositoryContract,
} from '@/modules/notes/services/note-shares.service.js'

const ownerId = new Types.ObjectId().toString()
const collaboratorId = new Types.ObjectId().toString()
const targetId = new Types.ObjectId().toString()
const noteId = new Types.ObjectId().toString()

const noteRepository: NotesAccessRepositoryContract = {
  findActiveNoteById: async () => ({ _id: noteId, ownerId }),
}

const createRepository = (
  overrides: Partial<NoteSharesRepositoryContract> = {},
): NoteSharesRepositoryContract => ({
  findShare: async () => null,
  findSharedNoteIds: async () => [],
  findSharesForUser: async () => [],
  findSharesByNoteId: async () => [],
  searchActiveUsers: async () => [],
  findActiveUserById: async () => null,
  findUserById: async () => ({ _id: ownerId, fullName: 'Owner', username: 'owner' }),
  upsertShare: async () => ({}),
  deleteShare: async () => ({}),
  deleteSharesForNote: async () => ({}),
  ...overrides,
})

test('grants direct edit collaborators permission to manage access and denies view/comment', async () => {
  const viewService = createNoteSharesService(createRepository({
    findShare: async () => ({ noteId, userId: collaboratorId, permission: 'view' }),
  }), noteRepository)

  const viewAccess = await viewService.getNoteAccess(collaboratorId, noteId)
  assert.deepEqual(viewAccess?.access, {
    role: 'view',
    canEdit: false,
    canComment: false,
    canManageAccess: false,
    isSharedWithMe: true,
  })

  const commentService = createNoteSharesService(createRepository({
    findShare: async () => ({ noteId, userId: collaboratorId, permission: 'comment' }),
  }), noteRepository)

  const commentAccess = await commentService.getNoteAccess(collaboratorId, noteId)
  assert.deepEqual(commentAccess?.access, {
    role: 'comment',
    canEdit: false,
    canComment: true,
    canManageAccess: false,
    isSharedWithMe: true,
  })

  const editService = createNoteSharesService(createRepository({
    findShare: async () => ({ noteId, userId: collaboratorId, permission: 'edit' }),
  }), noteRepository)

  const editAccess = await editService.getNoteAccess(collaboratorId, noteId)
  assert.deepEqual(editAccess?.access, {
    role: 'edit',
    canEdit: true,
    canComment: true,
    canManageAccess: true,
    isSharedWithMe: true,
  })
})

test('prevents an edit collaborator from modifying their own content permission', async () => {
  const service = createNoteSharesService(createRepository({
    findShare: async () => ({ noteId, userId: collaboratorId, permission: 'edit' }),
  }), noteRepository)

  await assert.rejects(
    service.setCollaborator(collaboratorId, noteId, { userId: collaboratorId, permission: 'view' }),
    (error: unknown) => error instanceof AppError && error.code === 'NOTE_SELF_PERMISSION_IMMUTABLE',
  )
})

test('allows a direct edit collaborator to grant access and blocks view collaborator', async () => {
  const viewService = createNoteSharesService(createRepository({
    findShare: async () => ({ noteId, userId: collaboratorId, permission: 'view' }),
    findActiveUserById: async () => ({ _id: targetId, fullName: 'Target User', username: 'target' }),
  }), noteRepository)

  await assert.rejects(
    viewService.setCollaborator(
      collaboratorId,
      noteId,
      { userId: targetId, permission: 'edit' },
    ),
    (error: unknown) => error instanceof AppError && error.code === 'NOTE_SHARE_FORBIDDEN',
  )

  let grantedBy = ''
  const editService = createNoteSharesService(createRepository({
    findShare: async () => ({ noteId, userId: collaboratorId, permission: 'edit' }),
    findActiveUserById: async () => ({ _id: targetId, fullName: 'Target User', username: 'target' }),
    upsertShare: async (_noteId, _userId, _permission, actorId) => {
      grantedBy = actorId
      return {}
    },
  }), noteRepository)

  const collaborator = await editService.setCollaborator(
    collaboratorId,
    noteId,
    { userId: targetId, permission: 'edit' },
  )

  assert.equal(grantedBy, collaboratorId)
  assert.equal(collaborator.permission, 'edit')
  assert.equal(collaborator.id, targetId)
})

test('merges event-inherited permissions without downgrading direct shares or granting share management', async () => {
  const service = createNoteSharesService(
    createRepository({
      findShare: async () => null,
      findSharedNoteIds: async () => [],
      findSharesForUser: async () => [],
    }),
    noteRepository,
    {
      getHighestPermissionForNote: async () => 'comment',
      getHighestPermissionsForUser: async () => ({ [noteId]: 'comment' }),
    },
  )

  const inheritedAccess = await service.getNoteAccess(collaboratorId, noteId)
  assert.deepEqual(inheritedAccess?.access, {
    role: 'comment',
    canEdit: false,
    canComment: true,
    canManageAccess: false,
    isSharedWithMe: true,
  })
  assert.deepEqual(await service.getSharedNoteIds(collaboratorId), [noteId])

  const combinedService = createNoteSharesService(
    createRepository({
      findShare: async () => ({ noteId, userId: collaboratorId, permission: 'edit' }),
      findSharedNoteIds: async () => [noteId],
      findSharesForUser: async () => [{ noteId, permission: 'edit' }],
    }),
    noteRepository,
    {
      getHighestPermissionForNote: async () => 'view',
      getHighestPermissionsForUser: async () => ({ [noteId]: 'view' }),
    },
  )
  const combinedAccess = await combinedService.getNoteAccess(collaboratorId, noteId)
  assert.deepEqual(combinedAccess?.access, {
    role: 'edit',
    canEdit: true,
    canComment: true,
    canManageAccess: true,
    isSharedWithMe: true,
  })
})
