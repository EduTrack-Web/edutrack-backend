import { unlink } from 'node:fs/promises'

import { apiAs, expect, findDocs, findOne, insertDoc, seedUser, signIn, test, VALID_PASSWORD } from '../fixtures.js'

// 1×1 PNG hợp lệ.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

test.describe('Phân hệ Tài khoản & xác thực', () => {
  test('[US-07.AC4] bỏ qua từng bước 1–3 giữ giá trị mặc định rồi hoàn tất', async ({ context, page }) => {
    const seeded = await seedUser({ profileCompleted: false, username: 'tu-sinh-1234', userType: undefined })
    await signIn(context, seeded)
    await page.goto('/onboarding')
    for (const step of [1, 2, 3]) {
      await expect(page.getByText(`Bước ${step} / 4`)).toBeVisible()
      await page.getByRole('button', { name: 'Bỏ qua bước này' }).click()
    }
    await expect(page.getByText('Bước 4 / 4')).toBeVisible()
    await expect(page.getByText('Sinh viên')).toBeVisible()
    await expect(page.getByText('tu-sinh-1234')).toBeVisible()
    await expect(page.getByText('Chưa thiết lập (Có thể bổ sung sau)')).toBeVisible()
    await page.getByRole('button', { name: 'Hoàn tất & Bắt đầu sử dụng' }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    const saved = await findOne<{ username: string; userType: string; profileCompleted: boolean; organization?: string }>('User', { _id: seeded.user.id })
    expect([saved.username, saved.userType, saved.profileCompleted, saved.organization ?? null]).toEqual(['tu-sinh-1234', 'student', true, null])
  })

  test('[US-07.AC5] bỏ qua toàn bộ trên thanh tiêu đề: đánh dấu hoàn tất và vào tổng quan', async ({ context, page }) => {
    const seeded = await seedUser({ profileCompleted: false })
    await signIn(context, seeded)
    await page.goto('/onboarding')
    await page.getByRole('button', { name: 'Bỏ qua & Vào trang chủ' }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    const saved = await findOne<{ profileCompleted: boolean; username: string }>('User', { _id: seeded.user.id })
    expect([saved.profileCompleted, saved.username]).toEqual([true, seeded.user.username])
    await page.goto('/onboarding')
    await expect(page).toHaveURL(/\/dashboard/)
  })

  test('[US-07.AC6] đăng xuất giữa chừng: về trang đăng nhập, hồ sơ vẫn chưa hoàn tất', async ({ context, page }) => {
    const seeded = await seedUser({ profileCompleted: false })
    await signIn(context, seeded)
    await page.goto('/onboarding')
    await page.getByRole('button', { name: 'Tiếp tục' }).click()
    await page.getByRole('button', { name: 'Đăng xuất' }).click()
    await expect(page).toHaveURL(/\/login/)
    const saved = await findOne<{ profileCompleted: boolean }>('User', { _id: seeded.user.id })
    expect(saved.profileCompleted).toBe(false)
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login/)
  })

  test('[US-08.AC3][US-08.AC1] chỉ một phiên thì ẩn nút đăng xuất thiết bị khác; có thêm phiên thì hiện', async ({ page }) => {
    const { user } = await seedUser()
    await page.goto('/login')
    await page.locator('#identifier').fill(user.username)
    await page.locator('#password').fill(VALID_PASSWORD)
    await page.locator('form button[type=submit]').click()
    await expect(page).toHaveURL(/\/dashboard/)
    await page.goto('/account')
    await expect(page.getByText('Thiết bị này')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Đăng xuất thiết bị khác' })).toHaveCount(0)
    await insertDoc('Session', { userId: user.id, tokenHash: `phien-khac-${user.id}`, expiresAt: new Date(Date.now() + 86_400_000), lastUsedAt: new Date(), userAgent: 'Firefox' })
    await page.reload()
    await expect(page.getByRole('button', { name: 'Đăng xuất thiết bị khác' })).toBeVisible()
  })

  test('[US-05.AC2][US-05.AC3] ảnh PNG được lưu và hiển thị; GIF bị từ chối, ảnh cũ giữ nguyên', async ({ member: { page, seeded } }) => {
    await page.goto('/account')
    await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click()
    const input = page.locator('input[type=file]')
    await input.setInputFiles({ name: 'meo.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') })
    await expect(page.getByText('Định dạng ảnh không được hỗ trợ. Vui lòng chọn JPG, PNG hoặc WebP.')).toBeVisible()
    await expect(page.getByText('Đã chọn')).toHaveCount(0)
    await input.setInputFiles({ name: 'anh.png', mimeType: 'image/png', buffer: PNG })
    await expect(page.getByText('Đã chọn')).toBeVisible()
    await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
    await expect.poll(async () => (await findOne<{ avatarUrl?: string }>('User', { _id: seeded.user.id })).avatarUrl ?? '').toMatch(/uploads\/avatars\//)
    const saved = await findOne<{ avatarUrl: string }>('User', { _id: seeded.user.id })
    await expect(page.locator(`img[src*="${saved.avatarUrl.split('/').at(-1)}"]`).first()).toBeVisible()
    await unlink(`public/uploads/avatars/${saved.avatarUrl.split('/').at(-1)}`).catch(() => undefined)
  })

  test('[US-12.AC1][US-12.AC4] xóa tài khoản: cụm từ sai không cho xác nhận, đúng thì xóa và về đăng nhập', async ({ member: { page, seeded } }) => {
    await page.goto('/account')
    await page.getByRole('button', { name: 'Xóa tài khoản' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('input[type=password]').fill(VALID_PASSWORD)
    await dialog.locator('#confirmPhrase').fill('xin xoa')
    const submit = dialog.getByRole('button', { name: 'Xác nhận xóa tài khoản vĩnh viễn' })
    await expect(submit).toBeDisabled()
    expect(await findDocs('User', { _id: seeded.user.id })).toHaveLength(1)
    await dialog.locator('#confirmPhrase').fill(seeded.user.username.toUpperCase())
    await submit.click()
    await expect(page).toHaveURL(/\/login/)
    expect(await findDocs('User', { _id: seeded.user.id })).toHaveLength(0)
  })

  test('[US-12.AC4] máy chủ từ chối xóa khi gửi thẳng API với cụm từ sai', async () => {
    const seeded = await seedUser()
    const api = await apiAs(seeded)
    const denied = await api.delete('/users/me', { password: VALID_PASSWORD, confirmText: 'sai' })
    expect([denied.status, Boolean(denied.body.fieldErrors?.confirmText)]).toEqual([422, true])
    expect(await findDocs('User', { _id: seeded.user.id })).toHaveLength(1)
  })
})

test('Tài khoản Google mới được mời liên kết Google Lịch; chọn "Để sau" thì không hỏi lại', async ({ member: { page } }) => {
  // Máy chủ kiểm thử không có khóa OAuth Google nên chỉ giả câu trả lời "có thể mời".
  await page.route('**/calendar/google/link-offer', (route) => route.fulfill({ json: { success: true, data: { available: true } } }))
  await page.goto('/dashboard?offerGoogleCalendar=1')
  const dialog = page.getByRole('dialog', { name: 'Liên kết luôn Google Lịch?' })
  await dialog.getByRole('button', { name: 'Để sau' }).click()
  await expect(page.getByText('Chưa liên kết Google Lịch.')).toBeVisible()
  await expect(dialog).toBeHidden()
  await page.goto('/dashboard')
  await expect(page.getByRole('dialog', { name: 'Liên kết luôn Google Lịch?' })).toBeHidden()
})
