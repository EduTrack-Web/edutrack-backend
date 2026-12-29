import { Schema, model, type InferSchemaType } from 'mongoose'

const reporterEntrySchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reasonCategory: {
      type: String,
      enum: ['spam', 'harassment', 'inappropriate', 'other'],
      required: true,
    },
    description: { type: String, trim: true, maxlength: 500 },
    reportedAt: { type: Date, default: Date.now, required: true },
  },
  { _id: false },
)

const violationReportSchema = new Schema(
  {
    targetType: {
      type: String,
      enum: ['group_message', 'direct_message', 'user', 'group'],
      required: true,
    },
    targetId: { type: Schema.Types.ObjectId, required: true, index: true },
    conversationId: { type: Schema.Types.ObjectId, index: true },
    reportedUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    contentSnapshot: { type: String, required: true, maxlength: 10_000 },
    messageCreatedAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['pending', 'resolved', 'dismissed'],
      default: 'pending',
      required: true,
      index: true,
    },
    reporters: {
      type: [reporterEntrySchema],
      default: [],
    },
    reportCount: { type: Number, default: 1, min: 1, required: true },
    contentDeleted: { type: Boolean, default: false, required: true },
    actionTaken: {
      type: String,
      enum: ['none', 'dismiss', 'delete_content', 'warn_user', 'lock_user'],
      default: 'none',
      required: true,
    },
    resolutionNote: { type: String, trim: true, maxlength: 500 },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: { type: Date },
  },
  { timestamps: true, versionKey: false },
)

violationReportSchema.index(
  { targetType: 1, targetId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
)
violationReportSchema.index({ status: 1, reportCount: -1, createdAt: -1 })

export type ViolationReportDocument = InferSchemaType<typeof violationReportSchema>
export const ViolationReportModel = model('ViolationReport', violationReportSchema)
