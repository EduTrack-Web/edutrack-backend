import type { Browser, Page } from '@playwright/test'

import { apiAs, befriend, expect, findDocs, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const openAs = async (browser: Browser, seeded: Seeded, path: string): Promise<Page> => {
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
  await signIn(context, seeded)
  const page = await context.newPage()
  await page.goto(path)
  return page
}
const noteWithTitle = async (owner: Seeded, title: string): Promise<string> => {
  const api = await apiAs(owner)
  const id = (await api.post('/notes', { title: 'Ghi chú thử' })).body.data.note.id as string
  const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] }
  expect((await api.patch(`/notes/${id}`, { title, content })).status).toBe(200)
  return id
}
const sidebarBadge = (page: Page) => page.getByLabel(/yêu cầu truy cập ghi chú mới/)
const shareWithCount = (page: Page, count: number) =>
  page.getByRole('button', { name: `Chia sẻ ghi chú, ${count} yêu cầu truy cập đang chờ` })
const shareDialog = (page: Page) => page.getByRole('dialog', { name: 'Chia sẻ ghi chú' })

test.describe('Yêu cầu truy cập ghi chú và hướng dẫn trò chuyện', () => {
  test('chủ ghi chú thấy số đỏ, bấm thông báo mở luôn hộp chia sẻ, xử lý xong số mới hết', async ({ browser }) => {
    const [owner, requester, other] = [await seedUser({ fullName: 'Chủ Ghi Chú' }), await seedUser({ fullName: 'Người Xin' }), await seedUser({ fullName: 'Người Khác' })]
    const noteId = await noteWithTitle(owner, 'Đề cương ôn tập')
    const page = await openAs(browser, owner, '/calendar')
    await expect(page.getByRole('button', { name: 'Xem thông báo' })).toBeVisible()
    await expect(sidebarBadge(page)).toHaveCount(0)

    expect((await (await apiAs(requester)).post(`/notes/${noteId}/access-requests`, { requestedPermission: 'view' })).status).toBe(201)
    await expect(sidebarBadge(page)).toHaveText('1')

    await page.getByRole('link', { name: /Ghi chú/ }).first().click()
    await expect(page).toHaveURL(/\/notes$/)
    await expect(sidebarBadge(page)).toHaveCount(0)
    await expect(shareWithCount(page, 1)).toBeVisible()

    expect((await (await apiAs(other)).post(`/notes/${noteId}/access-requests`, { requestedPermission: 'edit' })).status).toBe(201)
    await expect(shareWithCount(page, 2)).toBeVisible()
    await expect(sidebarBadge(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    await page.getByText('Người Khác yêu cầu quyền chỉnh sửa').click()
    await expect(page).toHaveURL(new RegExp(`/notes/${noteId}$`))
    await expect(shareDialog(page)).toBeVisible()
    await shareDialog(page).getByRole('button', { name: /Từ chối/ }).first().click()
    await shareDialog(page).getByRole('button', { name: 'Đóng chia sẻ' }).click()
    await expect(shareWithCount(page, 1)).toBeVisible()

    await page.getByRole('textbox', { name: 'Tiêu đề ghi chú' }).fill('Đề cương đang sửa')
    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    await page.getByText('Người Xin yêu cầu quyền xem').click()
    await expect(shareDialog(page)).toBeVisible()
    await expect(page.getByRole('dialog', { name: /chưa lưu/i })).toHaveCount(0)
    await shareDialog(page).getByRole('button', { name: /Chấp nhận|Duyệt/ }).first().click()
    await expect.poll(async () => (await findDocs('NoteShare', { noteId, userId: requester.user.id })).length).toBe(1)
    await shareDialog(page).getByRole('button', { name: 'Đóng chia sẻ' }).click()
    await expect(page.getByRole('button', { name: 'Chia sẻ ghi chú', exact: true })).toBeVisible()
    await expect.poll(async () => (await findDocs<{ title: string }>('Note', { _id: noteId }))[0]?.title, { timeout: 15_000 }).toBe('Đề cương đang sửa')
    await expect(page.getByRole('button', { name: 'Chia sẻ ghi chú', exact: true })).toBeVisible()
    await page.context().close()
  })

  test('bấm thông báo xin tham gia sự kiện thì mở đúng sự kiện có danh sách chờ duyệt', async ({ browser }) => {
    const [owner, guest] = [await seedUser(), await seedUser({ fullName: 'Khách Xin Vào' })]
    const api = await apiAs(owner)
    const startDate = new Date(Date.now() + 86_400_000)
    const created = await api.post('/calendar/events', {
      title: 'Họp nhóm mở', startDate: startDate.toISOString(), endDate: new Date(startDate.getTime() + 3_600_000).toISOString(),
    })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const eventId = created.body.data.event.id as string
    const share = await api.post(`/calendar/events/${eventId}/share`, {})
    const token = (share.body.data.shareToken) as string
    expect((await (await apiAs(guest)).post(`/calendar/shared/${token}/join-requests`, {})).status).toBe(201)
    const page = await openAs(browser, owner, '/dashboard')
    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    await page.getByText('Khách Xin Vào xin tham gia sự kiện').click()
    await expect(page.getByText('Yêu cầu xin tham gia (1)')).toBeVisible()
    await page.context().close()
  })

  test('hướng dẫn gửi tin nhắn chỉ hiện ở lần mở đầu tiên của tài khoản', async ({ browser }) => {
    const [me, first, second] = [await seedUser(), await seedUser(), await seedUser()]
    const conversations = [await befriend(me.user, first.user), await befriend(me.user, second.user)]
    const guide = (page: Page) => page.getByRole('dialog', { name: 'Gửi tin nhắn nhanh' })
    const page = await openAs(browser, me, `/chat/conversations/${conversations[0]!.id}`)
    await expect(guide(page)).toBeVisible()
    await page.locator(`a[href="/chat/conversations/${conversations[1]!.id}"]`).click()
    await expect(page.getByPlaceholder('Nhập tin nhắn…')).toBeVisible()
    await expect(guide(page)).toHaveCount(0)
    await page.context().close()

    const otherDevice = await openAs(browser, me, `/chat/conversations/${conversations[0]!.id}`)
    await expect(otherDevice.getByPlaceholder('Nhập tin nhắn…')).toBeVisible()
    await otherDevice.waitForLoadState('networkidle')
    await expect(guide(otherDevice)).toHaveCount(0)
    await otherDevice.context().close()
  })

  test('lời mời đã gửi và lời mời nhóm đang chờ không tạo số ở danh sách', async ({ browser }) => {
    const [me, friend, stranger] = [await seedUser(), await seedUser(), await seedUser({ fullName: 'Người Lạ Mời' })]
    await befriend(me.user, friend.user)
    const api = await apiAs(me)
    expect((await api.post('/chat/friend-requests', { identifier: stranger.user.email })).status).toBe(201)
    expect((await api.post('/chat/groups', { name: 'Nhóm chờ', participantIds: [friend.user.id, stranger.user.id] })).status).toBe(201)
    const page = await openAs(browser, me, '/chat')
    const group = page.locator('a[href^="/chat/groups/"]')
    await expect(group).toBeVisible()
    await expect(group.getByText('1', { exact: true })).toHaveCount(0)
    const requests = page.getByRole('navigation', { name: 'Khu vực trao đổi' }).getByRole('link', { name: /Lời mời/ })
    await expect(requests.getByText('1', { exact: true })).toHaveCount(0)
    await requests.click()
    await expect(page.getByRole('main').getByRole('button', { name: /Đã gửi/ }).or(page.getByRole('tab', { name: /Đã gửi/ })).first()).toContainText('1')
    await page.context().close()
  })
})
