import { randomUUID } from 'node:crypto'

import type { Browser, Page } from '@playwright/test'

import { apiAs, befriend, expect, findDocs, findOne, type Seeded, seedUser, signIn, test } from '../fixtures.js'

const message = (content: string, extra: Record<string, unknown> = {}) => ({ content, clientMessageId: randomUUID(), ...extra })

const groupOfTwo = async () => {
  const [owner, friend, third] = [await seedUser(), await seedUser(), await seedUser()]
  await befriend(owner.user, friend.user)
  await befriend(owner.user, third.user)
  const api = await apiAs(owner)
  const created = await api.post('/chat/groups', { name: `Nhóm E2E ${randomUUID().slice(0, 6)}`, participantIds: [friend.user.id, third.user.id] })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  return { owner, friend, api, groupId: created.body.data.group.id as string }
}
const openAs = async (browser: Browser, seeded: Seeded, path: string): Promise<Page> => {
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
  await signIn(context, seeded)
  const page = await context.newPage()
  await page.goto(path)
  await dismissGuide(page)
  return page
}
const dismissGuide = async (page: Page) => {
  await page.getByRole('button', { name: 'Đã hiểu' }).click({ timeout: 3_000 }).catch(() => undefined)
}

test.describe('Phân hệ Trao đổi nhóm & trực tiếp', () => {
  test('[US-49.AC4] thành viên đang soạn tin: người kia thấy trạng thái đang nhập theo thời gian thực', async ({ browser }) => {
    const { owner, friend, groupId } = await groupOfTwo()
    const ownerPage = await openAs(browser, owner, `/chat/groups/${groupId}`)
    const friendPage = await openAs(browser, friend, `/chat/groups/${groupId}`)
    await expect(friendPage.getByPlaceholder('Nhập tin nhắn…')).toBeVisible()
    const composer = ownerPage.getByPlaceholder('Nhập tin nhắn…')
    await composer.fill('Xin chào cả nhóm')
    await composer.press('Enter')
    await expect(friendPage.getByText('Xin chào cả nhóm').last()).toBeVisible()
    await composer.pressSequentially('Mọi người ơi', { delay: 80 })
    await expect(friendPage.getByText(`${owner.user.fullName} đang nhập…`)).toBeVisible()
    await expect(friendPage.getByText('Mọi người ơi')).toHaveCount(0)
    await ownerPage.context().close()
    await friendPage.context().close()
  })

  test('[US-65.AC2] thăm dò chọn nhiều: tích/bỏ tích cập nhật phiếu ngay cho người khác', async ({ browser }) => {
    const { owner, friend, api, groupId } = await groupOfTwo()
    const sent = await api.post(`/chat/groups/${groupId}/messages`, message('', { poll: { question: 'Chọn buổi học?', options: ['Sáng', 'Chiều', 'Tối'], allowsMultiple: true } }))
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    const messageId = sent.body.data.message.id as string
    const ownerPage = await openAs(browser, owner, `/chat/groups/${groupId}`)
    const friendPage = await openAs(browser, friend, `/chat/groups/${groupId}`)
    const option = (name: string) => friendPage.getByRole('button', { name: new RegExp(`^(✓\\s*)?${name}\\b`) }).first()
    await option('Sáng').click()
    await option('Tối').click()
    const votes = async () => (await findOne<{ poll: { options: Array<{ voterIds: string[] }> } }>('ChatMessage', { _id: messageId })).poll.options.map((o) => o.voterIds.length)
    await expect.poll(votes).toEqual([1, 0, 1])
    await expect(ownerPage.getByText('2 lượt bình chọn')).toBeVisible()
    await option('Sáng').click()
    await expect(ownerPage.getByText('1 lượt bình chọn')).toBeVisible()
    const stored = await findOne<{ poll: { options: Array<{ text: string; voterIds: string[] }> } }>('ChatMessage', { _id: messageId })
    expect(stored.poll.options.map((o) => [o.text, o.voterIds.length])).toEqual([['Sáng', 0], ['Chiều', 0], ['Tối', 1]])
    await ownerPage.context().close()
    await friendPage.context().close()
  })

  for (const kind of ['nhóm', 'riêng'] as const) {
    test(`tin nhắn ${kind} đến lúc trang vừa mở và chưa kết nối xong vẫn hiện ra`, async ({ browser }) => {
      const group = kind === 'nhóm' ? await groupOfTwo() : null
      const [owner, friend] = group ? [group.owner, group.friend] : [await seedUser(), await seedUser()]
      const api = group?.api ?? await apiAs(owner)
      const id = group?.groupId ?? (await befriend(owner.user, friend.user)).id
      const base = `/chat/${group ? 'groups' : 'direct-conversations'}/${id}`
      const send = async (content: string) => {
        const sent = await api.post(`${base}/messages`, message(content))
        expect(sent.status, JSON.stringify(sent.body)).toBe(201)
        return sent.body.data.message.id as string
      }
      const first = await send('Tin có sẵn')
      const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
      await signIn(context, friend)
      const page = await context.newPage()
      let connect = () => {}
      const held = new Promise<void>((resolve) => { connect = resolve })
      await page.route(/\/socket\.io\//, async (route) => { await held; await route.continue() })
      await page.goto(`/chat/${group ? 'groups' : 'conversations'}/${id}`)
      await expect(page.locator(`#chat-message-${first}`)).toBeVisible()
      const missed = await send('Tin gửi lúc đang kết nối')
      connect()
      await expect(page.locator(`#chat-message-${missed}`)).toBeVisible()
      await context.close()
    })
  }

  test('tin nhắn đến khi đang ở ngoài Trò chuyện: thẻ báo ở góc dưới phải, bấm vào mở đúng cuộc trò chuyện', async ({ browser }) => {
    const { friend, api, groupId } = await groupOfTwo()
    const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
    await signIn(context, friend)
    const page = await context.newPage()
    await page.goto('/dashboard')
    const card = page.getByRole('button', { name: /Nhóm E2E.*Tài liệu tuần này/s })
    await expect(async () => {
      await api.post(`/chat/groups/${groupId}/messages`, message('Tài liệu tuần này'))
      await expect(card).toBeVisible({ timeout: 1500 })
    }).toPass()
    await expect(page.getByText('Tin nhắn mới')).toHaveCount(1)
    const box = (await card.boundingBox())!
    const view = page.viewportSize()!
    expect(box.x).toBeGreaterThan(view.width / 2)
    expect(box.y).toBeGreaterThan(view.height / 2)
    await page.screenshot({ path: 'reports/playwright/chat-popup.png' })
    await card.click()
    await expect(page).toHaveURL(new RegExp(`/chat/groups/${groupId}`))
    await api.post(`/chat/groups/${groupId}/messages`, message('Đang ở trong Trò chuyện'))
    await expect(page.getByText('Đang ở trong Trò chuyện').last()).toBeVisible()
    await expect(page.getByText('Tin nhắn mới')).toHaveCount(0)
    await context.close()
  })

  test('[US-50.AC2] chọn tin trong danh sách ghim cuộn đến đúng tin đó', async ({ context, page }) => {
    const { owner, api, groupId } = await groupOfTwo()
    const first = await api.post(`/chat/groups/${groupId}/messages`, message('Tin quan trọng cần ghim'))
    const pinnedId = first.body.data.message.id as string
    for (let i = 1; i <= 25; i += 1) await api.post(`/chat/groups/${groupId}/messages`, message(`Tin số ${i}`))
    expect((await api.post(`/chat/groups/${groupId}/messages/${pinnedId}/pin`)).status).toBeLessThan(300)
    await signIn(context, owner)
    await page.goto(`/chat/groups/${groupId}`)
    await dismissGuide(page)
    await expect(page.getByText('Tin số 25', { exact: true }).last()).toBeVisible()
    const target = page.locator(`#chat-message-${pinnedId}`)
    await expect(target).not.toBeInViewport()
    await page.getByRole('button', { name: 'Danh sách ghim' }).click()
    await page.getByRole('button', { name: /Tin quan trọng cần ghim/ }).filter({ hasText: owner.user.fullName, hasNotText: 'Tin đã ghim' }).click()
    await expect(target).toBeInViewport()
    expect((await findOne<{ isPinned?: boolean; pinnedAt?: string }>('ChatMessage', { _id: pinnedId })).pinnedAt).toBeTruthy()
  })

  test('[US-63.AC2] chưa có tin ghim hoặc liên kết: mục tương ứng hiển thị trạng thái trống', async ({ context, page }) => {
    const { owner, groupId } = await groupOfTwo()
    await signIn(context, owner)
    await page.goto(`/chat/groups/${groupId}`)
    await dismissGuide(page)
    for (const tab of ['Đã ghim', 'Liên kết']) {
      await page.getByRole('button', { name: `${tab} (0)` }).click()
      await expect(page.getByText('Chưa có mục nào được chia sẻ.')).toBeVisible()
    }
  })

  test('[US-55.AC2] hủy hộp thoại rời nhóm: vẫn là thành viên', async ({ context, page }) => {
    const { friend, groupId } = await groupOfTwo()
    await signIn(context, friend)
    await page.goto(`/chat/groups/${groupId}`)
    await dismissGuide(page)
    await page.getByRole('button', { name: 'Rời nhóm' }).click()
    const prompt = page.getByText('Bạn chắc chắn muốn rời khỏi nhóm này?')
    await prompt.locator('..').getByRole('button', { name: 'Hủy', exact: true }).click()
    await expect(prompt).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Rời nhóm' })).toBeVisible()
    const members = await findDocs<{ status?: string }>('ChatGroupMember', { groupId, userId: friend.user.id })
    expect(members).toHaveLength(1)
    expect(members[0]?.status ?? 'active').not.toMatch(/left|removed/)
  })

  test('[US-70.AC2][US-70.AC3] tạo sự kiện từ tin nhắn: tiêu đề điền sẵn 120 ký tự, hủy thì không tạo gì', async ({ context, page }) => {
    const { owner, api, groupId } = await groupOfTwo()
    const long = `Họp nhóm chuẩn bị báo cáo ${'x'.repeat(150)}`
    await api.post(`/chat/groups/${groupId}/messages`, message(long))
    await signIn(context, owner)
    await page.goto(`/chat/groups/${groupId}`)
    await dismissGuide(page)
    const bubble = page.getByText(long, { exact: true }).last()
    await bubble.hover()
    await page.getByRole('button', { name: 'Tùy chọn tin nhắn' }).last().click()
    await page.route('**/calendar/events/parse-natural-language', (route) => route.fulfill({ status: 503, json: { success: false, code: 'AI_NOT_CONFIGURED', message: 'Chưa có AI' } }))
    await page.getByText('Tạo sự kiện/nhắc việc từ tin nhắn').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByPlaceholder('Thêm tiêu đề sự kiện')).toHaveValue(Array.from(long).slice(0, 120).join(''))
    await dialog.getByRole('button', { name: 'Hủy', exact: true }).click()
    expect(await findDocs('Event', { userId: owner.user.id })).toHaveLength(0)
  })
})
