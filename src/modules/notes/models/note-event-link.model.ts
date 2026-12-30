import { Schema, model } from 'mongoose'

const noteEventLinkSchema = new Schema({
  noteId: { type: Schema.Types.ObjectId, ref: 'Note', required: true },
  eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  eventPermission: {
    type: String,
    enum: ['none', 'view', 'comment', 'edit'],
    default: 'none',
    required: true,
  },
  occurrences: {
    type: [{ _id: false, from: { type: String, default: null }, to: { type: String, default: null } }],
    default: undefined,
  },
}, { timestamps: true })

noteEventLinkSchema.index({ noteId: 1, eventId: 1 }, { unique: true })
noteEventLinkSchema.index({ eventId: 1, noteId: 1 })
noteEventLinkSchema.index({ eventId: 1, eventPermission: 1 })

export const NoteEventLinkModel = model('NoteEventLink', noteEventLinkSchema)
