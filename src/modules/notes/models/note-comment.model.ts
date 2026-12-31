import { Schema, model, type InferSchemaType } from 'mongoose'

const noteCommentSchema = new Schema(
  {
    noteId: { type: Schema.Types.ObjectId, ref: 'Note', required: true, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    content: { type: String, required: true, trim: true, maxlength: 1000 },
    quote: { type: String, trim: true, maxlength: 300, default: '' },
    anchor: {
      type: new Schema({
        before: { type: String, default: '', maxlength: 60 },
        after: { type: String, default: '', maxlength: 60 },
        start: { type: Number, required: true, min: 0 },
      }, { _id: false }),
      required: false,
    },
  },
  { timestamps: true, versionKey: false },
)

noteCommentSchema.index({ noteId: 1, createdAt: 1 })

export type NoteCommentDocument = InferSchemaType<typeof noteCommentSchema>
export const NoteCommentModel = model('NoteComment', noteCommentSchema)
