import type { Page } from '@playwright/test'

import { befriend, expect, findDocs, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const MESSAGES = /\/chat\/direct-conversations\/[^/]+\/messages$/

const openChat = async (page: Page, me: Seeded, friendName = 'Bạn Học') => {
  const friend = await seedUser({ fullName: friendName })
  const { id } = await befriend(me.user, friend.user)
  await signIn(page.context(), me)
  await page.goto(`/chat/conversations/${id}`)
  const box = page.locator('#direct-chat-message-content')
  await expect(box).toBeVisible()
  return { box, friend }
}

const pasteImages = (page: Page, selector: string, count = 1, text?: { plain: string; html: string }) =>
  page.evaluate(({ selector: target, base64, total, copied }) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    const data = new DataTransfer()
    for (let index = 0; index < total; index += 1) data.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
    if (copied) { data.setData('text/plain', copied.plain); data.setData('text/html', copied.html) }
    document.querySelector(target)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, { selector, base64: PNG, total: count, copied: text })

test.describe('Trò chuyện: gửi tin kiểu nhắn tin tức thời', () => {
  test('bấm Enter: ô soạn trống ngay, tin hiện Đang gửi, gõ gửi tiếp được, đúng thứ tự và không trùng', async ({ page }) => {
    const me = await seedUser()
    const { box } = await openChat(page, me)
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route(MESSAGES, async (route) => {
      if (route.request().method() === 'POST') await held
      await route.continue()
    })
    await box.fill('Tin thứ nhất')
    await box.press('Enter')
    await expect(box).toHaveValue('')
    await expect(box).toBeFocused()
    await expect(page.getByText('Tin thứ nhất', { exact: true })).toBeVisible()
    await expect(page.getByText('Đang gửi…')).toBeVisible()
    await box.fill('Tin thứ hai')
    await page.getByRole('button', { name: 'Gửi tin nhắn' }).click()
    await expect(box).toHaveValue('')
    expect(await findDocs('DirectChatMessage', { senderId: me.user.id })).toHaveLength(0)
    release()
    await expect(page.getByText('Đã gửi', { exact: true })).toBeVisible()
    await expect(page.getByText('Đang gửi…')).toHaveCount(0)
    await expect(page.locator('article')).toHaveText([/Tin thứ nhất/, /Tin thứ hai/])
    await page.reload()
    await expect(page.locator('article')).toHaveText([/Tin thứ nhất/, /Tin thứ hai/])
  })

  test('mất mạng: tin báo chưa gửi được, tải lại trang vẫn còn, gửi lại thành công một lần, tin khác xóa được', async ({ page }) => {
    const me = await seedUser()
    const { box } = await openChat(page, me)
    await page.route(MESSAGES, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
    for (const text of ['Tin cần giữ', 'Tin bỏ đi']) { await box.fill(text); await box.press('Enter') }
    await expect(page.getByRole('alert').filter({ hasText: 'Chưa gửi được.' })).toHaveCount(2)
    await page.reload()
    await expect(page.getByRole('alert').filter({ hasText: 'Chưa gửi được.' })).toHaveCount(2)
    await page.unroute(MESSAGES)
    await page.getByRole('button', { name: 'Xóa', exact: true }).last().click()
    await expect(page.getByText('Tin bỏ đi')).toHaveCount(0)
    await page.getByRole('button', { name: 'Gửi lại', exact: true }).click()
    await expect(page.getByText('Đã gửi', { exact: true })).toBeVisible()
    await expect(page.locator('article')).toHaveCount(1)
    expect(await findDocs('DirectChatMessage', { senderId: me.user.id })).toHaveLength(1)
  })

  test('[US-53.AC1] dán 2 ảnh: xem trước, gửi trong một yêu cầu, ảnh hiện ngay ngoài khung xanh, người nhận xem được', async ({ page, browser }) => {
    const me = await seedUser()
    const { box, friend } = await openChat(page, me)
    const other = await browser.newContext({ locale: 'vi-VN' })
    await signIn(other, friend)
    const otherPage = await other.newPage()
    await otherPage.goto(page.url())
    await expect(otherPage.locator('#direct-chat-message-content')).toBeVisible()

    await pasteImages(page, '#direct-chat-message-content', 2)
    await expect(page.getByText(/^2\/10 tệp/)).toBeVisible()
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    let requests = 0
    await page.route(MESSAGES, async (route) => {
      if (route.request().method() === 'POST') { requests += 1; await held }
      await route.continue()
    })
    await box.fill('Ảnh lớp')
    await box.press('Enter')
    await expect(page.getByText(/^2\/10 tệp/)).toHaveCount(0)
    const images = 'article img[alt^="image-"]'
    const width = (target: Page) => target.locator(images).last().evaluate((element: HTMLImageElement) => element.naturalWidth)
    await expect(page.locator(images)).toHaveCount(2)
    await expect.poll(() => width(page)).toBeGreaterThan(0)
    await expect(page.locator('article .bg-palette-900 img')).toHaveCount(0)
    await expect(otherPage.locator(images)).toHaveCount(0)
    release()
    await expect(page.getByText('Đã xem', { exact: true })).toHaveCount(1)
    await expect(page.getByText('Đã gửi', { exact: true })).toHaveCount(0)
    await expect(page.locator(images)).toHaveCount(2)
    expect(requests).toBe(1)
    await expect(otherPage.locator(images)).toHaveCount(2)
    await expect.poll(() => width(otherPage)).toBeGreaterThan(0)
    await other.close()
  })

  test('dán chữ từ Word không thành ảnh; dán khi con trỏ ở ngoài ô soạn vẫn nhận ảnh; hơn 10 ảnh bị từ chối', async ({ page }) => {
    const me = await seedUser()
    await openChat(page, me)
    await pasteImages(page, '#direct-chat-message-content', 1, { plain: 'chữ', html: '<p>chữ</p>' })
    await expect(page.getByText(/\/10 tệp/)).toHaveCount(0)
    await pasteImages(page, 'body')
    await expect(page.getByText(/^1\/10 tệp/)).toBeVisible()
    await pasteImages(page, 'body', 10)
    await expect(page.getByText(/^1\/10 tệp/)).toBeVisible()
    await expect(page.getByText(/tối đa 10 tệp/i)).toBeVisible()
  })

  test('[US-53.AC2] máy chủ từ chối tệp: tin báo lý do ngay tại chỗ, tin sau vẫn gửi được', async ({ page }) => {
    const me = await seedUser()
    const { box } = await openChat(page, me)
    await page.locator('input[type=file]').setInputFiles({ name: 'gia.png', mimeType: 'image/png', buffer: Buffer.from('khong phai anh') })
    await box.press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: 'không khớp định dạng thực tế' })).toBeVisible()
    await box.fill('Vẫn nhắn được')
    await box.press('Enter')
    await expect.poll(async () => (await findDocs('DirectChatMessage', { senderId: me.user.id })).length).toBe(1)
  })
})
