import type { Browser, Page } from '@playwright/test'

import { apiAs, befriend, expect, insertDoc, latestOtp, seedUser, signIn, test, VALID_PASSWORD } from '../fixtures.js'

const PHONE = { width: 412, height: 760 }

const openPhone = async (browser: Browser, options: { width?: number; language?: 'EN' | 'VI' } = {}) => {
  const context = await browser.newContext({ locale: 'vi-VN', viewport: { ...PHONE, width: options.width ?? PHONE.width }, hasTouch: true, isMobile: true })
  await context.route(/googletagmanager\.com/, (route) => route.abort())
  const page = await context.newPage()
  if (options.language) await page.addInitScript((value) => window.localStorage.setItem('edutrack-language', value), options.language)
  return { context, page }
}

const frame = (page: Page) => page.evaluate(() => {
  window.scrollTo(0, 5_000)
  document.querySelectorAll('header.glass-header ~ *, header.glass-header').forEach((node) => { node.parentElement!.scrollTop = 5_000 })
  const root = document.documentElement
  return {
    pageScroll: Math.round(window.scrollY),
    hiddenHeight: root.scrollHeight - window.innerHeight,
    headerTop: Math.round(document.querySelector('header.glass-header')!.getBoundingClientRect().top),
    gapBelowFooter: Math.round(window.innerHeight - document.querySelector('footer')!.getBoundingClientRect().bottom),
  }
})

const fixedViewportRules = (page: Page) => page.evaluate(() => {
  const found: string[] = []
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule && /(?:^|[^-])\b(?:min-)?height:[^;]*\d(?:l?vh)\b/u.test(rule.style.cssText) && document.querySelector(rule.selectorText)) found.push(rule.cssText)
      if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules)
    }
  }
  for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules)
  return found
})

test.describe('Bố cục trên điện thoại', () => {
  test('trò chuyện: đầu trang luôn hiện, không hở chân trang, kể cả khi mở bàn phím', async ({ browser }) => {
    const [me, friend] = [await seedUser(), await seedUser()]
    const { id } = await befriend(me.user, friend.user)
    for (let index = 1; index <= 30; index += 1) {
      await insertDoc('DirectChatMessage', { conversationId: id, senderId: index % 2 ? me.user.id : friend.user.id, clientMessageId: `tin-nhan-${index}`, content: `Tin số ${index}`, createdAt: new Date(Date.now() - (31 - index) * 60_000) })
    }
    const { context, page } = await openPhone(browser)
    await signIn(context, me)
    const steady = { pageScroll: 0, hiddenHeight: 0, headerTop: 12, gapBelowFooter: 0 }
    for (const path of ['/chat', '/chat/contacts', '/chat/requests', '/chat/settings', `/chat/conversations/${id}`]) {
      await page.goto(path)
      await expect(page.locator('main .content-card').first()).toBeVisible()
      await page.waitForLoadState('networkidle')
      expect(await frame(page), path).toEqual(steady)
      expect(await fixedViewportRules(page), path).toEqual([])
    }
    expect(await page.locator('meta[name=viewport]').getAttribute('content')).toContain('interactive-widget=resizes-content')

    const last = page.locator('[id^=chat-message-]').getByText('Tin số 30', { exact: true })
    await expect(last).toBeInViewport()
    await page.locator('#direct-chat-message-content').tap()
    await page.setViewportSize({ width: PHONE.width, height: 420 })
    await expect(last).toBeInViewport()
    await expect(page.locator('#direct-chat-message-content')).toBeInViewport({ ratio: 1 })
    expect(await frame(page), 'bàn phím mở').toEqual(steady)
    await page.setViewportSize(PHONE)
    await expect(last).toBeInViewport()
    expect(await frame(page), 'bàn phím đóng').toEqual(steady)
    await context.close()
  })

  for (const { width, language, labels } of [
    { width: 360, language: 'VI', labels: { signOut: 'Đăng xuất', skipAll: 'Bỏ qua & Vào trang chủ', skip: 'Bỏ qua bước này', next: 'Tiếp tục', back: 'Quay lại', finish: 'Hoàn tất & Bắt đầu sử dụng' } },
    { width: 412, language: 'EN', labels: { signOut: 'Sign out', skipAll: 'Skip & Go to workspace', skip: 'Skip this step', next: 'Continue', back: 'Back', finish: 'Complete & Get started' } },
  ] as const) {
    test(`thiết lập hồ sơ ${width} px (${language}): đầu trang theo khi cuộn, nút nằm một hàng`, async ({ browser }) => {
      const seeded = await seedUser({ profileCompleted: false })
      const { context, page } = await openPhone(browser, { width, language })
      await signIn(context, seeded)
      await page.goto('/onboarding')
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const sameRow = async (names: string[]) => {
        const boxes = await Promise.all(names.map(async (name) => (await button(name).boundingBox())!))
        const middles = boxes.map((box) => box.y + box.height / 2)
        expect(Math.max(...middles) - Math.min(...middles), names.join(', ')).toBeLessThanOrEqual(1)
        for (const box of boxes) {
          expect(box.height).toBeGreaterThanOrEqual(44)
          expect(box.height).toBeLessThanOrEqual(48)
          expect(box.x).toBeGreaterThanOrEqual(0)
          expect(box.x + box.width).toBeLessThanOrEqual(width)
        }
      }
      const steps = [[labels.skip, labels.next], [labels.back, labels.skip, labels.next], [labels.back, labels.skip, labels.next], [labels.back, labels.finish]]
      for (const [index, names] of steps.entries()) {
        await expect(button(names[0]!)).toBeVisible()
        await sameRow([labels.signOut, labels.skipAll])
        await sameRow(names)
        const state = await frame(page)
        expect(state.headerTop, `bước ${index + 1}`).toBe(12)
        expect(Math.abs(state.gapBelowFooter), `bước ${index + 1}`).toBeLessThanOrEqual(1)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
        expect((await page.locator('footer').boundingBox())!.height).toBeLessThanOrEqual(30)
        if (index === 2) await page.locator('#onboarding-org').fill('Trường thử')
        if (index < 3) await button(labels.next).click()
      }
      await expect(page.locator('header.glass-header img:visible')).toHaveCount(1)
      await page.locator('header.glass-header').getByRole('link', { name: 'EduTrack' }).click()
      await expect(page.getByText('Trường thử', { exact: true })).toBeVisible()
      await context.close()
    })
  }

  test('mọi trang, kể cả quản trị, dùng chung chân trang gọn nằm sát đáy', async ({ browser }) => {
    const admin = await seedUser({ role: 'admin' })
    const note = await (await apiAs(admin)).post('/notes', { title: 'Ghi chú thử' })
    const check = async (page: Page, paths: string[]) => {
      for (const path of paths) {
        await page.goto(path)
        await expect(page.locator('footer'), path).toHaveCount(1)
        await page.waitForLoadState('networkidle')
        const box = await page.locator('footer').evaluate((node) => {
          const rect = node.getBoundingClientRect()
          return { height: rect.height, gap: Math.round(document.documentElement.scrollHeight - window.scrollY - rect.bottom) }
        })
        expect(box.height, path).toBeLessThanOrEqual(path.startsWith('/calendar') && !path.includes('public') ? 48 : 30)
        expect(Math.abs(box.gap), path).toBeLessThanOrEqual(1)
        expect(await fixedViewportRules(page), path).toEqual([])
      }
    }
    const guest = await openPhone(browser)
    await check(guest.page, ['/', '/login', '/register', '/forgot-password', '/privacy-policy', '/terms', '/khong-ton-tai', '/calendar/public/khong-ton-tai'])
    await guest.context.close()
    const signedIn = await openPhone(browser)
    await signIn(signedIn.context, admin)
    await check(signedIn.page, ['/dashboard', '/calendar/month', '/calendar/day', '/notes', '/notes/trash', `/notes/${note.body.data.note.id}`, '/notifications', '/account', '/admin', '/admin/users', '/admin/reports'])
    await signedIn.context.close()
  })
})

test('đổi mật khẩu xong: lời báo theo đúng ngôn ngữ đang chọn', async ({ browser }) => {
  const { user } = await seedUser()
  const { context, page } = await openPhone(browser, { language: 'EN' })
  await page.goto('/forgot-password')
  await page.locator('#email').fill(user.email)
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('#otp')).toBeVisible()
  await page.locator('#otp').fill(await latestOtp(user.email))
  await page.locator('#newPassword').fill(`${VALID_PASSWORD}9`)
  await page.locator('#confirmPassword').fill(`${VALID_PASSWORD}9`)
  await page.locator('form button[type=submit]').click()
  const main = page.locator('main')
  await expect(main.getByText('Password reset successfully. Please sign in again.')).toBeVisible()
  await expect(main).not.toContainText('thành công')
  await page.getByRole('button', { name: /VI$/ }).click()
  await expect(main.getByText('Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.')).toBeVisible()
  await context.close()
})

test('tổng quan của tài khoản mới: ngày lễ và lịch hệ thống của Google không tính là sự kiện', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const range = '?startDate=2026-12-31&endDate=2027-01-07'
  const upcoming = async () => (await api.get(`/dashboard/stats${range}`)).body.data.upcomingEvents.value
  const listed = await api.get(`/dashboard/upcoming-events${range}`)
  expect(JSON.stringify(listed.body.data)).toContain('holiday')
  expect(await upcoming()).toBe(0)

  const google = (googleCalendarId: string, title: string) => insertDoc('Event', {
    userId: seeded.user.id, entryType: 'event', title, isAllDay: true, syncOrigin: 'google', googleCalendarId, googleEventId: title,
    startDate: new Date('2027-01-02T00:00:00+07:00'), endDate: new Date('2027-01-02T23:59:00+07:00'),
    googleSource: { accountEmail: seeded.user.email, calendarName: title, calendarColor: '#123456', accessRole: 'reader' },
  })
  await google('vi.vietnamese#holiday@group.v.calendar.google.com', 'Lễ của Google')
  await google('ht3jlfaac5lfd6263ulfh4tql8@group.calendar.google.com', 'Trăng tròn')
  expect(await upcoming()).toBe(0)
  await google(seeded.user.email, 'Hẹn trong lịch Google của tôi')
  expect(await upcoming()).toBe(1)

  await page.goto('/dashboard')
  await expect(page.getByText('Lễ của Google')).toHaveCount(0)
  await expect(page.getByText('Trăng tròn')).toHaveCount(0)
})
