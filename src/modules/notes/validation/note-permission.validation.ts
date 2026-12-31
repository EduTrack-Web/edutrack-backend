import type { NoteEventSharePermission, NotePermission } from '@/modules/notes/types/notes.types.js'

export const PERMISSION_RANK: Record<NotePermission, number> = { view: 1, comment: 2, edit: 3 }

export const maxPermission = (
  left: NotePermission | null | undefined,
  right: NotePermission | null | undefined,
): NotePermission | null => {
  if (!left) return right ?? null
  if (!right) return left
  return PERMISSION_RANK[left] >= PERMISSION_RANK[right] ? left : right
}

export const isNotePermission = (value: unknown): value is NotePermission =>
  value === 'view' || value === 'comment' || value === 'edit'

export const isEventSharePermission = (value: unknown): value is NoteEventSharePermission =>
  value === 'none' || isNotePermission(value)
