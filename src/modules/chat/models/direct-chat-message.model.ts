import { Schema, model, type InferSchemaType } from 'mongoose'

import {
  CHAT_MESSAGE_CLIENT_ID_MAX_LENGTH,
  CHAT_MESSAGE_CLIENT_ID_MIN_LENGTH,
  CHAT_MESSAGE_REACTION_EMOJIS,
  CHAT_MESSAGE_TEXT_MAX_LENGTH,
} from '@/modules/chat/config/chat.config.js'

const directChatMessageReactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, enum: CHAT_MESSAGE_REACTION_EMOJIS, required: true },
  },
  { _id: false },
)

const groupInvitationReferenceSchema = new Schema(
  {
    invitationId: { type: Schema.Types.ObjectId, ref: 'ChatGroupInvitation', required: true },
    groupId: { type: Schema.Types.ObjectId, ref: 'ChatGroup', required: true },
    groupName: { type: String, required: true },
  },
  { _id: false },
)

const directChatMessageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Friendship', required: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    clientMessageId: {
      type: String,
      required: true,
      minlength: CHAT_MESSAGE_CLIENT_ID_MIN_LENGTH,
      maxlength: CHAT_MESSAGE_CLIENT_ID_MAX_LENGTH,
    },
    content: {
      type: String,
      default: '',
      validate: {
        validator: (value: string) => Array.from(value).length <= CHAT_MESSAGE_TEXT_MAX_LENGTH,
        message: `Nội dung tin nhắn không được vượt quá ${CHAT_MESSAGE_TEXT_MAX_LENGTH.toLocaleString('vi-VN')} ký tự.`,
      },
    },
    attachmentId: { type: Schema.Types.ObjectId, ref: 'ChatAttachment', default: null },
    replyToMessageId: { type: Schema.Types.ObjectId, ref: 'DirectChatMessage', default: null },
    groupInvitation: { type: groupInvitationReferenceSchema },
    reactions: { type: [directChatMessageReactionSchema], default: [] },
    isPinned: { type: Boolean, default: false },
    pinnedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    pinnedAt: { type: Date, default: null },
    isEdited: { type: Boolean, default: false },
    editedAt: { type: Date, default: null },
    isRecalled: { type: Boolean, default: false },
    recalledAt: { type: Date, default: null },
    deletedForUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    isDeletedByAdmin: { type: Boolean, default: false },
    deletedByAdminAt: { type: Date },
  },
  { timestamps: true, versionKey: false },
)

directChatMessageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 })
directChatMessageSchema.index({ 'groupInvitation.invitationId': 1 }, { sparse: true })
directChatMessageSchema.index({ conversationId: 1, isPinned: 1, pinnedAt: -1 })
directChatMessageSchema.index(
  { conversationId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true },
)

export type DirectChatMessageDocument = InferSchemaType<typeof directChatMessageSchema>
export const DirectChatMessageModel = model('DirectChatMessage', directChatMessageSchema)
