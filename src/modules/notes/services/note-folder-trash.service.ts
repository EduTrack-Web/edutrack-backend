import { noteSharesRepository } from '@/modules/notes/repositories/note-shares.repository.js'
import { notesRepository } from '@/modules/notes/repositories/notes.repository.js'
import { noteFolderAccessService } from '@/modules/notes/services/note-folder-access.service.js'
import type { NoteSharedTrashContract, PersistedNote } from '@/modules/notes/services/notes.service.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'

const editableNoteIds = async (userId: string, isTrashed: boolean): Promise<Set<string>> =>
  new Set(Object.entries(await noteFolderAccessService.getNoteAccessByFolder(userId, isTrashed))
    .filter(([, access]) => access.permission === 'edit')
    .map(([noteId]) => noteId))

const actorName = async (userId: string): Promise<string> =>
  (await noteSharesRepository.findUserById(userId))?.fullName ?? 'Một người dùng'

const notifyTrashed = async (userId: string, notes: readonly PersistedNote[]): Promise<void> => {
  const name = await actorName(userId)
  await Promise.all([...new Set(notes.map((note) => String(note.ownerId)))].map((ownerId) => {
    const owned = notes.filter((note) => String(note.ownerId) === ownerId)
    return notificationService.createNotification({
      userId: ownerId,
      type: 'system',
      title: 'Ghi chú được chuyển vào thùng rác',
      message: owned.length === 1
        ? `${name} đã chuyển ghi chú "${owned[0]?.title}" của bạn vào thùng rác. Bạn có thể khôi phục trong 30 ngày.`
        : `${name} đã chuyển ${owned.length} ghi chú của bạn vào thùng rác. Bạn có thể khôi phục trong 30 ngày.`,
      link: '/notes/trash',
      metadata: { noteIds: owned.map((note) => String(note._id)) },
    })
  }))
}

export const noteFolderTrashService: NoteSharedTrashContract = {
  async findTrashed(userId) {
    const noteIds = await editableNoteIds(userId, true)
    return noteIds.size === 0 ? [] : notesRepository.findTrashedByOthers([...noteIds])
  },

  async moveToTrash(userId, noteIds, deletedAt, purgeAt) {
    const editable = await editableNoteIds(userId, false)
    const allowed = noteIds.filter((noteId) => editable.has(noteId))
    if (allowed.length === 0) return []
    const notes = await notesRepository.moveNotesToTrashById(allowed, userId, deletedAt, purgeAt) as PersistedNote[]
    await notifyTrashed(userId, notes)
    return notes
  },

  async restore(userId, noteId) {
    const [trashed] = await notesRepository.findTrashedByOthers([noteId])
    if (!trashed) return null
    const ownerId = String(trashed.ownerId)
    const access = await noteFolderAccessService.getNoteAccess(userId, noteId, ownerId)
    if (access?.permission !== 'edit') return null
    const note = await notesRepository.restoreNoteTrashedByOthers(noteId) as PersistedNote | null
    if (note) {
      await notificationService.createNotification({
        userId: ownerId,
        type: 'system',
        title: 'Ghi chú được khôi phục',
        message: `${await actorName(userId)} đã khôi phục ghi chú "${note.title}" của bạn từ thùng rác.`,
        link: `/notes/${noteId}`,
        metadata: { noteId },
      })
    }
    return note
  },
}
