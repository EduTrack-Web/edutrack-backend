import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'

import { authenticate } from '@/shared/middleware/authenticate.js'
import { requireCsrf } from '@/shared/middleware/csrf.js'
import {
  createNote,
  createTag,
  deleteTag,
  deleteNotePermanently,
  duplicateNote,
  getBlankNotes,
  getNote,
  getNotes,
  getNoteTags,
  getTrashedNotes,
  getUserTags,
  moveNotesToTrash,
  moveNoteToTrash,
  restoreNote,
  removeNoteTag,
  setNoteTags,
  suggestNoteFromMessage,
  updateTag,
  updateNote,
  uploadImage,
} from '@/modules/notes/controllers/notes.controller.js'
import { uploadNoteImage } from '@/modules/notes/middleware/note-image-upload.js'
import {
  createLinkedNote,
  getLinkedEvents,
  getLinkedNotes,
  linkEvent,
  searchLinkableEvents,
  unlinkEvent,
  updateLinkedEventPermission,
} from '@/modules/notes/controllers/note-event-links.controller.js'
import {
  createNoteAccessRequest,
  createNoteComment,
  deleteNoteComment,
  getNoteAccessRequests,
  getNoteComments,
  getUnseenNoteAccessRequestCount,
  markNoteAccessRequestsSeen,
  respondNoteAccessRequest,
} from '@/modules/notes/controllers/note-collaboration.controller.js'
import {
  createNoteFolder,
  deleteNoteFolder,
  getNoteFolders,
  updateNoteFolder,
  moveNotes,
  updateNotePlacement,
  updateNotePreferences,
} from '@/modules/notes/controllers/note-organizer.controller.js'
import {
  getEventFolders,
  getFolderSharing,
  linkFolderEvent,
  removeFolderCollaborator,
  searchFolderCandidates,
  setFolderCollaborator,
  unlinkFolderEvent,
  updateFolderEvent,
} from '@/modules/notes/controllers/note-folder-sharing.controller.js'
import { addNoteFile, getNoteFile, requireNoteFileAccess } from '@/modules/notes/controllers/note-files.controller.js'
import { uploadNoteFile } from '@/modules/notes/middleware/note-file-upload.js'
import {
  getNoteCollaborators,
  removeNoteCollaborator,
  searchShareUsers,
  setNoteCollaborator,
} from '@/modules/notes/controllers/note-shares.controller.js'

export const notesRouter = Router()
export const noteTagsRouter = Router()
export const noteFoldersRouter = Router()
export const noteImagesRouter = Router()
export const trashedNotesRouter = Router()

const noteAiLimiter = rateLimit({
  windowMs: 60 * 1_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      code: 'NOTE_AI_RATE_LIMITED',
      message: 'Bạn đang dùng gợi ý AI quá nhanh. Vui lòng thử lại sau ít phút.',
    })
  },
})

notesRouter.use(authenticate)
notesRouter.get('/', getNotes)
notesRouter.post('/', requireCsrf, createNote)
notesRouter.put('/preferences', requireCsrf, updateNotePreferences)
notesRouter.patch('/placements', requireCsrf, moveNotes)
notesRouter.post('/trash', requireCsrf, moveNotesToTrash)
notesRouter.get('/blank', getBlankNotes)
notesRouter.post('/ai-suggestions', requireCsrf, noteAiLimiter, suggestNoteFromMessage)
notesRouter.get('/linkable-events', searchLinkableEvents)
notesRouter.get('/access-requests/unseen-count', getUnseenNoteAccessRequestCount)
notesRouter.post('/access-requests/seen', requireCsrf, markNoteAccessRequestsSeen)
notesRouter.get('/events/:eventId/linked-notes', getLinkedNotes)
notesRouter.post('/events/:eventId/linked-notes', requireCsrf, createLinkedNote)
notesRouter.post('/:noteId/copies', requireCsrf, duplicateNote)
notesRouter.get('/:noteId/events', getLinkedEvents)
notesRouter.post('/:noteId/events', requireCsrf, linkEvent)
notesRouter.patch('/:noteId/events/:eventId', requireCsrf, updateLinkedEventPermission)
notesRouter.delete('/:noteId/events/:eventId', requireCsrf, unlinkEvent)
notesRouter.get('/:noteId', getNote)
notesRouter.patch('/:noteId', requireCsrf, updateNote)
notesRouter.delete('/:noteId', requireCsrf, moveNoteToTrash)
notesRouter.patch('/:noteId/placement', requireCsrf, updateNotePlacement)
notesRouter.post('/:noteId/files', requireCsrf, requireNoteFileAccess, uploadNoteFile, addNoteFile)
notesRouter.get('/:noteId/files/:fileId', getNoteFile)
notesRouter.get('/:noteId/tags', getNoteTags)
notesRouter.put('/:noteId/tags', requireCsrf, setNoteTags)
notesRouter.delete('/:noteId/tags/:tagId', requireCsrf, removeNoteTag)
notesRouter.get('/:noteId/collaborators', getNoteCollaborators)
notesRouter.get('/:noteId/collaborator-candidates', searchShareUsers)
notesRouter.put('/:noteId/collaborators', requireCsrf, setNoteCollaborator)
notesRouter.delete('/:noteId/collaborators/:userId', requireCsrf, removeNoteCollaborator)
notesRouter.get('/:noteId/comments', getNoteComments)
notesRouter.post('/:noteId/comments', requireCsrf, createNoteComment)
notesRouter.delete('/:noteId/comments/:commentId', requireCsrf, deleteNoteComment)
notesRouter.get('/:noteId/access-requests', getNoteAccessRequests)
notesRouter.post('/:noteId/access-requests', requireCsrf, createNoteAccessRequest)
notesRouter.patch('/:noteId/access-requests/:requestId', requireCsrf, respondNoteAccessRequest)

noteTagsRouter.use(authenticate)
noteTagsRouter.get('/', getUserTags)
noteTagsRouter.post('/', requireCsrf, createTag)
noteTagsRouter.patch('/:tagId', requireCsrf, updateTag)
noteTagsRouter.delete('/:tagId', requireCsrf, deleteTag)

noteFoldersRouter.use(authenticate)
noteFoldersRouter.get('/', getNoteFolders)
noteFoldersRouter.post('/', requireCsrf, createNoteFolder)
noteFoldersRouter.patch('/:folderId', requireCsrf, updateNoteFolder)
noteFoldersRouter.delete('/:folderId', requireCsrf, deleteNoteFolder)
noteFoldersRouter.get('/events/:eventId', getEventFolders)
noteFoldersRouter.get('/:folderId/sharing', getFolderSharing)
noteFoldersRouter.get('/:folderId/collaborator-candidates', searchFolderCandidates)
noteFoldersRouter.put('/:folderId/collaborators', requireCsrf, setFolderCollaborator)
noteFoldersRouter.delete('/:folderId/collaborators/:userId', requireCsrf, removeFolderCollaborator)
noteFoldersRouter.post('/:folderId/events', requireCsrf, linkFolderEvent)
noteFoldersRouter.patch('/:folderId/events/:eventId', requireCsrf, updateFolderEvent)
noteFoldersRouter.delete('/:folderId/events/:eventId', requireCsrf, unlinkFolderEvent)

noteImagesRouter.use(authenticate)
noteImagesRouter.post('/', requireCsrf, uploadNoteImage, uploadImage)

trashedNotesRouter.use(authenticate)
trashedNotesRouter.get('/', getTrashedNotes)
trashedNotesRouter.put('/:noteId', requireCsrf, restoreNote)
trashedNotesRouter.delete('/:noteId', requireCsrf, deleteNotePermanently)

