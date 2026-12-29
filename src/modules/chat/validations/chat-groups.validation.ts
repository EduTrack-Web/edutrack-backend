import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import {
  CHAT_GROUP_DESCRIPTION_MAX_LENGTH,
  CHAT_GROUP_DEFAULT_HISTORY_VISIBILITY,
  CHAT_GROUP_HISTORY_VALUES,
  CHAT_GROUP_MEMBER_PERMISSION_KEYS,
  CHAT_GROUP_MIN_SELECTED_USERS,
  CHAT_GROUP_NAME_MAX_LENGTH,
  CHAT_GROUP_NAME_MIN_LENGTH,
  CHAT_GROUP_ROLE_VALUES,
  type ChatGroupHistoryVisibility,
  type ChatGroupMemberPermissions,
  type ChatGroupRole,
} from '@/modules/chat/config/chat.config.js'

export interface CreateChatGroupInput {
  name: string
  description: string
  participantIds: string[]
  historyVisibility: ChatGroupHistoryVisibility
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const validateCreateChatGroup = (input: unknown): CreateChatGroupInput => {
  if (!isRecord(input)) throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
  const allowedKeys = ['name', 'description', 'participantIds', 'historyVisibility']
  if (!Object.keys(input).every((key) => allowedKeys.includes(key))) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
  }

  const fieldErrors: Record<string, string> = {}
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/gu, ' ') : ''
  const description = typeof input.description === 'string'
    ? input.description.trim().replace(/\s+/gu, ' ')
    : input.description === undefined ? '' : ''
  const participantIds = Array.isArray(input.participantIds)
    ? [...new Set(input.participantIds.filter((value): value is string => typeof value === 'string'))]
    : []
  const historyVisibility = input.historyVisibility === undefined
    ? CHAT_GROUP_DEFAULT_HISTORY_VISIBILITY
    : input.historyVisibility

  if (name.length < CHAT_GROUP_NAME_MIN_LENGTH || name.length > CHAT_GROUP_NAME_MAX_LENGTH) {
    fieldErrors.name = `Tên nhóm phải có từ ${CHAT_GROUP_NAME_MIN_LENGTH} đến ${CHAT_GROUP_NAME_MAX_LENGTH} ký tự.`
  }
  if (typeof input.description !== 'string' && input.description !== undefined) {
    fieldErrors.description = 'Mô tả nhóm không hợp lệ.'
  } else if (description.length > CHAT_GROUP_DESCRIPTION_MAX_LENGTH) {
    fieldErrors.description = `Mô tả không được vượt quá ${CHAT_GROUP_DESCRIPTION_MAX_LENGTH} ký tự.`
  }
  if (!Array.isArray(input.participantIds)
    || participantIds.length < CHAT_GROUP_MIN_SELECTED_USERS
    || !participantIds.every((userId) => isValidObjectId(userId))) {
    fieldErrors.participantIds = `Vui lòng chọn ít nhất ${CHAT_GROUP_MIN_SELECTED_USERS} người khác.`
  }
  if (!CHAT_GROUP_HISTORY_VALUES.includes(historyVisibility as ChatGroupHistoryVisibility)) {
    fieldErrors.historyVisibility = 'Quyền xem lịch sử nhóm không hợp lệ.'
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', fieldErrors)
  }

  return {
    name,
    description,
    participantIds,
    historyVisibility: historyVisibility as ChatGroupHistoryVisibility,
  }
}

export interface UpdateChatGroupInput {
  name?: string
  description?: string
  inviteLinksEnabled?: boolean
  historyVisibility?: ChatGroupHistoryVisibility
  requireJoinApproval?: boolean
  joinQuestions?: string[]
  memberPermissions?: Partial<ChatGroupMemberPermissions>
}

export const validateUpdateChatGroup = (input: unknown): UpdateChatGroupInput => {
  if (!isRecord(input)) throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
  const fieldErrors: Record<string, string> = {}
  const update: UpdateChatGroupInput = {}

  if (input.name !== undefined) {
    const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/gu, ' ') : ''
    if (name.length < CHAT_GROUP_NAME_MIN_LENGTH || name.length > CHAT_GROUP_NAME_MAX_LENGTH) {
      fieldErrors.name = `Tên nhóm phải có từ ${CHAT_GROUP_NAME_MIN_LENGTH} đến ${CHAT_GROUP_NAME_MAX_LENGTH} ký tự.`
    } else {
      update.name = name
    }
  }

  if (input.description !== undefined) {
    if (typeof input.description !== 'string') {
      fieldErrors.description = 'Mô tả nhóm không hợp lệ.'
    } else {
      const description = input.description.trim().replace(/\s+/gu, ' ')
      if (description.length > CHAT_GROUP_DESCRIPTION_MAX_LENGTH) {
        fieldErrors.description = `Mô tả không được vượt quá ${CHAT_GROUP_DESCRIPTION_MAX_LENGTH} ký tự.`
      } else {
        update.description = description
      }
    }
  }

  if (input.inviteLinksEnabled !== undefined) {
    if (typeof input.inviteLinksEnabled !== 'boolean') {
      fieldErrors.inviteLinksEnabled = 'Trạng thái liên kết mời không hợp lệ.'
    } else {
      update.inviteLinksEnabled = input.inviteLinksEnabled
    }
  }

  if (input.historyVisibility !== undefined) {
    if (!CHAT_GROUP_HISTORY_VALUES.includes(input.historyVisibility as ChatGroupHistoryVisibility)) {
      fieldErrors.historyVisibility = 'Quyền xem lịch sử tin nhắn không hợp lệ.'
    } else {
      update.historyVisibility = input.historyVisibility as ChatGroupHistoryVisibility
    }
  }

  if (input.requireJoinApproval !== undefined) {
    if (typeof input.requireJoinApproval !== 'boolean') {
      fieldErrors.requireJoinApproval = 'Trạng thái phê duyệt thành viên không hợp lệ.'
    } else {
      update.requireJoinApproval = input.requireJoinApproval
    }
  }

  if (input.joinQuestions !== undefined) {
    if (!Array.isArray(input.joinQuestions)) {
      fieldErrors.joinQuestions = 'Danh sách câu hỏi duyệt thành viên không hợp lệ.'
    } else {
      const normalized = input.joinQuestions
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim().replace(/\s+/gu, ' '))
        .filter((item) => item.length > 0)
      if (normalized.length > 3) {
        fieldErrors.joinQuestions = 'Tối đa 3 câu hỏi duyệt thành viên.'
      } else if (normalized.some((item) => item.length > 200)) {
        fieldErrors.joinQuestions = 'Mỗi câu hỏi không được vượt quá 200 ký tự.'
      } else {
        update.joinQuestions = normalized
      }
    }
  }

  if (input.memberPermissions !== undefined) {
    const permissions = input.memberPermissions
    const entries = isRecord(permissions) ? Object.entries(permissions) : []
    const isValid = entries.length > 0 && entries.every(([key, value]) =>
      (CHAT_GROUP_MEMBER_PERMISSION_KEYS as readonly string[]).includes(key) && typeof value === 'boolean')
    if (isValid) {
      update.memberPermissions = permissions as Partial<ChatGroupMemberPermissions>
    } else {
      fieldErrors.memberPermissions = 'Quyền của thành viên không hợp lệ.'
    }
  }

  if (Object.keys(update).length === 0 && Object.keys(fieldErrors).length === 0) {
    fieldErrors.name = 'Vui lòng nhập thông tin cần cập nhật.'
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', fieldErrors)
  }

  return update
}

export const validateAddGroupMembers = (input: unknown): { participantIds: string[] } => {
  if (!isRecord(input)) throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
  const participantIds = Array.isArray(input.participantIds)
    ? [...new Set(input.participantIds.filter((value): value is string => typeof value === 'string'))]
    : []
  if (participantIds.length === 0 || !participantIds.every((id) => isValidObjectId(id))) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      participantIds: 'Vui lòng chọn ít nhất một tài khoản hợp lệ.',
    })
  }
  return { participantIds }
}

export const validateUpdateGroupMemberRole = (input: unknown): { role: ChatGroupRole } => {
  if (!isRecord(input) || !CHAT_GROUP_ROLE_VALUES.includes(input.role as ChatGroupRole)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Vai trò thành viên không hợp lệ.', {
      role: 'Vai trò thành viên không hợp lệ.',
    })
  }
  return { role: input.role as ChatGroupRole }
}

export const validateJoinGroupAnswers = (
  input: unknown,
  requiredQuestions: readonly string[],
): Array<{ question: string; answer: string }> => {
  if (requiredQuestions.length === 0) return []
  const rawAnswers = isRecord(input) && Array.isArray(input.answers) ? input.answers : []
  const answerByQuestion = new Map<string, string>()
  for (const item of rawAnswers) {
    if (!isRecord(item)) continue
    const question = typeof item.question === 'string' ? item.question.trim() : ''
    const answer = typeof item.answer === 'string' ? item.answer.trim().replace(/\s+/gu, ' ') : ''
    if (question && answer) {
      answerByQuestion.set(question, answer)
    }
  }

  const missingIndex = requiredQuestions.findIndex((q) => !answerByQuestion.get(q))
  if (missingIndex >= 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Vui lòng trả lời đầy đủ câu hỏi tham gia nhóm.', {
      answers: 'Vui lòng trả lời đầy đủ câu hỏi tham gia nhóm.',
    })
  }

  const tooLong = requiredQuestions.some((q) => (answerByQuestion.get(q)?.length ?? 0) > 500)
  if (tooLong) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Mỗi câu trả lời không được vượt quá 500 ký tự.', {
      answers: 'Mỗi câu trả lời không được vượt quá 500 ký tự.',
    })
  }

  return requiredQuestions.map((question) => ({
    question,
    answer: answerByQuestion.get(question) ?? '',
  }))
}
