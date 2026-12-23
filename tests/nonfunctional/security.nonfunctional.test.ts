import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

import type { Router } from 'express'

import { adminRouter } from '@/modules/admin/routes/admin.routes.js'
import { usersRouter } from '@/modules/account/routes/account.routes.js'
import { authRouter } from '@/modules/auth/routes/auth.routes.js'
import { calendarRouter } from '@/modules/calendar/routes/calendar.routes.js'
import { chatRouter } from '@/modules/chat/routes/chat.routes.js'
import { dashboardRouter } from '@/modules/dashboard/routes/dashboard.routes.js'
import { healthRouter } from '@/modules/health/routes/health.routes.js'
import { noteImagesRouter, notesRouter, noteTagsRouter, trashedNotesRouter } from '@/modules/notes/routes/notes.routes.js'
import { notificationRouter } from '@/modules/notifications/routes/notification.routes.js'
import { apiRouter } from '@/routes/index.js'

import {
  type ApiClient, ApiClient as Client, clientFor, connectTestDatabase, dropTestDatabase, seedUser, startTestServer, VALID_PASSWORD,
} from '../support/test-context.js'

const MOUNTS: Array<[string, Router]> = [
  ['/health', healthRouter], ['/auth', authRouter], ['/users', usersRouter], ['/notes', notesRouter], ['/note-tags', noteTagsRouter],
  ['/note-images', noteImagesRouter], ['/trash/notes', trashedNotesRouter], ['/chat', chatRouter], ['/calendar', calendarRouter],
  ['/dashboard', dashboardRouter], ['/notifications', notificationRouter], ['/admin', adminRouter],
]
/** Ngoại lệ công khai theo NFR-02, cùng callback/webhook do máy chủ Google gọi (xác thực bằng state/channel token). */
const isPublic = (path: string): boolean => /^\/(health|auth)(\/|$)/.test(path) || /^\/calendar\/(public\/:publicToken(\/export-file)?|google\/(callback|webhook))$/.test(path)

const routes = MOUNTS.flatMap(([prefix, router]) => router.stack.flatMap((layer) => {
  const route = layer.route as unknown as { path: string; methods: Record<string, boolean> } | undefined
  return route ? Object.keys(route.methods).map((method) => ({ method: method.toUpperCase(), path: `${prefix}${route.path === '/' ? '' : route.path}` })) : []
}))
const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, '507f1f77bcf86cd799439011')

describe('Phi chức năng – bảo mật trên HTTP thật', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let user: ApiClient

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    user = clientFor(server.baseUrl, await seedUser({ role: 'admin' }))
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  it('[NFR-02] 100% route nghiệp vụ trả 401 khi không có phiên', async (context) => {
    assert.equal(apiRouter.stack.length, MOUNTS.length, 'Có router mới chưa được đưa vào kiểm tra')
    const protectedRoutes = routes.filter((route) => !isPublic(route.path))
    assert.ok(protectedRoutes.length > 100)
    const anonymous = new Client(server.baseUrl)
    const leaked: string[] = []
    for (const { method, path } of protectedRoutes) {
      const result = await anonymous.call(method, concrete(path), method === 'GET' ? undefined : {})
      if (result.status !== 401) leaked.push(`${method} ${path} → ${result.status}`)
    }
    context.diagnostic(`Đã gọi ${protectedRoutes.length} route`)
    assert.deepEqual(leaked, [])
  })

  it('[NFR-02] 100% yêu cầu thay đổi dữ liệu trả 403 khi thiếu hoặc sai mã CSRF', async (context) => {
    const mutations = routes.filter((route) => route.method !== 'GET' && route.path !== '/calendar/google/webhook')
    const accepted: string[] = []
    for (const { method, path } of mutations) {
      const result = await user.call(method, concrete(path), {}, { csrf: false })
      if (result.status !== 403 || result.body?.code !== 'CSRF_TOKEN_MISSING') accepted.push(`${method} ${path} → ${result.status} ${result.body?.code}`)
    }
    const forged = clientFor(server.baseUrl, await seedUser())
    forged.cookies.set('edutrack_csrf', 'a')
    const mismatch = await fetch(`${server.baseUrl}/notes`, { method: 'POST', headers: { cookie: [...forged.cookies].map((pair) => pair.join('=')).join('; '), 'x-csrf-token': 'b' } })
    assert.equal(mismatch.status, 403)
    context.diagnostic(`Đã gọi ${mutations.length} route`)
    assert.deepEqual(accepted, [])
  })

  it('[NFR-01] phản hồi API không chứa băm mật khẩu, băm OTP hay băm phiên', async () => {
    for (const path of ['/users/me', '/users/me/sessions', '/auth/sessions/current', '/admin/users', '/chat/friend-candidates?q=tester']) {
      const result = await user.get(path)
      assert.ok(result.status === 200, `${path} ${result.text}`)
      assert.doesNotMatch(result.text, /passwordHash|codeHash|tokenHash|\$2[aby]\$/, path)
    }
  })

  it('[NFR-05] máy chủ chặn ảnh > 10 MB, nội dung giả dạng ảnh, tệp chat > 50 MB và định dạng lạ', async () => {
    const form = (field: string, size: number, name: string, type: string) => {
      const data = new FormData()
      data.append(field, new Blob([new Uint8Array(size)], { type }), name)
      if (field === 'file') data.append('clientMessageId', 'upload-limit-check')
      return data
    }
    const MB = 1024 * 1024
    const avatar = await user.put('/users/me/avatar', form('avatar', 10 * MB + 1, 'a.png', 'image/png'))
    assert.deepEqual([avatar.status, avatar.body.code], [400, 'FILE_TOO_LARGE'])
    const image = await user.post('/note-images', form('image', 10 * MB + 1, 'a.png', 'image/png'))
    assert.deepEqual([image.status, image.body.code], [413, 'IMAGE_TOO_LARGE'])
    const fake = await user.post('/note-images', form('image', 64, 'a.png', 'image/png'))
    assert.deepEqual([fake.status, fake.body.code], [415, 'IMAGE_CONTENT_INVALID'])
    const self = await user.post('/chat/direct-conversations/self', {})
    const chat = `/chat/direct-conversations/${self.body.data.conversation.id}/messages`
    const large = await user.post(chat, form('file', 50 * MB + 1, 'a.pdf', 'application/pdf'))
    assert.deepEqual([large.status, large.body.code], [422, 'ATTACHMENT_TOO_LARGE'])
    assert.equal((await user.post(chat, form('file', 64, 'a.exe', 'application/octet-stream'))).status, 422)
    assert.equal((await user.post(chat, form('file', 0, 'a.pdf', 'application/pdf'))).status, 422)
  })

  it('[NFR-05][US-05.AC3] ảnh đại diện ngoài JPEG/PNG/WebP bị từ chối vì định dạng', async () => {
    const send = async (name: string, type: string) => {
      const data = new FormData()
      data.append('avatar', new Blob(['khong phai anh'], { type }), name)
      const { body } = await user.put('/users/me/avatar', data)
      // Khi chưa cấu hình Cloudinary, máy chủ ghi tệp vào public/uploads; xóa đúng tệp ca này vừa tạo.
      const saved = JSON.stringify(body).match(/avatar_[0-9a-f]{24}_\d+\.\w+/)?.[0]
      if (saved) await unlink(join('public/uploads/avatars', saved))
      return body.code as string | undefined
    }
    assert.deepEqual([await send('a.gif', 'image/gif'), await send('a.jpg', 'text/html')], ['INVALID_FILE_TYPE', 'INVALID_FILE_TYPE'])
    assert.deepEqual(
      [await send('a.heic', 'image/heic'), await send('a.tiff', 'image/tiff'), await send('a.psd', 'image/vnd.adobe.photoshop'), await send('a.gif', 'image/png')],
      ['INVALID_FILE_TYPE', 'INVALID_FILE_TYPE', 'INVALID_FILE_TYPE', 'INVALID_FILE_TYPE'],
    )
    // Đúng MIME và phần mở rộng nhưng nội dung không phải ảnh: chặn bằng chữ ký tệp.
    assert.equal(await send('a.png', 'image/png'), 'IMAGE_CONTENT_INVALID')
  })

  it('[NFR-04] đăng nhập giới hạn 10 yêu cầu/15 phút/IP, yêu cầu thứ 11 nhận 429', async () => {
    const isolated = await startTestServer()
    try {
      const client = new Client(isolated.baseUrl)
      const statuses: number[] = []
      for (let index = 0; index < 10; index += 1) statuses.push((await client.post('/auth/sessions', { identifier: `khong-co-${index}`, password: VALID_PASSWORD })).status)
      const blocked = await client.post('/auth/sessions', { identifier: 'khong-co-11', password: VALID_PASSWORD })
      // Ca CSRF đã dùng 2 lượt của cùng bộ đếm IP (đăng nhập và xác minh 2FA), nên còn 8 lượt được xử lý.
      assert.equal(statuses.filter((status) => status === 401).length, 8)
      assert.equal(blocked.status, 429)
      assert.match(blocked.headers.get('ratelimit-policy') ?? '', /w=900/)
    } finally { await isolated.stop() }
  })
})
