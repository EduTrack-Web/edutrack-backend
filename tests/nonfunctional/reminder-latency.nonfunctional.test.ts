import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { startReminderScheduler } from '@/jobs/reminder-scheduler.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import { waitFor } from '../support/fixtures.js'
import { connectTestDatabase, dropTestDatabase, seedUser } from '../support/test-context.js'

describe('Phi chức năng – độ trễ nhắc nhở với bộ lập lịch 30 giây thật', { skip: skipWithoutMongo }, () => {
  let timer: NodeJS.Timeout | undefined
  before(connectTestDatabase)
  after(async () => { clearInterval(timer); await dropTestDatabase() })

  it('[NFR-06] sáu mốc nhắc rải trong 30 giây đều gửi trễ ≤ 30 giây và đúng một lần', { timeout: 75_000 }, async (context) => {
    const user = await seedUser()
    timer = startReminderScheduler()
    const startedAt = Date.now()
    // Mốc 1 giây là trường hợp xấu nhất: phải chờ gần trọn một chu kỳ quét.
    const triggers = [1, 7, 13, 19, 25, 31].map((seconds) => startedAt + seconds * 1_000)
    await EventModel.insertMany(triggers.map((trigger, index) => ({
      userId: user.id, title: `Mốc ${index}`, entryType: index % 2 ? 'task' : 'event', startDate: new Date(trigger + 5 * 60_000), endDate: new Date(trigger + 65 * 60_000),
      recurrence: { frequency: 'none' }, reminders: [{ method: 'in-app', minutesBefore: 5 }],
    })))
    await waitFor(async () => await NotificationModel.countDocuments({ userId: user.id }) >= triggers.length, 65_000)
    const sent = await NotificationModel.find({ userId: user.id }).lean()
    assert.equal(sent.length, triggers.length)
    const delays = triggers.map((trigger, index) => {
      const notification = sent.find((item) => item.title.endsWith(`Mốc ${index}`))
      return (notification as unknown as { createdAt: Date }).createdAt.getTime() - trigger
    })
    context.diagnostic(`Độ trễ (ms): ${delays.join(', ')}`)
    assert.ok(delays.every((delay) => delay >= 0 && delay <= 30_000), delays.join(', '))
  })
})
