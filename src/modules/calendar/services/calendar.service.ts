import { Types } from 'mongoose'
import { AppError } from '../../../shared/errors/app-error.js'
import { CalendarCategoryModel } from '../models/calendar-category.model.js'
import { EventModel } from '../models/event.model.js'
import { calendarRepository } from '../repositories/calendar.repository.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import { googleCalendarRepository } from '../repositories/google-calendar.repository.js'
import { wakeUpGoogleSyncWorker } from '@/jobs/google-sync-runner.js'
import { googleCalendarSyncService } from './google-calendar-sync.service.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { noteEventLinksService } from '@/modules/notes/services/note-event-links.service.js'
import { sendEventInvitationEmail } from '@/modules/auth/services/email.service.js'
import type {
  CalendarEventResponse,
  EventQueryFilters,
  RecurrenceFrequency,
} from '../types/calendar.types.js'
import {
  validateCreateEvent,
  validateUpdateEvent,
} from '../validations/calendar.validation.js'

import {
  getCategoryRole,
  getEventCategoryRole,
  mapEventResponse,
  notifyInvitedGuests,
  resolveActiveGuestAccount,
  resolveCategoryObjectId,
  toDateKey,
  type RawCategoryDoc,
  type RawEventDoc,
} from './calendar.helpers.js'
import { calendarCategoryService } from './calendar-category.service.js'
import { calendarIcsService } from './calendar-ics.service.js'
import { calendarShareService } from './calendar-share.service.js'

/** Còn ít nhất một tài khoản trong các ánh xạ đang bật EduTrack ➔ Google hay không. */
const hasGoogleWriteBack = async (userId: string, mappings: Array<{ integrationId: unknown }>): Promise<boolean> => {
  for (const mapping of mappings) {
    const integration = await googleCalendarRepository.findIntegrationById(userId, String(mapping.integrationId))
    if (integration?.syncToGoogleEnabled) return true
  }
  return false
}

/** Lịch Google được chọn khi tạo sự kiện phải đang đồng bộ, ghi được và thuộc tài khoản bật EduTrack ➔ Google. */
const resolveGoogleTargetCalendar = async (userId: string, calendarConnectionId: string) => {
  const calendar = await googleCalendarRepository.findCalendarById(userId, calendarConnectionId)
  const integration = calendar
    ? await googleCalendarRepository.findIntegrationById(userId, String(calendar.integrationId))
    : null
  const accessRole = calendar?.accessRole
  if (
    !calendar?.isSelected ||
    !integration?.syncToGoogleEnabled ||
    integration.status !== 'connected' ||
    (accessRole !== 'owner' && accessRole !== 'writer')
  ) {
    throw new AppError(
      422,
      'GOOGLE_CALENDAR_NOT_WRITABLE',
      'Không thể thêm sự kiện vào lịch Google này. Hãy kiểm tra quyền ghi và tùy chọn EduTrack ➔ Google.',
    )
  }
  const integrationId = String(integration._id)
  return {
    eventFields: {
      syncOrigin: 'google' as const,
      googleCalendarId: calendar.googleCalendarId,
      googleAccountSub: integration.googleSub,
      googleSource: {
        integrationId,
        calendarConnectionId,
        accountEmail: integration.googleEmail,
        calendarName: calendar.summary,
        calendarColor: calendar.backgroundColor || '#2563EB',
        accessRole,
      },
    },
    push: { integrationId, calendarConnectionId, googleCalendarId: calendar.googleCalendarId, accessRole },
  }
}

export const calendarService = {
  ...calendarCategoryService,
  ...calendarIcsService,
  ...calendarShareService,
  getEvents: async (userId: string, filters: EventQueryFilters = {}): Promise<CalendarEventResponse[]> => {
    const user = await UserModel.findById(userId).select('email fullName').lean()
    const userEmail = user?.email?.trim().toLowerCase()
    const events = await calendarRepository.findEvents(userId, user?.email, filters)

    const subscribedDocs = await CalendarCategoryModel.find({
      subscribers: userId,
      'settings.privacy': 'public',
    })
      .select('_id userId sharedWith settings.sharedWith')
      .lean()
    const subscribedOnlyCatIds = new Set(
      subscribedDocs
        .filter((cat) => {
          const role = getCategoryRole(cat as unknown as RawCategoryDoc, userId, userEmail)
          return role === null
        })
        .map((cat) => String(cat._id)),
    )

    const results: CalendarEventResponse[] = []
    for (const item of events) {
      const mapped = mapEventResponse(item as unknown as RawEventDoc)
      const isSubscriberOnly =
        Boolean(mapped.calendarId && subscribedOnlyCatIds.has(mapped.calendarId)) &&
        mapped.userId !== userId &&
        !(mapped.guests ?? []).some((g) => Boolean(userEmail && g.email.toLowerCase() === userEmail))

      if (isSubscriberOnly && mapped.visibility === 'private') {
        continue
      }
      results.push(mapped)
    }
    return results
  },

  findAccessibleEventById: async (
    userId: string,
    eventId: string,
  ): Promise<CalendarEventResponse | null> => {
    const user = await UserModel.findById(userId).select('email fullName').lean()
    const userEmail = user?.email?.trim().toLowerCase()
    const event = await calendarRepository.findEventById(userId, eventId, user?.email)
    if (!event) return null
    const mapped = mapEventResponse(event as unknown as RawEventDoc)
    if (mapped.visibility === 'private' && mapped.calendarId && mapped.userId !== userId) {
      const isGuest = (mapped.guests ?? []).some((guest) =>
        Boolean(userEmail && guest.email.toLowerCase() === userEmail),
      )
      if (!isGuest) {
        const categoryDoc = await CalendarCategoryModel.findById(mapped.calendarId)
          .select('_id userId sharedWith settings.sharedWith')
          .lean()
        const role = categoryDoc
          ? getCategoryRole(categoryDoc as unknown as RawCategoryDoc, userId, userEmail)
          : null
        if (role === null) return null
      }
    }
    return mapped
  },

  getEventById: async (userId: string, eventId: string): Promise<CalendarEventResponse> => {
    const event = await calendarService.findAccessibleEventById(userId, eventId)
    if (!event) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }
    return event
  },

  eventExists: (eventId: string) => calendarRepository.eventExists(eventId),

  canModifyEventById: async (userId: string, eventId: string): Promise<boolean> => {
    const event = await calendarService.findAccessibleEventById(userId, eventId)
    if (!event || event.isGoogleReadOnly) return false
    if (event.userId === userId) return true
    const user = await UserModel.findById(userId).select('email').lean()
    const role = await getEventCategoryRole(event.calendarId, userId, user?.email)
    if (role === 'owner' || role === 'admin' || role === 'editor') return true
    return Boolean(user?.email && event.guests?.some((guest) =>
      guest.email.toLowerCase() === user.email.toLowerCase() && guest.canModify,
    ))
  },

  createEvent: async (userId: string, payload: unknown): Promise<CalendarEventResponse> => {
    const data = validateCreateEvent(payload)

    const creator = await UserModel.findById(userId).select('email fullName').lean()
    const creatorEmail = creator?.email?.trim().toLowerCase()

    if (data.entryType === 'task') {
      const taskCategory = await calendarRepository.ensureTaskCategoryForUser(userId)
      if (taskCategory) {
        data.calendarId = String(taskCategory._id)
      }
    }

    if (data.calendarId) {
      const category = await calendarRepository.findCategoryDocById(data.calendarId)
      if (!category) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
      }
      const catRole = getCategoryRole(category as unknown as RawCategoryDoc, userId, creatorEmail)
      if (!catRole) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
      }
      if (catRole === 'viewer') {
        throw new AppError(403, 'FORBIDDEN', 'Bạn chỉ có quyền xem lịch này, không thể thêm sự kiện')
      }
      if (data.visibility === 'public' && (category.settings?.privacy !== 'public' || data.entryType === 'task')) {
        data.visibility = data.entryType === 'task' ? 'private' : 'default'
      }
    } else if (data.visibility === 'public') {
      data.visibility = data.entryType === 'task' ? 'private' : 'default'
    }

    if (data.guests && data.guests.length > 0) {
      const seenEmails = new Set<string>()
      const resolvedGuests: typeof data.guests = []
      for (const guest of data.guests) {
        const resolved = await resolveActiveGuestAccount(guest.email, creatorEmail)
        if (!seenEmails.has(resolved.email)) {
          seenEmails.add(resolved.email)
          resolvedGuests.push({ ...guest, email: resolved.email })
        }
      }
      data.guests = resolvedGuests
    }

    if (!data.calendarId && data.entryType === 'task' && !data.color) {
      const priorityColorMap: Record<string, string> = {
        urgent: '#EF4444',
        high: '#F59E0B',
        medium: '#3B82F6',
        low: '#64748B',
      }
      data.color = (data.priority && priorityColorMap[data.priority]) || '#3B82F6'
    }

    const googleTarget =
      data.entryType === 'event' && data.googleCalendarConnectionId
        ? await resolveGoogleTargetCalendar(userId, data.googleCalendarConnectionId)
        : null

    const created = await calendarRepository.createEvent(userId, googleTarget ? { ...data, calendarId: null } : data)
    if (googleTarget) {
      await googleCalendarRepository.updateSyncedEvent(userId, created._id, googleTarget.eventFields)
      await googleCalendarSyncService.enqueueNewGoogleEventPush({ userId, eventId: String(created._id), ...googleTarget.push })
      wakeUpGoogleSyncWorker()
    }
    const populated = await calendarRepository.findEventById(userId, String(created._id))
    const result = mapEventResponse((populated ?? created) as unknown as RawEventDoc)

    if (data.guests && data.guests.length > 0) {
      const creatorName = creator?.fullName || 'Người dùng EduTrack'

      for (const guest of data.guests) {
        const cleanEmail = guest.email.trim().toLowerCase()
        if (creatorEmail && cleanEmail === creatorEmail) {
          continue
        }

        const escaped = cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const targetUser = await UserModel.findOne({
          email: new RegExp(`^${escaped}$`, 'i'),
          status: { $ne: 'locked' },
        }).lean()

        if (targetUser) {
          void notificationService.createNotification({
            userId: String(targetUser._id),
            type: 'event_invitation',
            title: `Lời mời tham gia sự kiện: ${result.title}`,
            message: `${creatorName} đã mời bạn tham gia sự kiện "${result.title}".`,
            eventId: result.id,
            link: '/calendar',
            metadata: {
              status: 'pending',
              startDate: result.startDate,
              location: result.location,
            },
          })
        }

        if (data.sendInviteEmails === true) {
          void sendEventInvitationEmail(cleanEmail, {
            title: result.title,
            creatorName,
            startDate: new Date(result.startDate),
            endDate: new Date(result.endDate),
            location: result.location,
            onlineMeetingUrl: result.onlineMeetingUrl,
            description: result.description,
          })
        }
      }
    }

    // Sự kiện tạo vào lịch Google đã được xếp hàng ở trên.
    if (result.entryType === 'event' && !googleTarget) {
      void googleCalendarSyncService.enqueueLocalEventPush(userId, result.id).then(() => {
        wakeUpGoogleSyncWorker()
      })
    }

    dashboardRealtimeHub.emitToUser(userId, 'dashboard:event-changed', {
      action: 'created',
      eventId: result.id,
    })

    return result
  },

  updateEvent: async (userId: string, eventId: string, payload: unknown): Promise<CalendarEventResponse> => {
    let data = validateUpdateEvent(payload)
    const user = await UserModel.findById(userId).select('email fullName').lean()

    const existing = await calendarRepository.findEventById(userId, eventId, user?.email)
    if (!existing) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }

    if (existing.isGoogleReadOnly && existing.syncOrigin !== 'local') {
      throw new AppError(
        403,
        'EVENT_READ_ONLY',
        'Sự kiện từ Google Calendar này chỉ có quyền xem, không thể chỉnh sửa.',
      )
    }
    if (existing.syncOrigin === 'google') {
      const editableCount = await googleCalendarRepository.countEditableMappingsForEvent(existing._id)
      if (editableCount === 0) {
        throw new AppError(
          403,
          'EVENT_READ_ONLY',
          'Bạn không còn quyền chỉnh sửa sự kiện này trên Google Calendar.',
        )
      }
    }

    const rawOwnerId =
      existing.userId && typeof existing.userId === 'object' && '_id' in existing.userId
        ? String((existing.userId as { _id: unknown })._id)
        : String(existing.userId)
    const isOwner = rawOwnerId === userId

    const creator = await UserModel.findById(rawOwnerId).select('email fullName').lean()
    const creatorEmail = creator?.email?.trim().toLowerCase()

    const categoryRole = await getEventCategoryRole(existing.calendarId, userId, user?.email)
    const isCategoryEditor = categoryRole === 'owner' || categoryRole === 'admin' || categoryRole === 'editor'

    if (!isOwner && !isCategoryEditor) {
      const currentGuest = existing.guests?.find(
        (g) => Boolean(user?.email && g.email.toLowerCase() === user.email.toLowerCase()),
      )
      if (!currentGuest) {
        throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thao tác trên sự kiện này')
      }

      if (!currentGuest.canModify) {
        if (!currentGuest.canInviteOthers) {
          throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền chỉnh sửa sự kiện này')
        }
        data = { guests: data.guests }
      } else {
        delete data.calendarId
      }
    } else if (!isOwner && isCategoryEditor) {
      if (data.calendarId !== undefined) {
        const nextCatId = data.calendarId ? String(data.calendarId) : ''
        const prevCatId = resolveCategoryObjectId(existing.calendarId)
        if (nextCatId !== (prevCatId ? String(prevCatId) : '')) {
          if (!nextCatId) {
            delete data.calendarId
          } else {
            const nextRole = await getEventCategoryRole(nextCatId, userId, user?.email)
            if (nextRole !== 'owner' && nextRole !== 'admin' && nextRole !== 'editor') {
              throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền chuyển sự kiện sang lịch này')
            }
          }
        }
      }
    }

    let googleTarget: Awaited<ReturnType<typeof resolveGoogleTargetCalendar>> | null = null
    if (data.googleCalendarConnectionId) {
      if (!isOwner) {
        throw new AppError(403, 'FORBIDDEN', 'Chỉ người tạo sự kiện mới chuyển được sự kiện sang lịch Google của mình.')
      }
      if (existing.syncOrigin === 'google' || (data.entryType ?? existing.entryType) !== 'event') {
        throw new AppError(422, 'GOOGLE_MOVE_NOT_ALLOWED', 'Chỉ chuyển được sự kiện tạo trên EduTrack sang lịch Google.')
      }
      if (data.mode === 'this' || data.mode === 'following') {
        throw new AppError(422, 'GOOGLE_MOVE_WHOLE_SERIES', 'Muốn chuyển chuỗi lặp sang lịch Google, hãy áp dụng cho tất cả sự kiện.')
      }
      googleTarget = await resolveGoogleTargetCalendar(userId, data.googleCalendarConnectionId)
      data.calendarId = null
      if ((data.visibility ?? existing.visibility) === 'public') data.visibility = 'default'
    }

    if (existing.entryType === 'task' || data.entryType === 'task') {
      const taskCategory = await calendarRepository.ensureTaskCategoryForUser(rawOwnerId)
      if (taskCategory) {
        data.calendarId = String(taskCategory._id)
      }
    }

    if (data.guests && data.guests.length > 0) {
      const oldEmails = new Set((existing.guests || []).map((g) => g.email.trim().toLowerCase()))
      const seenEmails = new Set<string>()
      const resolvedGuests: typeof data.guests = []

      for (const guest of data.guests) {
        const identifier = guest.email.trim().toLowerCase()
        if (oldEmails.has(identifier)) {
          if (creatorEmail && identifier === creatorEmail) {
            throw new AppError(400, 'CANNOT_INVITE_CREATOR', 'Không thể mời lại người tạo sự kiện.')
          }
          if (!seenEmails.has(identifier)) {
            seenEmails.add(identifier)
            resolvedGuests.push({ ...guest, email: identifier })
          }
        } else {
          const resolved = await resolveActiveGuestAccount(identifier, creatorEmail)
          if (!seenEmails.has(resolved.email)) {
            seenEmails.add(resolved.email)
            resolvedGuests.push({ ...guest, email: resolved.email, status: 'pending' })
          }
        }
      }
      data.guests = resolvedGuests
    }

    if (data.guests && creatorEmail) {
      const hasCreatorAsGuest = data.guests.some(
        (g) => g.email.trim().toLowerCase() === creatorEmail,
      )
      if (hasCreatorAsGuest) {
        throw new AppError(400, 'CANNOT_INVITE_CREATOR', 'Không thể mời lại người tạo sự kiện.')
      }
    }

    if (!isOwner && !isCategoryEditor && data.guests && existing.guests) {
      const existingGuestMap = new Map(
        existing.guests.map((g) => [g.email.toLowerCase(), g]),
      )

      data.guests = data.guests.map((g) => {
        const cleanEmail = g.email.trim().toLowerCase()
        const old = existingGuestMap.get(cleanEmail)
        if (old) {
          return {
            ...old,
            email: cleanEmail,
            role: old.role,
            canModify: old.canModify,
            canInviteOthers: old.canInviteOthers,
            canSeeGuestList: old.canSeeGuestList,
            status: old.status,
          }
        }
        return {
          email: cleanEmail,
          role: 'viewer',
          canModify: false,
          canInviteOthers: true,
          canSeeGuestList: true,
          status: 'pending',
        }
      })
    }

    const mode = data.mode
    const targetDateStr = data.targetDate
    delete data.mode
    delete data.targetDate

    if (existing.recurrence && existing.recurrence.frequency !== 'none' && mode && mode !== 'all' && targetDateStr) {
      const targetDate = new Date(targetDateStr)
      const baseStart = new Date(existing.startDate)
      const origDuration = Math.max(0, new Date(existing.endDate).getTime() - baseStart.getTime())
      const eventZone = data.timeZone || existing.timeZone || 'Asia/Ho_Chi_Minh'
      const targetDateKey = toDateKey(targetDate, eventZone)
      const baseStartKey = toDateKey(baseStart, eventZone)
      const resolvedCalendarId =
        data.calendarId !== undefined
          ? resolveCategoryObjectId(data.calendarId)
          : resolveCategoryObjectId(existing.calendarId)
      const resolvedDeadline =
        data.deadline !== undefined
          ? data.deadline
            ? new Date(data.deadline)
            : null
          : existing.deadline
            ? new Date(existing.deadline)
            : null

      if (mode === 'this') {
        await EventModel.updateOne(
          { _id: eventId },
          { $addToSet: { exceptionDates: targetDate } },
        )

        const rawEventData = {
          userId: new Types.ObjectId(rawOwnerId),
          calendarId: resolvedCalendarId,
          entryType: data.entryType || existing.entryType,
          title: data.title || existing.title,
          description: data.description !== undefined ? data.description : (existing.description ?? ''),
          priority: data.priority || existing.priority,
          startDate: data.startDate ? new Date(data.startDate) : targetDate,
          endDate: data.endDate ? new Date(data.endDate) : new Date(targetDate.getTime() + origDuration),
          deadline: resolvedDeadline,
          isAllDay: data.isAllDay !== undefined ? data.isAllDay : existing.isAllDay,
          location: data.location !== undefined ? data.location : (existing.location ?? ''),
          onlineMeetingUrl:
            data.onlineMeetingUrl !== undefined ? data.onlineMeetingUrl : (existing.onlineMeetingUrl ?? ''),
          submissionUrl: data.submissionUrl !== undefined ? data.submissionUrl : (existing.submissionUrl ?? ''),
          color: data.color ?? existing.color,
          availability: data.availability || existing.availability,
          visibility: data.visibility || existing.visibility,
          timeZone: data.timeZone ?? existing.timeZone,
          guests: data.guests || existing.guests,
          checklist: data.checklist || existing.checklist,
          reminders: data.reminders || existing.reminders,
          recurrence: { frequency: 'none' as const, interval: 1, daysOfWeek: [], until: null, count: null },
          exceptionDates: [],
          recurringEventId: new Types.ObjectId(eventId),
          originalStartDate: targetDate,
          ...(existing.googleSource ? { googleSource: existing.googleSource } : {}),
          ...(existing.syncOrigin ? { syncOrigin: existing.syncOrigin } : {}),
          ...(existing.googleCalendarId ? { googleCalendarId: existing.googleCalendarId } : {}),
          remindersSent: [],
        }

        const createdStandalone = await EventModel.create(rawEventData)
        const populated = await calendarRepository.findEventById(
          rawOwnerId,
          String(createdStandalone._id),
          user?.email,
        )
        const standaloneResult = mapEventResponse((populated ?? createdStandalone) as unknown as RawEventDoc)
        if (standaloneResult.entryType === 'event') {
          const pushNewPromise = existing.syncOrigin === 'google'
            ? googleCalendarSyncService.enqueueDetachedGoogleEventPush(
              rawOwnerId,
              eventId,
              standaloneResult.id,
            )
            : googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, standaloneResult.id)
          void Promise.all([
            googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, eventId),
            pushNewPromise,
          ]).then(() => {
            wakeUpGoogleSyncWorker()
          })
        }
        await notifyInvitedGuests({
          guests: standaloneResult.guests ?? [],
          previousGuests: existing.guests,
          event: standaloneResult,
          inviterName: user?.fullName || 'Người dùng EduTrack',
          inviterEmail: user?.email,
          creatorEmail,
          sendInviteEmails: data.sendInviteEmails,
        })
        return standaloneResult
      }

      if (mode === 'following' && targetDateKey > baseStartKey) {
        const untilDate = new Date(targetDate.getTime() - 1000)
        const existingExceptions = Array.isArray(existing.exceptionDates)
          ? existing.exceptionDates.map((d) => (d instanceof Date ? d : new Date(d as unknown as string)))
          : []
        const pastExceptions = existingExceptions.filter((ex) => toDateKey(ex, eventZone) < targetDateKey)
        const futureExceptions = existingExceptions.filter((ex) => toDateKey(ex, eventZone) > targetDateKey)

        await EventModel.updateOne(
          { _id: eventId },
          {
            $set: {
              'recurrence.until': untilDate,
              'recurrence.count': null,
              exceptionDates: pastExceptions,
            },
          },
        )

        const newStart = data.startDate ? new Date(data.startDate) : targetDate
        const newEnd = data.endDate ? new Date(data.endDate) : new Date(newStart.getTime() + origDuration)

        const rawEventData = {
          userId: new Types.ObjectId(rawOwnerId),
          calendarId: resolvedCalendarId,
          entryType: data.entryType || existing.entryType,
          title: data.title || existing.title,
          description: data.description !== undefined ? data.description : (existing.description ?? ''),
          priority: data.priority || existing.priority,
          startDate: newStart,
          endDate: newEnd,
          deadline: resolvedDeadline,
          isAllDay: data.isAllDay !== undefined ? data.isAllDay : existing.isAllDay,
          location: data.location !== undefined ? data.location : (existing.location ?? ''),
          onlineMeetingUrl:
            data.onlineMeetingUrl !== undefined ? data.onlineMeetingUrl : (existing.onlineMeetingUrl ?? ''),
          submissionUrl: data.submissionUrl !== undefined ? data.submissionUrl : (existing.submissionUrl ?? ''),
          color: data.color ?? existing.color,
          availability: data.availability || existing.availability,
          visibility: data.visibility || existing.visibility,
          timeZone: data.timeZone ?? existing.timeZone,
          guests: data.guests || existing.guests,
          checklist: data.checklist || existing.checklist,
          reminders: data.reminders || existing.reminders,
          recurrence: data.recurrence
            ? {
              frequency: data.recurrence.frequency,
              interval: data.recurrence.interval || 1,
              daysOfWeek: data.recurrence.daysOfWeek || [],
              until: data.recurrence.until
                ? new Date(data.recurrence.until)
                : existing.recurrence.until
                  ? new Date(existing.recurrence.until)
                  : null,
              count: null,
            }
            : {
              frequency: (existing.recurrence.frequency || 'daily') as RecurrenceFrequency,
              interval: existing.recurrence.interval || 1,
              daysOfWeek: existing.recurrence.daysOfWeek || [],
              until: existing.recurrence.until ? new Date(existing.recurrence.until) : null,
              count: null,
            },
          exceptionDates: futureExceptions,
          ...(existing.googleSource ? { googleSource: existing.googleSource } : {}),
          ...(existing.syncOrigin ? { syncOrigin: existing.syncOrigin } : {}),
          ...(existing.googleCalendarId ? { googleCalendarId: existing.googleCalendarId } : {}),
          remindersSent: [],
        }

        const createdFollowing = await EventModel.create(rawEventData)
        await EventModel.updateMany(
          {
            userId: new Types.ObjectId(rawOwnerId),
            recurringEventId: new Types.ObjectId(eventId),
            originalStartDate: { $gte: targetDate },
          },
          { $set: { recurringEventId: createdFollowing._id } },
        )

        const populated = await calendarRepository.findEventById(
          rawOwnerId,
          String(createdFollowing._id),
          user?.email,
        )
        const followingResult = mapEventResponse((populated ?? createdFollowing) as unknown as RawEventDoc)
        if (followingResult.entryType === 'event') {
          const pushFollowingPromise = existing.syncOrigin === 'google'
            ? googleCalendarSyncService.enqueueDetachedGoogleEventPush(
              rawOwnerId,
              eventId,
              followingResult.id,
            )
            : googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, followingResult.id)
          void Promise.all([
            googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, eventId),
            pushFollowingPromise,
          ]).then(() => {
            wakeUpGoogleSyncWorker()
          })
        }
        return followingResult
      }

      if (mode === 'all_this_weekday') {
        const targetDow = targetDate.getDay()
        const existingDays =
          Array.isArray(existing.recurrence.daysOfWeek) && existing.recurrence.daysOfWeek.length > 0
            ? existing.recurrence.daysOfWeek
            : existing.recurrence.frequency === 'weekdays'
              ? [1, 2, 3, 4, 5]
              : []

        if (existingDays.includes(targetDow)) {
          const remainingDays = existingDays.filter((d: number) => d !== targetDow)
          if (remainingDays.length > 0) {
            await EventModel.updateOne(
              { _id: eventId },
              { $set: { 'recurrence.frequency': 'custom', 'recurrence.daysOfWeek': remainingDays } },
            )
          } else {
            await EventModel.deleteOne({ _id: eventId })
          }

          const newStart = data.startDate ? new Date(data.startDate) : targetDate
          const newDow = newStart.getDay()
          const newEnd = data.endDate ? new Date(data.endDate) : new Date(newStart.getTime() + origDuration)

          const rawEventData = {
            userId: new Types.ObjectId(rawOwnerId),
            calendarId: resolvedCalendarId,
            entryType: data.entryType || existing.entryType,
            title: data.title || existing.title,
            description: data.description !== undefined ? data.description : (existing.description ?? ''),
            priority: data.priority || existing.priority,
            startDate: newStart,
            endDate: newEnd,
            deadline: resolvedDeadline,
            isAllDay: data.isAllDay !== undefined ? data.isAllDay : existing.isAllDay,
            location: data.location !== undefined ? data.location : (existing.location ?? ''),
            onlineMeetingUrl:
              data.onlineMeetingUrl !== undefined ? data.onlineMeetingUrl : (existing.onlineMeetingUrl ?? ''),
            submissionUrl: data.submissionUrl !== undefined ? data.submissionUrl : (existing.submissionUrl ?? ''),
            color: data.color ?? existing.color,
            availability: data.availability || existing.availability,
            visibility: data.visibility || existing.visibility,
            timeZone: data.timeZone ?? existing.timeZone,
            guests: data.guests || existing.guests,
            checklist: data.checklist || existing.checklist,
            reminders: data.reminders || existing.reminders,
            recurrence: {
              frequency: 'custom' as const,
              interval: existing.recurrence.interval || 1,
              daysOfWeek: [newDow],
              until: existing.recurrence.until ? new Date(existing.recurrence.until) : null,
              count: null,
            },
            exceptionDates: [],
            ...(existing.googleSource ? { googleSource: existing.googleSource } : {}),
            ...(existing.syncOrigin ? { syncOrigin: existing.syncOrigin } : {}),
            ...(existing.googleCalendarId ? { googleCalendarId: existing.googleCalendarId } : {}),
            remindersSent: [],
          }

          const createdWeekdaySeries = await EventModel.create(rawEventData)
          const populated = await calendarRepository.findEventById(
            rawOwnerId,
            String(createdWeekdaySeries._id),
            user?.email,
          )
          const weekdayResult = mapEventResponse((populated ?? createdWeekdaySeries) as unknown as RawEventDoc)
          if (weekdayResult.entryType === 'event') {
            const pushWeekdayPromise = existing.syncOrigin === 'google'
              ? googleCalendarSyncService.enqueueDetachedGoogleEventPush(
                rawOwnerId,
                eventId,
                weekdayResult.id,
              )
              : googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, weekdayResult.id)
            const pushTargets = remainingDays.length > 0
              ? [
                googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, eventId),
                pushWeekdayPromise,
              ]
              : [pushWeekdayPromise]
            void Promise.all(pushTargets).then(() => {
              wakeUpGoogleSyncWorker()
            })
          }
          return weekdayResult
        }
      }
    }

    if (existing.recurrence && existing.recurrence.frequency !== 'none' && data.startDate && data.endDate) {
      const origBaseStart = new Date(existing.startDate)
      const newStart = new Date(data.startDate)
      const duration = Math.max(0, new Date(data.endDate).getTime() - newStart.getTime())

      const updatedBaseStart = new Date(origBaseStart)
      if (targetDateStr) {
        const dayDiff = Math.round((newStart.getTime() - new Date(targetDateStr).getTime()) / (24 * 3600 * 1000))
        if (dayDiff !== 0) {
          updatedBaseStart.setDate(updatedBaseStart.getDate() + dayDiff)
        }
      }
      updatedBaseStart.setHours(
        newStart.getHours(),
        newStart.getMinutes(),
        newStart.getSeconds(),
        newStart.getMilliseconds(),
      )
      const updatedBaseEnd = new Date(updatedBaseStart.getTime() + duration)

      data.startDate = updatedBaseStart.toISOString()
      data.endDate = updatedBaseEnd.toISOString()

      if (data.recurrence && data.recurrence.frequency === 'none') {
        data.exceptionDates = []
      }
    }

    let googleColorFields: Record<string, unknown> | undefined
    if (existing.googleSource && existing.syncOrigin !== 'local' && 'color' in data) {
      const nextColor = typeof data.color === 'string' ? data.color.trim() : ''
      const prevColor = typeof existing.color === 'string' ? existing.color.trim() : ''
      const colorChanged = nextColor.toLowerCase() !== prevColor.toLowerCase()
      if (!nextColor) {
        googleColorFields = {
          'googleSource.eventColorId': '',
          'googleSource.eventLabelId': '',
          'googleSource.eventColor': '',
        }
      } else if (colorChanged || !existing.googleSource.eventLabelId) {
        const { findClosestGoogleEventColorId } = await import('@/modules/calendar/services/google-calendar-mapper.js')
        googleColorFields = {
          'googleSource.eventColorId': findClosestGoogleEventColorId(nextColor),
          'googleSource.eventLabelId': '',
          'googleSource.eventColor': nextColor,
        }
      }
    }

    const updated = await calendarRepository.updateEvent(rawOwnerId, eventId, data, {
      ...googleColorFields,
      ...googleTarget?.eventFields,
    })
    if (!updated) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }

    const result = mapEventResponse(updated as unknown as RawEventDoc)

    if ((isOwner || isCategoryEditor) && data.guests && existing.guests) {
      for (const guest of data.guests) {
        const oldGuest = existing.guests.find(
          (og) => og.email.trim().toLowerCase() === guest.email.trim().toLowerCase(),
        )
        if (oldGuest && !oldGuest.canModify && guest.canModify) {
          const targetUser = await UserModel.findOne({
            email: new RegExp(`^${guest.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
            status: { $ne: 'locked' },
          }).lean()

          if (targetUser) {
            void notificationService.createNotification({
              userId: String(targetUser._id),
              type: 'event_update',
              title: `Cập nhật quyền sự kiện: ${result.title}`,
              message: `${user?.fullName || 'Người tạo'} đã cấp quyền chỉnh sửa sự kiện "${result.title}" cho bạn.`,
              eventId: result.id,
              link: '/calendar',
            })
          }
        }
      }
    }

    if (!isOwner) {
      void notificationService.createNotification({
        userId: rawOwnerId,
        type: 'event_update',
        title: `Sự kiện đã được chỉnh sửa: ${result.title}`,
        message: `${user?.fullName || user?.email || 'Khách mời'} đã cập nhật nội dung sự kiện "${result.title}".`,
        eventId: result.id,
        link: '/calendar',
      })
    }

    if (data.guests !== undefined && existing.guests && existing.guests.length > 0) {
      const nextEmails = new Set(data.guests.map((g) => g.email.trim().toLowerCase()))
      const removedEmails = existing.guests
        .map((g) => g.email.trim().toLowerCase())
        .filter((email) => !nextEmails.has(email))
      if (removedEmails.length > 0) {
        const removedUsers = await UserModel.find({
          email: {
            $in: removedEmails.map(
              (email) => new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
            ),
          },
        })
          .select('_id')
          .lean()
        const removedUserIds = removedUsers.map((u) => u._id)
        if (removedUserIds.length > 0) {
          await NotificationModel.deleteMany({
            userId: { $in: removedUserIds },
            type: 'event_invitation',
            eventId: result.id,
          })
        }
      }
    }

    await notifyInvitedGuests({
      guests: data.guests ?? [],
      previousGuests: existing.guests,
      event: result,
      inviterName: user?.fullName || 'Người dùng EduTrack',
      inviterEmail: user?.email,
      creatorEmail,
      sendInviteEmails: data.sendInviteEmails,
    })

    if (googleTarget) {
      await googleCalendarSyncService.enqueueNewGoogleEventPush({ userId, eventId: result.id, ...googleTarget.push })
      wakeUpGoogleSyncWorker()
    } else if (result.entryType === 'event') {
      void googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, result.id).then(() => {
        wakeUpGoogleSyncWorker()
      })
    }

    dashboardRealtimeHub.emitToUsers([rawOwnerId, userId], 'dashboard:event-changed', {
      action: 'updated',
      eventId: result.id,
    })

    return result
  },
  deleteEvent: async (
    userId: string,
    eventId: string,
    mode?: 'this' | 'following' | 'all',
    targetDateStr?: string,
    googleDeleteScope?: 'local_only' | 'both',
  ): Promise<void> => {
    const user = await UserModel.findById(userId).select('email').lean()
    const existing = await calendarRepository.findEventById(userId, eventId, user?.email)
    if (!existing) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }

    const rawOwnerId =
      existing.userId && typeof existing.userId === 'object' && '_id' in existing.userId
        ? String((existing.userId as { _id: unknown })._id)
        : String(existing.userId)
    const isOwner = rawOwnerId === userId
    const categoryRole = await getEventCategoryRole(existing.calendarId, userId, user?.email)
    const isCategoryEditor = categoryRole === 'owner' || categoryRole === 'admin' || categoryRole === 'editor'

    if (!isOwner && !isCategoryEditor) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xóa sự kiện này')
    }

    const activeMappings = (await googleCalendarRepository.findMappingsByEventId(rawOwnerId, eventId))
      .filter((m) => m.status !== 'suppressed_local_delete' && m.status !== 'pending_delete')
    if (activeMappings.length > 0) {
      if (!googleDeleteScope) {
        throw new AppError(
          400,
          'GOOGLE_DELETE_SCOPE_REQUIRED',
          'Vui lòng chọn xóa chỉ trên EduTrack hoặc xóa trên cả Google Lịch.',
        )
      }
      if (googleDeleteScope === 'both' && existing.isGoogleReadOnly) {
        throw new AppError(
          403,
          'EVENT_READ_ONLY',
          'Sự kiện chỉ đọc từ Google Calendar không thể xóa trên Google.',
        )
      }
    }

    if (googleDeleteScope === 'both' && !(await hasGoogleWriteBack(rawOwnerId, activeMappings))) {
      googleDeleteScope = 'local_only'
    }

    if (existing.recurrence && existing.recurrence.frequency !== 'none' && mode && mode !== 'all' && targetDateStr) {
      const targetDate = new Date(targetDateStr)
      const baseStart = new Date(existing.startDate)
      const eventZone = existing.timeZone || 'Asia/Ho_Chi_Minh'
      const targetDateKey = toDateKey(targetDate, eventZone)
      const baseStartKey = toDateKey(baseStart, eventZone)

      if (mode === 'this') {
        await EventModel.updateOne(
          { _id: eventId, userId: rawOwnerId },
          {
            $addToSet: {
              exceptionDates: targetDate,
              ...(googleDeleteScope === 'local_only' ? { googleExceptionDates: targetDate } : {}),
            },
          },
        )
        if (existing.entryType === 'event' && googleDeleteScope === 'both') {
          void googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, eventId).then(() => {
            wakeUpGoogleSyncWorker()
          })
        }
        return
      }

      if (mode === 'following') {
        if (targetDateKey <= baseStartKey) {
          if (activeMappings.length > 0 && googleDeleteScope) {
            await googleCalendarSyncService.enqueueLocalEventDelete(rawOwnerId, eventId, googleDeleteScope)
            wakeUpGoogleSyncWorker()
          }
          const childDocs = await EventModel.find({ userId: rawOwnerId, recurringEventId: eventId })
            .select('_id')
            .lean()
          const deletedEventIds = [eventId, ...childDocs.map((doc) => String(doc._id))]
          await calendarRepository.deleteEvent(rawOwnerId, eventId)
          await EventModel.deleteMany({ userId: rawOwnerId, recurringEventId: eventId })
          await noteEventLinksService.deleteLinksForEvents(deletedEventIds)
          return
        }
        const untilDate = new Date(targetDate.getTime() - 1000)
        const existingExceptions = Array.isArray(existing.exceptionDates)
          ? existing.exceptionDates.map((d) => (d instanceof Date ? d : new Date(d as unknown as string)))
          : []
        const pastExceptions = existingExceptions.filter((ex) => toDateKey(ex, eventZone) < targetDateKey)

        await EventModel.updateOne(
          { _id: eventId, userId: rawOwnerId },
          {
            $set: {
              'recurrence.until': untilDate,
              'recurrence.count': null,
              exceptionDates: pastExceptions,
            },
          },
        )
        const followingDocs = await EventModel.find({
          userId: rawOwnerId,
          recurringEventId: eventId,
          originalStartDate: { $gte: targetDate },
        })
          .select('_id')
          .lean()
        await EventModel.deleteMany({
          userId: rawOwnerId,
          recurringEventId: eventId,
          originalStartDate: { $gte: targetDate },
        })
        if (followingDocs.length > 0) {
          await noteEventLinksService.deleteLinksForEvents(followingDocs.map((doc) => String(doc._id)))
        }
        if (existing.entryType === 'event' && googleDeleteScope === 'both') {
          void googleCalendarSyncService.enqueueLocalEventPush(rawOwnerId, eventId).then(() => {
            wakeUpGoogleSyncWorker()
          })
        }
        return
      }
    }

    if (activeMappings.length > 0 && googleDeleteScope) {
      await googleCalendarSyncService.enqueueLocalEventDelete(rawOwnerId, eventId, googleDeleteScope)
      wakeUpGoogleSyncWorker()
    }
    const childDocs = existing.recurrence && existing.recurrence.frequency !== 'none'
      ? await EventModel.find({ userId: rawOwnerId, recurringEventId: eventId }).select('_id').lean()
      : []
    const deletedEventIds = [eventId, ...childDocs.map((doc) => String(doc._id))]
    await calendarRepository.deleteEvent(rawOwnerId, eventId)
    if (childDocs.length > 0) {
      await EventModel.deleteMany({ userId: rawOwnerId, recurringEventId: eventId })
    }
    await noteEventLinksService.deleteLinksForEvents(deletedEventIds)
    dashboardRealtimeHub.emitToUsers([rawOwnerId, userId], 'dashboard:event-changed', {
      action: 'deleted',
      eventId,
    })
  },

  toggleTaskComplete: async (
    userId: string,
    eventId: string,
    isCompleted: boolean,
    mode?: 'this' | 'following' | 'all',
    targetDateStr?: string,
  ): Promise<CalendarEventResponse> => {
    const user = await UserModel.findById(userId).select('email').lean()
    const existing = await calendarRepository.findEventById(userId, eventId, user?.email)
    if (!existing) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy nhiệm vụ yêu cầu')
    }

    const rawOwnerId =
      existing.userId && typeof existing.userId === 'object' && '_id' in existing.userId
        ? String((existing.userId as { _id: unknown })._id)
        : String(existing.userId)
    const isOwner = rawOwnerId === userId
    const categoryRole = await getEventCategoryRole(existing.calendarId, userId, user?.email)
    const isCategoryEditor = categoryRole === 'owner' || categoryRole === 'admin' || categoryRole === 'editor'
    const currentGuest = existing.guests?.find(
      (g) => Boolean(user?.email && g.email.toLowerCase() === user.email.toLowerCase()),
    )

    if (!isOwner && !isCategoryEditor && !currentGuest?.canModify) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền cập nhật nhiệm vụ này')
    }

    if (existing.recurrence && existing.recurrence.frequency !== 'none' && mode && mode !== 'all' && targetDateStr) {
      const targetDate = new Date(targetDateStr)
      const baseStart = new Date(existing.startDate)
      const origDuration = Math.max(0, new Date(existing.endDate).getTime() - baseStart.getTime())
      const eventZone = existing.timeZone || 'Asia/Ho_Chi_Minh'
      const targetDateKey = toDateKey(targetDate, eventZone)
      const baseStartKey = toDateKey(baseStart, eventZone)
      const completedAt = isCompleted ? new Date() : null

      if (mode === 'this') {
        await EventModel.updateOne(
          { _id: eventId, userId: rawOwnerId },
          { $addToSet: { exceptionDates: targetDate } },
        )

        const createdStandalone = await EventModel.create({
          userId: new Types.ObjectId(rawOwnerId),
          calendarId: resolveCategoryObjectId(existing.calendarId),
          entryType: existing.entryType,
          title: existing.title,
          description: existing.description ?? '',
          priority: existing.priority,
          startDate: targetDate,
          endDate: new Date(targetDate.getTime() + origDuration),
          isAllDay: existing.isAllDay,
          location: existing.location ?? '',
          onlineMeetingUrl: existing.onlineMeetingUrl ?? '',
          submissionUrl: existing.submissionUrl ?? '',
          color: existing.color,
          availability: existing.availability,
          visibility: existing.visibility,
          timeZone: existing.timeZone,
          guests: existing.guests || [],
          checklist: existing.checklist || [],
          reminders: existing.reminders || [],
          isCompleted,
          completedAt,
          recurrence: { frequency: 'none' as const, interval: 1, daysOfWeek: [], until: null, count: null },
          exceptionDates: [],
          recurringEventId: new Types.ObjectId(eventId),
          originalStartDate: targetDate,
          remindersSent: [],
        })
        const standaloneResp = mapEventResponse(createdStandalone as unknown as RawEventDoc)
        dashboardRealtimeHub.emitToUsers([rawOwnerId, userId], 'dashboard:event-changed', {
          action: 'completed',
          eventId: standaloneResp.id,
        })
        return standaloneResp
      }

      if (mode === 'following' && targetDateKey > baseStartKey) {
        const untilDate = new Date(targetDate.getTime() - 1000)
        const existingExceptions = Array.isArray(existing.exceptionDates)
          ? existing.exceptionDates.map((d) => (d instanceof Date ? d : new Date(d as unknown as string)))
          : []
        const pastExceptions = existingExceptions.filter((ex) => toDateKey(ex, eventZone) < targetDateKey)
        const futureExceptions = existingExceptions.filter((ex) => toDateKey(ex, eventZone) > targetDateKey)

        await EventModel.updateOne(
          { _id: eventId, userId: rawOwnerId },
          {
            $set: {
              'recurrence.until': untilDate,
              'recurrence.count': null,
              exceptionDates: pastExceptions,
            },
          },
        )

        const createdFollowing = await EventModel.create({
          userId: new Types.ObjectId(rawOwnerId),
          calendarId: resolveCategoryObjectId(existing.calendarId),
          entryType: existing.entryType,
          title: existing.title,
          description: existing.description ?? '',
          priority: existing.priority,
          startDate: targetDate,
          endDate: new Date(targetDate.getTime() + origDuration),
          isAllDay: existing.isAllDay,
          location: existing.location ?? '',
          onlineMeetingUrl: existing.onlineMeetingUrl ?? '',
          submissionUrl: existing.submissionUrl ?? '',
          color: existing.color,
          availability: existing.availability,
          visibility: existing.visibility,
          timeZone: existing.timeZone,
          guests: existing.guests || [],
          checklist: existing.checklist || [],
          reminders: existing.reminders || [],
          isCompleted,
          completedAt,
          recurrence: {
            frequency: (existing.recurrence.frequency || 'daily') as RecurrenceFrequency,
            interval: existing.recurrence.interval || 1,
            daysOfWeek: existing.recurrence.daysOfWeek || [],
            until: existing.recurrence.until ? new Date(existing.recurrence.until) : null,
            count: null,
          },
          exceptionDates: futureExceptions,
          remindersSent: [],
        })

        await EventModel.updateMany(
          {
            userId: new Types.ObjectId(rawOwnerId),
            recurringEventId: new Types.ObjectId(eventId),
            originalStartDate: { $gte: targetDate },
          },
          { $set: { recurringEventId: createdFollowing._id } },
        )

        const followingResp = mapEventResponse(createdFollowing as unknown as RawEventDoc)
        dashboardRealtimeHub.emitToUsers([rawOwnerId, userId], 'dashboard:event-changed', {
          action: 'completed',
          eventId: followingResp.id,
        })
        return followingResp
      }
    }

    const updated = await calendarRepository.toggleTaskComplete(rawOwnerId, eventId, isCompleted)
    if (!updated) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy nhiệm vụ yêu cầu')
    }

    const resp = mapEventResponse(updated as unknown as RawEventDoc)
    dashboardRealtimeHub.emitToUsers([rawOwnerId, userId], 'dashboard:event-changed', {
      action: 'completed',
      eventId: resp.id,
    })
    return resp
  },
}
