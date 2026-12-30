import { Schema, model } from 'mongoose'

const noteFolderEventLinkSchema = new Schema(
  {
    folderId: { type: Schema.Types.ObjectId, ref: 'NoteFolder', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    eventPermission: { type: String, enum: ['none', 'view', 'comment', 'edit'], default: 'view', required: true },
    occurrences: {
      type: [{ _id: false, from: { type: String, default: null }, to: { type: String, default: null } }],
      default: undefined,
    },
  },
  { timestamps: true, versionKey: false },
)

noteFolderEventLinkSchema.index({ folderId: 1, eventId: 1 }, { unique: true })
noteFolderEventLinkSchema.index({ eventId: 1 })

export const NoteFolderEventLinkModel = model('NoteFolderEventLink', noteFolderEventLinkSchema)
