import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import type { CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'
import { createNoteEventLinksService } from '@/modules/notes/services/note-event-links.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const userId = new Types.ObjectId().toString()
const noteId = new Types.ObjectId().toString()
const hiddenNoteId = new Types.ObjectId().toString()
const eventId = new Types.ObjectId().toString()
const taskId = new Types.ObjectId().toString()

const sampleEvent = {
  id: eventId,
  entryType: 'event',
  title: 'Họp nhóm',
  startDate: '2026-12-01T10:00:00.000Z',
  endDate: '2026-12-01T11:00:00.000Z',
} as CalendarEventResponse

const sampleTask = {
  id: taskId,
  entryType: 'task',
  title: 'Nộp báo cáo',
  startDate: '2026-12-01T12:00:00.000Z',
  endDate: '2026-12-01T13:00:00.000Z',
} as CalendarEventResponse

const createDependencies = (): Parameters<typeof createNoteEventLinksService>[0] => ({
  links: {
    findByNote: async () => [],
    findByEvent: async () => [],
    findOne: async () => null,
    create: async () => ({}),
    setOccurrences: async () => ({}),
    updateEventPermission: async (_nId, _eId, eventPermission) => ({ eventPermission }),
    delete: async () => ({ deletedCount: 1 }),
    deleteByEvent: async () => ({ deletedCount: 1 }),
    deleteByEvents: async () => ({ deletedCount: 1 }),
  },
  getNoteAccess: async () => ({
    note: { _id: noteId, title: 'Bài học' },
    access: { role: 'owner', canEdit: true, canComment: true, canManageAccess: true, isSharedWithMe: false },
  }),
  findActiveNote: async () => ({ _id: noteId }),
  getEvents: async () => [sampleEvent, sampleTask],
  findAccessibleEvent: async (_uid, id) => (id === eventId ? sampleEvent : id === taskId ? sampleTask : null),
  eventExists: async () => null,
  canModifyEvent: async () => true,
  createNote: async () => ({ id: noteId }),
  deleteCreatedNote: async () => null,
})

test('links both event and task when note is editable and entry is visible', async () => {
  let created = 0
  let capturedPermission = ''
  const deps = createDependencies()
  deps.links.create = async (_nId, _eId, _actorId, permission = 'none') => {
    created += 1
    capturedPermission = permission
    return {}
  }

  const service = createNoteEventLinksService(deps)
  const linkedEvent = await service.link(userId, noteId, eventId, 'comment')
  assert.equal(linkedEvent.id, eventId)
  assert.equal(linkedEvent.eventPermission, 'comment')
  assert.equal(capturedPermission, 'comment')

  const linkedTask = await service.link(userId, noteId, taskId, 'view')
  assert.equal(linkedTask.id, taskId)
  assert.equal(linkedTask.entryType, 'task')
  assert.equal(created, 2)

  deps.getNoteAccess = async () => ({
    note: { _id: noteId },
    access: { role: 'view', canEdit: false, canComment: false, canManageAccess: false, isSharedWithMe: true },
  })
  await assert.rejects(
    createNoteEventLinksService(deps).link(userId, noteId, eventId),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'NOTE_EDIT_FORBIDDEN',
  )
  assert.equal(created, 2)
})

test('rejects missing eventId, invalid eventPermission, unauthorized share change, inaccessible event, and duplicate links', async () => {
  const deps = createDependencies()

  await assert.rejects(
    createNoteEventLinksService(deps).link(userId, noteId, ''),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 422 &&
      error.code === 'VALIDATION_ERROR' &&
      Boolean(error.fieldErrors?.eventId),
  )

  await assert.rejects(
    createNoteEventLinksService(deps).link(userId, noteId, eventId, 'admin'),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 422 &&
      error.code === 'VALIDATION_ERROR' &&
      Boolean(error.fieldErrors?.eventPermission),
  )

  deps.getNoteAccess = async () => ({
    note: { _id: noteId },
    access: { role: 'edit', canEdit: true, canComment: true, canManageAccess: false, isSharedWithMe: true },
  })
  await assert.rejects(
    createNoteEventLinksService(deps).link(userId, noteId, eventId, 'edit'),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'NOTE_SHARE_FORBIDDEN',
  )

  deps.getNoteAccess = createDependencies().getNoteAccess
  deps.findAccessibleEvent = async () => null
  deps.eventExists = async () => ({ _id: eventId })
  await assert.rejects(
    createNoteEventLinksService(deps).link(userId, noteId, eventId),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'EVENT_ACCESS_FORBIDDEN',
  )

  deps.findAccessibleEvent = async () => sampleEvent
  deps.links.findOne = async () => ({ eventPermission: 'none' })
  await assert.rejects(
    createNoteEventLinksService(deps).link(userId, noteId, eventId),
    (error: unknown) => error instanceof AppError && error.statusCode === 409 && error.code === 'NOTE_EVENT_ALREADY_LINKED',
  )

  deps.links.findOne = async () => null
  deps.links.create = async () => {
    throw Object.assign(new Error('duplicate'), { code: 11000 })
  }
  await assert.rejects(
    createNoteEventLinksService(deps).link(userId, noteId, eventId),
    (error: unknown) => error instanceof AppError && error.statusCode === 409 && error.code === 'NOTE_EVENT_ALREADY_LINKED',
  )
})

test('shows only linked notes the event viewer can access with permission metadata and skips event lookup when note has no links', async () => {
  const deps = createDependencies()
  let eventLookupCalls = 0
  deps.findAccessibleEvent = async (_uid, id) => {
    eventLookupCalls += 1
    return id === eventId ? sampleEvent : null
  }
  const service = createNoteEventLinksService(deps)

  assert.deepEqual(await service.getForNote(userId, noteId), [])
  assert.equal(eventLookupCalls, 0)

  deps.links.findByEvent = async () => [
    { noteId, eventPermission: 'view' },
    { noteId: hiddenNoteId, eventPermission: 'none' },
  ]
  deps.getNoteAccess = async (_uid, id) =>
    id === noteId
      ? {
          note: { _id: noteId, title: 'Bài học' },
          access: { role: 'view', canEdit: false, canComment: false, canManageAccess: false, isSharedWithMe: true },
        }
      : null
  assert.deepEqual((await createNoteEventLinksService(deps).getForEvent(userId, eventId)).notes, [
    {
      id: noteId,
      title: 'Bài học',
      canEdit: false,
      eventPermission: 'view',
      canManageEventPermission: false,
    },
  ])
})

test('searchEvents collects simultaneous fieldErrors and includes both events and tasks', async () => {
  const deps = createDependencies()
  const service = createNoteEventLinksService(deps)

  await assert.rejects(
    service.searchEvents(userId, 'a'.repeat(121), '2026-12-10', '2026-12-01'),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 422 &&
      error.code === 'VALIDATION_ERROR' &&
      Boolean(error.fieldErrors?.q) &&
      Boolean(error.fieldErrors?.to),
  )

  const results = await service.searchEvents(userId, '', '2026-12-01', '2026-12-01')
  assert.deepEqual(results, [
    {
      id: eventId,
      entryType: 'event',
      title: sampleEvent.title,
      startDate: sampleEvent.startDate,
      endDate: sampleEvent.endDate,
    },
    {
      id: taskId,
      entryType: 'task',
      title: sampleTask.title,
      startDate: sampleTask.startDate,
      endDate: sampleTask.endDate,
    },
  ])
})

test('unlink succeeds for note editor or event editor even if the other resource was deleted', async () => {
  const deps = createDependencies()
  deps.findAccessibleEvent = async () => null
  deps.eventExists = async () => null
  deps.canModifyEvent = async () => false
  const service = createNoteEventLinksService(deps)

  await assert.doesNotReject(service.unlink(userId, noteId, eventId))

  deps.getNoteAccess = async () => null
  deps.canModifyEvent = async () => true
  await assert.doesNotReject(createNoteEventLinksService(deps).unlink(userId, noteId, eventId))

  deps.links.delete = async () => ({ deletedCount: 0 })
  await assert.rejects(
    createNoteEventLinksService(deps).unlink(userId, noteId, eventId),
    (error: unknown) => error instanceof AppError && error.statusCode === 404 && error.code === 'NOTE_EVENT_LINK_NOT_FOUND',
  )
})

test('updates eventPermission only when user can edit note and manage share', async () => {
  const deps = createDependencies()
  const service = createNoteEventLinksService(deps)
  const updated = await service.updateEventPermission(userId, noteId, eventId, 'edit')
  assert.deepEqual(updated, { noteId, eventId, eventPermission: 'edit' })

  deps.getNoteAccess = async () => ({
    note: { _id: noteId },
    access: { role: 'edit', canEdit: true, canComment: true, canManageAccess: false, isSharedWithMe: true },
  })
  await assert.rejects(
    createNoteEventLinksService(deps).updateEventPermission(userId, noteId, eventId, 'view'),
    (error: unknown) => error instanceof AppError && error.statusCode === 403 && error.code === 'NOTE_SHARE_FORBIDDEN',
  )
})

test('creating from an event checks edit access and removes an orphan note if linking fails', async () => {
  const deps = createDependencies()
  let created = 0
  let removed = 0
  deps.createNote = async () => { created += 1; return { id: noteId } }
  deps.deleteCreatedNote = async () => { removed += 1; return null }
  deps.canModifyEvent = async () => false
  await assert.rejects(
    createNoteEventLinksService(deps).createLinkedNote(userId, eventId, 'view'),
    (error: unknown) => error instanceof AppError && error.statusCode === 403,
  )
  assert.equal(created, 0)

  deps.canModifyEvent = async () => true
  deps.links.create = async () => { throw new Error('write failed') }
  await assert.rejects(createNoteEventLinksService(deps).createLinkedNote(userId, eventId, 'edit'))
  assert.equal(created, 1)
  assert.equal(removed, 1)
})
