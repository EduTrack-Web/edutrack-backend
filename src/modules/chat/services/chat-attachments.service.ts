import { isValidObjectId } from 'mongoose'

import { ChatAttachmentModel } from '@/modules/chat/models/chat-attachment.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { UserBlockModel } from '@/modules/chat/models/user-block.model.js'
import {
  chatAttachmentStorageService,
  type ValidatedAttachmentMeta,
} from '@/modules/chat/services/chat-attachment-storage.service.js'
import type { ChatMessageAttachment } from '@/modules/chat/types/chat.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const ATTACHMENT_FETCH_TIMEOUT_MS = 15_000

interface PersistedAttachment {
  _id: unknown
  ownerId: unknown
  conversationType: 'direct' | 'group'
  conversationId: unknown
  publicId: string
  resourceType: 'image' | 'raw'
  url: string
  originalName: string
  mimeType: string
  sizeBytes: number
}

export const toChatMessageAttachment = (raw: unknown): ChatMessageAttachment | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const doc = raw as PersistedAttachment
  if (!doc._id || !doc.originalName || !doc.mimeType) return undefined
  return {
    id: String(doc._id),
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    kind: doc.resourceType === 'image' ? 'image' : 'file',
  }
}

export const loadAttachmentsFor = (messages: ReadonlyArray<{ attachmentId?: unknown }>) => {
  const ids = messages.flatMap((message) => (message.attachmentId ? [String(message.attachmentId)] : []))
  return ids.length > 0
    ? chatAttachmentsService.loadAttachmentMap(ids)
    : Promise.resolve(new Map<string, ChatMessageAttachment>())
}

export const chatAttachmentsService = {
  async loadAttachmentMap(attachmentIds: readonly string[]): Promise<Map<string, ChatMessageAttachment>> {
    const validIds = [...new Set(attachmentIds.filter((id) => isValidObjectId(id)))]
    if (validIds.length === 0) return new Map()
    const docs = await ChatAttachmentModel.find({ _id: { $in: validIds } }).lean()
    const map = new Map<string, ChatMessageAttachment>()
    for (const doc of docs) {
      const mapped = toChatMessageAttachment(doc)
      if (mapped) map.set(mapped.id, mapped)
    }
    return map
  },

  async uploadAndPersistAttachment(params: {
    ownerId: string
    conversationType: 'direct' | 'group'
    conversationId: string
    file: Express.Multer.File
    meta: ValidatedAttachmentMeta
  }): Promise<{
    attachment: ChatMessageAttachment
    rollback: () => Promise<void>
  }> {
    const uploaded = await chatAttachmentStorageService.uploadFile(params.file, params.meta)

    let createdDoc: PersistedAttachment
    try {
      const doc = await ChatAttachmentModel.create({
        ownerId: params.ownerId,
        conversationType: params.conversationType,
        conversationId: params.conversationId,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        url: uploaded.url,
        originalName: params.meta.originalName,
        mimeType: params.meta.mimeType,
        sizeBytes: params.meta.sizeBytes,
      })
      createdDoc = doc.toObject() as PersistedAttachment
    } catch {
      await chatAttachmentStorageService.deleteFile(uploaded.publicId, uploaded.resourceType)
      throw new AppError(
        500,
        'ATTACHMENT_PERSIST_FAILED',
        'Không thể lưu thông tin tệp đính kèm. Vui lòng thử lại.',
      )
    }

    const mapped = toChatMessageAttachment(createdDoc)!
    return {
      attachment: mapped,
      rollback: async () => {
        await ChatAttachmentModel.deleteOne({ _id: createdDoc._id }).catch(() => undefined)
        await chatAttachmentStorageService.deleteFile(uploaded.publicId, uploaded.resourceType)
      },
    }
  },

  async fetchAuthorizedAttachment(
    userId: string,
    attachmentId: string,
  ): Promise<{
    originalName: string
    mimeType: string
    sizeBytes: number
    resourceType: 'image' | 'raw'
    streamResponse: globalThis.Response
  }> {
    if (!isValidObjectId(attachmentId)) {
      throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Tệp không tồn tại hoặc đã bị xóa.')
    }

    const attachment = (await ChatAttachmentModel.findById(attachmentId).lean()) as PersistedAttachment | null
    if (!attachment) {
      throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Tệp không tồn tại hoặc đã bị xóa.')
    }

    const convId = String(attachment.conversationId)
    if (attachment.conversationType === 'group') {
      const [group, membership] = await Promise.all([
        ChatGroupModel.findOne({ _id: convId, status: 'active' }).lean(),
        ChatGroupMemberModel.findOne({ groupId: convId, userId }).lean(),
      ])
      if (!group || !membership) {
        throw new AppError(
          403,
          'ATTACHMENT_ACCESS_DENIED',
          'Bạn không có quyền truy cập tệp trong nhóm trò chuyện này.',
        )
      }
    } else {
      const friendship = await FriendshipModel.findOne({
        _id: convId,
        status: 'accepted',
        $or: [{ userAId: userId }, { userBId: userId }],
      }).lean()
      if (!friendship) {
        throw new AppError(
          403,
          'ATTACHMENT_ACCESS_DENIED',
          'Bạn không có quyền truy cập tệp trong cuộc trò chuyện này.',
        )
      }
      const otherUserId =
        String(friendship.userAId) === userId
          ? String(friendship.userBId)
          : String(friendship.userAId)
      const block = await UserBlockModel.findOne({
        $or: [
          { blockerId: userId, blockedId: otherUserId },
          { blockerId: otherUserId, blockedId: userId },
        ],
      }).lean()
      if (block) {
        throw new AppError(
          403,
          'ATTACHMENT_ACCESS_DENIED',
          'Bạn không có quyền truy cập tệp trong cuộc trò chuyện này.',
        )
      }
    }

    let upstream: globalThis.Response
    try {
      upstream = await fetch(attachment.url, {
        signal: AbortSignal.timeout(ATTACHMENT_FETCH_TIMEOUT_MS),
      })
    } catch {
      throw new AppError(502, 'ATTACHMENT_FETCH_FAILED', 'Không thể tải tệp lúc này. Vui lòng thử lại.')
    }

    if (upstream.status === 404 || upstream.status === 410) {
      throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Tệp không tồn tại hoặc đã bị xóa.')
    }
    if (!upstream.ok) {
      throw new AppError(502, 'ATTACHMENT_FETCH_FAILED', 'Không thể tải tệp lúc này. Vui lòng thử lại.')
    }

    return {
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      resourceType: attachment.resourceType,
      streamResponse: upstream,
    }
  },
}
