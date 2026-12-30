import { Types } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'

export interface UnreadConversationRow {
  id: string
  type: 'direct' | 'group'
  name: string
  unreadCount: number
  lastMessage: string
  lastMessageAt: string
}

export const dashboardRepository = {
  findUserStatusById: (userId: string) =>
    UserModel.findById(userId).select('status email').lean(),

  findOverdueTasks: (userId: string, now: Date, limit = 20) =>
    EventModel.find({
      userId,
      entryType: 'task',
      isCompleted: { $ne: true },
      endDate: { $lt: now },
    })
      .sort({ endDate: 1 })
      .limit(limit)
      .lean(),

  countOverdueTasks: (userId: string, now: Date) =>
    EventModel.countDocuments({
      userId,
      entryType: 'task',
      isCompleted: { $ne: true },
      endDate: { $lt: now },
    }),

  findRecentNotes: (userId: string, limit = 5) =>
    NoteModel.find({
      ownerId: userId,
      deletedAt: null,
    })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .select('_id title updatedAt')
      .lean(),

  async findUnreadMessagesSummary(userId: string): Promise<{
    totalUnread: number
    conversations: UnreadConversationRow[]
  }> {
    const userObjectId = new Types.ObjectId(userId)

    const [friendships, memberships] = await Promise.all([
      FriendshipModel.find({
        $and: [
          { $or: [{ status: 'accepted' }, { strangerChatAt: { $ne: null } }] },
          { $or: [{ userAId: userObjectId }, { userBId: userObjectId }] },
        ],
      }).lean(),
      ChatGroupMemberModel.find({ userId: userObjectId }).lean(),
    ])

    const unreadRows: UnreadConversationRow[] = []

    if (friendships.length > 0) {
      const otherIds = friendships.map((f) =>
        String(f.userAId) === userId ? String(f.userBId) : String(f.userAId),
      )
      const otherUsers = await UserModel.find({
        _id: { $in: otherIds },
        status: 'active',
      })
        .select('fullName username')
        .lean()
      const userMap = new Map(otherUsers.map((u) => [String(u._id), u]))

      const directChecks = await Promise.all(
        friendships.map(async (f) => {
          const otherId = String(f.userAId) === userId ? String(f.userBId) : String(f.userAId)
          const peer = userMap.get(otherId)
          if (!peer) return null

          const lastReadAt =
            (String(f.userAId) === userId ? f.userALastReadAt : f.userBLastReadAt) ??
            new Date(0)

          const filter = {
            conversationId: f._id,
            senderId: { $ne: userObjectId },
            deletedForUserIds: { $ne: userObjectId },
            isDeletedByAdmin: { $ne: true },
            createdAt: { $gt: lastReadAt },
          }

          const [unreadCount, latest] = await Promise.all([
            DirectChatMessageModel.countDocuments(filter),
            DirectChatMessageModel.findOne(filter)
              .sort({ createdAt: -1, _id: -1 })
              .select('content createdAt')
              .lean(),
          ])

          if (unreadCount === 0 || !latest) return null
          return {
            id: String(f._id),
            type: 'direct' as const,
            name: peer.fullName || peer.username,
            unreadCount,
            lastMessage: latest.content,
            lastMessageAt: latest.createdAt.toISOString(),
          }
        }),
      )

      for (const row of directChecks) {
        if (row) unreadRows.push(row)
      }
    }

    if (memberships.length > 0) {
      const groupIds = memberships.map((m) => m.groupId)
      const groups = await ChatGroupModel.find({
        _id: { $in: groupIds },
        status: 'active',
      })
        .select('name historyVisibility')
        .lean()
      const groupMap = new Map(groups.map((g) => [String(g._id), g]))

      const groupChecks = await Promise.all(
        memberships.map(async (m) => {
          const group = groupMap.get(String(m.groupId))
          if (!group) return null

          const readFloor = m.lastReadAt?.getTime() ?? 0
          const joinFloor = group.historyVisibility === 'from_join' ? m.joinedAt.getTime() : 0
          const effectiveAfter = new Date(Math.max(readFloor, joinFloor))

          const filter = {
            groupId: m.groupId,
            senderId: { $ne: userObjectId },
            deletedForUserIds: { $ne: userObjectId },
            isDeletedByAdmin: { $ne: true },
            createdAt: { $gt: effectiveAfter },
          }

          const [unreadCount, latest] = await Promise.all([
            ChatMessageModel.countDocuments(filter),
            ChatMessageModel.findOne(filter)
              .sort({ createdAt: -1, _id: -1 })
              .select('content createdAt')
              .lean(),
          ])

          if (unreadCount === 0 || !latest) return null
          return {
            id: String(m.groupId),
            type: 'group' as const,
            name: group.name,
            unreadCount,
            lastMessage: latest.content,
            lastMessageAt: latest.createdAt.toISOString(),
          }
        }),
      )

      for (const row of groupChecks) {
        if (row) unreadRows.push(row)
      }
    }

    unreadRows.sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt))
    const totalUnread = unreadRows.reduce((sum, item) => sum + item.unreadCount, 0)

    return {
      totalUnread,
      conversations: unreadRows,
    }
  },

  async findAnalyticsSources(
    userId: string,
    rangeStart: Date,
    rangeEnd: Date,
    heatmapStart: Date,
    heatmapEnd: Date,
  ): Promise<{
    totalNotes: number
    linkedNotesCount: number
    noteUpdatedDates: Date[]
    completedEventDates: Date[]
    directMessages: Array<{ conversationId: string; name: string; createdAt: Date }>
    groupMessages: Array<{ groupId: string; name: string; createdAt: Date }>
  }> {
    const userObjectId = new Types.ObjectId(userId)

    const [ownedNotes, sharedNoteLinks, completedEvents, friendships, memberships] = await Promise.all([
      NoteModel.find({
        ownerId: userId,
        deletedAt: null,
      })
        .select('_id updatedAt')
        .lean(),
      NoteShareModel.find({ userId }).select('noteId').lean(),
      EventModel.find({
        userId,
        isCompleted: true,
        completedAt: { $gte: heatmapStart, $lte: heatmapEnd },
      })
        .select('completedAt')
        .lean(),
      FriendshipModel.find({
        status: 'accepted',
        $or: [{ userAId: userObjectId }, { userBId: userObjectId }],
      })
        .select('_id userAId userBId')
        .lean(),
      ChatGroupMemberModel.find({ userId: userObjectId }).select('groupId joinedAt').lean(),
    ])

    const sharedNoteIds = sharedNoteLinks.map((s) => s.noteId)
    const activeSharedNotes =
      sharedNoteIds.length > 0
        ? await NoteModel.find({ _id: { $in: sharedNoteIds }, deletedAt: null })
            .select('_id updatedAt')
            .lean()
        : []

    const accessibleNotesById = new Map<string, { updatedAt: Date }>()
    for (const note of [...ownedNotes, ...activeSharedNotes]) {
      accessibleNotesById.set(String(note._id), {
        updatedAt: note.updatedAt instanceof Date ? note.updatedAt : new Date(note.updatedAt),
      })
    }
    const allNoteIds = Array.from(accessibleNotesById.keys())
    const allAccessibleNotes = Array.from(accessibleNotesById.values())
    const linkedNoteIds =
      allNoteIds.length > 0
        ? await NoteEventLinkModel.distinct('noteId', { noteId: { $in: allNoteIds } })
        : []

    const noteUpdatedDates = allAccessibleNotes
      .map((n) => n.updatedAt)
      .filter((d) => d >= heatmapStart && d <= heatmapEnd)

    const completedEventDates = completedEvents
      .map((e) => e.completedAt)
      .filter((d): d is Date => d instanceof Date)

    const directMessages: Array<{ conversationId: string; name: string; createdAt: Date }> = []
    if (friendships.length > 0) {
      const otherIds = friendships.map((f) =>
        String(f.userAId) === userId ? String(f.userBId) : String(f.userAId),
      )
      const peers = await UserModel.find({ _id: { $in: otherIds }, status: 'active' })
        .select('fullName username')
        .lean()
      const peerMap = new Map(peers.map((u) => [String(u._id), u.fullName || u.username]))
      const convIds = friendships.map((f) => f._id)
      const convNameById = new Map(
        friendships.map((f) => {
          const otherId = String(f.userAId) === userId ? String(f.userBId) : String(f.userAId)
          return [String(f._id), peerMap.get(otherId) ?? 'Direct'] as const
        }),
      )
      const msgs = await DirectChatMessageModel.find({
        conversationId: { $in: convIds },
        isDeletedByAdmin: { $ne: true },
        createdAt: { $gte: rangeStart, $lte: rangeEnd },
      })
        .select('conversationId createdAt')
        .lean()
      for (const m of msgs) {
        directMessages.push({
          conversationId: String(m.conversationId),
          name: convNameById.get(String(m.conversationId)) ?? 'Direct',
          createdAt: m.createdAt,
        })
      }
    }

    const groupMessages: Array<{ groupId: string; name: string; createdAt: Date }> = []
    if (memberships.length > 0) {
      const groupIds = memberships.map((m) => m.groupId)
      const groups = await ChatGroupModel.find({ _id: { $in: groupIds }, status: 'active' })
        .select('name')
        .lean()
      const groupNameById = new Map(groups.map((g) => [String(g._id), g.name]))
      const msgs = await ChatMessageModel.find({
        groupId: { $in: groups.map((g) => g._id) },
        isDeletedByAdmin: { $ne: true },
        createdAt: { $gte: rangeStart, $lte: rangeEnd },
      })
        .select('groupId createdAt')
        .lean()
      for (const m of msgs) {
        groupMessages.push({
          groupId: String(m.groupId),
          name: groupNameById.get(String(m.groupId)) ?? 'Group',
          createdAt: m.createdAt,
        })
      }
    }

    return {
      totalNotes: allAccessibleNotes.length,
      linkedNotesCount: linkedNoteIds.length,
      noteUpdatedDates,
      completedEventDates,
      directMessages,
      groupMessages,
    }
  },

  async findActivitySourcesInRange(
    userId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<{
    completedTaskDates: Date[]
    noteUpdatedDates: Date[]
  }> {
    const [completedEvents, ownedNotes, sharedNoteLinks] = await Promise.all([
      EventModel.find({
        userId,
        isCompleted: true,
        completedAt: { $gte: startDate, $lte: endDate },
      })
        .select('completedAt')
        .lean(),
      NoteModel.find({
        ownerId: userId,
        deletedAt: null,
        updatedAt: { $gte: startDate, $lte: endDate },
      })
        .select('updatedAt')
        .lean(),
      NoteShareModel.find({ userId }).select('noteId').lean(),
    ])

    const sharedNoteIds = sharedNoteLinks.map((s) => s.noteId)
    const sharedNotes =
      sharedNoteIds.length > 0
        ? await NoteModel.find({
            _id: { $in: sharedNoteIds },
            deletedAt: null,
            updatedAt: { $gte: startDate, $lte: endDate },
          })
            .select('updatedAt')
            .lean()
        : []

    return {
      completedTaskDates: completedEvents
        .map((e) => e.completedAt)
        .filter((d): d is Date => d instanceof Date),
      noteUpdatedDates: [...ownedNotes, ...sharedNotes].map((n) =>
        n.updatedAt instanceof Date ? n.updatedAt : new Date(n.updatedAt),
      ),
    }
  },
}
