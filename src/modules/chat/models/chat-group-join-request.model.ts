import { Schema, model, type InferSchemaType } from 'mongoose'

const joinAnswerSchema = new Schema(
  {
    question: { type: String, required: true, trim: true, maxlength: 200 },
    answer: { type: String, required: true, trim: true, maxlength: 500 },
  },
  { _id: false },
)

const chatGroupJoinRequestSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'ChatGroup', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    answers: { type: [joinAnswerSchema], default: [] },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], required: true, default: 'pending' },
    reviewedById: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
  },
  { timestamps: true },
)

chatGroupJoinRequestSchema.index(
  { groupId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
)
chatGroupJoinRequestSchema.index({ groupId: 1, status: 1, createdAt: -1 })

export type ChatGroupJoinRequestDocument = InferSchemaType<typeof chatGroupJoinRequestSchema>
export const ChatGroupJoinRequestModel = model('ChatGroupJoinRequest', chatGroupJoinRequestSchema)
