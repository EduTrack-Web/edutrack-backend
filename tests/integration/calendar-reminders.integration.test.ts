import { skipWithoutMongo, sentEmails } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'

import { checkAndSendReminders } from '@/jobs/reminder-scheduler.js'
import { CalendarCategoryModel } from '@/modules/calendar/models/calendar-category.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import { NoteEventLinkModel } from '@/modules/notes/models/note-event-link.model.js'
import { noteEventLinksService } from '@/modules/notes/services/note-event-links.service.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import { waitFor } from '../support/fixtures.js'
import { connectTestDatabase, dropTestDatabase, type SeededUser, seedUser } from '../support/test-context.js'

const MINUTE = 60_000
const DAY = 1_440 * MINUTE

describe('Tích hợp lịch và nhắc nhở: job/service + MongoDB thật', { skip: skipWithoutMongo }, () => {
  let owner: SeededUser
  let guest: SeededUser

  before(async () => {
    await connectTestDatabase()
    ;[owner, guest] = [await seedUser(), await seedUser()]
  })
  after(dropTestDatabase)
  beforeEach(async () => { await Promise.all([EventModel.deleteMany({}), NotificationModel.deleteMany({})]) })

  const newEvent = (startsInMs: number, extra: Record<string, unknown> = {}) => {
    const startDate = new Date(Date.now() + startsInMs)
    return EventModel.create({
      userId: owner.id, title: 'Sự kiện nhắc', entryType: 'event', startDate, endDate: new Date(startDate.getTime() + 60 * MINUTE),
      reminders: [{ method: 'in-app', minutesBefore: 15 }], recurrence: { frequency: 'none' }, ...extra,
    })
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150))
  const reminders = (userId = owner.id) => NotificationModel.countDocuments({ userId, type: 'event_reminder' })

  it('[NFR-06] nhắc đến hạn gửi đúng một lần dù bộ lập lịch quét lặp và chạy song song', async () => {
    await newEvent(14 * MINUTE)
    await newEvent(16 * MINUTE)
    await Promise.all([checkAndSendReminders(), checkAndSendReminders(), checkAndSendReminders()])
    await checkAndSendReminders()
    await waitFor(async () => await reminders() >= 1)
    await settle()
    assert.equal(await reminders(), 1)
  })

  it('[NFR-06] khách đã chấp nhận nhận nhắc và email, khách chưa phản hồi thì không', async () => {
    const pending = await seedUser()
    await newEvent(10 * MINUTE, {
      reminders: [{ method: 'in-app', minutesBefore: 15 }, { method: 'email', minutesBefore: 15 }],
      guests: [{ email: guest.email, status: 'accepted' }, { email: pending.email, status: 'pending' }],
    })
    sentEmails.length = 0
    await checkAndSendReminders()
    await waitFor(async () => await reminders(guest.id) === 1 && sentEmails.length >= 2)
    await settle()
    assert.equal(await reminders(pending.id), 0)
    assert.deepEqual(sentEmails.map((mail) => mail.to).sort(), [owner.email, guest.email].sort())
  })

  it('[NFR-06] nhiệm vụ đã hoàn thành và sự kiện đã qua không bị nhắc', async () => {
    await newEvent(10 * MINUTE, { isCompleted: true, entryType: 'task' })
    await newEvent(-10 * MINUTE)
    await checkAndSendReminders()
    await settle()
    assert.equal(await reminders(), 0)
  })

  it('[NFR-06][US-15.AC1] nhắc trước 7 ngày được gửi khi vừa tới mốc', async () => {
    await newEvent(7 * DAY - MINUTE / 2, { reminders: [{ method: 'in-app', minutesBefore: 7 * 1_440 }] })
    await checkAndSendReminders()
    await settle()
    assert.equal(await reminders(), 1)
  })

  it('[NFR-06] sự kiện lặp hằng năm không bị nhắc như lặp hằng ngày', async () => {
    await newEvent(10 * MINUTE - 100 * DAY, { recurrence: { frequency: 'yearly', interval: 1 } })
    await checkAndSendReminders()
    await settle()
    assert.equal(await reminders(), 0)
  })

  it('[NFR-06] lần lặp hằng năm tiếp theo và chuỗi lặp ngày trong tuần được nhắc đúng mốc', async () => {
    const base = new Date(Date.now() + 10 * MINUTE)
    const lastYear = new Date(base)
    lastYear.setUTCFullYear(lastYear.getUTCFullYear() - 1)
    await newEvent(lastYear.getTime() - Date.now(), { recurrence: { frequency: 'yearly', interval: 1 } })
    await checkAndSendReminders()
    await waitFor(async () => await reminders() === 1)
    await EventModel.deleteMany({})
    await NotificationModel.deleteMany({})
    // Chuỗi ngày trong tuần bắt đầu 7 ngày trước: hôm nay là ngày làm việc thì có nhắc, cuối tuần thì không.
    await newEvent(10 * MINUTE - 7 * DAY, { recurrence: { frequency: 'weekdays', interval: 1 } })
    await checkAndSendReminders()
    await settle()
    const dow = base.getUTCDay()
    assert.equal(await reminders(), dow >= 1 && dow <= 5 ? 1 : 0)
  })

  it('[NFR-06] mốc nhắc tối đa 28 ngày được gửi, sự kiện ngoài mốc thì chưa', async () => {
    await newEvent(28 * DAY - MINUTE / 2, { reminders: [{ method: 'in-app', minutesBefore: 40_320 }] })
    await newEvent(28 * DAY + 10 * MINUTE, { reminders: [{ method: 'in-app', minutesBefore: 40_320 }] })
    await checkAndSendReminders()
    await waitFor(async () => await reminders() >= 1)
    await settle()
    assert.equal(await reminders(), 1)
  })

  it('[US-27.AC3] xóa nhóm lịch xóa mọi sự kiện bên trong, báo thành viên, không đụng nhóm khác', async () => {
    const make = (name: string, sharedWith: unknown[] = []) => calendarService.createCategory(owner.id, { name, color: '#112233', sharedWith })
    const [doomed, kept] = [await make('Sẽ xóa', [{ email: guest.email, role: 'editor' }]), await make('Giữ lại')]
    await newEvent(DAY, { calendarId: doomed.id })
    await newEvent(DAY, { calendarId: doomed.id, userId: guest.id })
    await newEvent(DAY, { calendarId: kept.id })
    await calendarService.deleteCategory(owner.id, doomed.id)
    assert.equal(await CalendarCategoryModel.countDocuments({ _id: doomed.id }), 0)
    assert.equal(await EventModel.countDocuments({ calendarId: doomed.id }), 0)
    assert.equal(await EventModel.countDocuments({ calendarId: kept.id }), 1)
    await waitFor(async () => Boolean(await NotificationModel.exists({ userId: guest.id, title: /Lịch đã bị xóa/ })))
  })

  it('[US-17.AC1] xóa sự kiện gỡ luôn liên kết ghi chú liên quan', async () => {
    const event = await newEvent(DAY)
    await noteEventLinksService.createLinkedNote(owner.id, String(event._id))
    assert.equal(await NoteEventLinkModel.countDocuments({ eventId: event._id }), 1)
    await calendarService.deleteEvent(owner.id, String(event._id))
    assert.equal(await NoteEventLinkModel.countDocuments({ eventId: event._id }), 0)
  })
})
