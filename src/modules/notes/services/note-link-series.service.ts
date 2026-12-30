import type { Types } from 'mongoose'

import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { NoteFolderEventLinkModel } from '@/modules/notes/models/note-folder-event-link.model.js'
import {
  coversDay,
  mergeRanges,
  readRanges,
  shiftDay,
  shiftRanges,
  subtractRange,
} from '@/modules/notes/services/note-link-occurrences.js'
import type { NoteLinkDayRange } from '@/modules/notes/types/notes.types.js'

interface StoredLink {
  _id: Types.ObjectId
  createdBy: unknown
  eventPermission: string
  occurrences?: unknown
  noteId?: unknown
  folderId?: unknown
}

interface LinkStore {
  find: (eventId: string) => PromiseLike<StoredLink[]>
  insert: (links: Record<string, unknown>[]) => PromiseLike<unknown>
  setOccurrences: (id: unknown, occurrences: NoteLinkDayRange[]) => PromiseLike<unknown>
  remove: (id: unknown) => PromiseLike<unknown>
}

const stores: LinkStore[] = [
  {
    find: (eventId) => NoteEventLinkModel.find({ eventId }).lean<StoredLink[]>(),
    insert: (links) => NoteEventLinkModel.insertMany(links, { ordered: false }),
    setOccurrences: (id, occurrences) => NoteEventLinkModel.updateOne({ _id: id }, { $set: { occurrences } }),
    remove: (id) => NoteEventLinkModel.deleteOne({ _id: id }),
  },
  {
    find: (eventId) => NoteFolderEventLinkModel.find({ eventId }).lean<StoredLink[]>(),
    insert: (links) => NoteFolderEventLinkModel.insertMany(links, { ordered: false }),
    setOccurrences: (id, occurrences) => NoteFolderEventLinkModel.updateOne({ _id: id }, { $set: { occurrences } }),
    remove: (id) => NoteFolderEventLinkModel.deleteOne({ _id: id }),
  },
]

interface Change {
  copy?: NoteLinkDayRange[]
  keep: NoteLinkDayRange[] | null
}

const applyToLinks = async (
  sourceId: string,
  targetId: string | null,
  change: (ranges: NoteLinkDayRange[]) => Change,
): Promise<void> => {
  await Promise.all(stores.map(async (store) => {
    const changes = (await store.find(sourceId)).map((link) => {
      const ranges = readRanges(link.occurrences)
      return { link, ranges, ...change(ranges) }
    })
    const copies = targetId
      ? changes.flatMap(({ link, copy }) => copy ? [{
          ...(link.noteId ? { noteId: link.noteId } : { folderId: link.folderId }),
          eventId: targetId,
          createdBy: link.createdBy,
          eventPermission: link.eventPermission,
          occurrences: copy,
        }] : [])
      : []
    if (copies.length > 0) await store.insert(copies)
    await Promise.all(changes.map(({ link, ranges, keep }) => {
      if (!keep) return store.remove(link._id)
      return JSON.stringify(keep) === JSON.stringify(ranges) ? undefined : store.setOccurrences(link._id, keep)
    }))
  }))
}

export const noteLinkSeriesService = {
  // Một buổi tách khỏi chuỗi: sự kiện mới nhận liên kết của đúng buổi đó
  detachOccurrence: (sourceId: string, targetId: string | null, day: string, firstDay = ''): Promise<void> =>
    applyToLinks(sourceId, targetId, (ranges) => ({
      ...(coversDay(ranges, day) ? { copy: [] } : {}),
      keep: ranges.length === 0 ? ranges : subtractRange(ranges, { from: day, to: day }, firstDay),
    })),

  // Chuỗi bị cắt từ một ngày: phần sau chuyển sang chuỗi mới
  splitFollowing: (
    sourceId: string,
    targetId: string | null,
    day: string,
    firstDay: string,
    movedDays = 0,
  ): Promise<void> =>
    applyToLinks(sourceId, targetId, (ranges) => {
      if (ranges.length === 0) return { copy: [], keep: ranges }
      const later = subtractRange(ranges, { from: null, to: shiftDay(day, -1) }, day)
      return {
        ...(later ? { copy: shiftRanges(mergeRanges(later, day), movedDays) } : {}),
        keep: subtractRange(ranges, { from: day, to: null }, firstDay),
      }
    }),

  copyAll: (sourceId: string, targetId: string, movedDays: number, isSourceRemoved: boolean): Promise<void> =>
    applyToLinks(sourceId, targetId, (ranges) => ({
      copy: shiftRanges(ranges, movedDays),
      keep: isSourceRemoved ? null : ranges,
    })),

  moveDays: (eventId: string, days: number): Promise<void> =>
    days === 0 ? Promise.resolve() : applyToLinks(eventId, null, (ranges) => ({ keep: shiftRanges(ranges, days) })),
}
