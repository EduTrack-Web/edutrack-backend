import { randomUUID } from 'node:crypto'

import type { Browser, Page } from '@playwright/test'

import { apiAs, befriend, expect, findDocs, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const person = (fullName: string) => seedUser({ fullName })
const openAs = async (browser: Browser, seeded: Seeded, path: string): Promise<Page> => {
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
  await signIn(context, seeded)
  const page = await context.newPage()
  await page.goto(path)
  await page.getByRole('button', { name: 'Đã hiểu' }).click({ timeout: 2_000 }).catch(() => undefined)
  return page
}
const chatBadge = (page: Page) => page.getByLabel(/mục mới trong Trò chuyện/).first()
const requestsTab = (page: Page) => page.getByRole('navigation', { name: 'Khu vực trao đổi' }).getByRole('link', { name: /Lời mời/ })
const composer = (page: Page) => page.getByPlaceholder('Nhập tin nhắn…')

test.describe('Trò chuyện: lời mời, người lạ và chia sẻ nhiều sự kiện', () => {
  test('nhận lời mời kết bạn: có thông báo, biểu tượng Trò chuyện +1, xem xong thì hết, số đỏ ở Lời mời vẫn giữ', async ({ browser }) => {
    const [sender, receiver] = [await person('Người Gửi'), await person('Người Nhận')]
    const page = await openAs(browser, receiver, '/notes')
    await expect(chatBadge(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Xem thông báo' })).toBeVisible()
    expect((await (await apiAs(sender)).post('/chat/friend-requests', { identifier: receiver.user.email })).status).toBe(201)
    await expect(chatBadge(page)).toHaveText('1')
    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    await page.getByText('Lời mời kết bạn: Người Gửi').click()
    await expect(page).toHaveURL(/\/chat\/requests$/)
    await expect(chatBadge(page)).toHaveCount(0)
    const count = requestsTab(page).getByText('1', { exact: true })
    await expect(count).toBeVisible()
    await expect(count).toHaveClass(/bg-red-600/)
    await page.getByRole('button', { name: 'Chấp nhận' }).click()
    await expect(count).toHaveCount(0)
    await page.context().close()
  })

  test('trưởng nhóm mời người lạ: người lạ thấy tin nhắn có nhãn Người lạ, thẻ mời, và tham gia được', async ({ browser }) => {
    const [owner, friend, stranger] = [await person('Trưởng Nhóm'), await person('Bạn Cũ'), await person('Người Mới')]
    await befriend(owner.user, friend.user)
    const page = await openAs(browser, stranger, '/chat')
    const created = await (await apiAs(owner)).post('/chat/groups', { name: 'Nhóm đồ án', participantIds: [friend.user.id, stranger.user.id] })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const groupId = created.body.data.group.id as string
    const conversation = page.getByRole('link', { name: /Trưởng Nhóm.*Người lạ.*Mời vào nhóm: Nhóm đồ án/ })
    await expect(conversation).toBeVisible()
    await expect(chatBadge(page)).toHaveText('1')
    await conversation.click()
    await expect(page.getByText('Mời bạn tham gia nhóm')).toBeVisible()
    await expect(page.getByText('Bạn và Trưởng Nhóm chưa kết bạn.')).toBeVisible()
    await expect(composer(page)).toHaveCount(0)
    await expect(chatBadge(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Xem thông báo' })).toHaveText('')
    await page.getByRole('button', { name: 'Tham gia nhóm' }).click()
    await expect(page).toHaveURL(new RegExp(`/chat/groups/${groupId}$`))
    await expect(composer(page)).toBeVisible()
    expect(await findDocs('ChatGroupMember', { groupId, userId: stranger.user.id })).toHaveLength(1)
    await page.context().close()
  })

  test('kết bạn ngay trong cuộc trò chuyện người lạ: hai bên đổi trạng thái tức thời rồi nhắn được', async ({ browser }) => {
    const [owner, friend, stranger] = [await person('Trưởng Nhóm'), await person('Bạn Cũ'), await person('Người Mới')]
    await befriend(owner.user, friend.user)
    expect((await (await apiAs(owner)).post('/chat/groups', { name: 'Nhóm đọc sách', participantIds: [friend.user.id, stranger.user.id] })).status).toBe(201)
    const conversationId = (await (await apiAs(stranger)).get('/chat/direct-conversations')).body.data.conversations[0].id as string
    const strangerPage = await openAs(browser, stranger, `/chat/conversations/${conversationId}`)
    const ownerPage = await openAs(browser, owner, `/chat/conversations/${conversationId}`)
    await expect(ownerPage.getByText('Đang chờ phản hồi')).toBeVisible()
    await strangerPage.getByRole('button', { name: 'Từ chối' }).click()
    await expect(strangerPage.getByText('Lời mời không còn hiệu lực')).toBeVisible()
    await expect(ownerPage.getByText('Lời mời không còn hiệu lực')).toBeVisible()
    await strangerPage.getByRole('button', { name: 'Kết bạn' }).click()
    await expect(strangerPage.getByText(/^Đã gửi lời mời kết bạn\. Bạn nhắn tin được/)).toBeVisible()
    await ownerPage.getByRole('button', { name: 'Chấp nhận' }).click()
    await composer(ownerPage).fill('Chào bạn mới')
    await composer(ownerPage).press('Enter')
    await expect(composer(strangerPage)).toBeVisible()
    await expect(strangerPage.getByRole('region', { name: /Trò chuyện với/ }).getByText('Chào bạn mới')).toBeVisible()
    await strangerPage.context().close()
    await ownerPage.context().close()
  })

  test('nhiều người cùng soạn tin: hiện đúng tên những người đang nhập, không hiện tên mình', async ({ browser }) => {
    const [owner, an, binh] = [await person('Chủ Nhóm'), await person('Lê An'), await person('Trần Bình')]
    await befriend(owner.user, an.user)
    await befriend(owner.user, binh.user)
    const groupId = (await (await apiAs(owner)).post('/chat/groups', { name: 'Nhóm gõ phím', participantIds: [an.user.id, binh.user.id] })).body.data.group.id as string
    const pages = await Promise.all([owner, an, binh].map((seeded) => openAs(browser, seeded, `/chat/groups/${groupId}`)))
    const [ownerPage, anPage, binhPage] = pages as [Page, Page, Page]
    await expect(composer(ownerPage)).toBeVisible()
    const typing = Promise.all([
      composer(anPage).pressSequentially('Mình đang viết khá dài đây nhé', { delay: 200 }),
      composer(binhPage).pressSequentially('Mình cũng đang viết khá dài đây', { delay: 200 }),
    ])
    await expect(ownerPage.getByText(/^(Lê An và Trần Bình|Trần Bình và Lê An) đang nhập…$/)).toBeVisible()
    await expect(anPage.getByText('Trần Bình đang nhập…')).toBeVisible()
    await expect(binhPage.getByText('Lê An đang nhập…')).toBeVisible()
    await typing
    await expect(ownerPage.getByText(/đang nhập…/)).toHaveCount(0)
    for (const page of pages) await page.context().close()
  })

  test('chia sẻ nhiều sự kiện: gom theo lịch, thu gọn, lọc và giới hạn 10 sự kiện một lần', async ({ browser }) => {
    const [owner, friend] = [await person('Chủ Lịch'), await person('Bạn Học')]
    const conversationId = (await befriend(owner.user, friend.user)).id
    const api = await apiAs(owner)
    const calendar = await api.post('/calendar/categories', { name: 'Lịch câu lạc bộ', color: '#16A34A' })
    expect(calendar.status, JSON.stringify(calendar.body)).toBe(201)
    const calendarId = calendar.body.data.category.id as string
    const noon = new Date()
    noon.setHours(12, 0, 0, 0)
    const addEvent = async (title: string, start: Date, extra: Record<string, unknown> = {}) => {
      const result = await api.post('/calendar/events', {
        title, entryType: 'event', startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString(), ...extra,
      })
      expect(result.status, JSON.stringify(result.body)).toBe(201)
    }
    for (let index = 1; index <= 11; index += 1) await addEvent(`Buổi học ${String(index).padStart(2, '0')}`, noon)
    await addEvent('Họp câu lạc bộ', new Date(noon.getFullYear() + 1, 5, 15, 9), { calendarId })

    const page = await openAs(browser, owner, `/chat/conversations/${conversationId}`)
    await page.getByRole('button', { name: 'Mở tiện ích cuộc trò chuyện' }).click()
    await page.getByRole('menuitem', { name: 'Chia sẻ sự kiện lịch' }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Chia sẻ sự kiện vào trò chuyện' })
    const clubHeader = dialog.getByRole('button', { name: /Lịch câu lạc bộ/, expanded: true })
    await expect(clubHeader).toBeVisible()
    await clubHeader.click()
    await expect(dialog.getByRole('checkbox', { name: /Họp câu lạc bộ/ })).toHaveCount(0)
    await dialog.getByRole('button', { name: /Lịch câu lạc bộ/, expanded: false }).click()
    await expect(dialog.getByRole('checkbox', { name: /Họp câu lạc bộ/ })).toBeVisible()

    for (const period of ['Hôm nay', 'Tuần này', 'Tháng này']) {
      await dialog.getByRole('button', { name: period }).click()
      await expect(dialog.getByRole('checkbox')).toHaveCount(11)
    }
    await dialog.getByRole('button', { name: 'Chọn thời gian' }).click()
    await dialog.getByRole('button', { name: 'Lọc theo ngày, tháng hoặc năm' }).click()
    await page.getByRole('option', { name: 'Theo năm' }).click()
    await dialog.getByRole('button', { name: 'Năm', exact: true }).click()
    await page.getByRole('option', { name: String(noon.getFullYear() + 1) }).click()
    await expect(dialog.getByRole('checkbox')).toHaveCount(1)
    await dialog.getByRole('checkbox', { name: /Họp câu lạc bộ/ }).check()

    await dialog.getByRole('button', { name: /^Tất cả \(12\)/ }).click()
    for (let index = 1; index <= 9; index += 1) await dialog.getByRole('checkbox', { name: new RegExp(`Buổi học ${String(index).padStart(2, '0')}`) }).check()
    await expect(dialog.getByText('Đã chọn 10/10. Bỏ bớt để chọn sự kiện khác.')).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: /Buổi học 10/ })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Gửi (10)' }).click()
    await expect(dialog).toBeHidden({ timeout: 20_000 })
    await expect(page.locator('article a[href^="/calendar/shared/"]')).toHaveCount(10)
    await expect(page.getByText('Đã gửi', { exact: true })).toBeVisible()
    const messages = await findDocs<{ content: string }>('DirectChatMessage', { conversationId })
    expect(messages).toHaveLength(10)
    expect(new Set(messages.map((item) => item.content.split('\n')[0])).size).toBe(10)
    expect(messages.every((item) => item.content.includes('/calendar/shared/'))).toBe(true)
    await page.context().close()
  })

  test('hộp thoại hồ sơ của người lạ vẫn cho kết bạn chứ không nhảy vào nhắn tin', async ({ browser }) => {
    const [owner, friend, stranger] = [await person('Trưởng Nhóm'), await person('Bạn Cũ'), await person(`Người ${randomUUID().slice(0, 5)}`)]
    await befriend(owner.user, friend.user)
    expect((await (await apiAs(owner)).post('/chat/groups', { name: 'Nhóm hồ sơ', participantIds: [friend.user.id, stranger.user.id] })).status).toBe(201)
    const conversationId = (await (await apiAs(stranger)).get('/chat/direct-conversations')).body.data.conversations[0].id as string
    const page = await openAs(browser, stranger, `/chat/conversations/${conversationId}`)
    await page.getByRole('button', { name: 'Xem thông tin Trưởng Nhóm' }).click()
    const dialog = page.getByRole('dialog', { name: /./ }).last()
    await dialog.getByRole('button', { name: 'Kết bạn' }).click()
    await expect(dialog.getByText(/Đã gửi lời mời/)).toBeVisible()
    await expect(page.getByText(/Bạn nhắn tin được khi Trưởng Nhóm chấp nhận/)).toBeVisible()
    await page.context().close()
  })
})
