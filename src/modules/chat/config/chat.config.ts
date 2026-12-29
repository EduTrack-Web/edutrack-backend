export const CHAT_GROUP_NAME_MIN_LENGTH = 1
export const CHAT_GROUP_NAME_MAX_LENGTH = 100
export const CHAT_GROUP_DESCRIPTION_MAX_LENGTH = 500
export const CHAT_GROUP_MIN_SELECTED_USERS = 2
export const CHAT_GROUP_INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1_000
export const CHAT_MESSAGE_TEXT_MAX_LENGTH = 5_000
export const CHAT_MESSAGE_RECALL_WINDOW_MS = 12 * 60 * 60 * 1_000
export const CHAT_MESSAGE_PAGE_SIZE = 30
export const CHAT_MESSAGE_CLIENT_ID_MIN_LENGTH = 8
export const CHAT_MESSAGE_CLIENT_ID_MAX_LENGTH = 128
export const CHAT_MESSAGE_MAX_MENTIONS = 50
export const CHAT_MESSAGE_REPLY_PREVIEW_MAX_LENGTH = 160
export const CHAT_POLL_QUESTION_MAX_LENGTH = 200
export const CHAT_POLL_OPTION_MAX_LENGTH = 120
export const CHAT_POLL_MIN_OPTIONS = 2
export const CHAT_POLL_MAX_OPTIONS = 10
export const CHAT_SEARCH_QUERY_MAX_LENGTH = 254
export const CHAT_SEARCH_MESSAGE_LIMIT = 30

export const CHAT_MESSAGE_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const
export type ChatMessageReactionEmoji = (typeof CHAT_MESSAGE_REACTION_EMOJIS)[number]

export const CHAT_GROUP_HISTORY_VALUES = ['from_join', 'all'] as const
export type ChatGroupHistoryVisibility = (typeof CHAT_GROUP_HISTORY_VALUES)[number]
export const CHAT_GROUP_DEFAULT_HISTORY_VISIBILITY: ChatGroupHistoryVisibility = 'all'

export const CHAT_GROUP_ROLE_VALUES = ['owner', 'manager', 'member'] as const
export type ChatGroupRole = (typeof CHAT_GROUP_ROLE_VALUES)[number]

export const CHAT_GROUP_MEMBER_PERMISSION_KEYS = ['editName', 'editAvatar', 'shareLink'] as const
export type ChatGroupMemberPermissions = Record<(typeof CHAT_GROUP_MEMBER_PERMISSION_KEYS)[number], boolean>

export const CHAT_GROUP_PERMISSIONS: Readonly<Record<ChatGroupRole, {
  canManageInvites: boolean
  canManageJoinLinks: boolean
  canManagePins: boolean
  canManageMembers: boolean
  canManageSettings: boolean
}>> = {
  owner: {
    canManageInvites: true,
    canManageJoinLinks: true,
    canManagePins: true,
    canManageMembers: true,
    canManageSettings: true,
  },
  manager: {
    canManageInvites: true,
    canManageJoinLinks: true,
    canManagePins: true,
    canManageMembers: true,
    canManageSettings: true,
  },
  member: {
    canManageInvites: false,
    canManageJoinLinks: false,
    canManagePins: false,
    canManageMembers: false,
    canManageSettings: false,
  },
}
