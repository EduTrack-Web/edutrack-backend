import { NoteCommentModel } from '@/modules/notes/models/note-comment.model.js'

export const noteCommentsRepository = {
  findByNoteId: (noteId: string) =>
    NoteCommentModel.find({ noteId })
      .sort({ createdAt: 1 })
      .populate('authorId', 'fullName username avatarUrl')
      .lean(),

  findByIdInNote: (noteId: string, commentId: string) =>
    NoteCommentModel.findOne({ _id: commentId, noteId }).lean(),

  create: async (noteId: string, authorId: string, content: string, quote = '') => {
    const created = await NoteCommentModel.create({ noteId, authorId, content, quote })
    return NoteCommentModel.findById(created._id)
      .populate('authorId', 'fullName username avatarUrl')
      .lean()
  },

  deleteById: (noteId: string, commentId: string) =>
    NoteCommentModel.deleteOne({ _id: commentId, noteId }),

  deleteByNoteId: (noteId: string) =>
    NoteCommentModel.deleteMany({ noteId }),
}
