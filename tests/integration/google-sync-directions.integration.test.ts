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

// Không chạy worker: chỉ kiểm tra việc gì được xếp hàng và trạng thái dữ liệu theo từng chiều đồng bộ.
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
  const newEvent = (userId: string, googleCalendarConnectionId?: string) =>
    calendarService.createEvent(userId, { title: 'Họp', entryType: 'event', startDate: '2027-01-05T02:00:00.000Z', endDate: '2027-01-05T03:00:00.000Z', ...(googleCalendarConnectionId ? { googleCalendarConnectionId } : {}) })
  const jobs = (userId: string) => GoogleSyncJobModel.find({ userId }).lean()
  const toggle = (userId: string, integrationId: string, syncToGoogleEnabled: boolean) =>
    googleCalendarSyncService.updateIntegrationSettings(userId, integrationId, { syncToGoogleEnabled })

  it('chọn lịch Google khi tạo thì xếp hàng đẩy lên; lịch EduTrack thì không', async () => {
    const { userId, calendarId } = await setup(true)
    await newEvent(userId)
    assert.equal((await jobs(userId)).length, 0)
    const created = await newEvent(userId, calendarId)
    assert.equal(created.syncOrigin, 'google')
    assert.equal(created.googleSource?.calendarConnectionId, calendarId)
    assert.deepEqual((await jobs(userId)).map((job) => job.jobType), ['event_push'])
  })

  it('từ chối tạo vào lịch Google khi đã tắt EduTrack ➔ Google, không lưu sự kiện', async () => {
    const { userId, calendarId } = await setup(false)
    await assert.rejects(() => newEvent(userId, calendarId), { code: 'GOOGLE_CALENDAR_NOT_WRITABLE' })
    assert.equal(await EventModel.countDocuments({ userId }), 0)
  })

  it('tắt chiều đẩy: xóa chỉ trên EduTrack dù client gửi "both"', async () => {
    const { userId, integrationId, calendarId } = await setup(true)
    const created = await newEvent(userId, calendarId)
    await GoogleEventMappingModel.updateOne({ eduTrackEventId: created.id }, { googleEventId: 'g-1', status: 'synced' })
    await GoogleSyncJobModel.deleteMany({ userId })
    await toggle(userId, integrationId, false)
    await calendarService.deleteEvent(userId, created.id, undefined, undefined, 'both')
    assert.equal((await jobs(userId)).length, 0)
    assert.equal((await GoogleEventMappingModel.findOne({ eduTrackEventId: created.id }).lean())?.status, 'suppressed_local_delete')
  })

  it('bật lại chiều đẩy: chỉ đẩy bù sự kiện đã sửa trong lúc tắt', async () => {
    const { userId, integrationId, calendarId } = await setup(true)
    const edited = await newEvent(userId, calendarId)
    const untouched = await newEvent(userId, calendarId)
    for (const event of [edited, untouched]) {
      const doc = await EventModel.findById(event.id).lean()
      await GoogleEventMappingModel.updateOne({ eduTrackEventId: event.id }, {
        googleEventId: `g-${event.id}`,
        status: 'synced',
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

  it('sửa sự kiện EduTrack: chuyển được sang lịch Google ghi được, xếp hàng đẩy lên', async () => {
    const { userId, calendarId } = await setup(true)
    const created = await newEvent(userId)
    const moved = await calendarService.updateEvent(userId, created.id, { googleCalendarConnectionId: calendarId })
    assert.equal(moved.syncOrigin, 'google')
    assert.equal(moved.googleSource?.calendarConnectionId, calendarId)
    assert.deepEqual((await jobs(userId)).map((job) => job.jobType), ['event_push'])
    await assert.rejects(() => calendarService.updateEvent(userId, created.id, { googleCalendarConnectionId: calendarId }), { code: 'GOOGLE_MOVE_NOT_ALLOWED' })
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
