import { randomUUID } from 'node:crypto'

import { apiAs, befriend, expect, seedUser, test } from '../fixtures.js'

test('đường dẫn không tồn tại hiện trang 404 khi đã và chưa đăng nhập', async ({ page, member }) => {
  for (const current of [page, member.page]) {
    await current.goto('/duong-dan-khong-co')
    await expect(current.getByRole('heading', { name: 'Không tìm thấy trang' })).toBeVisible()
  }
  await member.page.getByRole('link', { name: 'Về trang chính' }).click()
  await expect(member.page).toHaveURL(/dashboard/)
})

test('khung trò chuyện nhóm và trực tiếp báo mất kết nối rồi tự ẩn', async ({ member: { page, seeded } }) => {
  const friend = await seedUser()
  const third = await seedUser()
  await befriend(seeded.user, friend.user)
  await befriend(seeded.user, third.user)
  const api = await apiAs(seeded)
  const group = await api.post('/chat/groups', { name: `Nhóm mất mạng ${randomUUID().slice(0, 6)}`, participantIds: [friend.user.id, third.user.id] })
  const direct = await api.post('/chat/direct-conversations/self', {})
  const paths = [
    `/chat/groups/${group.body.data.group.id as string}`,
    `/chat/conversations/${direct.body.data.conversation.id as string}`,
  ]
  const banner = page.getByText('Mất kết nối, đang thử lại…')

  for (const path of paths) {
    await page.goto(path)
    await expect(page.getByRole('textbox').last()).toBeVisible()
    await expect(banner).toHaveCount(0)
    // Ngắt mạng lúc socket còn đang bắt tay thì chưa có sự kiện mất kết nối, nên nối lại rồi ngắt lần nữa.
    await expect(async () => {
      await page.context().setOffline(false)
      await page.waitForTimeout(1_000)
      await page.context().setOffline(true)
      await expect(banner).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    await page.context().setOffline(false)
    await expect(banner).toHaveCount(0)
  }
})
