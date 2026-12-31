import { Schema, model, type InferSchemaType } from 'mongoose'

const noteAccessRequestSchema = new Schema(
  {
    noteId: { type: Schema.Types.ObjectId, ref: 'Note', required: true },
    requesterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedPermission: { type: String, enum: ['view', 'comment', 'edit'], required: true, default: 'view' },
    message: { type: String, trim: true, maxlength: 300, default: '' },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], required: true, default: 'pending' },
    respondedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    respondedAt: { type: Date, default: null },
    ownerSeenAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
)

noteAccessRequestSchema.index({ noteId: 1, requesterId: 1 }, { unique: true })
noteAccessRequestSchema.index({ noteId: 1, status: 1, createdAt: -1 })

export type NoteAccessRequestDocument = InferSchemaType<typeof noteAccessRequestSchema>
export const NoteAccessRequestModel = model('NoteAccessRequest', noteAccessRequestSchema)
