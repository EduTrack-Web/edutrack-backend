import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import { noteAccessRequestsService } from '@/modules/notes/services/note-access-requests.service.js'
import { NOTE_CONTENT_FORMAT } from '@/modules/notes/config/notes.config.js'
import { notesRealtimeHub } from '@/modules/notes/realtime/notes.realtime.js'
import { noteFolderAccessRepository } from '@/modules/notes/repositories/note-folder-access.repository.js'
import { noteAiSuggestionsService } from '@/modules/notes/services/note-ai-suggestions.service.js'
import { noteFolderSharingService } from '@/modules/notes/services/note-folder-sharing.service.js'
import { noteImageService } from '@/modules/notes/services/note-image.service.js'
import { noteOrganizerService } from '@/modules/notes/services/note-organizer.service.js'
import { noteTagsService } from '@/modules/notes/services/note-tags.service.js'
import { notesService } from '@/modules/notes/services/notes.service.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

const noteIdFrom = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : ''

const tagIdsFrom = (value: unknown): string[] => {
  if (value === undefined || value === '') return []
  if (typeof value !== 'string') return ['']
  return value.split(',').map((tagId) => tagId.trim()).filter(Boolean)
}

export const getNotes: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const tagFilter = await noteTagsService.resolveTagFilter(userId, tagIdsFrom(request.query.tagIds))
  const [userNotes, sharedFolders, ownFolders] = await Promise.all([
    notesService.getUserNotes(userId, request.query.q, tagFilter.noteIds),
    noteFolderSharingService.listSharedFolders(userId),
    noteOrganizerService.listFolders(userId),
  ])
  const notes = await noteAccessRequestsService.withPendingCounts(userNotes)
  const folderIds = new Set([...ownFolders, ...sharedFolders].map((folder) => folder.id))
  const noteIds = notes.map((note) => note.id)
  const isFullList = !tagFilter.noteIds && !(typeof request.query.q === 'string' && request.query.q.trim())
  const [tagsByNoteId, placements, sharedFolderIds, defaultView] = await Promise.all([
    noteTagsService.getTagsForNotes(userId, noteIds),
    noteOrganizerService.getPlacementsForNotes(userId, noteIds, isFullList),
    noteFolderAccessRepository.findSharedFolderIds(ownFolders.map((folder) => folder.id)),
    noteOrganizerService.getDefaultView(userId),
  ])
  response.json({
    success: true,
    data: {
      notes: notes.map((note) => {
        const { isPinned = false, folderId = null } = placements[note.id] ?? {}
        return {
          ...note,
          isPinned,
          folderId: folderId && folderIds.has(folderId) ? folderId : null,
          tags: tagsByNoteId[note.id] ?? [],
        }
      }),
      invalidTagIds: tagFilter.invalidTagIds,
      folders: ownFolders.map((folder) => ({ ...folder, isShared: sharedFolderIds.has(folder.id) })),
      sharedFolders,
      defaultView,
    },
  })
}

export const getTrashedNotes: RequestHandler = async (_request, response) => {
  const notes = await notesService.getTrashedNotes(userIdFrom(response.locals))
  response.json({ success: true, data: { notes } })
}

export const createNote: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const folderId = await noteOrganizerService.resolveFolderForNewNote(userId, request.body)
  const note = await notesService.createNote(userId, request.body)
  const placement = await noteOrganizerService.placeInFolder(userId, note.id, folderId)
  response.status(201).json({ success: true, data: { note: { ...note, ...placement } }, message: 'Đã tạo ghi chú.' })
}

export const suggestNoteFromMessage: RequestHandler = async (request, response) => {
  const suggestion = await noteAiSuggestionsService.suggest(request.body)
  response.json({ success: true, data: { suggestion } })
}

export const duplicateNote: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const sourceNoteId = noteIdFrom(request.params.noteId)
  const note = await notesService.duplicateNote(userId, sourceNoteId, request.body)
  const { folderId } = await noteOrganizerService.getPlacement(userId, sourceNoteId)
  const placement = await noteOrganizerService.placeInFolder(
    userId,
    note.id,
    await noteOrganizerService.resolveFolderForNewNote(userId, { folderId }).catch(() => null),
  )
  response.status(201).json({ success: true, data: { note: { ...note, ...placement } }, message: 'Đã nhân bản ghi chú.' })
}

export const getUserTags: RequestHandler = async (_request, response) => {
  const tags = await noteTagsService.getUserTags(userIdFrom(response.locals))
  response.json({ success: true, data: { tags } })
}

export const createTag: RequestHandler = async (request, response) => {
  const tag = await noteTagsService.createTag(userIdFrom(response.locals), request.body)
  response.status(201).json({ success: true, data: { tag }, message: 'Đã tạo thẻ.' })
}

export const updateTag: RequestHandler = async (request, response) => {
  const tag = await noteTagsService.updateTag(
    userIdFrom(response.locals),
    noteIdFrom(request.params.tagId),
    request.body,
  )
  response.json({ success: true, data: { tag }, message: 'Đã cập nhật thẻ.' })
}

export const deleteTag: RequestHandler = async (request, response) => {
  await noteTagsService.deleteTag(userIdFrom(response.locals), noteIdFrom(request.params.tagId))
  response.json({ success: true, data: {}, message: 'Đã xóa thẻ.' })
}

export const getNoteTags: RequestHandler = async (request, response) => {
  const tags = await noteTagsService.getNoteTags(userIdFrom(response.locals), noteIdFrom(request.params.noteId))
  response.json({ success: true, data: { tags } })
}

export const setNoteTags: RequestHandler = async (request, response) => {
  const tags = await noteTagsService.setNoteTags(
    userIdFrom(response.locals),
    noteIdFrom(request.params.noteId),
    request.body,
  )
  response.json({ success: true, data: { tags }, message: 'Gắn thẻ thành công.' })
}

export const removeNoteTag: RequestHandler = async (request, response) => {
  await noteTagsService.removeNoteTag(
    userIdFrom(response.locals),
    noteIdFrom(request.params.noteId),
    noteIdFrom(request.params.tagId),
  )
  response.json({ success: true, data: {}, message: 'Đã bỏ thẻ khỏi ghi chú.' })
}

export const getNote: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const detail = await notesService.getNote(userId, noteIdFrom(request.params.noteId))
  const [[note], placement] = await Promise.all([
    noteAccessRequestsService.withPendingCounts([detail]),
    noteOrganizerService.getPlacement(userId, detail.id),
  ])
  response.json({ success: true, data: { note: { ...note, ...placement }, contentFormat: NOTE_CONTENT_FORMAT } })
}

export const updateNote: RequestHandler = async (request, response) => {
  const note = await notesService.updateNote(userIdFrom(response.locals), noteIdFrom(request.params.noteId), request.body)
  response.json({ success: true, data: { note }, message: 'Đã lưu ghi chú.' })
}

export const moveNoteToTrash: RequestHandler = async (request, response) => {
  const note = await notesService.moveNoteToTrash(userIdFrom(response.locals), noteIdFrom(request.params.noteId))
  response.json({ success: true, data: { note }, message: 'Đã chuyển ghi chú vào thùng rác.' })
  notesRealtimeHub.recheckAccess([note.id])
}

export const moveNotesToTrash: RequestHandler = async (request, response) => {
  const result = await notesService.moveNotesToTrash(userIdFrom(response.locals), request.body)
  response.json({ success: true, data: result, message: 'Đã chuyển ghi chú vào thùng rác.' })
  notesRealtimeHub.recheckAccess(result.noteIds)
}

export const getBlankNotes: RequestHandler = async (_request, response) => {
  const notes = await notesService.getBlankNotes(userIdFrom(response.locals))
  response.json({ success: true, data: { notes } })
}

export const restoreNote: RequestHandler = async (request, response) => {
  const note = await notesService.restoreNote(userIdFrom(response.locals), noteIdFrom(request.params.noteId))
  response.json({ success: true, data: { note }, message: 'Đã khôi phục ghi chú.' })
}

export const deleteNotePermanently: RequestHandler = async (request, response) => {
  await notesService.deleteNotePermanently(userIdFrom(response.locals), noteIdFrom(request.params.noteId))
  response.json({ success: true, data: {}, message: 'Đã xóa vĩnh viễn ghi chú.' })
}

export const uploadImage: RequestHandler = async (request, response) => {
  const image = await noteImageService.upload(request.file, userIdFrom(response.locals))
  response.status(201).json({ success: true, data: { image }, message: 'Đã tải ảnh lên.' })
}

