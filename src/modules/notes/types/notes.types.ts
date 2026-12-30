import type { NoteBackground } from '@/modules/notes/config/notes.config.js'

export interface NoteContentMark {
  type: 'bold' | 'italic' | 'underline' | 'strike' | 'textStyle' | 'highlight' | 'link'
  attrs?: Readonly<Record<string, unknown>>
}

export interface NoteContentNode {
  type: string
  attrs?: Readonly<Record<string, unknown>>
  content?: readonly NoteContentNode[]
  marks?: readonly NoteContentMark[]
  text?: string
}

export type NotePermission = 'view' | 'comment' | 'edit'
export type NoteEventSharePermission = 'none' | NotePermission
export type NoteAccessRole = 'owner' | NotePermission

export interface NoteAccess {
  role: NoteAccessRole
  canEdit: boolean
  canComment: boolean
  canManageAccess: boolean
  isSharedWithMe: boolean
  sharedFolderId?: string
  canTrash?: boolean
}

export interface NoteShareUser {
  id: string
  fullName: string
  username: string
  avatarUrl?: string
}

export interface NoteSummary {
  id: string
  title: string
  preview: string
  contentPreview: NoteContentNode
  background: NoteBackground
  version: number
  createdAt: string
  updatedAt: string
  access: NoteAccess
  owner?: NoteShareUser
}

export interface NoteDetail extends NoteSummary {
  content: NoteContentNode
  hasPendingAccessRequest?: boolean
}

export interface NoteFileInfo {
  id: string
  name: string
  size: number
  mimeType: string
}

export interface TrashedNoteSummary extends NoteSummary {
  deletedAt: string
  purgeAt: string
  deletedBy?: NoteShareUser
}

export interface NoteTag {
  id: string
  name: string
  color: string
  createdAt: string
}

export interface NoteFolder {
  id: string
  name: string
  parentId: string | null
  isShared?: boolean
}

export interface SharedNoteFolder extends NoteFolder {
  permission: NotePermission
  owner?: NoteShareUser
}

export interface NoteLinkDayRange {
  from: string | null
  to: string | null
}

export interface NoteFolderEvent {
  id: string
  title: string
  entryType: string
  startDate: string
  endDate: string
  occurrences?: NoteLinkDayRange[]
  occurrenceDate?: string
  eventPermission: NoteEventSharePermission
}

export interface NoteFolderSharing {
  collaborators: NoteCollaborator[]
  events: NoteFolderEvent[]
  inheritedFrom: { id: string; name: string }[]
}

export interface NoteLinkedFolder {
  id: string
  name: string
  role: NoteAccessRole
  eventPermission: NoteEventSharePermission
  occurrences?: NoteLinkDayRange[]
}

export interface NotePlacement {
  isPinned: boolean
  folderId: string | null
}

export interface NoteCollaborator extends NoteShareUser {
  permission: NotePermission
  isCurrentUser: boolean
}

export interface NotePresenceViewer extends NoteShareUser {
  role: NoteAccessRole
}

export interface NoteRemoteCursorPayload {
  noteId: string
  userId: string
  fullName: string
  username: string
  role: NoteAccessRole
  from: number
  to: number
}

export interface NoteRealtimeUpdatePayload {
  noteId: string
  updatedBy: string
  note: {
    id: string
    title: string
    content: NoteContentNode
    background: NoteBackground
    version: number
    updatedAt: string
  }
}

export interface NoteCommentAnchor {
  before: string
  after: string
  start: number
}

export interface NoteCommentItem {
  id: string
  noteId: string
  content: string
  quote?: string
  anchor?: NoteCommentAnchor
  createdAt: string
  author: NoteShareUser
  canDelete: boolean
}

export type NoteAccessRequestStatus = 'pending' | 'approved' | 'rejected'

export interface NoteAccessRequestItem {
  id: string
  noteId: string
  requestedPermission: NotePermission
  message: string
  status: NoteAccessRequestStatus
  createdAt: string
  requester: NoteShareUser
}

export interface NoteImageUploadResult {
  src: string
  publicId: string
  width: number
  height: number
  format: 'jpg' | 'jpeg' | 'png' | 'webp'
}
