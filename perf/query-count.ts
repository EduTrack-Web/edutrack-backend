/** Đếm truy vấn MongoDB, kích thước phản hồi và độ trễ trung vị của ba API trong NFR-07 (1 người dùng, database cô lập). */
import '../tests/support/isolated-env.js'
import mongoose from 'mongoose'
import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { createAccessToken } from '@/modules/auth/services/token.service.js'
import { connectTestDatabase, dropTestDatabase, seedUser, startTestServer } from '../tests/support/test-context.js'

await connectTestDatabase()
const server = await startTestServer()
const user = await seedUser()
const now = Date.now()
await EventModel.insertMany(Array.from({ length: 50 }, (_, item) => {
  const startDate = new Date(now + (item - 25) * 12 * 3_600_000)
  return { userId: user.id, title: `Sự kiện ${item}`, entryType: item % 4 ? 'event' : 'task', startDate, endDate: new Date(startDate.getTime() + 3_600_000), recurrence: { frequency: item % 10 ? 'none' : 'weekly' } }
}))
await NoteModel.insertMany(Array.from({ length: 30 }, (_, item) => ({ ownerId: user.id, title: `Ghi chú ${item}`, plainText: 'Nội dung '.repeat(40), content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nội dung '.repeat(40) }] }] } })))
const log: string[] = []
mongoose.set('debug', (coll: string, method: string) => { log.push(`${coll}.${method}`) })
const token = createAccessToken(user.id, user.role)
const day = 86_400_000
const paths = [`/calendar/events?from=${new Date(now - 15 * day).toISOString()}&to=${new Date(now + 15 * day).toISOString()}`, '/notes', '/dashboard/stats?preset=month']
for (const path of paths) {
  await fetch(`${server.baseUrl}${path}`, { headers: { cookie: `edutrack_access=${token}` } })
  log.length = 0
  const times: number[] = []
  let size = 0
  for (let i = 0; i < 20; i += 1) {
    if (i === 1) log.length = 0
    const t = performance.now()
    const r = await fetch(`${server.baseUrl}${path}`, { headers: { cookie: `edutrack_access=${token}` } })
    size = (await r.arrayBuffer()).byteLength
    times.push(performance.now() - t)
    if (i === 1) console.log(path.split('?')[0], 'queries', log.length, JSON.stringify(Object.entries(log.reduce((a: Record<string, number>, k) => ({ ...a, [k]: (a[k] ?? 0) + 1 }), {}))))
  }
  times.sort((a, b) => a - b)
  console.log(path.split('?')[0], 'bytes', size, 'median ms', (times[10] ?? 0).toFixed(1))
}
await server.stop()
await dropTestDatabase()
