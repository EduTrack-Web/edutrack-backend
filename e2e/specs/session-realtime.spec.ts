import { randomUUID } from 'node:crypto'

import type { Page } from '@playwright/test'

import { API, apiAs, befriend, dropSockets, expect, expireAccess, findDocs, seedUser, signIn, signInWithRefresh, test } from '../fixtures.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const openChat = async (page: Page) => {
  const me = await seedUser()
  const friend = await seedUser({ fullName: 'Bạn Học' })
  const { id } = await befriend(me.user, friend.user)
  await signInWithRefresh(page.context(), me)
  await page.goto(`/chat/conversations/${id}`)
  await expect(page.locator('#direct-chat-message-content')).toBeVisible()
  return { me, friend, id }
}

test.describe('Phiên đăng nhập và thời gian thực', () => {
  test('access token hết hạn, refresh token còn: mở lại trang vẫn đăng nhập', async ({ page }) => {
    const me = await seedUser()
    await signInWithRefresh(page.context(), me)
    await expireAccess(page.context())
    await page.goto('/calendar')
    await expect(page.getByRole('button', { name: 'Xem thông báo' }).first()).toBeVisible()
    await expect(page).toHaveURL(/\/calendar/)
  })

  test('máy chủ ngắt kết nối khi access token đã hết hạn: tin mới vẫn tự hiện, không cần tải lại', async ({ page }) => {
    const { me, friend, id } = await openChat(page)
    await page.waitForTimeout(1_500)
    await expireAccess(page.context())
    await dropSockets(me.user.id)
    const api = await apiAs(friend)
    expect((await api.post(`/chat/direct-conversations/${id}/messages`, { content: 'Tin khi mất kết nối', clientMessageId: randomUUID() })).status).toBe(201)
    await expect(page.locator('article', { hasText: 'Tin khi mất kết nối' })).toBeVisible({ timeout: 15_000 })
    expect((await api.post(`/chat/direct-conversations/${id}/messages`, { content: 'Tin sau khi nối lại', clientMessageId: randomUUID() })).status).toBe(201)
    await expect(page.locator('article', { hasText: 'Tin sau khi nối lại' })).toBeVisible()
  })

  test('ảnh tới đúng lúc access token hết hạn: tự làm mới phiên và hiện ảnh', async ({ page, browser }) => {
    const { friend, id } = await openChat(page)
    const other = await browser.newContext()
    await signIn(other, friend)
    await expireAccess(page.context())
    const csrf = await (await other.request.get(`${API}/auth/csrf-token`)).json() as { data: { csrfToken: string } }
    const sent = await other.request.post(`${API}/chat/direct-conversations/${id}/messages`, {
      headers: { 'x-csrf-token': csrf.data.csrfToken },
      multipart: { content: '', clientMessageId: randomUUID(), file: { name: 'shin.jpeg.png', mimeType: 'image/png', buffer: PNG } },
    })
    expect(sent.status(), await sent.text()).toBe(201)
    const image = page.locator('article img[alt="shin.jpeg.png"]')
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(1)
    await other.close()
  })

  test('không dùng quá 30 phút: tự kết thúc phiên, không xin access token mới, trang đăng nhập không hiện chữ kỹ thuật', async ({ page }) => {
    const me = await seedUser()
    await signInWithRefresh(page.context(), me)
    let renewals = 0
    page.on('request', (request) => { if (request.method() === 'PATCH' && request.url().endsWith('/auth/sessions/current')) renewals += 1 })
    await page.clock.install()
    await page.goto('/calendar')
    await expect(page.getByRole('button', { name: 'Xem thông báo' }).first()).toBeVisible()
    await page.clock.fastForward('20:00')
    await page.mouse.move(200, 200)
    await expect(page).toHaveURL(/\/calendar/)
    await expect.poll(() => renewals).toBe(1)
    await page.clock.fastForward('31:00')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.locator('#identifier')).toBeVisible()
    await expect(page.getByText(/30 phút|[Pp]hiên đăng nhập/)).toHaveCount(0)
    expect(renewals).toBe(1)
    const activeSessions = async () =>
      (await findDocs<{ revokedAt?: string }>('Session', { userId: me.user.id })).filter((item) => !item.revokedAt).length
    await expect.poll(activeSessions).toBe(0)
  })

  test('thông báo mới tự hiện số trên chuông ngay, không chờ chu kỳ 90 giây', async ({ page }) => {
    const me = await seedUser()
    const sender = await seedUser({ fullName: 'Người Mời' })
    await signInWithRefresh(page.context(), me)
    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: 'Xem thông báo' }).first()).toBeVisible()
    await page.waitForTimeout(1_500)
    const start = new Date(Date.now() + 86_400_000)
    const event = await (await apiAs(sender)).post('/calendar/events', {
      title: 'Họp nhóm', entryType: 'event', startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString(), guests: [{ email: me.user.email }],
    })
    expect(event.status, JSON.stringify(event.body)).toBe(201)
    await expect.poll(async () => (await findDocs('Notification', { userId: me.user.id })).length).toBeGreaterThan(0)
    await expect(page.getByRole('button', { name: 'Xem thông báo' }).first()).toContainText('1')
  })
})
