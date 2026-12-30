import { Types } from 'mongoose'
import { AppError } from '../../../shared/errors/app-error.js'
import { calendarRepository } from '../repositories/calendar.repository.js'
import { toGoogleRecurrence } from './google-calendar-mapper.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { sendCategorySharedEmail, sendEventInvitationEmail } from '@/modules/auth/services/email.service.js'
import type {
  CalendarCategoryResponse,
  CalendarEventResponse,
  EventJoinRequestItem,
  GoogleEventSource,
  RecurrenceConfig,
  RecurrenceFrequency,
  ReminderItem,
  SubtaskItem,
} from '../types/calendar.types.js'

export interface RawCategoryDoc {
  _id: unknown
  userId: unknown
  name: string
  color: string
  settings?: CalendarCategoryResponse['settings']
  sharedWith?: CalendarCategoryResponse['sharedWith']
  description?: string
  isVisible?: boolean
  isDefault?: boolean
  createdAt?: Date
  updatedAt?: Date
}

export interface RawPopulatedCategory {
  _id: unknown
  name: string
  color: string
  description?: string
  isVisible?: boolean
}

export interface RawEventDoc {
  _id: unknown
  userId: unknown
  googleSource?: GoogleEventSource
  isGoogleReadOnly?: boolean
  syncOrigin?: 'local' | 'google'
  googleEventId?: string
  googleCalendarId?: string
  calendarId?: unknown
  entryType: 'event' | 'task'
  title: string
  description?: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  startDate: Date
  endDate: Date
  deadline?: Date | null
  isAllDay?: boolean
  location?: string
  onlineMeetingUrl?: string
  submissionUrl?: string
  color?: string
  availability?: 'busy' | 'free'
  visibility?: 'default' | 'public' | 'private'
  timeZone?: string
  guests?: CalendarEventResponse['guests']
  isCompleted?: boolean
  completedAt?: Date | null
  checklist?: SubtaskItem[]
  reminders?: ReminderItem[]
  recurrence?: {
    frequency: RecurrenceFrequency
    interval: number
    daysOfWeek?: number[]
    until?: Date | null
    count?: number | null
  }
  exceptionDates?: (Date | string)[]
  googleExceptionDates?: Date[]
  recurringEventId?: unknown
  originalStartDate?: Date | string | null
  createdAt?: Date
  updatedAt?: Date
}

export const toDateKey = (date: Date | string, timeZone = 'Asia/Ho_Chi_Minh'): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(date))
  } catch {
    return new Date(date).toISOString().slice(0, 10)
  }
}

export const resolveCategoryObjectId = (val: unknown): Types.ObjectId | null => {
  if (!val) return null
  if (val instanceof Types.ObjectId) return val
  if (typeof val === 'object' && '_id' in val) {
    const inner = (val as { _id: unknown })._id
    if (inner instanceof Types.ObjectId) return inner
    if (typeof inner === 'string' && Types.ObjectId.isValid(inner)) return new Types.ObjectId(inner)
  }
  if (typeof val === 'string' && Types.ObjectId.isValid(val)) {
    return new Types.ObjectId(val)
  }
  return null
}

export const resolveActiveGuestAccount = async (
  rawIdentifier: string,
  creatorEmail?: string,
): Promise<{ email: string; fullName: string }> => {
  const identifier = rawIdentifier.trim().toLowerCase()
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const query = identifier.includes('@')
    ? { email: new RegExp(`^${escaped}$`, 'i') }
    : { username: new RegExp(`^${escaped}$`, 'i') }

  const found = await UserModel.findOne(query).select('email fullName status').lean()
  if (!found || !found.email) {
    throw new AppError(400, 'USER_NOT_FOUND', 'Không tìm thấy người dùng')
  }
  if (found.status !== 'active') {
    throw new AppError(
      400,
      'USER_NOT_ACTIVE',
      'Không thể mời người dùng chưa kích hoạt hoặc đang bị khóa',
    )
  }

  const resolvedEmail = found.email.trim().toLowerCase()
  if (creatorEmail && resolvedEmail === creatorEmail) {
    throw new AppError(400, 'CANNOT_INVITE_CREATOR', 'Không thể mời lại người tạo sự kiện.')
  }

  return {
    email: resolvedEmail,
    fullName: found.fullName || '',
  }
}

export const getCategoryRole = (
  category: { userId: unknown; sharedWith?: Array<{ email?: string; role?: string }>; settings?: { sharedWith?: Array<{ email?: string; role?: string }> } },
  userId: string,
  userEmail?: string,
): 'owner' | 'admin' | 'editor' | 'viewer' | null => {
  if (String(category.userId) === userId) return 'owner'
  if (!userEmail) return null
  const cleanEmail = userEmail.trim().toLowerCase()
  const members = category.sharedWith ?? category.settings?.sharedWith ?? []
  const match = members.find((m) => m.email && m.email.trim().toLowerCase() === cleanEmail)
  if (!match) return null
  if (match.role === 'admin' || match.role === 'editor') return match.role
  return 'viewer'
}

export const getEventCategoryRole = async (
  calendarId: unknown,
  userId: string,
  userEmail?: string,
): Promise<'owner' | 'admin' | 'editor' | 'viewer' | null> => {
  const catObjId = resolveCategoryObjectId(calendarId)
  if (!catObjId) return null
  const cat = await calendarRepository.findCategoryDocById(String(catObjId))
  if (!cat) return null
  return getCategoryRole(cat as unknown as RawCategoryDoc, userId, userEmail)
}

export const resolveCategorySharedMembers = async (
  members: Array<{ email: string; role: 'viewer' | 'editor' | 'admin' }>,
  ownerEmail?: string,
): Promise<Array<{ email: string; role: 'viewer' | 'editor' | 'admin' }>> => {
  const seen = new Set<string>()
  const resolvedList: Array<{ email: string; role: 'viewer' | 'editor' | 'admin' }> = []
  for (const member of members) {
    const resolved = await resolveActiveGuestAccount(member.email, ownerEmail)
    if (!seen.has(resolved.email)) {
      seen.add(resolved.email)
      resolvedList.push({
        email: resolved.email,
        role: member.role === 'admin' || member.role === 'editor' ? member.role : 'viewer',
      })
    }
  }
  return resolvedList
}

export const notifyNewCategoryMembers = async (
  members: Array<{ email: string; role: 'viewer' | 'editor' | 'admin' }>,
  previousEmails: Set<string>,
  categoryName: string,
  sharerName: string,
  description?: string,
) => {
  const roleLabelMap: Record<'viewer' | 'editor' | 'admin', string> = {
    viewer: 'Chỉ xem',
    editor: 'Chỉnh sửa sự kiện',
    admin: 'Quản lý toàn diện',
  }
  for (const member of members) {
    const cleanEmail = member.email.trim().toLowerCase()
    if (previousEmails.has(cleanEmail)) continue
    const escaped = cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const targetUser = await UserModel.findOne({
      email: new RegExp(`^${escaped}$`, 'i'),
      status: { $ne: 'locked' },
    }).lean()
    if (targetUser) {
      void notificationService.createNotification({
        userId: String(targetUser._id),
        type: 'calendar_shared',
        title: `Lịch được chia sẻ: ${categoryName}`,
        message: `${sharerName} đã chia sẻ lịch "${categoryName}" với bạn (quyền: ${roleLabelMap[member.role]}).`,
        link: '/calendar',
        metadata: {
          categoryName,
          role: member.role,
        },
      })
    }

    void sendCategorySharedEmail(cleanEmail, {
      categoryName,
      sharerName,
      roleLabel: roleLabelMap[member.role],
      description,
    })
  }
}

export const mapCategoryResponse = (
  doc: RawCategoryDoc,
  userId?: string,
  userEmail?: string,
): CalendarCategoryResponse => {
  const role = userId ? getCategoryRole(doc, userId, userEmail) : null
  const subscribers = Array.isArray((doc as unknown as { subscribers?: unknown[] }).subscribers)
    ? (doc as unknown as { subscribers: unknown[] }).subscribers
    : []
  const isSubscribed = Boolean(!role && userId && subscribers.some((s) => String(s) === userId))
  const effectiveRole = role ?? (isSubscribed ? ('viewer' as const) : undefined)
  const sharedWith = doc.sharedWith ?? doc.settings?.sharedWith ?? []
  const rawToken = (doc as unknown as { publicToken?: string | null }).publicToken ?? null
  return {
    id: String(doc._id),
    userId: String(doc.userId),
    name: doc.name,
    color: doc.color,
    settings: doc.settings,
    sharedWith: isSubscribed ? [] : sharedWith,
    isShared: (role !== null && role !== 'owner') || isSubscribed,
    isSubscribed,
    publicToken: doc.settings?.privacy === 'public' ? rawToken : null,
    myRole: effectiveRole,
    description: doc.description ?? '',
    isVisible: doc.isVisible ?? true,
    isDefault: Boolean(doc.isDefault),
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : new Date().toISOString(),
  }
}

const GOOGLE_MOON_PHASES_CALENDAR_ID = 'ht3jlfaac5lfd6263ulfh4tql8@group.calendar.google.com'

// Lịch Google tự tạo: ngày lễ, sinh nhật, số tuần, thể thao, pha mặt trăng.
export const isGoogleSystemCalendar = (googleCalendarId?: string): boolean => {
  const id = googleCalendarId?.trim().toLowerCase() ?? ''
  return id.endsWith('@group.v.calendar.google.com') || id === GOOGLE_MOON_PHASES_CALENDAR_ID
}

export const mapEventResponse = (doc: RawEventDoc): CalendarEventResponse => {
  let calendarInfo: CalendarCategoryResponse | null = null
  let rawCalendarId: string | null = null

  let creatorInfo: { id: string; email: string; fullName: string } | undefined
  let rawUserId = ''

  if (doc.userId && typeof doc.userId === 'object' && '_id' in doc.userId) {
    const popUser = doc.userId as { _id: unknown; email?: string; fullName?: string }
    rawUserId = String(popUser._id)
    creatorInfo = {
      id: rawUserId,
      email: popUser.email ?? '',
      fullName: popUser.fullName ?? '',
    }
  } else if (doc.userId) {
    rawUserId = String(doc.userId)
  }

  if (doc.calendarId && typeof doc.calendarId === 'object' && '_id' in doc.calendarId) {
    const pop = doc.calendarId as RawPopulatedCategory
    rawCalendarId = String(pop._id)
    calendarInfo = {
      id: String(pop._id),
      userId: rawUserId,
      name: pop.name,
      color: pop.color,
      description: pop.description ?? '',
      isVisible: pop.isVisible ?? true,
      isDefault: false,
      createdAt: '',
      updatedAt: '',
    }
  } else if (doc.calendarId) {
    rawCalendarId = String(doc.calendarId)
  }

  let formattedRecurrence: RecurrenceConfig | undefined
  if (doc.recurrence && doc.recurrence.frequency !== 'none') {
    formattedRecurrence = {
      frequency: doc.recurrence.frequency,
      interval: doc.recurrence.interval,
      daysOfWeek: doc.recurrence.daysOfWeek,
      until: doc.recurrence.until ? doc.recurrence.until.toISOString() : null,
      count: doc.recurrence.count ?? null,
    }
  }

  const googleSource = doc.syncOrigin === 'local' ? undefined : doc.googleSource

  return {
    id: String(doc._id),
    userId: rawUserId,
    creator: googleSource ? undefined : creatorInfo,
    creatorEmail: googleSource ? googleSource.creator?.email ?? '' : creatorInfo?.email ?? '',
    googleSource: googleSource ? {
      integrationId: googleSource.integrationId ? String(googleSource.integrationId) : undefined,
      calendarConnectionId: googleSource.calendarConnectionId
        ? String(googleSource.calendarConnectionId)
        : undefined,
      accountEmail: googleSource.accountEmail,
      calendarName: googleSource.calendarName,
      eventColorId: googleSource.eventColorId,
      eventLabelId: googleSource.eventLabelId,
      eventColor: googleSource.eventColor,
      calendarColor: googleSource.calendarColor,
      accessRole: googleSource.accessRole,
      isSystemCalendar: isGoogleSystemCalendar(doc.googleCalendarId),
      creator: googleSource.creator,
      organizer: googleSource.organizer,
    } : undefined,
    isGoogleReadOnly: doc.syncOrigin !== 'local' && Boolean(doc.isGoogleReadOnly),
    syncOrigin: doc.syncOrigin ?? 'local',
    hasGoogleMappings: Boolean(doc.googleEventId || googleSource),
    calendarId: googleSource ? null : rawCalendarId,
    calendar: googleSource ? null : calendarInfo,
    entryType: doc.entryType,
    title: doc.title,
    description: doc.description ?? '',
    priority: doc.priority,
    startDate: doc.startDate.toISOString(),
    endDate: doc.endDate.toISOString(),
    deadline: doc.deadline ? doc.deadline.toISOString() : null,
    isAllDay: Boolean(doc.isAllDay),
    location: doc.location ?? '',
    onlineMeetingUrl: doc.onlineMeetingUrl ?? '',
    submissionUrl: doc.submissionUrl ?? '',
    inheritsCalendarColor:
      doc.entryType === 'event' &&
      (!doc.color ||
        Boolean(
          googleSource &&
          !googleSource.eventColorId &&
          !googleSource.eventLabelId &&
          !googleSource.eventColor &&
          doc.color.toLowerCase() === googleSource.calendarColor.toLowerCase(),
        )),
    color:
      doc.color ||
      (googleSource && (googleSource.eventColor || googleSource.calendarColor)) ||
      (doc.entryType === 'task'
        ? doc.priority === 'urgent'
          ? '#EF4444'
          : doc.priority === 'high'
            ? '#F59E0B'
            : doc.priority === 'low'
              ? '#64748B'
              : '#3B82F6'
        : calendarInfo
          ? calendarInfo.color
          : '#2563EB'),
    availability: doc.availability ?? 'busy',
    visibility: doc.visibility ?? 'default',
    timeZone: doc.timeZone ?? '',
    guests: Array.isArray(doc.guests) ? doc.guests : [],
    isCompleted: Boolean(doc.isCompleted),
    completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
    checklist: Array.isArray(doc.checklist) ? doc.checklist : [],
    reminders: Array.isArray(doc.reminders) ? doc.reminders : [{ method: 'in-app', minutesBefore: 15 }],
    recurrence: formattedRecurrence,

    exceptionDates: [...new Set([
      ...(doc.exceptionDates ?? []),
      ...(doc.googleExceptionDates ?? []),
    ].map((date) => new Date(date).toISOString()))],
    shareToken: (doc as unknown as { shareToken?: string | null }).shareToken ?? null,
    isShareEnabled: Boolean((doc as unknown as { isShareEnabled?: boolean }).isShareEnabled),
    joinRequests: Array.isArray((doc as unknown as { joinRequests?: unknown[] }).joinRequests)
      ? ((doc as unknown as { joinRequests: Array<Record<string, unknown>> }).joinRequests).map((r) => ({
        id: String(r._id),
        userId: String(r.userId),
        email: String(r.email ?? ''),
        fullName: String(r.fullName ?? ''),
        message: String(r.message ?? ''),
        status: (r.status === 'approved' || r.status === 'rejected' ? r.status : 'pending') as EventJoinRequestItem['status'],
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : new Date(String(r.createdAt ?? Date.now())).toISOString(),
        respondedAt: r.respondedAt instanceof Date ? r.respondedAt.toISOString() : r.respondedAt ? new Date(String(r.respondedAt)).toISOString() : null,
      }))
      : [],
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : new Date().toISOString(),
  }
}


export const notifyInvitedGuests = async (params: {
  guests: Array<{ email: string }>
  previousGuests?: Array<{ email: string }>
  event: CalendarEventResponse
  inviterName: string
  inviterEmail?: string
  creatorEmail?: string
  sendInviteEmails?: boolean
}) => {
  const { guests, previousGuests, event, inviterName, inviterEmail, creatorEmail, sendInviteEmails } = params
  if (!guests || guests.length === 0) return

  const oldEmails = new Set((previousGuests || []).map((g) => g.email.trim().toLowerCase()))
  const newGuests = guests.filter((g) => !oldEmails.has(g.email.trim().toLowerCase()))

  for (const guest of newGuests) {
    const cleanEmail = guest.email.trim().toLowerCase()
    if (inviterEmail && cleanEmail === inviterEmail.trim().toLowerCase()) continue
    if (creatorEmail && cleanEmail === creatorEmail.trim().toLowerCase()) continue

    const escaped = cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const targetUser = await UserModel.findOne({
      email: new RegExp(`^${escaped}$`, 'i'),
      status: { $ne: 'locked' },
    }).lean()

    if (targetUser) {
      await NotificationModel.deleteMany({
        userId: targetUser._id,
        type: 'event_invitation',
        eventId: event.id,
      })
      void notificationService.createNotification({
        userId: String(targetUser._id),
        type: 'event_invitation',
        title: `Lời mời tham gia sự kiện: ${event.title}`,
        message: `${inviterName} đã mời bạn tham gia sự kiện "${event.title}".`,
        eventId: event.id,
        link: '/calendar',
        metadata: {
          status: 'pending',
          startDate: event.startDate,
          location: event.location,
        },
      })
    }

    if (sendInviteEmails === true) {
      void sendEventInvitationEmail(cleanEmail, {
        title: event.title,
        creatorName: inviterName,
        startDate: new Date(event.startDate),
        endDate: new Date(event.endDate),
        location: event.location,
        onlineMeetingUrl: event.onlineMeetingUrl,
        description: event.description,
      })
    }
  }
}

export const buildCategoryIcsPayload = (
  category: { name: string; description?: string; timeZone?: string },
  events: ReadonlyArray<
    Pick<
      CalendarEventResponse,
      'id' | 'title' | 'description' | 'location' | 'startDate' | 'endDate' | 'isAllDay' | 'timeZone' | 'recurrence' | 'exceptionDates'
    >
  >,
): { icsContent: string; filename: string } => {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`)
  const formatIcsDate = (dateStr: string, isAllDay: boolean) => {
    const d = new Date(dateStr)
    if (isAllDay) {
      return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`
    }
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  }

  const escapeIcs = (str: string) =>
    str.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//EduTrack//Calendar Module//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcs(category.name)}`,
  ]

  if (category.description) {
    lines.push(`X-WR-CALDESC:${escapeIcs(category.description)}`)
  }
  if (category.timeZone) {
    lines.push(`X-WR-TIMEZONE:${category.timeZone}`)
  }

  for (const event of events) {
    lines.push('BEGIN:VEVENT')
    lines.push(`UID:edutrack-${event.id}@edutrack.app`)
    lines.push(`DTSTAMP:${formatIcsDate(new Date().toISOString(), false)}`)
    if (event.isAllDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDate(event.startDate, true)}`)
      lines.push(`DTEND;VALUE=DATE:${formatIcsDate(event.endDate, true)}`)
    } else {
      lines.push(`DTSTART:${formatIcsDate(event.startDate, false)}`)
      lines.push(`DTEND:${formatIcsDate(event.endDate, false)}`)
    }
    lines.push(`SUMMARY:${escapeIcs(event.title)}`)
    if (event.description) lines.push(`DESCRIPTION:${escapeIcs(event.description)}`)
    if (event.location) lines.push(`LOCATION:${escapeIcs(event.location)}`)

    const exdates = (event.exceptionDates ?? [])
      .map((d) => new Date(d))
      .filter((d) => !Number.isNaN(d.getTime()))
    const recurrenceLines = toGoogleRecurrence(
      event.recurrence,
      exdates,
      event.isAllDay,
      event.timeZone || category.timeZone || 'Asia/Ho_Chi_Minh',
    )
    if (recurrenceLines) {
      lines.push(...recurrenceLines)
    }

    lines.push('END:VEVENT')
  }

  lines.push('END:VCALENDAR')
  const cleanFilename = category.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'calendar'
  return { icsContent: lines.join('\r\n'), filename: `${cleanFilename}.ics` }
}

