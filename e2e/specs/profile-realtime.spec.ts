import { randomUUID } from 'node:crypto'

import type { Browser } from '@playwright/test'

import { apiAs, befriend, expect, type Seeded, seedUser, signIn, test, updateDocs } from '../fixtures.js'

const AVATAR = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs='
const openAs = async (browser: Browser, seeded: Seeded, path: string) => {
  const context = await browser.newContext()
  await signIn(context, seeded)
  const page = await context.newPage()
  await page.goto(path)
  return page
}

test('đổi tên và ảnh: tài khoản khác thấy ngay ở trò chuyện, ghi chú, tổng quan; không mất tin đang soạn', async ({ browser }) => {
  const [me, friend, asked] = [await seedUser({ fullName: 'Tên Ban Đầu' }), await seedUser(), await seedUser()]
  const api = await apiAs(me)
  const { id } = await befriend(me.user, friend.user)
  expect((await api.post(`/chat/direct-conversations/${id}/messages`, { content: 'Tin nhắn cũ', clientMessageId: randomUUID() })).status).toBe(201)
  expect((await api.post('/chat/friend-requests', { identifier: asked.user.email })).status).toBeLessThan(300)
  const noteId = (await api.post('/notes', { title: 'Ghi chú chung' })).body.data.note.id as string
  await api.put(`/notes/${noteId}/collaborators`, { userId: friend.user.id, permission: 'edit' })
  expect((await api.post(`/notes/${noteId}/comments`, { content: 'Góp ý thử' })).status).toBe(201)

  const [chat, note, dashboard, mine] = await Promise.all([
    openAs(browser, friend, `/chat/conversations/${id}`),
    openAs(browser, friend, `/notes/${noteId}`),
    openAs(browser, asked, '/dashboard'),
    openAs(browser, me, '/calendar'),
  ])
  await expect(chat.getByText('Tin nhắn cũ').last()).toBeVisible()
  await expect(chat.getByText('Tên Ban Đầu').first()).toBeVisible()
  await chat.locator('#direct-chat-message-content').fill('Đang soạn dở')
  await expect(note.getByText('Góp ý thử')).toBeVisible()
  await expect(note.getByText('Tên Ban Đầu').first()).toBeVisible()
  await expect(dashboard.getByText('Tên Ban Đầu').first()).toBeVisible()
  await expect(mine.getByText('Tên Ban Đầu').first()).toBeVisible()

  await updateDocs('User', { _id: me.user.id }, { avatarUrl: AVATAR })
  expect((await api.patch('/users/me', { fullName: 'Tên Vừa Đổi' })).status).toBe(200)

  for (const page of [chat, note, dashboard, mine]) {
    await expect(page.getByText('Tên Vừa Đổi').first()).toBeVisible()
    await expect(page.getByText('Tên Ban Đầu')).toHaveCount(0)
  }
  await expect(chat.locator(`img[src="${AVATAR}"]`).first()).toBeAttached()
  await expect(chat.locator('#direct-chat-message-content')).toHaveValue('Đang soạn dở')
  await Promise.all([chat, note, dashboard, mine].map((page) => page.context().close()))
})
