import { NoteAccessRequestModel } from '@/modules/notes/models/note-access-request.model.js'
import type { NotePermission } from '@/modules/notes/types/notes.types.js'

export const noteAccessRequestsRepository = {
  findPendingByNoteId: (noteId: string) =>
    NoteAccessRequestModel.find({ noteId, status: 'pending' })
      .sort({ createdAt: -1 })
      .populate('requesterId', 'fullName username avatarUrl')
      .lean(),

  findPendingByNoteAndRequester: (noteId: string, requesterId: string) =>
    NoteAccessRequestModel.exists({ noteId, requesterId, status: 'pending' }),

  findByIdInNote: (noteId: string, requestId: string) =>
    NoteAccessRequestModel.findOne({ _id: requestId, noteId })
      .populate('requesterId', 'fullName username avatarUrl')
      .lean(),

  upsertPending: (
    noteId: string,
    requesterId: string,
    requestedPermission: NotePermission,
    message: string,
  ) =>
    NoteAccessRequestModel.findOneAndUpdate(
      { noteId, requesterId },
      {
        $set: {
          requestedPermission,
          message,
          status: 'pending',
          respondedBy: null,
          respondedAt: null,
        },
      },
      { returnDocument: 'after', upsert: true, runValidators: true },
    )
      .populate('requesterId', 'fullName username avatarUrl')
      .lean(),

  updateStatus: (
    noteId: string,
    requestId: string,
    status: 'approved' | 'rejected',
    respondedBy: string,
  ) =>
    NoteAccessRequestModel.findOneAndUpdate(
      { _id: requestId, noteId, status: 'pending' },
      { $set: { status, respondedBy, respondedAt: new Date() } },
      { returnDocument: 'after', runValidators: true },
    )
      .populate('requesterId', 'fullName username avatarUrl')
      .lean(),

  deleteByNoteId: (noteId: string) =>
    NoteAccessRequestModel.deleteMany({ noteId }),
}
