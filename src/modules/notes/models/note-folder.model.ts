import { Schema, model, type InferSchemaType } from 'mongoose'

import { NOTE_FOLDER_NAME_MAX_LENGTH } from '@/modules/notes/config/notes.config.js'

const noteFolderSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: NOTE_FOLDER_NAME_MAX_LENGTH },
    parentId: { type: Schema.Types.ObjectId, ref: 'NoteFolder', default: null },
  },
  { timestamps: true, versionKey: false },
)

noteFolderSchema.index({ ownerId: 1, parentId: 1 })

export type NoteFolderDocument = InferSchemaType<typeof noteFolderSchema>
export const NoteFolderModel = model('NoteFolder', noteFolderSchema)
