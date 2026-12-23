import { findOne, apiAs, expect, findDocs, seedUser, signIn, test } from '../fixtures.js'

const slot = (day: number) => {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, 2))
  return { startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString() }
}

test.describe('Phân hệ Thông báo & Tổng quan', () => {
  test('[US-73.AC4][US-22.AC1] chấp nhận lời mời ngay trong menu thông báo cập nhật trạng thái trên lịch', async ({ context, page }) => {
    const [owner, guest] = [await seedUser(), await seedUser()]
    const created = await (await apiAs(owner)).post('/calendar/events', { title: 'Seminar mời khách', entryType: 'event', ...slot(17), guests: [{ email: guest.user.email }] })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.data.event.id as string
    await expect.poll(async () => (await findDocs('Notification', { userId: guest.user.id })).length).toBeGreaterThan(0)
    await signIn(context, guest)
    await page.goto('/calendar/month')
    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    await page.getByRole('button', { name: 'Tham gia', exact: true }).first().click()
    await expect.poll(async () => (await findOne<{ guests: Array<{ email: string; status: string }> }>('Event', { _id: id })).guests[0]?.status).toBe('accepted')
    await page.keyboard.press('Escape')
    await expect(page.locator('[draggable]').filter({ hasText: 'Seminar mời khách' }).first()).toBeVisible()
  })

  test('[US-74.AC3] tạo tệp Excel gặp lỗi thì báo lỗi rõ ràng', async ({ member: { page } }) => {
    // Chặn tải thư viện tạo Excel để mô phỏng lỗi khi tạo tệp ngay trên trình duyệt.
    await page.route(/exceljs/i, (route) => route.abort())
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Xuất báo cáo' }).first().click()
    await page.getByRole('button', { name: 'Định dạng xuất' }).click()
    await page.getByText('Excel (.xlsx - Bảng tính)').last().click()
    await page.getByRole('button', { name: 'Tải file Excel' }).click()
    await expect(page.getByText('Không thể tạo tệp Excel. Vui lòng thử lại.')).toBeVisible()
  })
})

test.describe('Phân hệ Quản trị hệ thống', () => {
  test('[US-76.AC5][US-79.AC4] người dùng thường mở trang quản trị bị chặn', async ({ member: { page } }) => {
    await page.goto('/admin')
    await expect(page).not.toHaveURL(/\/admin/)
  })

  test('[US-76.AC1][US-78.AC1][US-78.AC2] quản trị viên xem danh sách người dùng và tình trạng dịch vụ', async ({ context, page }) => {
    const admin = await seedUser({ role: 'admin' })
    const target = await seedUser({ fullName: 'Học Viên Cần Tìm' })
    await signIn(context, admin)
    await page.goto('/admin/users')
    await expect(page.getByRole('row', { name: new RegExp(target.user.email) })).toBeVisible()
    await page.getByRole('tab', { name: 'Tình trạng' }).click()
    await expect(page.getByText('Tình trạng vận hành')).toBeVisible()
    const card = (name: string) => page.locator('article').filter({ has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) })
    await expect(card('Cơ sở dữ liệu').getByText('Hoạt động tốt')).toBeVisible()
    await expect(card('Đăng nhập Google').getByText('Chưa cấu hình')).toBeVisible()
    // Email có cấu hình và lời gọi thử thành công (được chặn cục bộ, không gửi ra ngoài).
    await expect(card('Dịch vụ gửi Email').getByText('Mã phản hồi kiểm tra')).toBeVisible()
  })
})
