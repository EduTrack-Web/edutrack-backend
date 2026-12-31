import { NoteFolderEventLinkModel } from '@/modules/notes/models/note-folder-event-link.model.js'
import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import type { NoteEventSharePermission, NoteLinkDayRange } from '@/modules/notes/types/notes.types.js'

export const noteEventLinksRepository = {
  findByNote: (noteId: string) =>
    NoteEventLinkModel.find({ noteId }).select('eventId eventPermission occurrences').lean(),
  findByEvent: (eventId: string) =>
    NoteEventLinkModel.find({ eventId }).select('noteId eventPermission occurrences').lean(),
  findOne: (noteId: string, eventId: string) =>
    NoteEventLinkModel.findOne({ noteId, eventId }).select('noteId eventId eventPermission occurrences').lean(),
  findSharedLinksForNote: (noteId: string) =>
    NoteEventLinkModel.find({ noteId, eventPermission: { $ne: 'none' } })
      .select('eventId eventPermission')
      .lean(),
  findSharedLinksByEventIds: (eventIds: readonly string[]) =>
    eventIds.length === 0
      ? Promise.resolve([])
      : NoteEventLinkModel.find({ eventId: { $in: eventIds }, eventPermission: { $ne: 'none' } })
          .select('noteId eventId eventPermission')
          .lean(),
  create: (
    noteId: string,
    eventId: string,
    createdBy: string,
    eventPermission: NoteEventSharePermission = 'none',
    occurrences: NoteLinkDayRange[] = [],
  ) => NoteEventLinkModel.create({ noteId, eventId, createdBy, eventPermission, occurrences }),
  setOccurrences: (noteId: string, eventId: string, occurrences: NoteLinkDayRange[]) =>
    NoteEventLinkModel.updateOne({ noteId, eventId }, { $set: { occurrences } }),
  updateEventPermission: (
    noteId: string,
    eventId: string,
    eventPermission: NoteEventSharePermission,
  ) =>
    NoteEventLinkModel.findOneAndUpdate(
      { noteId, eventId },
      { $set: { eventPermission } },
      { returnDocument: 'after', runValidators: true },
    ).lean(),
  delete: (noteId: string, eventId: string) => NoteEventLinkModel.deleteOne({ noteId, eventId }),
  deleteByNote: (noteId: string) => NoteEventLinkModel.deleteMany({ noteId }),
  deleteByEvent: async (eventId: string) => {
    await NoteFolderEventLinkModel.deleteMany({ eventId })
    return NoteEventLinkModel.deleteMany({ eventId })
  },
  deleteByEvents: async (eventIds: readonly string[]) => {
    if (eventIds.length === 0) return { deletedCount: 0 }
    await NoteFolderEventLinkModel.deleteMany({ eventId: { $in: eventIds } })
    return NoteEventLinkModel.deleteMany({ eventId: { $in: eventIds } })
  },
}
