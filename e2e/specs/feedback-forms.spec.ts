import type { Locator, Page } from '@playwright/test'

import { apiAs, befriend, expect, findOne, seedUser, signIn, test, updateDocs } from '../fixtures.js'

const TRANSPARENT_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const hour = 3_600_000
const slot = (start: Date) => ({ startDate: start.toISOString(), endDate: new Date(start.getTime() + hour).toISOString() })
const slowDownEvents = (page: Page) => page.route(/\/api\/v1\/calendar\/events(\?.*)?$/, async (route) => {
  if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 1_500))
  await route.continue()
})
const expectInsideScreen = async (page: Page, target: Locator) => {
  await expect(target).toBeVisible()
  await expect.poll(async () => {
    const box = (await target.boundingBox())!
    const view = page.viewportSize()!
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height
  }).toBe(true)
}
const expectNoSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

test('rời ghi chú chưa lưu: chọn Lưu thì lưu xong và sang đúng trang đã chọn', async ({ member: { page, seeded } }) => {
  const id = (await (await apiAs(seeded)).post('/notes', { title: 'Ghi chú thử' })).body.data.note.id as string
  await page.goto(`/notes/${id}`)
  await expect(page.getByRole('button', { name: 'Lưu', exact: true })).toHaveCount(0)
  await page.locator('.ProseMirror').click()
  await page.keyboard.type('Lưu rồi mới đi')
  await page.getByRole('link', { name: 'Lịch trình' }).first().click()
  await page.getByRole('dialog', { name: 'Nội dung chưa được lưu' }).getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page).toHaveURL(/\/calendar/)
  expect(JSON.stringify((await findOne<{ content: unknown }>('Note', { _id: id })).content)).toContain('Lưu rồi mới đi')
})

test('xóa sự kiện: hộp thoại đóng thì sự kiện đã biến mất khỏi lịch', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const now = new Date()
  const single = await api.post('/calendar/events', { title: 'Buổi sẽ xóa', entryType: 'event', ...slot(new Date(now.getFullYear(), now.getMonth(), 10, 9)) })
  expect(single.status, JSON.stringify(single.body)).toBe(201)
  const weekly = await api.post('/calendar/events', {
    title: 'Buổi hằng tuần', entryType: 'event', recurrence: { frequency: 'weekly', interval: 1, count: 3 },
    ...slot(new Date(now.getFullYear(), now.getMonth(), 1, 9)),
  })
  expect(weekly.status, JSON.stringify(weekly.body)).toBe(201)
  await slowDownEvents(page)
  await page.goto('/calendar/month')

  const chip = page.locator('main [draggable]').filter({ hasText: 'Buổi sẽ xóa' })
  await chip.first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Xóa sự kiện' }).click()
  await page.getByRole('button', { name: 'Xác nhận xóa' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await chip.count()).toBe(0)

  const series = page.locator('main [draggable]').filter({ hasText: 'Buổi hằng tuần' })
  await expect(series).toHaveCount(3)
  await series.nth(1).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Xóa sự kiện' }).click()
  await page.getByRole('radio', { name: /Chỉ/ }).check()
  await page.getByRole('button', { name: 'Xóa', exact: true }).last().click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await series.count()).toBe(2)
})

test.describe('Biểu mẫu dài trên điện thoại', () => {
  test.use({ viewport: { width: 390, height: 700 } })

  test('tạo sự kiện và nhiệm vụ: lưu khi thiếu tiêu đề thì cuộn lên và đặt con trỏ vào ô tiêu đề', async ({ member: { page } }) => {
    await page.goto('/calendar')
    await page.getByRole('button', { name: 'Tạo mới sự kiện' }).click()
    const dialog = page.getByRole('dialog').first()
    const description = dialog.getByPlaceholder(/Thêm nội dung mô tả/)
    const save = dialog.getByRole('button', { name: 'Lưu', exact: true })
    await expect(dialog.getByPlaceholder('Thêm tiêu đề sự kiện...')).toBeFocused()
    for (const placeholder of ['Thêm tiêu đề sự kiện...', 'Thêm tiêu đề nhiệm vụ...']) {
      const title = dialog.getByPlaceholder(placeholder)
      await description.scrollIntoViewIfNeeded()
      await expect(title).not.toBeInViewport()
      await save.click()
      await expect(title).toBeFocused()
      await expect(title).toBeInViewport()
      await expect(dialog.getByText('Vui lòng nhập tiêu đề')).toBeInViewport()
      if (placeholder.includes('sự kiện')) await dialog.getByRole('button', { name: 'Nhiệm vụ & Deadline' }).click()
    }
    await dialog.getByPlaceholder('Thêm tiêu đề nhiệm vụ...').fill('Có tiêu đề')
    await description.fill('a'.repeat(2_001))
    await dialog.getByPlaceholder('Thêm tiêu đề nhiệm vụ...').scrollIntoViewIfNeeded()
    await save.click()
    await expect(description).toBeFocused()
    await expect(description).toBeInViewport()
    await expect(dialog.locator('#event-description-error')).toBeVisible()
  })

  test('tạo lịch: mốc nhắc bị trùng thì hiện lỗi và cuộn tới đúng chỗ', async ({ member: { page } }) => {
    await page.goto('/calendar')
    await page.getByRole('button', { name: 'Tạo lịch mới' }).first().click()
    const form = page.locator('form').filter({ has: page.locator('#category-name') })
    await form.locator('#category-name').fill('Lịch thử')
    await form.getByRole('button', { name: 'Thêm mốc nhắc' }).click()
    const amounts = form.getByRole('spinbutton', { name: 'Số lượng thời gian' })
    await amounts.last().fill(await amounts.first().inputValue())
    await form.locator('#category-name').scrollIntoViewIfNeeded()
    await form.getByRole('button', { name: 'Tạo lịch' }).click()
    await expect(form.locator('[data-form-error]')).toBeInViewport()
  })

  test('tạo và chỉnh sửa lịch: bỏ trống tên rồi lưu ở cuối form thì quay về ô tên lịch', async ({ member: { page } }) => {
    await page.goto('/calendar')
    const form = page.locator('form').filter({ has: page.locator('#category-name') })
    const name = form.locator('#category-name')
    const saveFromBottom = async (button: string) => {
      await form.getByText('Chia sẻ với người dùng khác').or(form.getByPlaceholder(/email/i)).last().scrollIntoViewIfNeeded()
      await expect(name).not.toBeInViewport()
      await form.getByRole('button', { name: button }).click()
      await expect(name).toBeFocused()
      await expect(name).toBeInViewport()
      await expect(form.locator('#category-name-error')).toBeInViewport()
    }
    await page.getByRole('button', { name: 'Tạo lịch mới' }).first().click()
    await saveFromBottom('Tạo lịch')
    await page.getByRole('button', { name: 'Đóng', exact: true }).click()
    await page.getByRole('button', { name: 'Tùy chọn lịch Lịch của tôi' }).click()
    await page.getByRole('button', { name: 'Chỉnh sửa lịch' }).click()
    await expect(name).toHaveValue('Lịch của tôi')
    await name.fill('')
    await saveFromBottom('Lưu thay đổi')
  })

  test('hồ sơ: bỏ trống họ tên rồi bấm Lưu ở cuối trang thì quay về ô họ tên', async ({ member: { page } }) => {
    await page.goto('/account')
    await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click()
    await expectNoSidewaysScroll(page)
    const fullName = page.locator('#fullName')
    await fullName.fill('')
    await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
    await expect(fullName).toBeFocused()
    await expect(fullName).toBeInViewport()
  })
})

test('khung thông báo và menu tùy chọn lịch nằm trọn màn hình điện thoại, máy tính bảng', async ({ member: { page } }) => {
  for (const width of [360, 440, 820]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/calendar')
    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    await expectInsideScreen(page, page.locator('.glass-panel').filter({ hasText: 'Thông báo học tập' }))
    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    const options = page.getByRole('button', { name: 'Tùy chọn lịch Nhiệm vụ & Deadline' })
    await options.click()
    const menu = page.locator('div.absolute').filter({ hasText: 'Chỉ hiện lịch này' }).last()
    await expectInsideScreen(page, menu)
    const [button, panel] = [(await options.boundingBox())!, (await menu.boundingBox())!]
    expect(Math.abs(button.x + button.width - (panel.x + panel.width))).toBeLessThan(24)
    await expectNoSidewaysScroll(page)
  }
})

test('chia sẻ sự kiện: mặc định ngày mới nhất trước, đổi được sang ngày cũ nhất trước', async ({ member: { page, seeded } }) => {
  const friend = await seedUser()
  const conversation = await befriend(seeded.user, friend.user)
  const api = await apiAs(seeded)
  for (const [title, days] of [['Giữa', 1], ['Quá khứ', -20], ['Tương lai', 40]] as const) {
    expect((await api.post('/calendar/events', { title, entryType: 'event', ...slot(new Date(Date.now() + days * 24 * hour)) })).status).toBe(201)
  }
  await page.goto(`/chat/conversations/${conversation.id}`)
  await page.getByRole('button', { name: 'Đã hiểu' }).click()
  await page.getByRole('button', { name: 'Mở tiện ích cuộc trò chuyện' }).click()
  await page.getByRole('menuitem', { name: 'Chia sẻ sự kiện lịch' }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: 'Chia sẻ sự kiện vào trò chuyện' })
  await expect(dialog.getByRole('listitem')).toHaveText([/Tương lai/, /Giữa/, /Quá khứ/])
  await dialog.getByRole('button', { name: 'Sắp xếp theo ngày' }).click()
  await page.getByRole('option', { name: 'Ngày cũ nhất trước' }).click()
  await expect(dialog.getByRole('listitem')).toHaveText([/Quá khứ/, /Giữa/, /Tương lai/])
})

test('ảnh đại diện nền trong suốt: nền trắng ở giao diện sáng, nền đen ở giao diện tối', async ({ context, page }) => {
  const seeded = await seedUser()
  await updateDocs('User', { _id: seeded.user.id }, { avatarUrl: TRANSPARENT_PNG })
  await signIn(context, seeded)
  await page.goto('/account')
  const avatars = page.locator(`img[src="${TRANSPARENT_PNG}"]`)
  await expect(avatars).toHaveCount(2)
  const backgrounds = () => avatars.evaluateAll((images) => images.map((image) => getComputedStyle(image).backgroundColor))
  await page.evaluate(() => localStorage.setItem('edutrack-theme', 'light'))
  await page.reload()
  await expect.poll(backgrounds).toEqual(['rgb(255, 255, 255)', 'rgb(255, 255, 255)'])
  await page.getByRole('button', { name: /giao diện tối|chế độ tối/i }).click()
  await expect.poll(backgrounds).toEqual(['rgb(0, 0, 0)', 'rgb(0, 0, 0)'])
})
