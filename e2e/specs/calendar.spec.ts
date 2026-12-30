import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, findOne, insertDoc, seedUser, signIn, test, updateDocs } from '../fixtures.js'

const settings = { timeZone: 'Asia/Ho_Chi_Minh', defaultDurationMinutes: 60, reminders: [], archived: false, privacy: 'private' }
const slot = (day: number, extraDays = 0) => {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day + extraDays, 2))
  return { startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString() }
}
const dayCell = (page: Page, day: number) => page.locator('div.group.relative').filter({ hasText: new RegExp(`^${day}(?!\\d)`) }).first()
const chip = (page: Page, title: string) => page.locator('[draggable]').filter({ hasText: title }).first()

test.describe('Phân hệ Quản lý lịch trình', () => {
  test('[US-19.AC1] kéo thả sự kiện ở chế độ Tháng giữ thời lượng, hoàn tác đưa về ngày cũ', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const created = await api.post('/calendar/events', { title: 'Kéo thả tháng', entryType: 'event', ...slot(15) })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.data.event.id as string
    await page.goto('/calendar/month')
    await chip(page, 'Kéo thả tháng').dragTo(dayCell(page, 18))
    const moved = slot(18)
    await expect.poll(async () => new Date((await findOne<{ startDate: string }>('Event', { _id: id })).startDate).toISOString()).toBe(moved.startDate)
    const after = await findOne<{ startDate: string; endDate: string }>('Event', { _id: id })
    expect(new Date(after.endDate).getTime() - new Date(after.startDate).getTime()).toBe(3_600_000)
    await page.getByRole('button', { name: 'Hoàn tác', exact: true }).click()
    await expect.poll(async () => new Date((await findOne<{ startDate: string }>('Event', { _id: id })).startDate).toISOString()).toBe(slot(15).startDate)
  })

  test('[US-19.AC1] kéo nhiệm vụ dời hạn chót tương ứng', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const { startDate, endDate } = slot(15)
    const deadline = new Date(new Date(startDate).getTime() + 2 * 3_600_000).toISOString()
    const created = await api.post('/calendar/events', { title: 'Nhiệm vụ kéo', entryType: 'task', startDate, endDate, deadline })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.data.event.id as string
    await page.goto('/calendar/month')
    await chip(page, 'Nhiệm vụ kéo').dragTo(dayCell(page, 17))
    const expected = new Date(new Date(deadline).getTime() + 2 * 86_400_000).toISOString()
    await expect.poll(async () => new Date((await findOne<{ deadline: string }>('Event', { _id: id })).deadline).toISOString()).toBe(expected)
  })

  test('[US-19.AC3] kéo một lần của chuỗi lặp mở hộp thoại chọn phạm vi, chưa đổi dữ liệu', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const created = await api.post('/calendar/events', { title: 'Chuỗi kéo', entryType: 'event', ...slot(15), recurrence: { frequency: 'daily', interval: 1, count: 3 } })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    await page.goto('/calendar/month')
    await chip(page, 'Chuỗi kéo').dragTo(dayCell(page, 20))
    await expect(page.getByRole('dialog')).toBeVisible()
    const stored = await findOne<{ startDate: string }>('Event', { _id: created.body.data.event.id })
    expect(new Date(stored.startDate).toISOString()).toBe(slot(15).startDate)
  })

  test('[US-19.AC4] sự kiện Google chỉ đọc không kéo thả được', async ({ member: { page, seeded } }) => {
    await insertDoc('Event', { userId: seeded.user.id, title: 'Google chỉ đọc', entryType: 'event', ...slot(16), isGoogleReadOnly: true, syncOrigin: 'google', recurrence: { frequency: 'none' } })
    await page.goto('/calendar/month')
    const readOnly = page.locator('[draggable]').filter({ hasText: 'Google chỉ đọc' }).first()
    await expect(readOnly).toHaveAttribute('draggable', 'false')
  })

  test('[US-18.AC3] lọc Nhiệm vụ chỉ còn nhiệm vụ, ẩn sự kiện và ngày lễ', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    await api.post('/calendar/events', { title: 'Sự kiện lọc', entryType: 'event', ...slot(16) })
    await api.post('/calendar/events', { title: 'Nhiệm vụ lọc', entryType: 'task', ...slot(16) })
    await page.goto('/calendar/month')
    await expect(page.getByText('Sự kiện lọc')).toBeVisible()
    const holiday = page.getByText('Tết Dương lịch').first()
    await expect(holiday).toBeVisible()
    await page.getByRole('button', { name: 'Nhiệm vụ', exact: true }).click()
    await expect(page.getByText('Nhiệm vụ lọc')).toBeVisible()
    await expect(page.getByText('Sự kiện lọc')).toHaveCount(0)
    await expect(page.getByText('Tết Dương lịch')).toHaveCount(0)
  })

  test('[US-18.AC4][US-18.AC5] chỉ hiện một lịch sở hữu, rồi hiện lại tất cả', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const work = (await api.post('/calendar/categories', { name: 'Lịch Công Việc', color: '#2563EB', settings })).body.data.category.id
    const study = (await api.post('/calendar/categories', { name: 'Lịch Học Tập', color: '#16A34A', settings })).body.data.category.id
    await api.post('/calendar/events', { title: 'Việc A', entryType: 'event', calendarId: work, ...slot(16) })
    await api.post('/calendar/events', { title: 'Bài B', entryType: 'event', calendarId: study, ...slot(16) })
    await page.goto('/calendar/month')
    await expect(page.getByText('Việc A')).toBeVisible()
    await page.getByText('Lịch Công Việc', { exact: true }).first().hover()
    await page.getByRole('button', { name: /Tùy chọn.*Lịch Công Việc|Lịch Công Việc.*tùy chọn/i }).click()
    await page.getByRole('menuitem', { name: 'Chỉ hiện lịch này' }).or(page.getByRole('button', { name: 'Chỉ hiện lịch này' })).click()
    await expect(page.getByText('Việc A')).toBeVisible()
    await expect(page.getByText('Bài B')).toHaveCount(0)
    await page.getByText('Lịch Công Việc', { exact: true }).first().hover()
    await page.getByRole('button', { name: /Tùy chọn.*Lịch Công Việc|Lịch Công Việc.*tùy chọn/i }).click()
    await page.getByRole('menuitem', { name: 'Hiện tất cả các lịch' }).or(page.getByRole('button', { name: 'Hiện tất cả các lịch' })).click()
    await expect(page.getByText('Bài B')).toBeVisible()
  })

  test('lịch mới luôn tự hiển thị khi tạo từ thanh bên hoặc kèm sự kiện; lịch đang ẩn vẫn ẩn', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const hidden = (await api.post('/calendar/categories', { name: 'Lịch Đang Ẩn', color: '#2563EB', settings })).body.data.category.id
    await api.post('/calendar/events', { title: 'Việc ẩn', entryType: 'event', calendarId: hidden, ...slot(16) })
    await page.goto('/calendar/month')
    await expect(page.getByText('Việc ẩn')).toBeVisible()
    const label = (name: string) => page.locator('label').filter({ hasText: name }).first()
    const toggle = (name: string) => label(name).getByRole('checkbox')
    await label('Lịch Đang Ẩn').click()
    await expect(page.getByText('Việc ẩn')).toHaveCount(0)

    await page.getByRole('button', { name: 'Tạo lịch mới' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder(/Ví dụ: Lịch học kỳ 1/).fill('Lịch Vừa Tạo')
    await dialog.getByRole('button', { name: 'Tạo lịch', exact: true }).click()
    await expect(toggle('Lịch Vừa Tạo')).toBeChecked()
    await expect(toggle('Lịch Đang Ẩn')).not.toBeChecked()

    const fromEvent = (await api.post('/calendar/categories', { name: 'Lịch Từ Nơi Khác', color: '#16A34A', settings })).body.data.category.id
    await api.post('/calendar/events', { title: 'Việc mới', entryType: 'event', calendarId: fromEvent, ...slot(17) })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('edutrack-calendar-refresh')))
    await expect(toggle('Lịch Từ Nơi Khác')).toBeChecked()
    await expect(page.getByText('Việc mới')).toBeVisible()
    await expect(page.getByText('Việc ẩn')).toHaveCount(0)
  })

  test('[US-24.AC2] đổi ngày bắt đầu tuần rồi Hủy: cấu hình cũ giữ nguyên', async ({ member: { page } }) => {
    await page.goto('/calendar/month')
    const firstHeader = async () => (await page.getByText(/^(T2|CN)$/).first().innerText()).trim()
    const before = await firstHeader()
    await page.getByRole('button', { name: 'Cài đặt lịch' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(before === 'T2' ? 'Chủ nhật' : 'Thứ Hai', { exact: true }).click()
    await dialog.getByRole('button', { name: 'Hủy', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(await firstHeader()).toBe(before)
    await page.reload()
    expect(await firstHeader()).toBe(before)
  })

  test('[US-34.AC2] thành viên hủy hộp thoại rời lịch: vẫn giữ quyền truy cập', async ({ context, page }) => {
    const owner = await seedUser()
    const member = await seedUser()
    const api = await apiAs(owner)
    const shared = await api.post('/calendar/categories', { name: 'Lịch Nhóm Chung', color: '#2563EB', settings, sharedWith: [{ email: member.user.email, role: 'viewer' }] })
    const categoryId = shared.body.data.category.id as string
    await signIn(context, member)
    await page.goto('/calendar/month')
    await page.getByText('Lịch Nhóm Chung', { exact: true }).first().hover()
    await page.getByRole('button', { name: /Tùy chọn.*Lịch Nhóm Chung|Lịch Nhóm Chung.*tùy chọn/i }).click()
    await page.getByRole('button', { name: 'Xem thông tin lịch' }).click()
    await page.getByRole('button', { name: 'Rời lịch', exact: true }).click()
    const confirm = page.getByRole('dialog').filter({ hasText: 'Xác nhận rời khỏi lịch' })
    await confirm.getByRole('button', { name: 'Hủy', exact: true }).click()
    await expect(confirm).toHaveCount(0)
    const category = await findOne<{ sharedWith: Array<{ email: string }> }>('CalendarCategory', { _id: categoryId })
    expect(category.sharedWith.map((s) => s.email)).toContain(member.user.email)
  })

  test('[US-23.AC2] khách hủy hộp thoại rời sự kiện: trạng thái tham gia giữ nguyên', async ({ context, page }) => {
    const owner = await seedUser()
    const guest = await seedUser()
    const created = await (await apiAs(owner)).post('/calendar/events', { title: 'Sự kiện có khách', entryType: 'event', ...slot(16), guests: [{ email: guest.user.email }] })
    const id = created.body.data.event.id as string
    const rsvp = await (await apiAs(guest)).patch(`/calendar/events/${id}/invitations/me`, { status: 'accepted' })
    expect(rsvp.status, JSON.stringify(rsvp.body)).toBe(200)
    const status = async () => (await findOne<{ guests: Array<{ email: string; status: string }> }>('Event', { _id: id })).guests.find((g) => g.email === guest.user.email)?.status
    const before = await status()
    await signIn(context, guest)
    await page.goto('/calendar/month')
    await page.getByText('Sự kiện có khách').first().click()
    await page.getByRole('button', { name: 'Rời khỏi sự kiện' }).click()
    await page.getByRole('dialog').last().getByRole('button', { name: 'Hủy', exact: true }).click()
    expect(await status()).toBe(before)
    await expect(page.getByRole('button', { name: 'Rời khỏi sự kiện' })).toBeVisible()
  })
})

test('Sao chép sự kiện qua đêm giữ nguyên giờ và chuyển sang hôm nay', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const now = new Date()
  const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 11)).toISOString()
  const endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 22)).toISOString()
  const created = await api.post('/calendar/events', { title: 'Ca đêm', entryType: 'event', startDate, endDate })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  await page.goto('/calendar/list')
  await page.getByRole('button', { name: 'Sao chép', exact: true }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect.poll(async () => (await findDocs('Event', { title: 'Bản sao - Ca đêm' })).length).toBe(1)
  const copy = await findOne<{ startDate: string; endDate: string }>('Event', { title: 'Bản sao - Ca đêm' })
  const local = (value: string) => new Date(value).toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
  expect(local(copy.startDate)).toBe(`${day(0)} 18:00:00`)
  expect(local(copy.endDate)).toBe(`${day(1)} 05:00:00`)
})

test('Xóa sự kiện lấy từ Google chỉ hỏi Xóa hay Hủy', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const created = await api.post('/calendar/events', { title: 'Sự kiện Google', entryType: 'event', ...slot(15) })
  const id = created.body.data.event.id as string
  await updateDocs('Event', { _id: id }, { syncOrigin: 'google', googleEventId: 'g-e2e' })
  await page.goto('/calendar/list')
  await page.getByRole('button', { name: /^Xóa/ }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Bạn chắc chắn muốn xóa?')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Hủy' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Xóa', exact: true }).click()
  await expect.poll(async () => (await findDocs('Event', { _id: id })).length).toBe(0)
})

test.describe('Lịch trên điện thoại', () => {
  test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true })

  test('nút + nổi: mờ khi không chạm, rõ lại khi chạm, không che phần cuối trang và mở được biểu mẫu', async ({ member: { page } }) => {
    await page.goto('/calendar')
    const create = page.getByRole('button', { name: 'Tạo mới sự kiện' })
    await expect(create).toHaveCount(1)
    await expect(create).toBeInViewport({ ratio: 1 })
    await expect(create).toHaveCSS('opacity', '0.35')
    await page.touchscreen.tap(8, 200)
    await expect(create).toHaveCSS('opacity', '1')

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(create).toBeInViewport({ ratio: 1 })
    const overlapped = await create.evaluate((button) => {
      const own = button.getBoundingClientRect()
      return [document.querySelector('main main'), ...document.querySelectorAll('footer > *')].some((element) => {
        const box = element?.getBoundingClientRect()
        return !box || (box.bottom > own.top && box.top < own.bottom && box.right > own.left)
      })
    })
    expect(overlapped).toBe(false)
    await create.click()
    await expect(page.getByPlaceholder('Thêm tiêu đề sự kiện')).toBeVisible()
  })

  test('hàng chọn kiểu xem, bộ lọc và cài đặt lấp đầy chiều ngang', async ({ member: { page } }) => {
    await page.goto('/calendar')
    const settings = page.getByRole('button', { name: 'Cài đặt lịch' })
    await expect(settings).toBeVisible()
    const [view, filter, last] = await settings.evaluate((button) =>
      ['Chế độ xem lịch', 'Lọc loại mục'].map((label) => document.querySelector(`main main [aria-label="${label}"]`)).concat(button)
        .map((element) => {
          const { left, right, top } = element?.getBoundingClientRect() ?? new DOMRect()
          return { left, right, top }
        }))
    expect(view?.top).toBe(last?.top)
    expect(filter!.left - view!.right).toBeLessThan(10)
    expect(last!.left - filter!.right).toBeLessThan(10)
  })
})
