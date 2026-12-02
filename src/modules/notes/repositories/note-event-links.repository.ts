import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import type { NoteEventSharePermission } from '@/modules/notes/types/notes.types.js'

export const noteEventLinksRepository = {
  findByNote: (noteId: string) =>
    NoteEventLinkModel.find({ noteId }).select('eventId eventPermission').lean(),
  findByEvent: (eventId: string) =>
    NoteEventLinkModel.find({ eventId }).select('noteId eventPermission').lean(),
  findOne: (noteId: string, eventId: string) =>
    NoteEventLinkModel.findOne({ noteId, eventId }).select('noteId eventId eventPermission').lean(),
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
  ) => NoteEventLinkModel.create({ noteId, eventId, createdBy, eventPermission }),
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
  deleteByEvent: (eventId: string) => NoteEventLinkModel.deleteMany({ eventId }),
  deleteByEvents: (eventIds: readonly string[]) =>
    eventIds.length === 0
      ? Promise.resolve({ deletedCount: 0 })
      : NoteEventLinkModel.deleteMany({ eventId: { $in: eventIds } }),
}
