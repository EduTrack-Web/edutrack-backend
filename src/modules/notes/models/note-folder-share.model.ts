import { Schema, model } from 'mongoose'

const noteFolderShareSchema = new Schema(
  {
    folderId: { type: Schema.Types.ObjectId, ref: 'NoteFolder', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    permission: { type: String, enum: ['view', 'comment', 'edit'], required: true },
    grantedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false },
)

noteFolderShareSchema.index({ folderId: 1, userId: 1 }, { unique: true })
noteFolderShareSchema.index({ userId: 1 })

export const NoteFolderShareModel = model('NoteFolderShare', noteFolderShareSchema)
