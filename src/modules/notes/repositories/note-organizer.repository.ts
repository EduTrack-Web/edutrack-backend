import { UserModel } from '@/modules/auth/models/user.model.js'
import type { NoteListView } from '@/modules/notes/config/notes.config.js'
import { NoteFolderModel } from '@/modules/notes/models/note-folder.model.js'
import { NotePlacementModel } from '@/modules/notes/models/note-placement.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'

export const noteOrganizerRepository = {
  findFolders: (userId: string) => NoteFolderModel.find({ ownerId: userId }).sort({ name: 1, _id: 1 }).lean(),

  createFolder: (userId: string, name: string, parentId: string | null) =>
    NoteFolderModel.create({ ownerId: userId, name, parentId }),

  updateFolder: (userId: string, folderId: string, update: { name?: string; parentId?: string | null }) =>
    NoteFolderModel.findOneAndUpdate(
      { _id: folderId, ownerId: userId },
      { $set: update },
      { returnDocument: 'after', runValidators: true },
    ),

  moveFolderContents: async (userId: string, folderId: string, parentId: string | null): Promise<void> => {
    await Promise.all([
      NoteFolderModel.updateMany({ ownerId: userId, parentId: folderId }, { $set: { parentId } }),
      NotePlacementModel.updateMany({ userId, folderId }, { $set: { folderId: parentId } }),
    ])
  },

  deleteFolder: (userId: string, folderId: string) =>
    NoteFolderModel.findOneAndDelete({ _id: folderId, ownerId: userId }),

  findPlacements: (userId: string) => NotePlacementModel.find({ userId }).lean(),

  findPlacement: (userId: string, noteId: string) => NotePlacementModel.findOne({ userId, noteId }).lean(),

  savePlacement: (userId: string, noteId: string, update: { isPinned?: boolean; folderId?: string | null }) =>
    NotePlacementModel.findOneAndUpdate(
      { userId, noteId },
      { $set: update },
      { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true },
    ).lean(),

  saveFolderForNotes: (userId: string, noteIds: readonly string[], folderId: string | null) =>
    NotePlacementModel.bulkWrite(
      noteIds.map((noteId) => ({
        updateOne: {
          filter: { userId, noteId },
          update: { $set: { folderId }, $setOnInsert: { isPinned: false } },
          upsert: true,
        },
      })),
      { ordered: false },
    ),

  findOwnedActiveNoteIds: async (userId: string, noteIds: readonly string[]): Promise<string[]> => {
    const notes = await NoteModel.find({ _id: { $in: noteIds }, ownerId: userId, deletedAt: null }).select('_id').lean()
    return notes.map((note) => String(note._id))
  },

  deletePlacements: (userId: string, noteIds: readonly string[]) =>
    NotePlacementModel.deleteMany({ userId, noteId: { $in: noteIds } }),

  deletePlacementsByNote: (noteId: string) => NotePlacementModel.deleteMany({ noteId }),

  findOwnedOrTrashedNoteIds: async (userId: string, noteIds: readonly string[]): Promise<string[]> => {
    const notes = await NoteModel.find({
      _id: { $in: noteIds },
      $or: [{ ownerId: userId }, { deletedAt: { $ne: null } }],
    }).select('_id').lean()
    return notes.map((note) => String(note._id))
  },

  findDefaultView: async (userId: string): Promise<NoteListView | undefined> => {
    const user = await UserModel.findById(userId).select('preferences.notes').lean()
    return user?.preferences?.notes?.defaultView ?? undefined
  },

  saveDefaultView: (userId: string, defaultView: NoteListView) =>
    UserModel.updateOne({ _id: userId }, { $set: { 'preferences.notes.defaultView': defaultView } }),
}
