import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'

export const noteEventLinksRepository = {
  findByNote: (noteId: string) => NoteEventLinkModel.find({ noteId }).select('eventId').lean(),
  findByEvent: (eventId: string) => NoteEventLinkModel.find({ eventId }).select('noteId').lean(),
  findOne: (noteId: string, eventId: string) => NoteEventLinkModel.exists({ noteId, eventId }),
  create: (noteId: string, eventId: string, createdBy: string) =>
    NoteEventLinkModel.create({ noteId, eventId, createdBy }),
  delete: (noteId: string, eventId: string) => NoteEventLinkModel.deleteOne({ noteId, eventId }),
  deleteByNote: (noteId: string) => NoteEventLinkModel.deleteMany({ noteId }),
  deleteByEvent: (eventId: string) => NoteEventLinkModel.deleteMany({ eventId }),
}
