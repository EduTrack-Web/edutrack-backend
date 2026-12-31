import { Schema, model, type InferSchemaType } from 'mongoose'

const notePlacementSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    noteId: { type: Schema.Types.ObjectId, ref: 'Note', required: true },
    isPinned: { type: Boolean, default: false, required: true },
    folderId: { type: Schema.Types.ObjectId, ref: 'NoteFolder', default: null },
  },
  { timestamps: true, versionKey: false },
)

notePlacementSchema.index({ userId: 1, noteId: 1 }, { unique: true })
notePlacementSchema.index({ noteId: 1 })
notePlacementSchema.index({ userId: 1, folderId: 1 })
notePlacementSchema.index({ folderId: 1 })

export type NotePlacementDocument = InferSchemaType<typeof notePlacementSchema>
export const NotePlacementModel = model('NotePlacement', notePlacementSchema)
