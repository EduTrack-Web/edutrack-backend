import { Schema, model, type InferSchemaType } from 'mongoose'

import {
  CHAT_MESSAGE_CLIENT_ID_MAX_LENGTH,
  CHAT_MESSAGE_CLIENT_ID_MIN_LENGTH,
  CHAT_MESSAGE_REACTION_EMOJIS,
  CHAT_MESSAGE_TEXT_MAX_LENGTH,
} from '@/modules/chat/config/chat.config.js'

const chatMessageReactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, enum: CHAT_MESSAGE_REACTION_EMOJIS, required: true },
  },
  { _id: false },
)

const chatMessagePollOptionSchema = new Schema(
  {
    id: { type: String, required: true },
    text: { type: String, required: true, maxlength: 120 },
    voterIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { _id: false },
)

const chatMessagePollSchema = new Schema(
  {
    question: { type: String, required: true, maxlength: 200 },
    allowsMultiple: { type: Boolean, default: false, required: true },
    isClosed: { type: Boolean, default: false, required: true },
    options: { type: [chatMessagePollOptionSchema], default: [] },
  },
  { _id: false },
)

const chatMessageSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'ChatGroup', required: true },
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
    poll: { type: chatMessagePollSchema, default: null },
    replyToMessageId: { type: Schema.Types.ObjectId, ref: 'ChatMessage', default: null },
    mentionUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    reactions: { type: [chatMessageReactionSchema], default: [] },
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

chatMessageSchema.index({ groupId: 1, createdAt: -1, _id: -1 })
chatMessageSchema.index({ groupId: 1, isPinned: 1, pinnedAt: -1 })
chatMessageSchema.index(
  { groupId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true },
)

export type ChatMessageDocument = InferSchemaType<typeof chatMessageSchema>
export const ChatMessageModel = model('ChatMessage', chatMessageSchema)
