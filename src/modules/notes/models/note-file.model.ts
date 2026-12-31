import { Schema, model, type InferSchemaType } from 'mongoose'

const noteFileSchema = new Schema(
  {
    noteId: { type: Schema.Types.ObjectId, ref: 'Note', required: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    publicId: { type: String, required: true, index: true },
    resourceType: { type: String, enum: ['raw', 'video'], required: true },
    url: { type: String, required: true },
    originalName: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true, maxlength: 128 },
    sizeBytes: { type: Number, required: true, min: 1 },
  },
  { timestamps: true, versionKey: false },
)

export type NoteFileDocument = InferSchemaType<typeof noteFileSchema>
export const NoteFileModel = model('NoteFile', noteFileSchema)
