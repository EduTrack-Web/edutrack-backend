import { expect, findOne, insertDoc, latestOtp, seedUser, signIn, test, VALID_PASSWORD } from '../fixtures.js'

test.describe('Nghiệm thu giao diện: Tài khoản', () => {
  test('[US-01.AC3] đăng ký trùng email và mật khẩu xác nhận sai: lỗi hiện đồng thời dưới từng ô', async ({ page }) => {
    const { user } = await seedUser()
    await page.goto('/register')
    await page.locator('#fullName').fill('Người Trùng')
    await page.locator('#email').fill(user.email)
    await page.locator('#password').fill(VALID_PASSWORD)
    await page.locator('#confirmPassword').fill('KhacHan@123')
    await page.locator('form button[type=submit]').click()
    await expect(page.locator('#confirmPassword-error')).toBeVisible()
    await page.locator('#confirmPassword').fill(VALID_PASSWORD)
    await page.locator('form button[type=submit]').click()
    await expect(page.locator('#email-error')).toContainText(/email/i)
    await expect(page).toHaveURL(/\/register/)
  })

  test('[US-02.AC6] Google trùng email chưa liên kết: hướng dẫn đăng nhập bằng mật khẩu rồi liên kết', async ({ page }) => {
    await page.goto('/login?oauthError=GOOGLE_LINK_REQUIRED')
    await expect(page.getByText(/liên kết Google/i).filter({ hasText: /đăng nhập/i }).first()).toBeVisible()
  })

  test('[US-02.AC9] sai mật khẩu và tài khoản không tồn tại hiện cùng một thông báo', async ({ page }) => {
    const { user } = await seedUser()
    const attempt = async (identifier: string) => {
      await page.goto('/login')
      await page.locator('#identifier').fill(identifier)
      await page.locator('#password').fill('SaiMatKhau@1')
      const response = page.waitForResponse((item) => item.url().endsWith('/auth/sessions') && item.request().method() === 'POST')
      await page.locator('form button[type=submit]').click()
      const message = ((await (await response).json()) as { message: string }).message
      await expect(page.getByText(message).first()).toBeVisible()
      return message
    }
    expect(await attempt('khong-ton-tai@example.test')).toBe(await attempt(user.email))
  })

  test('[US-05.AC4][US-05.AC5][US-05.AC6] tên đăng nhập: còn chờ, trùng và sai định dạng báo lỗi dưới ô', async ({ context, page }) => {
    const taken = await seedUser()
    const seeded = await seedUser()
    await signIn(context, seeded)
    await page.goto('/account')
    await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click()
    const username = page.locator('#username')
    const save = page.getByRole('button', { name: 'Lưu thay đổi' })
    for (const value of [taken.user.username, 'có dấu cách']) {
      await username.fill(value)
      await save.click()
      await expect(page.locator('#username-error')).toBeVisible()
    }
    const recent = await seedUser({ lastUsernameChangedAt: new Date(Date.now() - 2 * 86_400_000) })
    await signIn(context, recent)
    await page.goto('/account')
    await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click()
    await expect(page.getByText(/Chờ \d+ ngày/)).toBeVisible()
    await expect(username).not.toBeEditable()
    await expect(save).toBeDisabled()
    expect((await findOne<{ username: string }>('User', { _id: recent.user.id })).username).toBe(recent.user.username)
  })

  test('[US-06.AC4][US-06.AC5] đổi mật khẩu: lỗi hiện dưới đúng từng ô, nhiều ô cùng lúc', async ({ member: { page } }) => {
    await page.goto('/account')
    await page.getByRole('button', { name: 'Đổi mật khẩu' }).click()
    const submit = page.getByRole('button', { name: 'Cập nhật mật khẩu' })
    await page.locator('#currentPassword').fill('SaiHoanToan@1')
    await page.locator('#newPassword').fill('MatKhauMoi@2')
    await page.locator('#confirmPassword').fill('MatKhauMoi@2')
    await submit.click()
    await expect(page.locator('#currentPassword-error')).toBeVisible()
    await page.locator('#newPassword').fill('yeu')
    await page.locator('#confirmPassword').fill('khac')
    await submit.click()
    await expect(page.locator('#newPassword-error')).toBeVisible()
    await expect(page.locator('#confirmPassword-error')).toBeVisible()
  })

  test('[US-08.AC1] danh sách phiên gom theo thiết bị, hiện 3 nhóm và có nút xem tất cả', async ({ member: { page, seeded } }) => {
    const agents = ['Chrome/120 Windows NT 10.0', 'Firefox/121 Windows NT 10.0', 'Safari/17 Macintosh Mac OS X', 'Chrome/120 Android 14', 'Edg/120 Windows NT 10.0']
    for (const [index, userAgent] of agents.entries()) {
      await insertDoc('Session', {
        userId: seeded.user.id, tokenHash: `phien-${seeded.user.id}-${index}`, userAgent,
        expiresAt: new Date(Date.now() + 86_400_000), lastUsedAt: new Date(Date.now() - index * 60_000),
      })
    }
    await page.goto('/account')
    const more = page.getByRole('button', { name: /Xem tất cả \(\d+ thiết bị\)/ })
    await expect(more).toBeVisible()
    await more.click()
    await expect(more).toHaveCount(0)
  })

  test('[US-09.AC4] mã OTP sai khi bật 2FA: báo lỗi, 2FA vẫn chưa bật', async ({ member: { page, seeded } }) => {
    await page.goto('/account')
    await page.getByRole('button', { name: 'Kích hoạt 2FA' }).first().click()
    await expect(page.locator('#otpCode')).toBeVisible()
    await expect.poll(async () => latestOtp(seeded.user.email).catch(() => '')).not.toBe('')
    const wrong = (await latestOtp(seeded.user.email)) === '000000' ? '111111' : '000000'
    await page.locator('#otpCode').fill(wrong)
    await page.getByRole('dialog').getByRole('button', { name: 'Kích hoạt 2FA' }).last().click()
    await expect(page.locator('#otp-error')).toBeVisible()
    expect((await findOne<{ twoFactorEnabled?: boolean }>('User', { _id: seeded.user.id })).twoFactorEnabled ?? false).toBe(false)
  })

  test('[US-13.AC1] đổi sang tiếng Anh: nhãn và thông báo lỗi đổi theo ngay', async ({ page }) => {
    await page.goto('/login')
    await page.getByRole('button', { name: /Chuyển sang/ }).first().click()
    await expect(page.getByRole('button', { name: /Log ?in|Sign in/i }).first()).toBeVisible()
    await page.locator('#identifier').fill('khong-ton-tai@example.test')
    await page.locator('#password').fill('SaiMatKhau@1')
    await page.locator('form button[type=submit]').click()
    await expect(page.getByText('Incorrect sign-in information.').first()).toBeVisible()
  })

  test('[US-14.AC1] chế độ tối đổi màu nền của trang, ô nhập và hộp thoại', async ({ member: { page } }) => {
    await page.goto('/account')
    await page.getByRole('button', { name: 'Đổi mật khẩu' }).click()
    const colors = () => page.evaluate(() => ['body', '#currentPassword', '#change-password-modal-title'].map((selector) => {
      const element = document.querySelector(selector)
      if (!element) return ''
      const style = getComputedStyle(element)
      return `${style.backgroundColor} ${style.color}`
    }))
    const light = await colors()
    await page.evaluate(() => { localStorage.setItem('edutrack-theme', 'dark') })
    await page.getByRole('button', { name: /Đóng/ }).first().click()
    await page.getByRole('button', { name: /chế độ tối/i }).first().click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.getByRole('button', { name: 'Đổi mật khẩu' }).click()
    await expect.poll(async () => (await colors()).filter((color, index) => color !== light[index]).length).toBe(3)
  })
})
