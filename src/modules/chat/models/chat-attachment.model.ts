import { Schema, model, type InferSchemaType } from 'mongoose'

const chatAttachmentSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    conversationType: {
      type: String,
      enum: ['direct', 'group'],
      required: true,
    },
    conversationId: { type: Schema.Types.ObjectId, required: true },
    publicId: { type: String, required: true },
    resourceType: {
      type: String,
      enum: ['image', 'raw'],
      required: true,
    },
    url: { type: String, required: true },
    originalName: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true, maxlength: 128 },
    sizeBytes: { type: Number, required: true, min: 1 },
  },
  { timestamps: true, versionKey: false },
)

chatAttachmentSchema.index({ conversationType: 1, conversationId: 1, createdAt: -1 })

export type ChatAttachmentDocument = InferSchemaType<typeof chatAttachmentSchema>
export const ChatAttachmentModel = model('ChatAttachment', chatAttachmentSchema)
