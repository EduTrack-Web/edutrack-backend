import { skipWithoutMongo, isolatedMongoUri } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import test from 'node:test'
import mongoose, { Types } from 'mongoose'

import { EventModel } from '@/modules/calendar/models/event.model.js'
import { GoogleCalendarIntegrationModel } from '@/modules/calendar/models/google-calendar-integration.model.js'
import { GoogleEventMappingModel } from '@/modules/calendar/models/google-event-mapping.model.js'
import { GoogleSyncJobModel } from '@/modules/calendar/models/google-sync-job.model.js'
import { cleanupGoogleLocalCopies } from '@/modules/calendar/services/google-local-copy-cleanup.service.js'

test('Dọn bản sao trên Google chỉ đụng tới sự kiện tạo trên EduTrack và giữ lại sự kiện', { skip: skipWithoutMongo }, async (t) => {
  await mongoose.connect(isolatedMongoUri!)
  t.after(async () => {
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  })
  const userId = new Types.ObjectId()
  const integrationId = new Types.ObjectId()
  await GoogleCalendarIntegrationModel.collection.insertOne({ _id: integrationId, userId, status: 'connected' })

  const seed = async (syncOrigin: 'local' | 'google', googleEventId: string, idempotencyKey: string) => {
    const eventId = new Types.ObjectId()
    await EventModel.collection.insertOne({ _id: eventId, userId, syncOrigin, googleEventId })
    await GoogleEventMappingModel.create({
      userId,
      integrationId,
      calendarConnectionId: new Types.ObjectId(),
      eduTrackEventId: eventId,
      googleCalendarId: 'primary',
      googleEventId,
      idempotencyKey,
      status: 'synced',
    })
    return eventId
  }
  const localCopy = await seed('local', 'g-copy', 'edutrack-a')
  await seed('local', `pending:x`, 'edutrack-b')
  const fromGoogle = await seed('google', 'g-origin', '')
  const detached = await seed('google', 'g-detached', 'edutrack-c')

  const dryRun = await cleanupGoogleLocalCopies({ apply: false })
  assert.deepEqual(dryRun, { copies: 1, neverPushed: 1, skippedNoAccess: 0, skippedDeletedEvents: 0 })
  assert.equal(await GoogleSyncJobModel.countDocuments(), 0)

  await cleanupGoogleLocalCopies({ apply: true })
  const jobs = await GoogleSyncJobModel.find().lean()
  assert.deepEqual(jobs.map((job) => [job.jobType, String(job.eventId)]), [['event_delete', String(localCopy)]])
  assert.equal((await GoogleEventMappingModel.findOne({ eduTrackEventId: localCopy }).lean())?.status, 'pending_delete')
  assert.equal(await EventModel.countDocuments(), 4)
  assert.ok(!(await EventModel.collection.findOne({ _id: localCopy }))?.googleEventId)
  for (const id of [fromGoogle, detached]) {
    assert.ok((await EventModel.collection.findOne({ _id: id }))?.googleEventId)
    assert.equal((await GoogleEventMappingModel.findOne({ eduTrackEventId: id }).lean())?.status, 'synced')
  }

  assert.equal((await cleanupGoogleLocalCopies({ apply: true })).copies, 0, 'chạy lại không xếp hàng trùng')
})
