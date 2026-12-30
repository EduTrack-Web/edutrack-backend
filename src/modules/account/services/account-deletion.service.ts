import { UserModel } from '@/modules/auth/models/user.model.js'
import { CalendarCategoryModel } from '@/modules/calendar/models/calendar-category.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { GoogleCalendarConflictModel } from '@/modules/calendar/models/google-calendar-conflict.model.js'
import { GoogleCalendarIntegrationModel } from '@/modules/calendar/models/google-calendar-integration.model.js'
import { GoogleCalendarModel } from '@/modules/calendar/models/google-calendar.model.js'
import { GoogleEventMappingModel } from '@/modules/calendar/models/google-event-mapping.model.js'
import { GoogleOAuthNonceModel } from '@/modules/calendar/models/google-oauth-nonce.model.js'
import { GoogleSyncJobModel } from '@/modules/calendar/models/google-sync-job.model.js'
import { googleCalendarSyncService } from '@/modules/calendar/services/google-calendar-sync.service.js'
import { ChatGroupInvitationModel } from '@/modules/chat/models/chat-group-invitation.model.js'
import { ChatGroupInviteLinkModel } from '@/modules/chat/models/chat-group-invite-link.model.js'
import { ChatGroupJoinRequestModel } from '@/modules/chat/models/chat-group-join-request.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { ChatPreferenceModel } from '@/modules/chat/models/chat-preference.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { UserBlockModel } from '@/modules/chat/models/user-block.model.js'
import { chatGroupsRepository } from '@/modules/chat/repositories/chat-groups.repository.js'
import { NoteAccessRequestModel } from '@/modules/notes/models/note-access-request.model.js'
import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { NoteShareModel } from '@/modules/notes/models/note-share.model.js'
import { noteFolderAccessRepository } from '@/modules/notes/repositories/note-folder-access.repository.js'
import { NoteFolderEventLinkModel } from '@/modules/notes/models/note-folder-event-link.model.js'
import { NoteFolderShareModel } from '@/modules/notes/models/note-folder-share.model.js'
import { NoteFolderModel } from '@/modules/notes/models/note-folder.model.js'
import { NotePlacementModel } from '@/modules/notes/models/note-placement.model.js'
import { NoteTagAssignmentModel } from '@/modules/notes/models/note-tag-assignment.model.js'
import { NoteTagModel } from '@/modules/notes/models/note-tag.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { notesService } from '@/modules/notes/services/notes.service.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'

export interface Handover { name: string; to: string }
export interface AccountDeletionPreview {
  notes: { transfer: Handover[]; remove: number }
  calendars: { transfer: Handover[]; remove: number }
  events: { cancel: string[] }
  groups: { transfer: Handover[]; dissolve: string[] }
  googleAccounts: number
}

const activeUsers = async (filter: Record<string, unknown>) => {
  const users = await UserModel.find({ ...filter, status: 'active' }).select('email fullName').lean()
  return users.map((user) => ({ id: String(user._id), email: user.email, fullName: user.fullName }))
}

const buildPlan = async (userId: string) => {
  const me = await UserModel.findById(userId).select('email fullName').lean()
  const email = me?.email ?? ''

  const notes = await NoteModel.find({ ownerId: userId }).select('title deletedAt').lean()
  const editShares = await NoteShareModel.find({ noteId: { $in: notes.map((n) => n._id) }, permission: 'edit', userId: { $ne: userId } })
    .sort({ createdAt: 1, _id: 1 }).lean()
  const editors = new Map((await activeUsers({ _id: { $in: editShares.map((s) => s.userId) } })).map((u) => [u.id, u]))
  const noteTransfers = notes.flatMap((note) => {
    if (note.deletedAt) return []
    const share = editShares.find((s) => String(s.noteId) === String(note._id) && editors.has(String(s.userId)))
    return share ? [{ id: String(note._id), name: note.title, heir: editors.get(String(share.userId))! }] : []
  })

  const categories = await CalendarCategoryModel.find({ userId }).lean()
  const membersOf = (category: (typeof categories)[number]) =>
    [...(category.sharedWith ?? []), ...(category.settings?.sharedWith ?? [])]
      .filter((member) => member.email !== email && member.role !== 'viewer')
      .sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin'))
  const managers = new Map((await activeUsers({ email: { $in: categories.flatMap(membersOf).map((m) => m.email) } })).map((u) => [u.email, u]))
  const calendarTransfers = categories.flatMap((category) => {
    const heir = membersOf(category).map((m) => managers.get(m.email)).find(Boolean)
    return heir ? [{ id: String(category._id), name: category.name, heir }] : []
  })

  const removedCategoryIds = categories.map((c) => String(c._id)).filter((id) => !calendarTransfers.some((t) => t.id === id))
  const events = await EventModel.find({ $or: [{ userId }, { calendarId: { $in: removedCategoryIds } }] })
    .select('userId calendarId title endDate guests recurrence syncOrigin').lean()
  const otherCategories = await CalendarCategoryModel.find({
    _id: { $in: events.flatMap((e) => (e.calendarId ? [e.calendarId] : [])) },
    userId: { $ne: userId },
  }).select('userId').lean()
  const keptOwners = new Map([
    ...otherCategories.map((c) => [String(c._id), String(c.userId)] as const),
    ...calendarTransfers.map((t) => [t.id, t.heir.id] as const),
  ])
  const keptEvents: Array<{ id: string; ownerId: string }> = []
  const removedEvents: Array<{ id: string; title: string; guests: string[] }> = []
  const now = Date.now()
  for (const event of events) {
    const ownerId = event.syncOrigin !== 'google' && event.calendarId ? keptOwners.get(String(event.calendarId)) : undefined
    if (ownerId) {
      if (String(event.userId) === userId) keptEvents.push({ id: String(event._id), ownerId })
      continue
    }
    const stillUpcoming = event.endDate.getTime() >= now || (event.recurrence?.frequency ?? 'none') !== 'none'
    const guests = stillUpcoming ? (event.guests ?? []).map((g) => g.email).filter((guest) => guest !== email) : []
    removedEvents.push({ id: String(event._id), title: event.title, guests })
  }

  const groups = await ChatGroupModel.find({ ownerId: userId }).select('name').lean()
  const memberships = await ChatGroupMemberModel.find({ groupId: { $in: groups.map((g) => g._id) }, userId: { $ne: userId } })
    .sort({ joinedAt: 1, _id: 1 }).lean()
  const activeMembers = new Map((await activeUsers({ _id: { $in: memberships.map((m) => m.userId) } })).map((u) => [u.id, u]))
  const groupTransfers: Array<{ id: string; name: string; heir: { id: string; fullName: string } }> = []
  const dissolvedGroups: Array<{ id: string; name: string }> = []
  for (const group of groups) {
    const candidates = memberships.filter((m) => String(m.groupId) === String(group._id) && activeMembers.has(String(m.userId)))
    const next = candidates.find((m) => m.role === 'manager') ?? candidates[0]
    if (next) groupTransfers.push({ id: String(group._id), name: group.name, heir: activeMembers.get(String(next.userId))! })
    else dissolvedGroups.push({ id: String(group._id), name: group.name })
  }

  return {
    email,
    fullName: me?.fullName ?? '',
    notes,
    noteTransfers,
    calendarTransfers,
    removedCategoryIds,
    keptEvents,
    removedEvents,
    groupTransfers,
    dissolvedGroups,
    googleAccounts: await GoogleCalendarIntegrationModel.find({ userId }).select('_id').lean(),
  }
}

const removeGoogleLinks = async (userId: string, integrationIds: string[]) => {
  for (const integrationId of integrationIds) {
    await googleCalendarSyncService.unlinkIntegration(userId, integrationId).catch((error: unknown) => {
      console.error('[AccountDeletion] unlink Google:', error instanceof Error ? error.message : 'Unknown error')
    })
  }
  await Promise.all(
    [GoogleCalendarIntegrationModel, GoogleCalendarModel, GoogleEventMappingModel, GoogleSyncJobModel, GoogleCalendarConflictModel, GoogleOAuthNonceModel]
      .map((model) => (model as typeof GoogleCalendarModel).deleteMany({ userId })),
  )
}

const removeFriendships = async (userId: string) => {
  const friendships = await FriendshipModel.find({ $or: [{ userAId: userId }, { userBId: userId }] }).lean()
  for (const friendship of friendships) {
    const isSelf = String(friendship.userAId) === String(friendship.userBId)
    const keep = !isSelf && friendship.status === 'accepted'
      && Boolean(await DirectChatMessageModel.exists({ conversationId: friendship._id }))
    if (keep) continue
    await DirectChatMessageModel.deleteMany({ conversationId: friendship._id })
    await FriendshipModel.deleteOne({ _id: friendship._id })
  }
}

export const accountDeletionService = {
  async preview(userId: string): Promise<AccountDeletionPreview> {
    const plan = await buildPlan(userId)
    const handovers = (items: Array<{ name: string; heir: { fullName: string } }>) =>
      items.map((item) => ({ name: item.name, to: item.heir.fullName }))
    return {
      notes: { transfer: handovers(plan.noteTransfers), remove: plan.notes.length - plan.noteTransfers.length },
      calendars: { transfer: handovers(plan.calendarTransfers), remove: plan.removedCategoryIds.length },
      events: { cancel: plan.removedEvents.filter((e) => e.guests.length > 0).map((e) => e.title) },
      groups: { transfer: handovers(plan.groupTransfers), dissolve: plan.dissolvedGroups.map((g) => g.name) },
      googleAccounts: plan.googleAccounts.length,
    }
  },

  async purge(userId: string): Promise<void> {
    const plan = await buildPlan(userId)
    await removeGoogleLinks(userId, plan.googleAccounts.map((account) => String(account._id)))

    for (const item of plan.noteTransfers) {
      await NoteModel.updateOne({ _id: item.id }, { ownerId: item.heir.id }, { timestamps: false })
      await NoteShareModel.deleteOne({ noteId: item.id, userId: item.heir.id })
    }
    for (const note of plan.notes) {
      const noteId = String(note._id)
      if (plan.noteTransfers.some((item) => item.id === noteId)) continue
      if (!note.deletedAt) await notesService.moveNoteToTrash(userId, noteId)
      await notesService.deleteNotePermanently(userId, noteId)
    }

    for (const item of plan.calendarTransfers) {
      await CalendarCategoryModel.updateOne(
        { _id: item.id },
        { userId: item.heir.id, $pull: { sharedWith: { email: item.heir.email }, 'settings.sharedWith': { email: item.heir.email } } },
      )
    }
    for (const event of plan.keptEvents) {
      await EventModel.updateOne({ _id: event.id }, { userId: event.ownerId }, { timestamps: false })
    }
    const removedEventIds = plan.removedEvents.map((event) => event.id)
    await NoteEventLinkModel.deleteMany({ eventId: { $in: removedEventIds } })
    await NoteFolderEventLinkModel.deleteMany({ eventId: { $in: removedEventIds } })
    await NotificationModel.deleteMany({ eventId: { $in: removedEventIds }, type: 'event_invitation' })
    await EventModel.deleteMany({ _id: { $in: removedEventIds } })
    await CalendarCategoryModel.deleteMany({ _id: { $in: plan.removedCategoryIds } })
    for (const event of plan.removedEvents) {
      for (const guest of await activeUsers({ email: { $in: event.guests } })) {
        await notificationService.createNotification({
          userId: guest.id,
          type: 'event_update',
          title: `Sự kiện đã bị hủy: ${event.title}`,
          message: `${plan.fullName} đã xóa tài khoản nên sự kiện "${event.title}" bị hủy.`,
          link: '/calendar',
        })
      }
    }
    await EventModel.updateMany({ 'guests.email': plan.email }, { $pull: { guests: { email: plan.email } } })
    await CalendarCategoryModel.updateMany(
      { $or: [{ 'sharedWith.email': plan.email }, { 'settings.sharedWith.email': plan.email }] },
      { $pull: { sharedWith: { email: plan.email }, 'settings.sharedWith': { email: plan.email } } },
    )

    for (const item of plan.groupTransfers) {
      await ChatGroupModel.updateOne({ _id: item.id }, { ownerId: item.heir.id })
      await ChatGroupMemberModel.updateOne({ groupId: item.id, userId: item.heir.id }, { role: 'owner' })
    }
    for (const group of plan.dissolvedGroups) {
      await ChatMessageModel.deleteMany({ groupId: group.id })
      await chatGroupsRepository.deleteGroupBundle(group.id)
    }
    await removeFriendships(userId)

    const folderIds = (await NoteFolderModel.distinct('_id', { ownerId: userId })).map(String)
    await noteFolderAccessRepository.deleteSharing(folderIds)
    await NotePlacementModel.updateMany({ folderId: { $in: folderIds }, userId: { $ne: userId } }, { folderId: null })

    await Promise.all([
      NoteFolderShareModel.deleteMany({ userId }),
      ChatGroupMemberModel.deleteMany({ userId }),
      ChatGroupInvitationModel.deleteMany({ $or: [{ inviteeId: userId }, { invitedById: userId }] }),
      ChatGroupJoinRequestModel.deleteMany({ userId }),
      ChatGroupInviteLinkModel.deleteMany({ createdById: userId }),
      ChatPreferenceModel.deleteMany({ userId }),
      UserBlockModel.deleteMany({ $or: [{ blockerId: userId }, { blockedId: userId }] }),
      NoteShareModel.deleteMany({ userId }),
      NoteAccessRequestModel.deleteMany({ requesterId: userId }),
      NoteTagModel.deleteMany({ ownerId: userId }),
      NoteTagAssignmentModel.deleteMany({ userId }),
      NoteFolderModel.deleteMany({ ownerId: userId }),
      NotePlacementModel.deleteMany({ userId }),
      NotificationModel.deleteMany({ userId }),
    ])
  },
}
