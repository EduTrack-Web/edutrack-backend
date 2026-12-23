/** Tiến trình máy chủ riêng cho phép đo tải, để bộ sinh tải không chiếm event loop của API. Chỉ chạy trên database cô lập. */
import './isolated-env.js'

import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { createAccessToken } from '@/modules/auth/services/token.service.js'

import mongoose from 'mongoose'

import { connectTestDatabase, dropTestDatabase, seedUser, startTestServer } from './test-context.js'

const [users, eventsPerUser, notesPerUser] = process.argv.slice(2).map(Number) as [number, number, number]
/** `serve-only`: tiến trình API phụ dùng chung database do tiến trình đầu tiên tạo, không tạo dữ liệu và không xóa database. */
const serveOnly = process.argv[5] === 'serve-only'

await connectTestDatabase()
const server = await startTestServer()
if (serveOnly) {
  process.once('disconnect', () => { void server.stop().then(() => mongoose.disconnect()).finally(() => process.exit(0)) })
  process.send?.({ baseUrl: server.baseUrl, tokens: [], dbName: mongoose.connection.name })
} else {
  const tokens: string[] = []
  const now = Date.now()
  for (let index = 0; index < users; index += 1) {
    const user = await seedUser()
    tokens.push(createAccessToken(user.id, user.role))
    await Promise.all([
      EventModel.insertMany(Array.from({ length: eventsPerUser }, (_, item) => {
        const startDate = new Date(now + (item - eventsPerUser / 2) * 12 * 3_600_000)
        return { userId: user.id, title: `Sự kiện ${item}`, entryType: item % 4 ? 'event' : 'task', startDate, endDate: new Date(startDate.getTime() + 3_600_000), recurrence: { frequency: item % 10 ? 'none' : 'weekly' } }
      })),
      NoteModel.insertMany(Array.from({ length: notesPerUser }, (_, item) => ({
        ownerId: user.id, title: `Ghi chú ${item}`, plainText: 'Nội dung '.repeat(40),
        content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nội dung '.repeat(40) }] }] },
      }))),
    ])
  }
  process.once('disconnect', () => { void server.stop().then(dropTestDatabase).finally(() => process.exit(0)) })
  process.send?.({ baseUrl: server.baseUrl, tokens, dbName: mongoose.connection.name })
}
