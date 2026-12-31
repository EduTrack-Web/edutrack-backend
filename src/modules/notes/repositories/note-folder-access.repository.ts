import { isValidObjectId, Types } from 'mongoose'

import { calendarRepository } from '@/modules/calendar/repositories/calendar.repository.js'
import { NoteFolderEventLinkModel } from '@/modules/notes/models/note-folder-event-link.model.js'
import { NoteFolderShareModel } from '@/modules/notes/models/note-folder-share.model.js'
import { NoteFolderModel } from '@/modules/notes/models/note-folder.model.js'
import { NotePlacementModel } from '@/modules/notes/models/note-placement.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import type { NoteEventSharePermission, NoteLinkDayRange, NotePermission } from '@/modules/notes/types/notes.types.js'

export interface FolderRecord {
  id: string
  ownerId: string
  name: string
  parentId: string | null
}

export interface FolderGrant {
  folderId: string
  permission: NotePermission
}

export interface FolderPlacement {
  noteId: string
  userId: string
  folderId: string
}

const toFolder = (folder: { _id: unknown; ownerId: unknown; name: string; parentId?: unknown }): FolderRecord => ({
  id: String(folder._id),
  ownerId: String(folder.ownerId),
  name: folder.name,
  parentId: folder.parentId ? String(folder.parentId) : null,
})

const pendingEventIds = new Map<string, Promise<string[]>>()

export const findParticipantEventIdsOnce = (userId: string): Promise<string[]> => {
  const pending = pendingEventIds.get(userId)
    ?? calendarRepository.findParticipantEventIds(userId).finally(() => pendingEventIds.delete(userId))
  pendingEventIds.set(userId, pending)
  return pending
}

export const noteFolderAccessRepository = {
  findFoldersByOwners: async (ownerIds: readonly string[]): Promise<FolderRecord[]> =>
    ownerIds.length === 0
      ? []
      : (await NoteFolderModel.find({ ownerId: { $in: ownerIds } }).sort({ name: 1, _id: 1 }).lean()).map(toFolder),

  findFoldersByIds: async (folderIds: readonly string[]): Promise<FolderRecord[]> =>
    folderIds.length === 0 ? [] : (await NoteFolderModel.find({ _id: { $in: folderIds } }).lean()).map(toFolder),

  findFolderWithAncestors: async (folderId: string): Promise<FolderRecord[]> => {
    if (!isValidObjectId(folderId)) return []
    const [found] = await NoteFolderModel.aggregate<{ folder: Parameters<typeof toFolder>[0]; ancestors: Parameters<typeof toFolder>[0][] }>([
      { $match: { _id: new Types.ObjectId(folderId) } },
      { $project: { folder: '$$ROOT', parentId: 1 } },
      {
        $graphLookup: {
          from: NoteFolderModel.collection.name,
          startWith: '$parentId',
          connectFromField: 'parentId',
          connectToField: '_id',
          as: 'ancestors',
        },
      },
    ])
    return found ? [toFolder(found.folder), ...found.ancestors.map(toFolder)] : []
  },

  findGrantsForUser: async (userId: string): Promise<FolderGrant[]> => {
    const [shares, eventIds] = await Promise.all([
      NoteFolderShareModel.find({ userId }).select('folderId permission').lean(),
      findParticipantEventIdsOnce(userId),
    ])
    const links = eventIds.length === 0
      ? []
      : await NoteFolderEventLinkModel.find({ eventId: { $in: eventIds }, eventPermission: { $ne: 'none' } })
        .select('folderId eventPermission').lean()
    return [
      ...shares.map((share) => ({ folderId: String(share.folderId), permission: share.permission })),
      ...links.map((link) => ({ folderId: String(link.folderId), permission: link.eventPermission as NotePermission })),
    ]
  },

  findGrantsForUserOnFolders: async (userId: string, folderIds: readonly string[]): Promise<NotePermission[]> => {
    const [shares, links] = await Promise.all([
      NoteFolderShareModel.find({ folderId: { $in: folderIds }, userId }).select('permission').lean(),
      NoteFolderEventLinkModel.find({ folderId: { $in: folderIds }, eventPermission: { $ne: 'none' } })
        .select('eventId eventPermission').lean(),
    ])
    const eventIds = new Set(links.length === 0
      ? []
      : await calendarRepository.findParticipantEventIds(userId, links.map((link) => String(link.eventId))))
    return [
      ...shares.map((share) => share.permission),
      ...links.filter((link) => eventIds.has(String(link.eventId))).map((link) => link.eventPermission as NotePermission),
    ]
  },

  findSharedFolderIds: async (folderIds: readonly string[]): Promise<Set<string>> => {
    if (folderIds.length === 0) return new Set()
    const [shared, linked] = await Promise.all([
      NoteFolderShareModel.distinct('folderId', { folderId: { $in: folderIds } }),
      NoteFolderEventLinkModel.distinct('folderId', { folderId: { $in: folderIds }, eventPermission: { $ne: 'none' } }),
    ])
    return new Set([...shared, ...linked].map(String))
  },

  // Chỉ vị trí do chính chủ ghi chú đặt mới chia sẻ được ghi chú
  findOwnerPlacements: async (
    folderIds: readonly string[],
    excludedUserId?: string,
    isTrashed = false,
  ): Promise<FolderPlacement[]> => {
    if (folderIds.length === 0) return []
    const placements = await NotePlacementModel.aggregate<{ noteId: unknown; userId: unknown; folderId: unknown }>([
      {
        $match: {
          folderId: { $in: folderIds.map((id) => new Types.ObjectId(id)) },
          ...(excludedUserId ? { userId: { $ne: new Types.ObjectId(excludedUserId) } } : {}),
        },
      },
      { $lookup: { from: NoteModel.collection.name, localField: 'noteId', foreignField: '_id', as: 'note' } },
      { $unwind: '$note' },
      {
        $match: {
          'note.deletedAt': isTrashed ? { $ne: null } : null,
          $expr: { $eq: ['$note.ownerId', '$userId'] },
        },
      },
      { $project: { noteId: 1, userId: 1, folderId: 1 } },
    ])
    return placements.map((item) => ({
      noteId: String(item.noteId),
      userId: String(item.userId),
      folderId: String(item.folderId),
    }))
  },

  findPlacementFolderId: async (userId: string, noteId: string): Promise<string | null> => {
    const placement = await NotePlacementModel.findOne({ userId, noteId }).select('folderId').lean()
    return placement?.folderId ? String(placement.folderId) : null
  },

  clearPlacementsInFolders: (userId: string, folderIds: readonly string[]) =>
    NotePlacementModel.updateMany({ userId, folderId: { $in: folderIds } }, { $set: { folderId: null } }),

  findContributorIds: async (folderIds: readonly string[], ownerId: string): Promise<string[]> =>
    (await NotePlacementModel.distinct('userId', { folderId: { $in: folderIds }, userId: { $ne: ownerId } })).map(String),

  findShares: (folderId: string) =>
    NoteFolderShareModel.find({ folderId }).sort({ createdAt: 1 }).populate('userId', 'fullName username avatarUrl status').lean(),

  saveShare: (folderId: string, userId: string, permission: NotePermission, grantedBy: string) =>
    NoteFolderShareModel.findOneAndUpdate(
      { folderId, userId },
      { $set: { permission, grantedBy } },
      { returnDocument: 'before', upsert: true, runValidators: true },
    ).lean(),

  deleteShare: (folderId: string, userId: string) => NoteFolderShareModel.deleteOne({ folderId, userId }),

  findEventLinks: (folderId: string) =>
    NoteFolderEventLinkModel.find({ folderId }).select('eventId eventPermission occurrences').lean(),

  findLinksByEvent: (eventId: string) =>
    NoteFolderEventLinkModel.find({ eventId }).select('folderId eventPermission occurrences').lean(),

  findEventLink: (folderId: string, eventId: string) =>
    NoteFolderEventLinkModel.findOne({ folderId, eventId }).select('eventPermission occurrences').lean(),

  setLinkOccurrences: (folderId: string, eventId: string, occurrences: NoteLinkDayRange[]) =>
    NoteFolderEventLinkModel.updateOne({ folderId, eventId }, { $set: { occurrences } }),

  createEventLink: (
    folderId: string,
    eventId: string,
    createdBy: string,
    eventPermission: NoteEventSharePermission,
    occurrences: NoteLinkDayRange[] = [],
  ) => NoteFolderEventLinkModel.create({ folderId, eventId, createdBy, eventPermission, occurrences }),

  updateEventLink: (folderId: string, eventId: string, eventPermission: NoteEventSharePermission) =>
    NoteFolderEventLinkModel.findOneAndUpdate(
      { folderId, eventId },
      { $set: { eventPermission } },
      { returnDocument: 'after', runValidators: true },
    ).lean(),

  deleteEventLink: (folderId: string, eventId: string) => NoteFolderEventLinkModel.deleteOne({ folderId, eventId }),

  deleteSharing: async (folderIds: readonly string[]): Promise<void> => {
    await Promise.all([
      NoteFolderShareModel.deleteMany({ folderId: { $in: folderIds } }),
      NoteFolderEventLinkModel.deleteMany({ folderId: { $in: folderIds } }),
    ])
  },
}
