import type { Page } from '@playwright/test'

import { apiAs, expect, insertDoc, seedUser, signIn, test } from '../fixtures.js'

const GAP = 12

const gaps = (page: Page) => page.evaluate(() => {
  const header = document.querySelector('header.glass-header')!.getBoundingClientRect()
  const main = document.querySelector('main')!
  const content = main.firstElementChild!.getBoundingClientRect()
  const area = main.getBoundingClientRect()
  return [header.left - area.left, area.right - header.right, content.left - area.left, area.right - content.right].map(Math.round)
})

test.describe('Khoảng cách hai bên trang', () => {
  for (const width of [390, 1024, 1440, 1920]) {
    test(`${width} px: đầu trang và nội dung mọi trang cách hai bên 12 px`, async ({ browser }) => {
      const admin = await seedUser({ role: 'admin' })
      const note = await (await apiAs(admin)).post('/notes', { title: 'Ghi chú thử' })
      const context = await browser.newContext({ locale: 'vi-VN', viewport: { width, height: 850 } })
      await signIn(context, admin)
      const page = await context.newPage()
      for (const path of ['/dashboard', '/calendar/month', '/notes', '/notes/trash', `/notes/${note.body.data.note.id}`, '/chat', '/chat/contacts', '/account', '/admin']) {
        await page.goto(path)
        await expect(page.locator('header.glass-header')).toBeVisible()
        await expect.poll(() => gaps(page), { message: path }).toEqual([GAP, GAP, GAP, GAP])
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBe(0)
      }
      await context.close()
    })
  }

  test('lịch trên điện thoại: đồng bộ nằm sát cài đặt, cùng cỡ, cùng hàng với ô chọn kiểu xem', async ({ browser }) => {
    const user = await seedUser()
    const id = user.user.id
    await insertDoc('GoogleCalendarIntegration', {
      userId: id, googleSub: id, googleEmail: `${id}@gmail.com`, displayName: 'Minh Google', status: 'connected',
      encryptedAccessToken: 'x', encryptedRefreshToken: 'x', tokenExpiresAt: new Date(Date.now() + 3_600_000),
      syncToGoogleEnabled: true, syncFromGoogleEnabled: true,
    })
    for (const width of [360, 390, 768]) {
      const context = await browser.newContext({ locale: 'vi-VN', viewport: { width, height: 800 } })
      await signIn(context, user)
      const page = await context.newPage()
      await page.goto('/calendar/month')
      const settings = page.getByRole('button', { name: 'Cài đặt lịch' })
      const sync = settings.locator('xpath=preceding-sibling::button[1]')
      const filter = page.getByLabel('Lọc loại mục').first()
      await expect(sync).toBeVisible()
      const [a, b, c] = [(await sync.boundingBox())!, (await settings.boundingBox())!, (await filter.boundingBox())!]
      expect(b.x - (a.x + a.width)).toBeLessThanOrEqual(10)
      expect([a.width, a.height]).toEqual([b.width, b.height])
      expect(a.height).toBeGreaterThanOrEqual(40)
      expect(Math.abs(c.y + c.height / 2 - (b.y + b.height / 2))).toBeLessThanOrEqual(1)
      await context.close()
    }
  })

  test('form sự kiện trên điện thoại: dòng khách mời không tràn ra ngoài', async ({ browser }) => {
    const [owner, guest] = [await seedUser(), await seedUser({ email: `khach.moi.co.dia.chi.rat.dai.${Date.now()}@edutrack.test` })]
    const start = Date.now() + 3_600_000
    const created = await (await apiAs(owner)).post('/calendar/events', {
      title: 'Họp nhóm', entryType: 'event', startDate: new Date(start).toISOString(), endDate: new Date(start + 3_600_000).toISOString(),
      guests: [{ email: guest.user.email }],
    })
    const context = await browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 844 } })
    await signIn(context, owner)
    const page = await context.newPage()
    await page.goto(`/calendar?linkedEventId=${created.body.data.event.id}`)
    const row = page.getByText(guest.user.email, { exact: true }).locator('xpath=..')
    await expect(row).toBeVisible()
    const overflow = await row.evaluate((node) => {
      const parent = node.parentElement!.getBoundingClientRect()
      return Math.max(0, ...[node, ...node.querySelectorAll('*')].map((item) => Math.round(item.getBoundingClientRect().right - parent.right)))
    })
    expect(overflow).toBe(0)
    await context.close()
  })
})
