import assert from 'node:assert/strict'
import test from 'node:test'

import { Types } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import { NOTE_DEFAULT_TITLE } from '@/modules/notes/config/notes.config.js'
import {
  createNotesService,
  sortNotesBySearchRelevance,
  type NoteAccessContract,
  type NoteImageCleanupContract,
  type NoteTagAssignmentContract,
  type NotesRepositoryContract,
  type PersistedNote,
} from '@/modules/notes/services/notes.service.js'
import type { NoteContentNode } from '@/modules/notes/types/notes.types.js'

const ownerId = new Types.ObjectId().toString()
const noteId = new Types.ObjectId().toString()
const emptyContent: NoteContentNode = { type: 'doc', content: [{ type: 'paragraph' }] }

const persistedNote = (overrides: Partial<PersistedNote> = {}): PersistedNote => ({
  _id: noteId,
  ownerId,
  title: NOTE_DEFAULT_TITLE,
  content: emptyContent,
  plainText: '',
  background: 'default',
  version: 1,
  createdAt: new Date('2026-10-28T08:00:00.000Z'),
  updatedAt: new Date('2026-10-28T08:00:00.000Z'),
  deletedAt: null,
  purgeAt: null,
  ...overrides,
})

const createRepository = (overrides: Partial<NotesRepositoryContract> = {}): NotesRepositoryContract => ({
  findNotesByUserId: async () => [],
  findUntitledNotesWithoutText: async () => [],
  findAccessibleNotes: async () => [],
  findTrashedNotesByUserId: async () => [],
  findOwnedNoteById: async () => null,
  findActiveNoteById: async () => null,
  findOwnedTrashedNoteById: async () => null,
  createNote: async (_userId, title, content, plainText, background) => persistedNote({
    title,
    content,
    plainText,
    background,
  }),
  deleteOwnedActiveNote: async () => null,
  updateOwnedNote: async () => null,
  updateActiveNoteById: async () => null,
  moveOwnedNoteToTrash: async () => null,
  moveOwnedNotesToTrash: async () => [],
  restoreOwnedNote: async () => null,
  deleteOwnedTrashedNote: async () => null,
  findExpiredTrashedNotes: async () => [],
  deleteExpiredTrashedNote: async () => null,
  ...overrides,
})

const createImageCleanup = (
  overrides: Partial<NoteImageCleanupContract> = {},
): NoteImageCleanupContract => ({
  destroyMany: async () => undefined,
  duplicateContent: async (content) => ({ content, createdPublicIds: [] }),
  ...overrides,
})

const createTagAssignments = (
  overrides: Partial<NoteTagAssignmentContract> = {},
): NoteTagAssignmentContract => ({
  copyTagAssignments: async () => undefined,
  deleteAssignmentsForNote: async () => undefined,
  ...overrides,
})

const createAccessControl = (
  repository: NotesRepositoryContract,
  overrides: Partial<NoteAccessContract> = {},
): NoteAccessContract => ({
  getNoteAccess: async (userId, requestedNoteId) => {
    const note = await repository.findOwnedNoteById(userId, requestedNoteId)
    return note ? {
      note,
      access: { role: 'owner', canEdit: true, canComment: true, canManageAccess: true, isSharedWithMe: false },
    } : null
  },
  getSharedNoteIds: async () => [],
  getSharedAccessByNoteId: async () => ({}),
  deleteSharesForNote: async () => undefined,
  ...overrides,
})

const createService = (
  repository: NotesRepositoryContract,
  imageCleanup: NoteImageCleanupContract = createImageCleanup(),
  tagAssignments: NoteTagAssignmentContract = createTagAssignments(),
  accessOverrides: Partial<NoteAccessContract> = {},
) => createNotesService(
  repository,
  imageCleanup,
  tagAssignments,
  createAccessControl(repository, accessOverrides),
)

test('creates an owned note with the default title when only content is given', async () => {
  let receivedOwnerId = ''
  let receivedTitle = ''
  let receivedContent: NoteContentNode | undefined
  const service = createService(createRepository({
    createNote: async (userId, title, content) => {
      receivedOwnerId = userId
      receivedTitle = title
      receivedContent = content
      return persistedNote()
    },
  }))

  const content: NoteContentNode = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bài tập' }] }] }
  const note = await service.createNote(ownerId, { content })

  assert.equal(receivedOwnerId, ownerId)
  assert.equal(receivedTitle, NOTE_DEFAULT_TITLE)
  assert.deepEqual(receivedContent, content)
  assert.equal(note.title, NOTE_DEFAULT_TITLE)
  assert.equal(note.version, 1)
})

test('creates a blank note immediately with the default title and an empty document', async () => {
  for (const input of [undefined, null, {}, { title: '   ' }]) {
    let received: unknown[] = []
    const service = createService(createRepository({
      createNote: async (...args) => { received = args; return persistedNote() },
    }))
    await service.createNote(ownerId, input)
    assert.deepEqual(received, [ownerId, NOTE_DEFAULT_TITLE, emptyContent, '', 'default'])
  }
})

test('lists only notes that have neither text nor images as blank', async () => {
  const blankTask: NoteContentNode = {
    type: 'doc',
    content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }] }],
  }
  const image: NoteContentNode = {
    type: 'doc',
    content: [{ type: 'image', attrs: { src: 'https://res.cloudinary.com/demo/image/upload/v1/a.png', publicId: 'a', alt: null, title: null } }],
  }
  const service = createService(createRepository({
    findUntitledNotesWithoutText: async () => [
      persistedNote({ _id: 'n1' }), persistedNote({ _id: 'n2', content: image }), persistedNote({ _id: 'n3', content: blankTask }),
    ],
  }))
  assert.deepEqual((await service.getBlankNotes(ownerId)).map((note) => note.id), ['n1', 'n3'])
})

test('uses both owner id and note id when loading an editable note', async () => {
  let receivedOwnerId = ''
  let receivedNoteId = ''
  const service = createService(createRepository({
    findOwnedNoteById: async (userId, requestedNoteId) => {
      receivedOwnerId = userId
      receivedNoteId = requestedNoteId
      return persistedNote()
    },
  }))

  await service.getNote(ownerId, noteId)

  assert.equal(receivedOwnerId, ownerId)
  assert.equal(receivedNoteId, noteId)
})

test('does not reveal whether a note exists when it is not owned by the current user', async () => {
  const service = createService(createRepository())

  await assert.rejects(
    service.getNote(ownerId, noteId),
    (error: unknown) => error instanceof AppError && error.statusCode === 404 && error.code === 'NOTE_NOT_FOUND',
  )
})

test('searches owned and shared notes and preserves shared access metadata', async () => {
  let receivedQuery = ''
  const repository = createRepository({
    findAccessibleNotes: async (_userId, _sharedNoteIds, query) => {
      receivedQuery = query
      return [persistedNote({ ownerId: new Types.ObjectId().toString(), title: 'Kế hoạch ôn thi' })]
    },
  })
  const service = createService(repository, createImageCleanup(), createTagAssignments(), {
    getSharedNoteIds: async () => [noteId],
    getSharedAccessByNoteId: async () => ({
      [noteId]: { role: 'edit', canEdit: true, canComment: true, canManageAccess: true, isSharedWithMe: true },
    }),
  })

  const notes = await service.getUserNotes(ownerId, '  ôn   thi  ')

  assert.equal(receivedQuery, 'ôn thi')
  assert.equal(notes[0]?.access.role, 'edit')
  assert.equal(notes[0]?.access.isSharedWithMe, true)
})

test('attaches note owner metadata when loading a shared note', async () => {
  const realOwnerId = new Types.ObjectId().toString()
  const viewerId = new Types.ObjectId().toString()
  const service = createService(createRepository(), createImageCleanup(), createTagAssignments(), {
    getNoteAccess: async () => ({
      note: persistedNote({ ownerId: realOwnerId }),
      access: { role: 'view', canEdit: false, canComment: false, canManageAccess: false, isSharedWithMe: true },
    }),
    getUserSummary: async (id) => (
      id === realOwnerId
        ? { id: realOwnerId, fullName: 'Nguyễn Văn A', username: 'nguyenvana' }
        : null
    ),
  })

  const detail = await service.getNote(viewerId, noteId)
  assert.deepEqual(detail.owner, {
    id: realOwnerId,
    fullName: 'Nguyễn Văn A',
    username: 'nguyenvana',
  })
})

test('reports pending access request when denied or viewing read-only note', async () => {
  const realOwnerId = new Types.ObjectId().toString()
  const requesterId = new Types.ObjectId().toString()

  const deniedService = createService(
    createRepository({ findActiveNoteById: async () => persistedNote({ ownerId: realOwnerId }) }),
    createImageCleanup(),
    createTagAssignments(),
    {
      getNoteAccess: async () => null,
      hasPendingAccessRequest: async () => true,
    },
  )

  await assert.rejects(
    deniedService.getNote(requesterId, noteId),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'NOTE_ACCESS_REQUEST_PENDING',
  )

  const readOnlyService = createService(createRepository(), createImageCleanup(), createTagAssignments(), {
    getNoteAccess: async () => ({
      note: persistedNote({ ownerId: realOwnerId }),
      access: { role: 'view', canEdit: false, canComment: false, canManageAccess: false, isSharedWithMe: true },
    }),
    hasPendingAccessRequest: async () => true,
  })
  const detail = await readOnlyService.getNote(requesterId, noteId)
  assert.equal(detail.hasPendingAccessRequest, true)
})

test('ranks a title that starts with a partial query before content-only matches', () => {
  const titleMatch = persistedNote({ _id: new Types.ObjectId(), title: 'zzzz', plainText: '' })
  const contentMatch = persistedNote({ _id: new Types.ObjectId(), title: 'Khác', plainText: 'Có chữ z trong nội dung' })

  const result = sortNotesBySearchRelevance([contentMatch, titleMatch], 'z')

  assert.equal(result[0]?.title, 'zzzz')
})

test('validates and persists the selected note background with autosave content', async () => {
  let receivedBackground = ''
  const service = createService(createRepository({
    findOwnedNoteById: async () => persistedNote(),
    updateActiveNoteById: async (_noteId, update) => {
      receivedBackground = update.background ?? ''
      return persistedNote({
        title: update.title,
        content: update.content,
        plainText: update.plainText,
        background: update.background ?? 'default',
        version: 2,
      })
    },
  }))

  const updated = await service.updateNote(ownerId, noteId, {
    title: 'Màu nền mới',
    background: 'blue',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nội dung' }] }] },
  })

  assert.equal(receivedBackground, 'blue')
  assert.equal(updated.background, 'blue')
  assert.equal(updated.version, 2)
})

test('rejects note background values outside the configured palette', async () => {
  const service = createService(createRepository({ findOwnedNoteById: async () => persistedNote() }))

  await assert.rejects(
    service.updateNote(ownerId, noteId, {
      title: 'Màu không hợp lệ',
      background: 'transparent-script',
      content: emptyContent,
    }),
    (error: unknown) => error instanceof AppError
      && error.code === 'VALIDATION_ERROR'
      && error.fieldErrors?.background === 'Màu nền ghi chú không hợp lệ.',
  )
})

test('rejects content updates from a collaborator with view-only permission', async () => {
  const repository = createRepository()
  const service = createService(repository, createImageCleanup(), createTagAssignments(), {
    getNoteAccess: async () => ({
      note: persistedNote(),
      access: { role: 'view', canEdit: false, canComment: false, canManageAccess: true, isSharedWithMe: true },
    }),
  })

  await assert.rejects(
    service.updateNote(ownerId, noteId, { title: 'Không được lưu', content: emptyContent }),
    (error: unknown) => error instanceof AppError && error.code === 'NOTE_EDIT_FORBIDDEN',
  )
})

test('returns 403 NOTE_ACCESS_DENIED when an active note exists without viewer access', async () => {
  const service = createService(createRepository({
    findActiveNoteById: async () => persistedNote({ ownerId: new Types.ObjectId().toString() }),
  }))

  await assert.rejects(
    service.getNote(ownerId, noteId),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'NOTE_ACCESS_DENIED',
  )
})

test('collects simultaneous fieldErrors on updateNote and emits realtime update after save', async () => {
  const emittedVersions: number[] = []
  const repository = createRepository({
    findOwnedNoteById: async () => persistedNote(),
    updateActiveNoteById: async (_id, update) => persistedNote({
      title: update.title,
      content: update.content,
      plainText: update.plainText,
      background: update.background ?? 'default',
      version: 3,
    }),
  })
  const service = createNotesService(
    repository,
    createImageCleanup(),
    createTagAssignments(),
    createAccessControl(repository),
    undefined,
    { emitNoteUpdated: (payload) => emittedVersions.push(payload.note.version) },
  )

  await assert.rejects(
    service.updateNote(ownerId, noteId, {
      title: 'a'.repeat(201),
      background: 'invalid-bg',
      content: { type: 'bad' },
    }),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === 'VALIDATION_ERROR' &&
      Boolean(error.fieldErrors?.title) &&
      Boolean(error.fieldErrors?.content) &&
      Boolean(error.fieldErrors?.background),
  )

  const updated = await service.updateNote(ownerId, noteId, {
    title: 'Đã cập nhật',
    background: 'mint',
    content: emptyContent,
  })
  assert.equal(updated.version, 3)
  assert.deepEqual(emittedVersions, [3])
})

test('moves an owned note to trash for exactly 30 days', async () => {
  const deletedAt = new Date('2026-11-04T08:00:00.000Z')
  let receivedPurgeAt: Date | undefined
  const service = createService(createRepository({
    moveOwnedNoteToTrash: async (_userId, _noteId, receivedDeletedAt, purgeAt) => {
      assert.equal(receivedDeletedAt, deletedAt)
      receivedPurgeAt = purgeAt
      return persistedNote({ deletedAt, purgeAt })
    },
  }))

  const trashed = await service.moveNoteToTrash(ownerId, noteId, deletedAt)

  assert.equal(receivedPurgeAt?.toISOString(), '2026-12-04T08:00:00.000Z')
  assert.equal(trashed.deletedAt, deletedAt.toISOString())
  assert.equal(trashed.purgeAt, '2026-12-04T08:00:00.000Z')
})

test('restores a note and clears its trash timestamps through the repository', async () => {
  const service = createService(createRepository({
    restoreOwnedNote: async () => persistedNote({ deletedAt: null, purgeAt: null }),
  }))

  const restored = await service.restoreNote(ownerId, noteId)

  assert.equal(restored.id, noteId)
})

test('removes Cloudinary images before permanently deleting a trashed note', async () => {
  const imageContent: NoteContentNode = {
    type: 'doc',
    content: [{
      type: 'image',
      attrs: { src: 'https://example.test/note.png', publicId: `edutrack/notes/${ownerId}/image-1` },
    }],
  }
  const calls: string[] = []
  const service = createService(createRepository({
    findOwnedTrashedNoteById: async () => persistedNote({
      content: imageContent,
      deletedAt: new Date('2026-11-04T08:00:00.000Z'),
      purgeAt: new Date('2026-12-04T08:00:00.000Z'),
    }),
    deleteOwnedTrashedNote: async () => {
      calls.push('database')
      return persistedNote()
    },
  }), createImageCleanup({
    destroyMany: async (publicIds) => {
      calls.push(...publicIds)
    },
  }), createTagAssignments())

  await service.deleteNotePermanently(ownerId, noteId)

  assert.deepEqual(calls, [`edutrack/notes/${ownerId}/image-1`, 'database'])
})

test('keeps an expired note for retry when image cleanup fails', async () => {
  let deleteAttempted = false
  const expired = persistedNote({
    deletedAt: new Date('2026-10-01T08:00:00.000Z'),
    purgeAt: new Date('2026-10-31T08:00:00.000Z'),
  })
  const service = createService(createRepository({
    findExpiredTrashedNotes: async () => [expired],
    deleteExpiredTrashedNote: async () => {
      deleteAttempted = true
      return expired
    },
  }), createImageCleanup({
    destroyMany: async () => {
      throw new Error('Cloudinary unavailable')
    },
  }))

  const result = await service.purgeExpiredNotes(new Date('2026-11-04T08:00:00.000Z'))

  assert.deepEqual(result, { deleted: 0, failed: 1 })
  assert.equal(deleteAttempted, false)
})

test('duplicates content, background and personal tag assignments with a localized title', async () => {
  let copiedTagsFrom = ''
  let copiedTagsTo = ''
  const duplicatedId = new Types.ObjectId().toString()
  const service = createService(createRepository({
    findOwnedNoteById: async () => persistedNote({ title: 'Kế hoạch', background: 'mint' }),
    createNote: async (_userId, title, content, plainText, background) => persistedNote({
      _id: duplicatedId,
      title,
      content,
      plainText,
      background,
    }),
  }), createImageCleanup(), createTagAssignments({
    copyTagAssignments: async (_userId, sourceNoteId, targetNoteId) => {
      copiedTagsFrom = sourceNoteId
      copiedTagsTo = targetNoteId
    },
  }))

  const duplicate = await service.duplicateNote(ownerId, noteId, { language: 'vi' })

  assert.equal(duplicate.title, 'Bản sao của Kế hoạch')
  assert.equal(duplicate.background, 'mint')
  assert.equal(copiedTagsFrom, noteId)
  assert.equal(copiedTagsTo, duplicatedId)
})

test('uses the English copy prefix when the current interface language is English', async () => {
  const service = createService(createRepository({
    findOwnedNoteById: async () => persistedNote({ title: 'Study plan' }),
  }), createImageCleanup(), createTagAssignments())

  const duplicate = await service.duplicateNote(ownerId, noteId, { language: 'en' })

  assert.equal(duplicate.title, 'Copy of Study plan')
})
