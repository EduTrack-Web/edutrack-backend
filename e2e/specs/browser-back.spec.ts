import { befriend, expect, seedUser, signIn, test } from '../fixtures.js'

test('nút quay lại của điện thoại: về đúng trang trước, đoạn chat về danh sách', async ({ browser }) => {
  const [me, friend] = [await seedUser(), await seedUser()]
  const { id: conversationId } = await befriend(me.user, friend.user)
  const context = await browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 844 }, hasTouch: true })
  await signIn(context, me)
  const page = await context.newPage()
  await page.goto('/notes')
  await page.goto('/chat')
  await page.locator(`a[href$="/chat/conversations/${conversationId}"]`).first().click()
  await expect(page).toHaveURL(new RegExp(`/chat/conversations/${conversationId}`))
  await page.goBack()
  await expect(page).toHaveURL(/\/chat$/)
  await expect(page.locator(`a[href$="/chat/conversations/${conversationId}"]`).first()).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/notes$/)
  await context.close()
})
