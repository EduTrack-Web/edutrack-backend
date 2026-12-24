import { isolatedMongoUri, skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import mongoose, { Types } from 'mongoose'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { GoogleCalendarIntegrationModel } from '@/modules/calendar/models/google-calendar-integration.model.js'
import { GoogleCalendarModel } from '@/modules/calendar/models/google-calendar.model.js'
import { GoogleEventMappingModel } from '@/modules/calendar/models/google-event-mapping.model.js'
import { GoogleSyncJobModel } from '@/modules/calendar/models/google-sync-job.model.js'
import { calendarService } from '@/modules/calendar/services/calendar.service.js'
import { googleCalendarSyncService } from '@/modules/calendar/services/google-calendar-sync.service.js'

describe('Bốn tổ hợp chiều đồng bộ Google (MongoDB thật)', { skip: skipWithoutMongo }, () => {
  before(async () => { await mongoose.connect(isolatedMongoUri!); await GoogleSyncJobModel.init() })
  after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect() })

  const setup = async (syncToGoogleEnabled: boolean) => {
    const user = await UserModel.create({ email: `${new Types.ObjectId()}@t.vn`, fullName: 'Người Thử', username: `u${String(new Types.ObjectId()).slice(-10)}`, passwordHash: 'x', status: 'active' })
    const userId = String(user._id)
    const account = await GoogleCalendarIntegrationModel.collection.insertOne({ userId: user._id, googleSub: userId, googleEmail: 'a@gmail.com', status: 'connected', syncToGoogleEnabled, syncFromGoogleEnabled: false })
    const calendar = await GoogleCalendarModel.collection.insertOne({ userId: user._id, integrationId: account.insertedId, googleCalendarId: 'a@gmail.com', summary: 'a@gmail.com', accessRole: 'owner', isSelected: true, backgroundColor: '#2563EB' })
    return { userId, integrationId: String(account.insertedId), calendarId: String(calendar.insertedId) }
  }
  const newEvent = (userId: string) =>
    calendarService.createEvent(userId, { title: 'Họp', entryType: 'event', startDate: '2027-01-05T02:00:00.000Z', endDate: '2027-01-05T03:00:00.000Z' })
  // Ghi thẳng vào DB: createEvent có tác vụ đẩy chạy nền, dễ tạo job thừa sau khi đổi nguồn.
  const googleEvent = async (userId: string, integrationId: string, calendarId: string) => {
    const created = await EventModel.create({ userId, title: 'Họp', entryType: 'event', startDate: new Date('2027-01-05T02:00:00.000Z'), endDate: new Date('2027-01-05T03:00:00.000Z'), syncOrigin: 'google', calendarId: null, googleSource: { integrationId, calendarConnectionId: calendarId, accountEmail: 'a@gmail.com', calendarName: 'a@gmail.com', calendarColor: '#2563EB', accessRole: 'owner' } })
    const id = String(created._id)
    await GoogleEventMappingModel.create({ userId, integrationId, calendarConnectionId: calendarId, eduTrackEventId: id, googleCalendarId: 'a@gmail.com', googleEventId: `g-${id}`, accessRole: 'owner', canEdit: true, status: 'synced', idempotencyKey: `test-${id}` })
    return { id }
  }
  const jobs = (userId: string) => GoogleSyncJobModel.find({ userId }).lean()
  const toggle = (userId: string, integrationId: string, syncToGoogleEnabled: boolean) =>
    googleCalendarSyncService.updateIntegrationSettings(userId, integrationId, { syncToGoogleEnabled })

  it('sự kiện tạo trên EduTrack không được đẩy lên Google', async () => {
    const { userId } = await setup(true)
    const created = await newEvent(userId)
    await calendarService.updateEvent(userId, created.id, { title: 'Họp đã đổi' })
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal((await jobs(userId)).length, 0)
  })

  it('tắt chiều đẩy: xóa chỉ trên EduTrack dù client gửi "both"', async () => {
    const { userId, integrationId, calendarId } = await setup(true)
    const created = await googleEvent(userId, integrationId, calendarId)
    await GoogleSyncJobModel.deleteMany({ userId })
    await toggle(userId, integrationId, false)
    await calendarService.deleteEvent(userId, created.id, undefined, undefined, 'both')
    assert.equal((await jobs(userId)).length, 0)
    assert.equal((await GoogleEventMappingModel.findOne({ eduTrackEventId: created.id }).lean())?.status, 'suppressed_local_delete')
  })

  it('bật lại chiều đẩy: chỉ đẩy bù sự kiện đã sửa trong lúc tắt', async () => {
    const { userId, integrationId, calendarId } = await setup(true)
    const edited = await googleEvent(userId, integrationId, calendarId)
    const untouched = await googleEvent(userId, integrationId, calendarId)
    for (const event of [edited, untouched]) {
      const doc = await EventModel.findById(event.id).lean()
      await GoogleEventMappingModel.updateOne({ eduTrackEventId: event.id }, {
        baseSnapshot: { title: doc!.title, description: doc!.description, startDate: doc!.startDate, endDate: doc!.endDate, isAllDay: doc!.isAllDay, location: doc!.location, onlineMeetingUrl: doc!.onlineMeetingUrl, availability: doc!.availability, visibility: doc!.visibility, timeZone: doc!.timeZone, recurrence: doc!.recurrence, exceptionDates: [] },
      })
    }
    await GoogleSyncJobModel.deleteMany({ userId })
    await toggle(userId, integrationId, false)
    await calendarService.updateEvent(userId, edited.id, { title: 'Họp đã đổi' })
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal((await jobs(userId)).length, 0)
    await toggle(userId, integrationId, true)
    assert.deepEqual((await jobs(userId)).map((job) => String(job.eventId)), [edited.id])
  })

  it('sự kiện EduTrack còn sót dữ liệu Google từ lần đẩy cũ vẫn đổi lịch được', async () => {
    const { userId } = await setup(true)
    const created = await newEvent(userId)
    await EventModel.collection.updateOne({ _id: new Types.ObjectId(created.id) }, { $set: { 'googleSource.calendarColor': '#000000', isGoogleReadOnly: true } })
    const updated = await calendarService.updateEvent(userId, created.id, { title: 'Họp đã đổi' })
    assert.equal(updated.googleSource, undefined)
    assert.equal(updated.isGoogleReadOnly, false)
    assert.equal(updated.syncOrigin, 'local')
  })
})
