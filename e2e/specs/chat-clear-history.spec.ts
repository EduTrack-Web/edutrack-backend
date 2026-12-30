import { randomUUID } from 'node:crypto'

import type { Browser, Page } from '@playwright/test'

import { apiAs, befriend, expect, findDocs, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const MESSAGES = /\/chat\/direct-conversations\/[^/]+\/messages$/
const openAs = async (browser: Browser, seeded: Seeded, path: string, viewport?: { width: number; height: number }): Promise<Page> => {
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', ...(viewport ? { viewport } : {}) })
  await signIn(context, seeded)
  const page = await context.newPage()
  await page.goto(path)
  await page.getByRole('button', { name: 'Đã hiểu' }).click({ timeout: 2_000 }).catch(() => undefined)
  return page
}
const list = (page: Page) => page.getByRole('complementary', { name: 'Danh sách đoạn chat và tìm kiếm' })
const composer = (page: Page) => page.getByPlaceholder('Nhập tin nhắn…')
const openRowMenu = async (page: Page, name: string) => {
  await list(page).getByRole('link', { name: new RegExp(name) }).hover()
  await list(page).getByRole('button', { name: `Tùy chọn cuộc trò chuyện: ${name}` }).click()
  return page.getByRole('menu', { name: `Tùy chọn cuộc trò chuyện: ${name}` })
}
const confirmDelete = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Xóa', exact: true }).click()

const directPair = async () => {
  const [me, friend] = [await seedUser({ fullName: 'Minh Anh' }), await seedUser({ fullName: 'Bạn Học' })]
  const { id } = await befriend(me.user, friend.user)
  const friendApi = await apiAs(friend)
  const send = async (content: string, extra: Record<string, unknown> = {}) => {
    const sent = await friendApi.post(`/chat/direct-conversations/${id}/messages`, { clientMessageId: randomUUID(), content, ...extra })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    return sent.body.data.message.id as string
  }
  return { me, friend, id, friendApi, send, path: `/chat/conversations/${id}` }
}

test.describe('Trò chuyện: xóa cuộc trò chuyện ở phía mình', () => {
  test('xóa từ danh sách: mất ở cả hai tab, mở lại từ danh bạ thấy trống, bạn nhắn thì hiện lại chỉ có tin mới', async ({ browser }) => {
    const { me, friend, id, send, path } = await directPair()
    await send('Tin rất cũ')
    const page = await openAs(browser, me, path)
    const second = await page.context().newPage()
    await second.goto(path)
    await expect(second.getByLabel('Tin nhắn', { exact: true }).or(second.locator('article')).filter({ hasText: 'Tin rất cũ' }).first()).toBeVisible()
    const friendPage = await openAs(browser, friend, path)

    const row = list(page).getByRole('link', { name: /Bạn Học/ })
    await (await openRowMenu(page, 'Bạn Học')).getByRole('menuitem', { name: 'Xóa cuộc trò chuyện' }).click()
    await expect(page.getByRole('dialog')).toContainText('Bạn Học vẫn thấy đầy đủ')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('article').filter({ hasText: 'Tin rất cũ' })).toBeVisible()

    await (await openRowMenu(page, 'Bạn Học')).getByRole('menuitem', { name: 'Xóa cuộc trò chuyện' }).click()
    await confirmDelete(page)
    await expect(page).toHaveURL(/\/chat$/)
    await expect(page.getByText('Đã xóa cuộc trò chuyện.')).toBeVisible()
    await expect(row).toHaveCount(0)
    await expect(composer(second)).toBeVisible()
    await expect(second.locator('article')).toHaveCount(0)
    await expect(list(second).getByRole('link', { name: /Bạn Học/ })).toHaveCount(0)
    await expect(friendPage.locator('article').filter({ hasText: 'Tin rất cũ' })).toBeVisible()

    await page.goto('/chat/contacts')
    await page.locator(`a[href="/chat/conversations/${id}"]`).first().click()
    await expect(composer(page)).toBeVisible()
    await expect(page.locator('article')).toHaveCount(0)
    await page.goto('/chat')
    await expect(list(page).getByRole('link', { name: /Bạn Học/ })).toHaveCount(0)

    await send('Tin hoàn toàn mới')
    await expect(list(page).getByRole('link', { name: /Bạn Học.*Tin hoàn toàn mới/ })).toBeVisible()
    await list(page).getByRole('link', { name: /Bạn Học/ }).click()
    await expect(page.locator('article')).toHaveCount(1)
    await expect(page.getByText('Tin rất cũ')).toHaveCount(0)
    await friendPage.context().close()
    await page.context().close()
  })

  test('tin cũ không quay lại khi bạn sửa, ghim hay trả lời nó; liên kết tới tin cũ vẫn mở được cuộc trò chuyện', async ({ browser }) => {
    const { me, id, friendApi, send, path } = await directPair()
    const old = await send('Bí mật cũ')
    const page = await openAs(browser, me, path)
    await page.getByRole('button', { name: 'Mở thông tin' }).or(page.getByRole('button', { name: /thông tin cuộc trò chuyện/i })).first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Xóa cuộc trò chuyện' }).click()
    await confirmDelete(page)
    await expect(page).toHaveURL(/\/chat$/)
    await page.goto(path)
    await expect(composer(page)).toBeVisible()
    await send('Tin mới một')
    await expect(page.locator('article')).toHaveCount(1)

    expect((await friendApi.patch(`/chat/direct-conversations/${id}/messages/${old}`, { content: 'Bí mật cũ đã sửa' })).status).toBe(200)
    expect((await friendApi.post(`/chat/direct-conversations/${id}/messages/${old}/pin`)).status).toBe(201)
    await send('Tin mới hai', { replyToMessageId: old })
    await expect(page.locator('article')).toHaveCount(2)
    await expect(page.getByText(/Bí mật cũ/)).toHaveCount(0)

    await page.goto(`${path}?message=${old}`)
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.locator('article')).toHaveCount(2)
    await page.context().close()
  })

  test('tin chưa gửi được và bản nháp của cuộc trò chuyện đã xóa cũng mất', async ({ browser }) => {
    const { me, send, path } = await directPair()
    await send('Chào bạn')
    const page = await openAs(browser, me, path)
    await page.route(MESSAGES, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
    await composer(page).fill('Tin gửi lỗi')
    await composer(page).press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: 'Chưa gửi được.' })).toHaveCount(1)
    await composer(page).fill('Đang soạn dở')
    await (await openRowMenu(page, 'Bạn Học')).getByRole('menuitem', { name: 'Xóa cuộc trò chuyện' }).click()
    await confirmDelete(page)
    await expect(page).toHaveURL(/\/chat$/)
    await page.goto(path)
    await expect(composer(page)).toHaveValue('')
    await expect(page.locator('article')).toHaveCount(0)
    await page.context().close()
  })

  test('nhóm: chỉ xóa lịch sử của mình, nhóm vẫn trong danh sách và nhận tin mới; trưởng nhóm cũng xóa được', async ({ browser }) => {
    const [owner, member, other] = [await seedUser({ fullName: 'Trưởng Nhóm' }), await seedUser({ fullName: 'Thành Viên' }), await seedUser()]
    await befriend(owner.user, member.user)
    await befriend(owner.user, other.user)
    const memberApi = await apiAs(member)
    const created = await (await apiAs(owner)).post('/chat/groups', { name: 'Nhóm ôn thi', participantIds: [member.user.id, other.user.id] })
    const id = created.body.data.group.id as string
    const send = (content: string) => memberApi.post(`/chat/groups/${id}/messages`, { clientMessageId: randomUUID(), content })
    expect((await send('Tin nhóm cũ')).status).toBe(201)
    const page = await openAs(browser, owner, `/chat/groups/${id}`)
    await expect(page.locator('article').filter({ hasText: 'Tin nhóm cũ' })).toBeVisible()
    await page.getByRole('button', { name: 'Xóa lịch sử trò chuyện', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('Bạn vẫn ở trong nhóm')
    await confirmDelete(page)
    await expect(page.getByText('Đã xóa lịch sử trò chuyện.')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/chat/groups/${id}$`))
    await expect(composer(page)).toBeVisible()
    await expect(page.getByRole('region', { name: 'Trò chuyện trong nhóm Nhóm ôn thi' }).locator('article')).toHaveCount(0)
    const row = list(page).getByRole('link', { name: /Nhóm ôn thi/ })
    await expect(row).toContainText('3 thành viên')
    await send('Tin nhóm mới')
    await expect(page.getByRole('region', { name: 'Trò chuyện trong nhóm Nhóm ôn thi' }).locator('article')).toHaveCount(1)
    await expect(row).toContainText('Tin nhóm mới')
    await page.context().close()
  })

  test('điện thoại 390 px: xóa trong khung thông tin, hộp xác nhận không tràn ngang', async ({ browser }) => {
    const { me, send, path } = await directPair()
    await send('Tin trên điện thoại')
    const page = await openAs(browser, me, path, { width: 390, height: 780 })
    await page.getByRole('button', { name: /thông tin/i }).last().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Xóa cuộc trò chuyện' }).click()
    await expect(page.getByRole('dialog')).toContainText('không khôi phục được')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await confirmDelete(page)
    await expect(page).toHaveURL(/\/chat$/)
    await expect(page.getByRole('link', { name: /Bạn Học/ })).toHaveCount(0)
    await page.context().close()
  })

  test('nút ba chấm: chỉ hiện khi rê chuột, bàn phím dùng được, báo cáo đúng người; không mở nhầm cuộc trò chuyện', async ({ browser }) => {
    const { me, friend, send } = await directPair()
    await send('Chào bạn')
    const third = await seedUser()
    await befriend(me.user, third.user)
    expect((await (await apiAs(me)).post('/chat/groups', { name: 'Nhóm của tôi', participantIds: [friend.user.id, third.user.id] })).status).toBe(201)
    const page = await openAs(browser, me, '/chat')
    const button = list(page).getByRole('button', { name: 'Tùy chọn cuộc trò chuyện: Bạn Học' })
    await expect(button).toHaveCSS('opacity', '0')
    const menu = await openRowMenu(page, 'Bạn Học')
    await expect(page).toHaveURL(/\/chat$/)
    await expect(menu.getByRole('menuitem')).toHaveText(['Báo cáo vi phạm', 'Xóa cuộc trò chuyện'])
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem').first()).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(menu.getByRole('menuitem').last()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(button).toBeFocused()
    await page.keyboard.press('Enter')
    await menu.getByRole('menuitem', { name: 'Báo cáo vi phạm' }).click()
    const report = page.getByRole('dialog', { name: 'Báo cáo người dùng' })
    await expect(report).toContainText('Bạn Học')
    await report.getByRole('button', { name: 'Gửi báo cáo' }).click()
    await expect(report).toHaveCount(0)
    expect(await findDocs('ViolationReport', { targetId: friend.user.id, targetType: 'user' })).toHaveLength(1)

    const groupMenu = await openRowMenu(page, 'Nhóm của tôi')
    await expect(groupMenu.getByRole('menuitem')).toHaveText(['Xóa lịch sử trò chuyện'])
    await page.mouse.click(900, 500)
    await expect(groupMenu).toHaveCount(0)
    const friendPage = await openAs(browser, friend, '/chat')
    await expect((await openRowMenu(friendPage, 'Nhóm của tôi')).getByRole('menuitem')).toHaveText(['Báo cáo nhóm', 'Xóa lịch sử trò chuyện'])
    await friendPage.context().close()
    await page.context().close()
  })

  test('màn hình cảm ứng: nút ba chấm luôn hiện, đủ to để chạm, không che chữ và menu không tràn', async ({ browser }) => {
    const { me, send } = await directPair()
    await send('Tin nhắn khá dài để kiểm tra phần xem trước không bị nút ba chấm che mất chữ')
    const context = await browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
    await signIn(context, me)
    const page = await context.newPage()
    await page.goto('/chat')
    await page.getByRole('button', { name: 'Đã hiểu' }).click({ timeout: 2_000 }).catch(() => undefined)
    const button = page.getByRole('button', { name: 'Tùy chọn cuộc trò chuyện: Bạn Học' })
    await expect(button).toHaveCSS('opacity', '1')
    const box = (await button.boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43)
    const preview = (await page.getByText(/Tin nhắn khá dài/).boundingBox())!
    expect(preview.x + preview.width).toBeLessThanOrEqual(box.x + 1)
    await button.tap()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const menuBox = (await menu.boundingBox())!
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(390)
    await menu.getByRole('menuitem', { name: 'Xóa cuộc trò chuyện' }).tap()
    await expect(page.getByRole('dialog')).toContainText('không khôi phục được')
    await confirmDelete(page)
    await expect(page.getByRole('link', { name: /Bạn Học/ })).toHaveCount(0)
    await context.close()
  })
})
