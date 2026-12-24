import { apiAs, expect, findDocs, findOne, insertDoc, test, updateDocs } from '../fixtures.js'

/** Tài khoản Google giả trong database: máy chủ kiểm thử không gọi Google, chỉ kiểm tra giao diện và dữ liệu xếp hàng. */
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
  test('sidebar hiện tên Gmail, địa chỉ và "Lịch của tôi"; tạo sự kiện chọn được lịch Google', async ({ member: { page, seeded } }) => {
    const { email, calendarId } = await linkGoogle(seeded.user.id)
    await page.goto('/calendar/month')
    await expect(page.getByText('Minh Google').first()).toBeVisible()
    await expect(page.getByText(email).first()).toBeVisible()
    await expect(page.getByTitle('Lịch của tôi').first()).toBeVisible()
    await expect(page.getByTitle('Đồng bộ hai chiều giữa EduTrack và Google')).toHaveText('ET ⇄ GG')
    await page.getByTitle('Lịch của tôi').last().scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'reports/playwright/google-sidebar.png' })

    // Hộp chọn lịch: tài khoản hiện tên và Gmail, lịch chính chưa đổi tên là "Lịch của tôi".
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
    await dialog.getByPlaceholder(/tiêu đề/i).first().fill('Họp trên Google')
    await dialog.getByRole('button', { name: 'EduTrack Lịch của tôi', exact: true }).click()
    await dialog.getByRole('option', { name: /Lịch của tôi.*Minh Google/ }).click()
    // Màu sự kiện đi theo màu của lịch Google vừa chọn.
    await expect(dialog.getByTitle('Tùy chỉnh màu sắc thẻ sự kiện').locator('span').first()).toHaveCSS('background-color', 'rgb(11, 128, 67)')
    await page.screenshot({ path: 'reports/playwright/google-create.png' })
    await dialog.getByRole('button', { name: /^(Lưu|Tạo)$/ }).click()
    await expect.poll(async () => (await findDocs('Event', { title: 'Họp trên Google' })).length).toBe(1)
    const event = await findOne<{ syncOrigin: string; googleSource: { calendarConnectionId: string } }>('Event', { title: 'Họp trên Google' })
    expect(event.syncOrigin).toBe('google')
    expect(event.googleSource.calendarConnectionId).toBe(calendarId)

    // Sửa sự kiện Google: vẫn thấy lịch của tài khoản nhưng không chọn lịch khác được.
    await page.goto('/calendar/list')
    await page.getByRole('button', { name: /^(Sửa|Chỉnh sửa)/ }).first().click()
    await expect(page.getByRole('dialog').getByText('Lịch của tôi · Minh Google')).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('button', { name: /Lịch của tôi/ })).toHaveCount(0)
    await page.getByRole('dialog').getByText('Lịch của tôi · Minh Google').scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'reports/playwright/google-edit.png' })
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
    const note = await api.post(`/notes/events/${eventId}/linked-notes`, { eventPermission: 'view' })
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
