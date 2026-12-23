import type { Page } from '@playwright/test'

import { apiAs, expect, findOne, insertDoc, seedUser, signIn, test } from '../fixtures.js'

const settings = { timeZone: 'Asia/Ho_Chi_Minh', defaultDurationMinutes: 60, reminders: [], archived: false, privacy: 'private' }
/** 09:00–10:00 giờ Việt Nam của ngày `day` trong tháng hiện tại. */
const slot = (day: number, extraDays = 0) => {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day + extraDays, 2))
  return { startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString() }
}
/** Ô ngày trong chế độ Tháng; chọn ngày 15–20 để không trùng ô của tháng trước/sau. */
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
