import { apiAs, expect, findDocs, insertDoc, test, updateDocs } from '../fixtures.js'

const linkGoogle = async (userId: string, syncToGoogleEnabled = true) => {
  const email = `gg-${userId}@gmail.com`
  const account = await insertDoc<{ _id: string }>('GoogleCalendarIntegration', {
    userId, googleSub: userId, googleEmail: email, displayName: 'Minh Google', status: 'connected',
    encryptedAccessToken: 'x', encryptedRefreshToken: 'x', tokenExpiresAt: new Date(Date.now() + 3_600_000),
    syncToGoogleEnabled, syncFromGoogleEnabled: true,
  })
  const calendar = await insertDoc<{ _id: string }>('GoogleCalendar', {
    userId, integrationId: account._id, googleCalendarId: email, summary: email, accessRole: 'owner',
    isPrimary: true, isSelected: true, isVisible: true, backgroundColor: '#0B8043', syncStatus: 'active', syncToken: 't',
  })
  return { email, calendarId: calendar._id }
}

const todayAt = (hourUtc: number) => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc)).toISOString()
}

test.describe('Lịch Google trong EduTrack', () => {
  test('sidebar hiện tên Gmail, địa chỉ và "Lịch của tôi"; tạo sự kiện chỉ chọn lịch EduTrack', async ({ member: { page, seeded } }) => {
    const { email } = await linkGoogle(seeded.user.id)
    await page.goto('/calendar/month')
    await expect(page.getByText('Minh Google').first()).toBeVisible()
    await expect(page.getByText(email).first()).toBeVisible()
    await expect(page.getByTitle('Lịch của tôi').first()).toBeVisible()
    await expect(page.getByTitle('Đồng bộ hai chiều giữa EduTrack và Google')).toHaveText('ET ⇄ GG')
    await page.getByTitle('Lịch của tôi').last().scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'reports/playwright/google-sidebar.png' })

    await page.getByRole('button', { name: `Tùy chọn tài khoản ${email}` }).click()
    await page.getByRole('button', { name: /^Chỉnh sửa lịch/ }).click()
    const picker = page.getByRole('dialog')
    await expect(picker.getByText('Minh Google')).toBeVisible()
    await expect(picker.getByText(email, { exact: true })).toBeVisible()
    await expect(picker.getByText('Lịch của tôi', { exact: true })).toBeVisible()
    await page.screenshot({ path: 'reports/playwright/google-select.png' })
    await picker.getByRole('button', { name: 'Hủy' }).click()

    await page.getByRole('button', { name: 'Tạo mới sự kiện' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Lịch của tôi', exact: true }).click()
    await expect(dialog.getByRole('option', { name: /Lịch của tôi/ })).toHaveCount(1)
    await expect(dialog.getByRole('option', { name: /Minh Google/ })).toHaveCount(0)
  })

  test('sự kiện lấy từ Google: hiện lịch của tài khoản và không đổi lịch được', async ({ member: { page, seeded } }) => {
    const { email } = await linkGoogle(seeded.user.id)
    const api = await apiAs(seeded)
    const created = await api.post('/calendar/events', { title: 'Họp trên Google', entryType: 'event', startDate: todayAt(2), endDate: todayAt(3) })
    await updateDocs('Event', { _id: created.body.data.event.id }, { syncOrigin: 'google', calendarId: null, googleSource: { accountEmail: email, calendarColor: '#0B8043', calendarName: email } })
    await page.goto('/calendar/list')
    await page.getByRole('button', { name: /^(Sửa|Chỉnh sửa)/ }).first().click()
    await expect(page.getByRole('dialog').getByText('Lịch của tôi · Minh Google')).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('button', { name: /Lịch của tôi/ })).toHaveCount(0)
  })

  test('tắt EduTrack ➔ Google: hộp thoại xóa báo chỉ xóa trên EduTrack', async ({ member: { page, seeded } }) => {
    const { email } = await linkGoogle(seeded.user.id, false)
    const api = await apiAs(seeded)
    const created = await api.post('/calendar/events', { title: 'Sự kiện tắt đẩy', entryType: 'event', startDate: todayAt(2), endDate: todayAt(3) })
    const id = created.body.data.event.id as string
    await updateDocs('Event', { _id: id }, { syncOrigin: 'google', googleSource: { accountEmail: email, calendarColor: '#0B8043', calendarName: email } })
    await page.goto('/calendar/list')
    await page.getByRole('button', { name: /^Xóa/ }).first().click()
    await expect(page.getByRole('dialog').getByText('Sự kiện chỉ bị xóa trên EduTrack')).toBeVisible()
  })

  test('sao chép sự kiện mang theo liên kết ghi chú của bản gốc', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const created = await api.post('/calendar/events', { title: 'Có ghi chú', entryType: 'event', startDate: todayAt(2), endDate: todayAt(3) })
    const eventId = created.body.data.event.id as string
    const note = await api.post(`/notes/events/${eventId}/linked-notes`, { eventPermission: 'view', title: 'Ghi chú thử' })
    expect(note.status, JSON.stringify(note.body)).toBe(201)
    const noteId = note.body.data.note.id as string
    await page.goto('/calendar/list')
    await page.getByRole('button', { name: 'Sao chép', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: /Ghi chú liên quan\s*1/ })).toBeVisible()
    await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect.poll(async () => (await findDocs('NoteEventLink', { noteId })).length).toBe(2)
  })
})
