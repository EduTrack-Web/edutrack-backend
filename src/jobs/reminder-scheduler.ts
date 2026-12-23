import { EventModel } from '@/modules/calendar/models/event.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'
import { sendEventReminderEmail } from '@/modules/auth/services/email.service.js'
import type { CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'
import { expandEventOccurrencesInRange } from '@/modules/dashboard/services/dashboard-recurrence.js'

/** Mốc nhắc xa nhất mà validation cho phép (40.320 phút = 28 ngày). */
const MAX_REMINDER_LEAD_MS = 40_320 * 60 * 1000

const formatDuration = (minutes: number): string => {
  if (minutes >= 1440) return `${Math.round(minutes / 1440)} ngày`
  if (minutes >= 60) return `${Math.round(minutes / 60)} giờ`
  return `${minutes} phút`
}

export const checkAndSendReminders = async (): Promise<void> => {
  try {
    const now = new Date()
    const horizon = new Date(now.getTime() + MAX_REMINDER_LEAD_MS)
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000)

    const events = await EventModel.find({
      isCompleted: false,
      reminders: { $exists: true, $not: { $size: 0 } },
      $or: [
        {
          'recurrence.frequency': 'none',
          $or: [
            { startDate: { $gte: twoHoursAgo, $lte: horizon } },
            { deadline: { $gte: twoHoursAgo, $lte: horizon } },
          ],
        },
        {
          'recurrence.frequency': { $ne: 'none' },
          $or: [{ 'recurrence.until': null }, { 'recurrence.until': { $gte: twoHoursAgo } }],
        },
      ],
    }).lean()

    for (const event of events) {
      const occurrences: Date[] = []

      if (!event.recurrence || event.recurrence.frequency === 'none') {
        if (event.entryType === 'task' && event.deadline) {
          occurrences.push(new Date(event.deadline))
        } else {
          occurrences.push(new Date(event.startDate))
        }
      } else {
        // Dùng chung bộ khai triển chuỗi lặp với Dashboard để mọi tần suất (kể cả yearly/weekdays/custom) đúng quy tắc.
        const leadMs = Math.max(0, ...(event.reminders || []).map((r) => r.minutesBefore)) * 60 * 1000
        const occurrenceInput = {
          id: String(event._id),
          startDate: new Date(event.startDate).toISOString(),
          endDate: new Date(event.endDate ?? event.startDate).toISOString(),
          recurrence: event.recurrence,
          exceptionDates: (event.exceptionDates || []).map((d) => new Date(d as unknown as string).toISOString()),
        } as unknown as CalendarEventResponse
        for (const occurrence of expandEventOccurrencesInRange(occurrenceInput, twoHoursAgo, new Date(now.getTime() + leadMs))) {
          if (occurrence.startDate >= twoHoursAgo) occurrences.push(occurrence.startDate)
        }
      }

      for (const occurrenceStart of occurrences) {
        for (const reminder of event.reminders || []) {
          const { method, minutesBefore } = reminder
          const triggerTime = occurrenceStart.getTime() - minutesBefore * 60 * 1000

          if (now.getTime() >= triggerTime && now.getTime() <= occurrenceStart.getTime() + 5 * 60 * 1000) {
            const reminderKey = `${event._id}_${occurrenceStart.getTime()}_${method}_${minutesBefore}`

            const updateResult = await EventModel.updateOne(
              {
                _id: event._id,
                'remindersSent.reminderKey': { $ne: reminderKey },
              },
              {
                $push: {
                  remindersSent: { reminderKey, sentAt: now },
                },
              },
            )

            if (updateResult.modifiedCount === 0) {
              continue
            }

            const owner = await UserModel.findById(event.userId).select('email fullName').lean()
            const acceptedGuests = (event.guests || []).filter((g) => g.status === 'accepted')
            const durationText = formatDuration(minutesBefore)

            const isTask = event.entryType === 'task'
            const reminderTitle = isTask ? `Nhắc nhở hạn chót: ${event.title}` : `Nhắc nhở: ${event.title}`
            const reminderMessage = isTask
              ? `Nhiệm vụ "${event.title}" sắp đến hạn chót sau ${durationText}.`
              : `Sự kiện "${event.title}" sẽ diễn ra sau ${durationText}.`

            if (method === 'in-app') {
              if (owner) {
                void notificationService.createNotification({
                  userId: String(owner._id),
                  type: 'event_reminder',
                  title: reminderTitle,
                  message: reminderMessage,
                  eventId: String(event._id),
                  link: '/calendar',
                  metadata: {
                    startDate: occurrenceStart.toISOString(),
                    location: event.location,
                  },
                })
              }

              for (const guest of acceptedGuests) {
                const guestUser = await UserModel.findOne({
                  email: guest.email.toLowerCase(),
                  status: 'active',
                }).lean()
                if (guestUser) {
                  void notificationService.createNotification({
                    userId: String(guestUser._id),
                    type: 'event_reminder',
                    title: reminderTitle,
                    message: reminderMessage,
                    eventId: String(event._id),
                    link: '/calendar',
                    metadata: {
                      startDate: occurrenceStart.toISOString(),
                      location: event.location,
                    },
                  })
                }
              }
            } else if (method === 'email') {
              if (owner?.email) {
                void sendEventReminderEmail(owner.email, {
                  title: event.title,
                  minutesBefore,
                  startDate: occurrenceStart,
                  location: event.location,
                  onlineMeetingUrl: event.onlineMeetingUrl,
                  description: event.description,
                })
              }

              for (const guest of acceptedGuests) {
                void sendEventReminderEmail(guest.email, {
                  title: event.title,
                  minutesBefore,
                  startDate: occurrenceStart,
                  location: event.location,
                  onlineMeetingUrl: event.onlineMeetingUrl,
                  description: event.description,
                })
              }
            }
          }
        }
      }
    }
  } catch (error) {
    console.error('[ReminderScheduler] Lỗi khi quét nhắc nhở sự kiện:', error instanceof Error ? error.message : error)
  }
}

export const startReminderScheduler = (intervalMs = 30000): NodeJS.Timeout => {
  void checkAndSendReminders()
  return setInterval(() => {
    void checkAndSendReminders()
  }, intervalMs)
}
