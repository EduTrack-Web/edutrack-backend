import { isValidObjectId } from 'mongoose'

import { AppError } from '@/shared/errors/app-error.js'
import { chatRepository } from '@/modules/chat/repositories/chat.repository.js'
import { chatPreferencesService } from '@/modules/chat/services/chat-preferences.service.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import type {
  BlockedUserItem,
  ChatPreferences,
  ChatProfileVisibility,
  ChatUserProfileDetail,
  ChatUserSummary,
  FriendRequestItem,
  FriendSearchResult,
  FriendshipSearchRelation,
} from '@/modules/chat/types/chat.types.js'

const FRIEND_SEARCH_LIMIT = 20
const FRIEND_QUERY_MAX_LENGTH = 254
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface PersistedUser {
  _id: unknown
  fullName: string
  username: string
  avatarUrl?: string | null
  email?: string
  phone?: string | null
  userType?: 'student' | 'pupil' | 'worker' | 'teacher' | 'other'
  gender?: 'male' | 'female' | 'other'
  dateOfBirth?: Date | string | null
  organization?: string | null
  fieldOfStudy?: string | null
}

interface PersistedFriendship {
  _id: unknown
  userAId: unknown
  userBId: unknown
  requestedById: unknown
  status: 'stranger' | 'pending' | 'accepted'
  requestedAt?: Date | null
  createdAt?: Date
}

interface PersistedBlock {
  blockerId: unknown
  blockedId: unknown
  createdAt?: Date
}

export interface ChatFriendsRepositoryContract {
  findChannelsByUserId: (userId: string) => PromiseLike<unknown[]>
  findActiveUserById: (userId: string) => PromiseLike<unknown | null>
  findActiveUserProfileById?: (userId: string) => PromiseLike<unknown | null>
  findActiveUserByExactIdentifier: (identifier: string) => PromiseLike<unknown | null>
  findActiveUsersByIds: (userIds: string[], query?: string, limit?: number) => PromiseLike<unknown[]>
  findUsersByIds: (userIds: string[]) => PromiseLike<unknown[]>
  findFriendshipByPair: (userAId: string, userBId: string) => PromiseLike<unknown | null>
  createFriendRequest: (userAId: string, userBId: string, requestedById: string) => PromiseLike<unknown>
  requestFriendshipFromStranger?: (friendshipId: string, requestedById: string) => PromiseLike<unknown | null>
  findPendingRequestsForUser: (userId: string) => PromiseLike<unknown[]>
  findAcceptedFriendshipsForUser: (userId: string) => PromiseLike<unknown[]>
  acceptFriendRequest: (requestId: string, userId: string) => PromiseLike<unknown | null>
  declineFriendRequest: (requestId: string, userId: string) => PromiseLike<unknown | null>
  revokeFriendRequest: (requestId: string, userId: string) => PromiseLike<unknown | null>
  deleteRelationshipBetween: (userAId: string, userBId: string) => PromiseLike<unknown>
  findBlocksForUser: (userId: string) => PromiseLike<unknown[]>
  findBlocksByBlocker: (userId: string) => PromiseLike<unknown[]>
  findBlockBetween: (userAId: string, userBId: string) => PromiseLike<unknown | null>
  upsertBlock: (blockerId: string, blockedId: string) => PromiseLike<unknown>
  deleteBlock: (blockerId: string, blockedId: string) => PromiseLike<{ deletedCount?: number }>
}

const toUserSummary = (rawUser: unknown): ChatUserSummary => {
  const user = rawUser as PersistedUser
  return {
    id: String(user._id),
    fullName: user.fullName,
    username: user.username,
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  }
}

const canonicalPair = (firstUserId: string, secondUserId: string): [string, string] =>
  firstUserId.localeCompare(secondUserId) <= 0
    ? [firstUserId, secondUserId]
    : [secondUserId, firstUserId]

const otherUserId = (friendship: PersistedFriendship, userId: string): string =>
  String(friendship.userAId) === userId ? String(friendship.userBId) : String(friendship.userAId)

const normalizeQuery = (rawQuery: unknown): string => {
  if (typeof rawQuery !== 'string') {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      query: 'Vui lòng nhập username hoặc email.',
    })
  }
  const query = rawQuery.trim().toLocaleLowerCase('vi-VN')
  if (!query) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      query: 'Vui lòng nhập username hoặc email.',
    })
  }
  if (query.length > FRIEND_QUERY_MAX_LENGTH) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      query: `Username hoặc email không được vượt quá ${FRIEND_QUERY_MAX_LENGTH} ký tự.`,
    })
  }
  if (query.includes('@') && !emailPattern.test(query)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      query: 'Email không đúng định dạng. Ví dụ: ten@example.com.',
    })
  }
  return query
}

const normalizeTargetUserId = (input: unknown): string => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
  }
  const payload = input as Record<string, unknown>
  if (!Object.keys(payload).every((key) => key === 'userId')
    || typeof payload.userId !== 'string'
    || !isValidObjectId(payload.userId)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.', {
      userId: 'Người dùng không hợp lệ.',
    })
  }
  return payload.userId
}

const requireRequestId = (requestId: string): void => {
  if (!isValidObjectId(requestId)) {
    throw new AppError(404, 'FRIEND_REQUEST_NOT_FOUND', 'Không tìm thấy lời mời kết bạn.')
  }
}

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000

const canViewProfileField = (
  visibility: ChatProfileVisibility,
  relation: FriendshipSearchRelation,
): boolean => {
  if (relation === 'self') return true
  if (visibility === 'everyone') return true
  if (visibility === 'friends') return relation === 'friend'
  return false
}

export const createChatService = (
  repository: ChatFriendsRepositoryContract,
  getUserPreferences: (userId: string) => Promise<ChatPreferences> = chatPreferencesService.getPreferences,
) => {
  const requireActiveUser = async (userId: string): Promise<PersistedUser> => {
    const user = await repository.findActiveUserById(userId)
    if (!user) throw new AppError(403, 'ACTIVE_ACCOUNT_REQUIRED', 'Tài khoản không thể sử dụng chức năng này.')
    return user as PersistedUser
  }

  const getBlockedUserIds = async (userId: string): Promise<Set<string>> => {
    const blocks = await repository.findBlocksForUser(userId)
    return new Set(blocks.map((rawBlock) => {
      const block = rawBlock as PersistedBlock
      return String(block.blockerId) === userId ? String(block.blockedId) : String(block.blockerId)
    }))
  }

  return {
    async getUserChannels(userId: string) {
      await requireActiveUser(userId)
      return repository.findChannelsByUserId(userId)
    },

    async getFriends(userId: string, rawQuery?: unknown): Promise<ChatUserSummary[]> {
      await requireActiveUser(userId)
      const [friendships, blockedUserIds] = await Promise.all([
        repository.findAcceptedFriendshipsForUser(userId),
        getBlockedUserIds(userId),
      ])
      const friendIds = friendships
        .map((item) => otherUserId(item as PersistedFriendship, userId))
        .filter((friendId) => friendId !== userId && !blockedUserIds.has(friendId))
      const query = typeof rawQuery === 'string' && rawQuery.trim()
        ? normalizeQuery(rawQuery)
        : undefined
      const users = await repository.findActiveUsersByIds(friendIds, query, FRIEND_SEARCH_LIMIT)
      return users.map(toUserSummary)
    },

    async searchUsers(userId: string, rawQuery: unknown): Promise<FriendSearchResult[]> {
      const currentUserRaw = await requireActiveUser(userId)
      const query = normalizeQuery(rawQuery)
      const [friendships, pendingRequests, blockedUserIds, exactUser] = await Promise.all([
        repository.findAcceptedFriendshipsForUser(userId),
        repository.findPendingRequestsForUser(userId),
        getBlockedUserIds(userId),
        repository.findActiveUserByExactIdentifier(query),
      ])
      const friendIds = new Set(
        friendships
          .map((item) => otherUserId(item as PersistedFriendship, userId))
          .filter((friendId) => friendId !== userId),
      )
      const pendingByUserId = new Map<string, FriendshipSearchRelation>()
      for (const item of pendingRequests) {
        const request = item as PersistedFriendship
        const targetId = otherUserId(request, userId)
        if (targetId !== userId) {
          pendingByUserId.set(targetId, String(request.requestedById) === userId ? 'outgoing' : 'incoming')
        }
      }
      const friendUsers = await repository.findActiveUsersByIds([...friendIds], query, FRIEND_SEARCH_LIMIT)
      const resultById = new Map<string, FriendSearchResult>()
      for (const rawUser of friendUsers) {
        const user = toUserSummary(rawUser)
        if (!blockedUserIds.has(user.id)) resultById.set(user.id, { ...user, relation: 'friend', exactMatch: false })
      }
      if (exactUser) {
        const user = toUserSummary(exactUser)
        if (user.id === userId) {
          resultById.set(user.id, { ...user, relation: 'self', exactMatch: true })
        } else if (!blockedUserIds.has(user.id)) {
          resultById.set(user.id, {
            ...user,
            relation: friendIds.has(user.id) ? 'friend' : (pendingByUserId.get(user.id) ?? 'none'),
            exactMatch: true,
          })
        }
      }
      if (!resultById.has(userId)) {
        const currentSummary = toUserSummary(currentUserRaw)
        const normalizedSelfName = currentSummary.fullName.toLocaleLowerCase('vi-VN')
        const normalizedSelfUsername = currentSummary.username.toLocaleLowerCase('vi-VN')
        if (normalizedSelfName.includes(query) || normalizedSelfUsername.includes(query)) {
          resultById.set(userId, { ...currentSummary, relation: 'self', exactMatch: false })
        }
      }
      return [...resultById.values()].sort((left, right) => left.username.localeCompare(right.username, 'vi'))
    },

    async getUserProfile(viewerUserId: string, targetUserId: string): Promise<ChatUserProfileDetail> {
      await requireActiveUser(viewerUserId)
      if (!isValidObjectId(targetUserId)) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
      }

      const targetRaw = await (repository.findActiveUserProfileById
        ? repository.findActiveUserProfileById(targetUserId)
        : repository.findActiveUserById(targetUserId))
      if (!targetRaw) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản.')
      }
      const target = targetRaw as PersistedUser
      const [userAId, userBId] = canonicalPair(viewerUserId, targetUserId)

      let relation: FriendshipSearchRelation = viewerUserId === targetUserId ? 'self' : 'none'
      let conversationId: string | undefined

      if (viewerUserId !== targetUserId) {
        if (await repository.findBlockBetween(viewerUserId, targetUserId)) {
          throw new AppError(403, 'USER_INTERACTION_BLOCKED', 'Không thể xem thông tin tài khoản này.')
        }
        const friendshipRaw = await repository.findFriendshipByPair(userAId, userBId)
        const friendship = friendshipRaw as PersistedFriendship | null
        if (friendship) {
          if (friendship.status === 'accepted') {
            relation = 'friend'
            conversationId = String(friendship._id)
          } else if (friendship.status === 'pending') {
            relation = String(friendship.requestedById) === viewerUserId ? 'outgoing' : 'incoming'
          }
        }
      } else {
        const selfFriendshipRaw = await repository.findFriendshipByPair(viewerUserId, viewerUserId)
        const selfFriendship = selfFriendshipRaw as PersistedFriendship | null
        if (selfFriendship?.status === 'accepted') {
          conversationId = String(selfFriendship._id)
        }
      }

      const preferences = await getUserPreferences(targetUserId)
      const dateOfBirth = target.dateOfBirth
        ? new Date(target.dateOfBirth).toISOString().slice(0, 10)
        : undefined

      return {
        ...toUserSummary(target),
        ...(target.userType ? { userType: target.userType } : {}),
        ...(target.organization ? { organization: target.organization } : {}),
        ...(target.fieldOfStudy ? { fieldOfStudy: target.fieldOfStudy } : {}),
        ...(canViewProfileField(preferences.emailVisibility, relation) && target.email ? { email: target.email } : {}),
        ...(canViewProfileField(preferences.phoneVisibility, relation) && target.phone ? { phone: target.phone } : {}),
        ...(canViewProfileField(preferences.genderVisibility, relation) && target.gender ? { gender: target.gender } : {}),
        ...(canViewProfileField(preferences.dateOfBirthVisibility, relation) && dateOfBirth ? { dateOfBirth } : {}),
        relation,
        ...(conversationId ? { conversationId } : {}),
      }
    },

    async sendFriendRequest(userId: string, input: unknown): Promise<FriendRequestItem> {
      await requireActiveUser(userId)
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
      }
      const payload = input as Record<string, unknown>
      if (!Object.keys(payload).every((key) => key === 'identifier')) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ.')
      }
      const identifier = normalizeQuery(payload.identifier)
      const targetRaw = await repository.findActiveUserByExactIdentifier(identifier)
      if (!targetRaw) throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản phù hợp.')
      const target = toUserSummary(targetRaw)
      if (target.id === userId) {
        throw new AppError(422, 'CANNOT_FRIEND_SELF', 'Bạn không thể gửi lời mời kết bạn cho chính mình.')
      }
      if (await repository.findBlockBetween(userId, target.id)) {
        throw new AppError(403, 'USER_INTERACTION_BLOCKED', 'Không thể tương tác với tài khoản này.')
      }
      const [userAId, userBId] = canonicalPair(userId, target.id)
      const existing = await repository.findFriendshipByPair(userAId, userBId)
      const relation = existing as PersistedFriendship | null
      if (relation?.status === 'accepted') {
        throw new AppError(409, 'ALREADY_FRIENDS', 'Hai tài khoản đã là bạn bè.')
      }
      if (relation && relation.status !== 'stranger') {
        throw new AppError(409, 'FRIEND_REQUEST_ALREADY_EXISTS', 'Lời mời kết bạn đã tồn tại.')
      }
      try {
        const created = (relation
          ? await repository.requestFriendshipFromStranger?.(String(relation._id), userId)
          : await repository.createFriendRequest(userAId, userBId, userId)) as PersistedFriendship | null | undefined
        if (!created) {
          throw new AppError(409, 'FRIEND_REQUEST_ALREADY_EXISTS', 'Lời mời kết bạn đã tồn tại.')
        }
        dashboardRealtimeHub.emitToUsers([userId, target.id], 'dashboard:message-changed', {
          action: 'created',
          conversationType: 'direct',
          conversationId: String(created._id),
        })
        return {
          id: String(created._id),
          direction: 'outgoing',
          user: target,
          createdAt: (created.requestedAt ?? created.createdAt ?? new Date()).toISOString(),
        }
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw new AppError(409, 'FRIEND_REQUEST_ALREADY_EXISTS', 'Lời mời kết bạn đã tồn tại.')
        }
        throw error
      }
    },

    async getFriendRequests(userId: string): Promise<FriendRequestItem[]> {
      await requireActiveUser(userId)
      const [allRequests, blockedUserIds] = await Promise.all([
        repository.findPendingRequestsForUser(userId),
        getBlockedUserIds(userId),
      ])
      const requests = allRequests.filter((item) =>
        !blockedUserIds.has(otherUserId(item as PersistedFriendship, userId)))
      const userIds = requests.map((item) => otherUserId(item as PersistedFriendship, userId))
      const users = await repository.findActiveUsersByIds(userIds)
      const usersById = new Map(users.map((user) => {
        const summary = toUserSummary(user)
        return [summary.id, summary]
      }))
      return requests.flatMap((item) => {
        const request = item as PersistedFriendship
        const targetId = otherUserId(request, userId)
        const user = usersById.get(targetId)
        if (!user) return []
        return [{
          id: String(request._id),
          direction: String(request.requestedById) === userId ? 'outgoing' as const : 'incoming' as const,
          user,
          createdAt: (request.requestedAt ?? request.createdAt ?? new Date(0)).toISOString(),
        }]
      })
    },

    async acceptFriendRequest(userId: string, requestId: string): Promise<ChatUserSummary> {
      await requireActiveUser(userId)
      requireRequestId(requestId)
      const accepted = await repository.acceptFriendRequest(requestId, userId)
      if (!accepted) throw new AppError(404, 'FRIEND_REQUEST_NOT_FOUND', 'Không tìm thấy lời mời kết bạn.')
      const friendship = accepted as PersistedFriendship
      const targetId = otherUserId(friendship, userId)
      if (await repository.findBlockBetween(userId, targetId)) {
        const [userAId, userBId] = canonicalPair(userId, targetId)
        await repository.deleteRelationshipBetween(userAId, userBId)
        throw new AppError(403, 'USER_INTERACTION_BLOCKED', 'Không thể tương tác với tài khoản này.')
      }
      const target = await repository.findActiveUserById(targetId)
      if (!target) {
        const [userAId, userBId] = canonicalPair(userId, targetId)
        await repository.deleteRelationshipBetween(userAId, userBId)
        throw new AppError(404, 'USER_NOT_FOUND', 'Tài khoản không còn khả dụng.')
      }
      const targetSummary = toUserSummary(target)
      dashboardRealtimeHub.emitToUsers([userId, targetId], 'dashboard:message-changed', {
        action: 'read',
        conversationType: 'direct',
        conversationId: String(friendship._id),
      })
      return targetSummary
    },

    async declineFriendRequest(userId: string, requestId: string): Promise<{ requesterId: string }> {
      await requireActiveUser(userId)
      requireRequestId(requestId)
      const deleted = await repository.declineFriendRequest(requestId, userId)
      if (!deleted) throw new AppError(404, 'FRIEND_REQUEST_NOT_FOUND', 'Không tìm thấy lời mời kết bạn.')
      dashboardRealtimeHub.emitToUser(userId, 'dashboard:message-changed', {
        action: 'read',
        conversationType: 'direct',
        conversationId: requestId,
      })
      return { requesterId: otherUserId(deleted as PersistedFriendship, userId) }
    },

    async revokeFriendRequest(userId: string, requestId: string): Promise<{ recipientId: string }> {
      await requireActiveUser(userId)
      requireRequestId(requestId)
      const deleted = await repository.revokeFriendRequest(requestId, userId)
      if (!deleted) throw new AppError(404, 'FRIEND_REQUEST_NOT_FOUND', 'Không tìm thấy lời mời kết bạn đang chờ để thu hồi.')
      dashboardRealtimeHub.emitToUser(userId, 'dashboard:message-changed', {
        action: 'read',
        conversationType: 'direct',
        conversationId: requestId,
      })
      return { recipientId: otherUserId(deleted as PersistedFriendship, userId) }
    },

    async getBlockedUsers(userId: string): Promise<BlockedUserItem[]> {
      await requireActiveUser(userId)
      const blocks = await repository.findBlocksByBlocker(userId)
      const userIds = blocks.map((item) => String((item as PersistedBlock).blockedId))
      const users = await repository.findUsersByIds(userIds)
      const usersById = new Map(users.map((user) => {
        const summary = toUserSummary(user)
        return [summary.id, summary]
      }))
      return blocks.flatMap((item) => {
        const block = item as PersistedBlock
        const user = usersById.get(String(block.blockedId))
        return user ? [{ ...user, blockedAt: block.createdAt?.toISOString() ?? new Date(0).toISOString() }] : []
      })
    },

    async blockUser(userId: string, input: unknown): Promise<BlockedUserItem> {
      await requireActiveUser(userId)
      const targetUserId = normalizeTargetUserId(input)
      if (targetUserId === userId) {
        throw new AppError(422, 'CANNOT_BLOCK_SELF', 'Bạn không thể chặn chính mình.')
      }
      const target = await repository.findActiveUserById(targetUserId)
      if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'Tài khoản không còn khả dụng.')
      const block = await repository.upsertBlock(userId, targetUserId) as PersistedBlock
      const [userAId, userBId] = canonicalPair(userId, targetUserId)
      await repository.deleteRelationshipBetween(userAId, userBId)
      return {
        ...toUserSummary(target),
        blockedAt: block.createdAt?.toISOString() ?? new Date().toISOString(),
      }
    },

    async unblockUser(userId: string, targetUserId: string): Promise<void> {
      await requireActiveUser(userId)
      if (!isValidObjectId(targetUserId)) {
        throw new AppError(404, 'BLOCK_NOT_FOUND', 'Không tìm thấy tài khoản bị chặn.')
      }
      const result = await repository.deleteBlock(userId, targetUserId)
      if (!result.deletedCount) throw new AppError(404, 'BLOCK_NOT_FOUND', 'Không tìm thấy tài khoản bị chặn.')
    },
  }
}

export const chatService = createChatService(chatRepository)
