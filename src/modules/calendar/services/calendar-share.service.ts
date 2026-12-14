import { randomBytes } from 'node:crypto'
import { Types } from 'mongoose'
import { AppError } from '../../../shared/errors/app-error.js'
import { EventModel } from '../models/event.model.js'
import { calendarRepository } from '../repositories/calendar.repository.js'
import { dashboardRealtimeHub } from '@/modules/dashboard/realtime/dashboard.realtime.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import type {
  CalendarEventResponse,
  RecurrenceFrequency,
  SharedEventPreviewResponse,
} from '../types/calendar.types.js'
import {
  mapEventResponse,
  resolveActiveGuestAccount,
  type RawEventDoc,
} from './calendar.helpers.js'

export const calendarShareService = {
  resolveGuestCandidate: async (
    userId: string,
    rawIdentifier: string,
  ): Promise<{ email: string; fullName: string }> => {
    const cleanIdentifier = rawIdentifier.trim().toLowerCase()
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const usernameRegex = /^[a-zA-Z0-9._-]{3,40}$/

    if (!cleanIdentifier) {
      throw new AppError(400, 'GUEST_IDENTIFIER_REQUIRED', 'Vui lòng nhập email hoặc username khách mời')
    }
    if (!emailRegex.test(cleanIdentifier) && !usernameRegex.test(cleanIdentifier)) {
      throw new AppError(
        400,
        'GUEST_IDENTIFIER_INVALID',
        'Email hoặc username không đúng định dạng (username từ 3 đến 40 ký tự)',
      )
    }

    const currentUser = await UserModel.findById(userId).select('email').lean()
    const selfEmail = currentUser?.email?.trim().toLowerCase()
    const resolved = await resolveActiveGuestAccount(cleanIdentifier)

    if (selfEmail && resolved.email === selfEmail) {
      throw new AppError(400, 'CANNOT_INVITE_SELF', 'Bạn không thể tự mời chính mình')
    }

    return resolved
  },
  respondEventInvitation: async (
    userId: string,
    eventId: string,
    status: 'accepted' | 'declined',
  ): Promise<CalendarEventResponse> => {
    const user = await UserModel.findById(userId).select('email fullName').lean()
    if (!user?.email) {
      throw new AppError(400, 'USER_EMAIL_MISSING', 'Không tìm thấy email của tài khoản.')
    }

    const updated = await calendarRepository.respondEventInvitation(eventId, user.email, status)
    if (!updated) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy lời mời sự kiện.')
    }

    const guestUserObjId = Types.ObjectId.isValid(userId) ? new Types.ObjectId(userId) : userId
    const eventObjId = Types.ObjectId.isValid(eventId) ? new Types.ObjectId(eventId) : eventId
    await NotificationModel.updateMany(
      {
        $and: [
          { $or: [{ userId: guestUserObjId }, { userId }] },
          { $or: [{ eventId: eventObjId }, { eventId }] },
          { type: 'event_invitation' },
        ],
      },
      {
        $set: {
          isRead: true,
          'metadata.status': status,
        },
      },
    )

    const result = mapEventResponse(updated as unknown as RawEventDoc)

    const guestName = user.fullName || user.email
    const statusLabel = status === 'accepted' ? 'chấp nhận' : 'từ chối'
    const ownerId =
      updated.userId && typeof updated.userId === 'object' && '_id' in updated.userId
        ? String((updated.userId as { _id: unknown })._id)
        : String(updated.userId)

    void notificationService.createNotification({
      userId: ownerId,
      type: 'event_response',
      title: `Phản hồi lời mời: ${result.title}`,
      message: `${guestName} đã ${statusLabel} lời mời tham gia sự kiện "${result.title}".`,
      eventId: result.id,
      link: '/calendar',
    })

    dashboardRealtimeHub.emitToUsers([ownerId, userId], 'dashboard:event-changed', {
      action: 'updated',
      eventId: result.id,
    })

    return result
  },

  leaveEvent: async (userId: string, eventId: string): Promise<void> => {
    const user = await UserModel.findById(userId).select('email fullName').lean()
    if (!user?.email) {
      throw new AppError(400, 'USER_EMAIL_MISSING', 'Không tìm thấy email của tài khoản.')
    }

    const updated = await calendarRepository.leaveEvent(eventId, user.email)
    if (!updated) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện.')
    }

    const guestUserObjId = Types.ObjectId.isValid(userId) ? new Types.ObjectId(userId) : userId
    const eventObjId = Types.ObjectId.isValid(eventId) ? new Types.ObjectId(eventId) : eventId
    await NotificationModel.updateMany(
      {
        $and: [
          { $or: [{ userId: guestUserObjId }, { userId }] },
          { $or: [{ eventId: eventObjId }, { eventId }] },
          { type: 'event_invitation' },
        ],
      },
      {
        $set: {
          isRead: true,
          'metadata.status': 'declined',
        },
      },
    )

    const guestName = user.fullName || user.email
    const ownerId =
      updated.userId && typeof updated.userId === 'object' && '_id' in updated.userId
        ? String((updated.userId as { _id: unknown })._id)
        : String(updated.userId)

    void notificationService.createNotification({
      userId: ownerId,
      type: 'event_update',
      title: `Rời khỏi sự kiện: ${updated.title}`,
      message: `${guestName} đã rời khỏi sự kiện "${updated.title}".`,
      eventId: String(updated._id),
      link: '/calendar',
    })
  },
  enableEventShare: async (
    userId: string,
    eventId: string,
    regenerate = false,
  ): Promise<{ shareToken: string; isShareEnabled: boolean }> => {
    if (!Types.ObjectId.isValid(eventId)) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }
    const event = await EventModel.findById(eventId)
    if (!event) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }
    if (String(event.userId) !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Chỉ người tạo sự kiện mới có quyền chia sẻ liên kết')
    }
    if (event.entryType !== 'event') {
      throw new AppError(400, 'INVALID_ENTRY_TYPE', 'Chỉ hỗ trợ chia sẻ liên kết cho sự kiện')
    }

    const token = !event.shareToken || regenerate ? randomBytes(18).toString('base64url') : event.shareToken
    event.shareToken = token
    event.isShareEnabled = true
    await event.save()

    return { shareToken: token, isShareEnabled: true }
  },

  revokeEventShare: async (userId: string, eventId: string): Promise<void> => {
    if (!Types.ObjectId.isValid(eventId)) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }
    const event = await EventModel.findById(eventId)
    if (!event) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }
    if (String(event.userId) !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Chỉ người tạo sự kiện mới có quyền thu hồi liên kết')
    }

    event.isShareEnabled = false
    event.shareToken = null
    await event.save()
  },

  getSharedEventByToken: async (
    userId: string,
    shareToken: string,
  ): Promise<SharedEventPreviewResponse> => {
    const cleanToken = shareToken.trim()
    if (!cleanToken) {
      throw new AppError(404, 'SHARED_EVENT_NOT_FOUND', 'Sự kiện không còn tồn tại hoặc liên kết đã hết hiệu lực')
    }

    const event = await EventModel.findOne({
      shareToken: cleanToken,
      isShareEnabled: true,
      entryType: 'event',
    })
      .populate('userId', 'fullName')
      .populate('calendarId', 'color')
      .lean()

    if (!event) {
      throw new AppError(404, 'SHARED_EVENT_NOT_FOUND', 'Sự kiện không còn tồn tại hoặc liên kết đã hết hiệu lực')
    }

    const viewer = await UserModel.findById(userId).select('email').lean()
    const viewerEmail = viewer?.email?.trim().toLowerCase() ?? ''

    const ownerPop =
      event.userId && typeof event.userId === 'object' && '_id' in event.userId
        ? (event.userId as { _id: unknown; fullName?: string })
        : null
    const ownerId = ownerPop ? String(ownerPop._id) : String(event.userId)
    const creatorName = ownerPop?.fullName || 'Người dùng EduTrack'

    const calColor =
      event.calendarId && typeof event.calendarId === 'object' && 'color' in event.calendarId
        ? String((event.calendarId as { color?: string }).color || '#2563EB')
        : '#2563EB'

    let viewerStatus: SharedEventPreviewResponse['viewerStatus'] = 'none'
    let myRequestId: string | undefined

    if (ownerId === userId) {
      viewerStatus = 'owner'
    } else {
      const matchedGuest = (event.guests || []).find(
        (g) => Boolean(viewerEmail && g.email.trim().toLowerCase() === viewerEmail),
      )
      if (matchedGuest?.status === 'accepted') {
        viewerStatus = 'accepted'
      } else if (matchedGuest?.status === 'pending') {
        viewerStatus = 'pending_invite'
      } else {
        const requests = Array.isArray(event.joinRequests) ? event.joinRequests : []
        const pendingReq = requests.find(
          (r) => String(r.userId) === userId && r.status === 'pending',
        )
        if (pendingReq) {
          viewerStatus = 'pending_request'
          myRequestId = String(pendingReq._id)
        } else if (requests.some((r) => String(r.userId) === userId && r.status === 'rejected')) {
          viewerStatus = 'rejected'
        }
      }
    }

    return {
      id: String(event._id),
      title: event.title,
      description: event.description ?? '',
      startDate: event.startDate.toISOString(),
      endDate: event.endDate.toISOString(),
      isAllDay: Boolean(event.isAllDay),
      location: event.location ?? '',
      onlineMeetingUrl: event.onlineMeetingUrl ?? '',
      color: event.color || calColor,
      timeZone: event.timeZone ?? '',
      creator: { id: ownerId, fullName: creatorName },
      recurrence: event.recurrence
        ? {
          frequency: event.recurrence.frequency as RecurrenceFrequency,
          interval: event.recurrence.interval ?? 1,
          daysOfWeek: event.recurrence.daysOfWeek ?? [],
          until: event.recurrence.until ? new Date(event.recurrence.until).toISOString() : null,
          count: event.recurrence.count ?? null,
        }
        : undefined,
      viewerStatus,
      myRequestId,
    }
  },

  requestJoinSharedEvent: async (
    userId: string,
    shareToken: string,
    rawMessage = '',
  ): Promise<{ requestId: string }> => {
    const cleanToken = shareToken.trim()
    const event = await EventModel.findOne({
      shareToken: cleanToken,
      isShareEnabled: true,
      entryType: 'event',
    })
    if (!event) {
      throw new AppError(404, 'SHARED_EVENT_NOT_FOUND', 'Sự kiện không còn tồn tại hoặc liên kết đã hết hiệu lực')
    }
    if (String(event.userId) === userId) {
      throw new AppError(400, 'CANNOT_JOIN_OWN_EVENT', 'Bạn là người tạo sự kiện này')
    }

    const viewer = await UserModel.findById(userId).select('email fullName').lean()
    const viewerEmail = viewer?.email?.trim().toLowerCase()
    if (!viewerEmail) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng')
    }

    const existingGuest = (event.guests || []).find(
      (g) => g.email.trim().toLowerCase() === viewerEmail,
    )
    if (existingGuest?.status === 'accepted') {
      throw new AppError(409, 'ALREADY_PARTICIPANT', 'Bạn đã tham gia sự kiện này')
    }
    if (existingGuest?.status === 'pending') {
      throw new AppError(409, 'INVITATION_PENDING', 'Bạn đã có lời mời tham gia sự kiện này')
    }

    const existingPendingReq = (event.joinRequests || []).find(
      (r) => String(r.userId) === userId && r.status === 'pending',
    )
    if (existingPendingReq) {
      throw new AppError(409, 'JOIN_REQUEST_EXISTS', 'Yêu cầu của bạn đang chờ duyệt')
    }

    const cleanMessage = rawMessage.trim().slice(0, 300)
    const requesterName = viewer?.fullName || viewerEmail
    event.joinRequests.push({
      userId: new Types.ObjectId(userId),
      email: viewerEmail,
      fullName: requesterName,
      message: cleanMessage,
      status: 'pending',
      createdAt: new Date(),
      respondedAt: null,
    })
    await event.save()

    const createdReq = event.joinRequests[event.joinRequests.length - 1]
    const requestId = createdReq ? String(createdReq._id) : ''

    try {
      await notificationService.createNotification({
        userId: String(event.userId),
        type: 'event_join_request',
        title: `Yêu cầu tham gia sự kiện: ${event.title}`,
        message: `${requesterName} xin tham gia sự kiện "${event.title}"${cleanMessage ? `: "${cleanMessage}"` : '.'}`,
        eventId: String(event._id),
        link: '/calendar',
        metadata: {
          requestId,
          requesterEmail: viewerEmail,
          requesterName,
          status: 'pending',
        },
      })
    } catch (err) {
      console.warn('[CalendarService] Không thể gửi thông báo yêu cầu tham gia:', err)
    }

    return { requestId }
  },

  cancelJoinRequest: async (userId: string, shareToken: string): Promise<void> => {
    const cleanToken = shareToken.trim()
    const event = await EventModel.findOne({
      shareToken: cleanToken,
      isShareEnabled: true,
      entryType: 'event',
    })
    if (!event) {
      throw new AppError(404, 'SHARED_EVENT_NOT_FOUND', 'Sự kiện không còn tồn tại hoặc liên kết đã hết hiệu lực')
    }

    await EventModel.updateOne(
      { _id: event._id },
      { $pull: { joinRequests: { userId: new Types.ObjectId(userId), status: 'pending' } } },
    )
  },

  respondJoinRequest: async (
    userId: string,
    eventId: string,
    requestId: string,
    decision: 'approved' | 'rejected',
  ): Promise<CalendarEventResponse> => {
    if (!Types.ObjectId.isValid(eventId) || !Types.ObjectId.isValid(requestId)) {
      throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu tham gia')
    }

    const event = await EventModel.findById(eventId)
    if (!event) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện yêu cầu')
    }
    if (String(event.userId) !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Chỉ người tạo sự kiện mới có quyền duyệt yêu cầu')
    }

    const targetReq = event.joinRequests.find((r) => String(r._id) === requestId)
    if (!targetReq) {
      throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu tham gia')
    }
    if (targetReq.status !== 'pending') {
      throw new AppError(400, 'JOIN_REQUEST_ALREADY_HANDLED', 'Yêu cầu này đã được xử lý trước đó')
    }

    targetReq.status = decision
    targetReq.respondedAt = new Date()

    if (decision === 'approved') {
      const cleanEmail = targetReq.email.trim().toLowerCase()
      const existingGuest = event.guests.find((g) => g.email.trim().toLowerCase() === cleanEmail)
      if (existingGuest) {
        existingGuest.status = 'accepted'
      } else {
        event.guests.push({
          email: cleanEmail,
          role: 'viewer',
          canModify: false,
          canInviteOthers: true,
          canSeeGuestList: true,
          status: 'accepted',
        })
      }
      event.markModified('guests')
    }

    event.markModified('joinRequests')
    await event.save()

    try {
      await NotificationModel.updateMany(
        { eventId: event._id, type: 'event_join_request', 'metadata.requestId': requestId },
        { $set: { isRead: true, 'metadata.status': decision } },
      )
      await notificationService.createNotification({
        userId: String(targetReq.userId),
        type: 'event_join_response',
        title: decision === 'approved'
          ? `Đã được duyệt tham gia: ${event.title}`
          : `Yêu cầu tham gia bị từ chối: ${event.title}`,
        message: decision === 'approved'
          ? `Người tạo đã đồng ý yêu cầu tham gia sự kiện "${event.title}" của bạn.`
          : `Người tạo đã từ chối yêu cầu tham gia sự kiện "${event.title}" của bạn.`,
        eventId: String(event._id),
        link: '/calendar',
        metadata: {
          requestId,
          status: decision,
        },
      })
    } catch (err) {
      console.warn('[CalendarService] Không thể gửi thông báo kết quả duyệt:', err)
    }

    const populated = await calendarRepository.findEventById(userId, eventId)
    return mapEventResponse((populated ?? event) as unknown as RawEventDoc)
  },
}
