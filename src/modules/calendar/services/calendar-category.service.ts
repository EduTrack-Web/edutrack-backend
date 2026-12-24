import { randomBytes } from 'node:crypto'
import { AppError } from '../../../shared/errors/app-error.js'
import { CalendarCategoryModel } from '../models/calendar-category.model.js'
import { EventModel } from '../models/event.model.js'
import { calendarRepository, TASK_DEFAULT_CATEGORY_NAME } from '../repositories/calendar.repository.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { noteEventLinksRepository } from '@/modules/notes/repositories/note-event-links.repository.js'
import type { CalendarCategoryResponse, RecurrenceConfig } from '../types/calendar.types.js'
import { validateCreateCategory, validateUpdateCategory } from '../validations/calendar.validation.js'
import {
  buildCategoryIcsPayload,
  getCategoryRole,
  mapCategoryResponse,
  mapEventResponse,
  notifyNewCategoryMembers,
  resolveCategorySharedMembers,
  type RawCategoryDoc,
  type RawEventDoc,
} from './calendar.helpers.js'

export const calendarCategoryService = {
  getCategories: async (userId: string): Promise<CalendarCategoryResponse[]> => {
    await CalendarCategoryModel.deleteMany({
      userId,
      isDefault: true,
      name: { $in: ['🎓 Học chính khoá', 'Học chính khoá', '📝 Bài tập & Hạn chót', '💡 Tự học - Try hard', '🌟 Cá nhân & Hoạt động', 'Học tập'] },
    })

    const user = await UserModel.findById(userId).select('email').lean()
    const categories = await calendarRepository.findCategoriesByUserId(userId, user?.email)
    return categories.map((cat) => mapCategoryResponse(cat as unknown as RawCategoryDoc, userId, user?.email))
  },

  createCategory: async (userId: string, payload: unknown): Promise<CalendarCategoryResponse> => {
    const data = validateCreateCategory(payload)

    const existing = await calendarRepository.findCategoryByName(userId, data.name)
    if (existing) {
      throw new AppError(409, 'CATEGORY_EXISTS', 'Lịch này đã tồn tại trong danh sách của bạn', {
        name: 'Tên lịch đã tồn tại',
      })
    }

    const creator = await UserModel.findById(userId).select('email fullName').lean()
    const creatorEmail = creator?.email?.trim().toLowerCase()
    const creatorName = creator?.fullName || 'Người dùng EduTrack'

    if (data.sharedWith && data.sharedWith.length > 0) {
      const resolvedMembers = await resolveCategorySharedMembers(data.sharedWith, creatorEmail)
      data.sharedWith = resolvedMembers
      if (data.settings) {
        data.settings.sharedWith = resolvedMembers
      }
    }

    const created = await calendarRepository.createCategory(userId, data)
    if (data.settings?.privacy === 'public') {
      const publicToken = randomBytes(16).toString('base64url')
      await CalendarCategoryModel.updateOne({ _id: created._id }, { $set: { publicToken } })
        ; (created as unknown as { publicToken?: string }).publicToken = publicToken
    }
    if (data.sharedWith && data.sharedWith.length > 0) {
      void notifyNewCategoryMembers(data.sharedWith, new Set(), created.name, creatorName, created.description)
    }

    return mapCategoryResponse(created as unknown as RawCategoryDoc, userId, creatorEmail)
  },

  updateCategory: async (userId: string, categoryId: string, payload: unknown): Promise<CalendarCategoryResponse> => {
    const data = validateUpdateCategory(payload)
    const currentUser = await UserModel.findById(userId).select('email fullName').lean()
    const userEmail = currentUser?.email?.trim().toLowerCase()

    const existing = await calendarRepository.findCategoryDocById(categoryId)
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    const role = getCategoryRole(existing as unknown as RawCategoryDoc, userId, userEmail)
    if (!role) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
    if (role !== 'owner' && role !== 'admin') {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền chỉnh sửa cấu hình lịch này')
    }

    if (existing.name === TASK_DEFAULT_CATEGORY_NAME) {
      const hasDisallowedUpdate =
        (data.name !== undefined && data.name !== existing.name) ||
        (data.description !== undefined && data.description !== (existing.description ?? '')) ||
        data.settings !== undefined ||
        data.sharedWith !== undefined
      if (hasDisallowedUpdate) {
        throw new AppError(
          400,
          'TASK_CATEGORY_LOCKED',
          'Lịch Nhiệm vụ & Deadline chỉ hỗ trợ bật/tắt hiển thị và đổi màu thẻ.',
        )
      }
    }

    const ownerId = String(existing.userId)
    if (data.name && data.name.toLowerCase() !== existing.name.toLowerCase()) {
      const duplicate = await calendarRepository.findCategoryByName(ownerId, data.name)
      if (duplicate && String(duplicate._id) !== categoryId) {
        throw new AppError(409, 'CATEGORY_EXISTS', 'Tên lịch đã tồn tại', {
          name: 'Tên lịch đã tồn tại',
        })
      }
    }

    const owner = ownerId === userId
      ? currentUser
      : await UserModel.findById(ownerId).select('email fullName').lean()
    const ownerEmail = owner?.email?.trim().toLowerCase()
    const prevMembers = existing.sharedWith ?? existing.settings?.sharedWith ?? []
    const prevEmails = new Set(prevMembers.map((m) => (m.email || '').trim().toLowerCase()).filter(Boolean))

    if (data.sharedWith !== undefined) {
      const resolvedMembers = await resolveCategorySharedMembers(data.sharedWith, ownerEmail)
      data.sharedWith = resolvedMembers
      if (data.settings) {
        data.settings.sharedWith = resolvedMembers
      }
    }

    const updated = await calendarRepository.updateCategoryById(categoryId, data)
    if (!updated) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    const existingToken = (existing as unknown as { publicToken?: string | null }).publicToken
    if (data.settings?.privacy === 'public' && !existingToken) {
      const publicToken = randomBytes(16).toString('base64url')
      await CalendarCategoryModel.updateOne({ _id: categoryId }, { $set: { publicToken } })
        ; (updated as unknown as { publicToken?: string }).publicToken = publicToken
    }

    if (data.sharedWith && data.sharedWith.length > 0) {
      const sharerName = currentUser?.fullName || 'Người dùng EduTrack'
      void notifyNewCategoryMembers(data.sharedWith, prevEmails, updated.name, sharerName, updated.description)
    }

    return mapCategoryResponse(updated as unknown as RawCategoryDoc, userId, userEmail)
  },

  toggleCategoryVisibility: async (
    userId: string,
    categoryId: string,
    isVisible: boolean,
  ): Promise<CalendarCategoryResponse> => {
    const existing = await calendarRepository.findCategoryById(userId, categoryId)
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    const updated = await calendarRepository.setCategoryVisibility(userId, categoryId, isVisible)
    if (!updated) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    return mapCategoryResponse(updated as unknown as RawCategoryDoc)
  },

  setOnlyCategoryVisible: async (
    userId: string,
    categoryId: string,
  ): Promise<CalendarCategoryResponse[]> => {
    const existing = await calendarRepository.findCategoryById(userId, categoryId)
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    await calendarRepository.setOnlyCategoryVisible(userId, categoryId)
    const all = await calendarRepository.findCategoriesByUserId(userId)
    return all.map((cat) => mapCategoryResponse(cat as unknown as RawCategoryDoc))
  },

  setAllCategoriesVisibility: async (
    userId: string,
    isVisible: boolean,
  ): Promise<CalendarCategoryResponse[]> => {
    const all = await calendarRepository.setAllCategoriesVisibility(userId, isVisible)
    return all.map((cat) => mapCategoryResponse(cat as unknown as RawCategoryDoc))
  },

  deleteCategory: async (userId: string, categoryId: string): Promise<void> => {
    const user = await UserModel.findById(userId).select('email fullName').lean()
    const existing = await calendarRepository.findCategoryDocById(categoryId)
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    const role = getCategoryRole(existing as unknown as RawCategoryDoc, userId, user?.email)
    if (!role) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
    if (role !== 'owner') {
      throw new AppError(403, 'FORBIDDEN', 'Chỉ chủ sở hữu mới có quyền xóa vĩnh viễn lịch này')
    }
    if (existing.name === TASK_DEFAULT_CATEGORY_NAME) {
      throw new AppError(400, 'CANNOT_DELETE_TASK_CATEGORY', 'Không thể xóa lịch mặc định dành cho Nhiệm vụ & Deadline')
    }

    const removedEventIds = (await EventModel.distinct('_id', { calendarId: categoryId })).map(String)
    await calendarRepository.deleteCategory(userId, categoryId)
    await noteEventLinksRepository.deleteByEvents(removedEventIds)

    const members = existing.sharedWith ?? existing.settings?.sharedWith ?? []
    const ownerName = user?.fullName || 'Chủ sở hữu lịch'
    for (const member of members) {
      const cleanEmail = (member.email || '').trim().toLowerCase()
      if (!cleanEmail) continue
      const escaped = cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const targetUser = await UserModel.findOne({
        email: new RegExp(`^${escaped}$`, 'i'),
        status: { $ne: 'locked' },
      }).lean()
      if (targetUser) {
        void notificationService.createNotification({
          userId: String(targetUser._id),
          type: 'calendar_shared',
          title: `Lịch đã bị xóa: ${existing.name}`,
          message: `${ownerName} đã xóa vĩnh viễn lịch "${existing.name}" và các sự kiện thuộc lịch này.`,
          link: '/calendar',
          metadata: {
            categoryId,
            categoryName: existing.name,
            deletedByEmail: user?.email,
          },
        })
      }
    }
  },

  leaveCategory: async (userId: string, categoryId: string): Promise<void> => {
    const user = await UserModel.findById(userId).select('email fullName').lean()
    const userEmail = user?.email?.trim().toLowerCase()
    if (!userEmail) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy thông tin tài khoản')
    }

    const existing = await calendarRepository.findCategoryDocById(categoryId)
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }

    const role = getCategoryRole(existing as unknown as RawCategoryDoc, userId, userEmail)
    if (!role) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Bạn không nằm trong danh sách chia sẻ của lịch này')
    }
    if (role === 'owner') {
      throw new AppError(400, 'CANNOT_LEAVE_OWN_CATEGORY', 'Chủ sở hữu không thể rời khỏi lịch của chính mình')
    }

    await calendarRepository.leaveCategory(categoryId, userEmail)

    const leaverName = user?.fullName || userEmail
    void notificationService.createNotification({
      userId: String(existing.userId),
      type: 'calendar_shared',
      title: `Thành viên đã rời lịch: ${existing.name}`,
      message: `${leaverName} (${userEmail}) đã rời khỏi lịch "${existing.name}".`,
      link: '/calendar',
      metadata: {
        categoryId,
        categoryName: existing.name,
        leftByEmail: userEmail,
      },
    })
  },
  regeneratePublicToken: async (
    userId: string,
    categoryId: string,
  ): Promise<{ publicToken: string }> => {
    const user = await UserModel.findById(userId).select('email').lean()
    const existing = await calendarRepository.findCategoryDocById(categoryId)
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
    const role = getCategoryRole(existing as unknown as RawCategoryDoc, userId, user?.email)
    if (!role) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
    if (role !== 'owner' && role !== 'admin') {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền đổi liên kết công khai của lịch này')
    }

    const publicToken = randomBytes(16).toString('base64url')
    await CalendarCategoryModel.updateOne(
      { _id: categoryId },
      { $set: { publicToken, 'settings.privacy': 'public' } },
    )
    return { publicToken }
  },

  getPublicCalendarByToken: async (publicToken: string) => {
    const cleanToken = publicToken.trim()
    if (!cleanToken) {
      throw new AppError(404, 'PUBLIC_CALENDAR_NOT_FOUND', 'Lịch công khai không tồn tại hoặc đã chuyển sang chế độ riêng tư')
    }
    const category = await calendarRepository.findPublicCategoryByToken(cleanToken)
    if (!category) {
      throw new AppError(404, 'PUBLIC_CALENDAR_NOT_FOUND', 'Lịch công khai không tồn tại hoặc đã chuyển sang chế độ riêng tư')
    }

    const ownerPop =
      category.userId && typeof category.userId === 'object' && 'fullName' in category.userId
        ? (category.userId as { fullName?: string })
        : null
    const ownerName = ownerPop?.fullName || 'Người dùng EduTrack'

    const rawEvents = await calendarRepository.findEventsByCategoryId(String(category._id))
    const publicEvents: Array<{
      id: string
      title: string
      description: string
      startDate: string
      endDate: string
      isAllDay: boolean
      location: string
      onlineMeetingUrl: string
      color: string
      timeZone?: string
      recurrence?: RecurrenceConfig
      exceptionDates: string[]
      isMaskedBusy: boolean
    }> = []

    for (const raw of rawEvents) {
      const mapped = mapEventResponse(raw as unknown as RawEventDoc)
      if (mapped.entryType !== 'event') continue
      if (mapped.visibility === 'private') continue
      publicEvents.push({
        id: mapped.id,
        title: mapped.title,
        description: mapped.description,
        startDate: mapped.startDate,
        endDate: mapped.endDate,
        isAllDay: mapped.isAllDay,
        location: mapped.location,
        onlineMeetingUrl: mapped.onlineMeetingUrl,
        color: mapped.color || category.color || '#2563EB',
        timeZone: mapped.timeZone,
        recurrence: mapped.recurrence,
        exceptionDates: mapped.exceptionDates ?? [],
        isMaskedBusy: false,
      })
    }

    return {
      category: {
        id: String(category._id),
        name: category.name,
        color: category.color,
        description: category.description ?? '',
        timeZone: category.settings?.timeZone ?? 'Asia/Ho_Chi_Minh',
        ownerName,
      },
      events: publicEvents,
    }
  },

  exportPublicCalendarIcs: async (publicToken: string): Promise<{ icsContent: string; filename: string }> => {
    const { category, events } = await calendarCategoryService.getPublicCalendarByToken(publicToken)
    return buildCategoryIcsPayload(category, events)
  },

  subscribePublicCalendar: async (userId: string, publicToken: string): Promise<void> => {
    const existing = await calendarRepository.findPublicCategoryByToken(publicToken.trim())
    if (!existing) {
      throw new AppError(404, 'PUBLIC_CALENDAR_NOT_FOUND', 'Lịch công khai không tồn tại hoặc đã chuyển sang chế độ riêng tư')
    }
    const ownerId =
      existing.userId && typeof existing.userId === 'object' && '_id' in existing.userId
        ? String((existing.userId as { _id: unknown })._id)
        : String(existing.userId)
    if (ownerId === userId) {
      throw new AppError(400, 'CANNOT_SUBSCRIBE_OWN_CALENDAR', 'Bạn là chủ sở hữu lịch này')
    }
    await calendarRepository.subscribePublicCategory(publicToken.trim(), userId)
  },

  unsubscribePublicCalendar: async (userId: string, categoryId: string): Promise<void> => {
    const updated = await calendarRepository.unsubscribeCategory(categoryId, userId)
    if (!updated) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy lịch yêu cầu')
    }
  },
}
