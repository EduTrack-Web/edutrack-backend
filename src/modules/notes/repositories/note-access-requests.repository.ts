import { Types } from 'mongoose'

import { NoteAccessRequestModel } from '@/modules/notes/models/note-access-request.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import type { NotePermission } from '@/modules/notes/types/notes.types.js'

const unseenFilter = async (ownerId: string, noteId?: string) => {
  const notes = await NoteModel.find({ ownerId, deletedAt: null, ...(noteId ? { _id: noteId } : {}) }).select('_id').lean()
  return { noteId: { $in: notes.map((note) => note._id) }, status: 'pending' as const, ownerSeenAt: null }
}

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
          ownerSeenAt: null,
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

  resolvePendingForUser: (
    noteId: string,
    requesterId: string,
    permissions: readonly NotePermission[],
    respondedBy: string,
  ) =>
    NoteAccessRequestModel.updateOne(
      { noteId, requesterId, status: 'pending', requestedPermission: { $in: permissions } },
      { $set: { status: 'approved', respondedBy, respondedAt: new Date() } },
    ),

  countPendingByNoteIds: async (noteIds: readonly string[]): Promise<Record<string, number>> => {
    if (noteIds.length === 0) return {}
    const rows = await NoteAccessRequestModel.aggregate<{ _id: unknown; count: number }>([
      { $match: { noteId: { $in: noteIds.map((id) => new Types.ObjectId(id)) }, status: 'pending' } },
      { $group: { _id: '$noteId', count: { $sum: 1 } } },
    ])
    return Object.fromEntries(rows.map((row) => [String(row._id), row.count]))
  },

  countUnseenByOwner: async (ownerId: string): Promise<number> =>
    NoteAccessRequestModel.countDocuments(await unseenFilter(ownerId)),

  markSeenByOwner: async (ownerId: string, noteId?: string) =>
    NoteAccessRequestModel.updateMany(
      await unseenFilter(ownerId, noteId),
      { $set: { ownerSeenAt: new Date() } },
      { timestamps: false },
    ),

  deleteByNoteId: (noteId: string) =>
    NoteAccessRequestModel.deleteMany({ noteId }),
}
