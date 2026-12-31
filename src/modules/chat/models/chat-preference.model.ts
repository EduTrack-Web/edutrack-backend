import { Schema, model, type InferSchemaType } from 'mongoose'

const visibilityEnum = ['everyone', 'friends', 'private'] as const

const chatPreferenceSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    showActivityStatus: { type: Boolean, default: true, required: true },
    showReadReceipts: { type: Boolean, default: true, required: true },
    soundEnabled: { type: Boolean, default: true, required: true },
    messageBannerEnabled: { type: Boolean, default: true, required: true },
    emailVisibility: { type: String, enum: visibilityEnum, default: 'friends', required: true },
    phoneVisibility: { type: String, enum: visibilityEnum, default: 'friends', required: true },
    genderVisibility: { type: String, enum: visibilityEnum, default: 'friends', required: true },
    requestsSeenAt: { type: Date },
    composerGuideSeenAt: { type: Date },
    dateOfBirthVisibility: { type: String, enum: visibilityEnum, default: 'friends', required: true },
  },
  { timestamps: true, versionKey: false },
)

export type ChatPreferenceDocument = InferSchemaType<typeof chatPreferenceSchema>
export const ChatPreferenceModel = model('ChatPreference', chatPreferenceSchema)
