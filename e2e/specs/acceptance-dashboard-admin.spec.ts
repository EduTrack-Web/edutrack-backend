import { randomUUID } from 'node:crypto'

import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, findOne, insertDoc, seedUser, signIn, test, updateDocs, type Seeded } from '../fixtures.js'

const DAY = 86_400_000
const MINUTE = 60_000
const createItem = async (seeded: Seeded, title: string, offset: number, entryType: 'event' | 'task' = 'event', extra: Record<string, unknown> = {}) => {
  const start = new Date(Date.now() + offset)
  const result = await (await apiAs(seeded)).post('/calendar/events', {
    title, entryType, startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString(), ...extra,
  })
  expect(result.status, JSON.stringify(result.body)).toBe(201)
  return result.body.data.event.id as string
}
const bell = async (page: Page) => page.getByRole('button', { name: 'Xem thông báo' }).click()

test.describe('Tổng quan', () => {
  test('[US-71.AC1] giới hạn số mục mỗi danh sách và thao tác lời mời kết bạn', async ({ member: { page, seeded } }) => {
    for (let index = 1; index <= 8; index += 1) await createItem(seeded, `Sắp diễn ra ${index}`, index * MINUTE)
    for (let index = 1; index <= 6; index += 1) await createItem(seeded, `Trễ hạn ${index}`, -(index + 1) * MINUTE, 'task', { endDate: new Date(Date.now() - index * MINUTE).toISOString() })
    for (let index = 1; index <= 7; index += 1) await (await apiAs(seeded)).post('/notes', {})
    const asker = await seedUser({ fullName: 'Người Xin Kết Bạn' })
    expect((await (await apiAs(asker)).post('/chat/friend-requests', { identifier: seeded.user.email })).status).toBeLessThan(300)
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Tháng này' }).click()
    const items = (heading: string) => page.getByRole('heading', { name: heading, exact: true }).locator('xpath=../..').locator('a[href*="linkedEventId"]')
    // Ngày lễ cũng là một mục của danh sách nhưng không có liên kết sự kiện.
    await expect(page.getByRole('heading', { name: 'Sự kiện sắp tới', exact: true }).locator('xpath=../../div[2]/*')).toHaveCount(6)
    await expect(items('Thời hạn hoàn thành')).toHaveCount(4)
    await expect(items('Nhiệm vụ quá hạn')).toHaveCount(4)
    await expect(page.getByRole('link', { name: /Ghi chú không tiêu đề/ })).toHaveCount(5)
    await expect(page.getByRole('region', { name: 'Chỉ số tổng quan' })).toBeVisible()
    await page.getByRole('button', { name: 'Đồng ý', exact: true }).click()
    await expect.poll(async () => (await findDocs<{ status: string }>('Friendship', { $or: [{ userAId: asker.user.id }, { userBId: asker.user.id }] }))[0]?.status).toBe('accepted')
  })

  test('[US-71.AC1] sự kiện sắp tới không gồm mục đã kết thúc', async ({ member: { page, seeded } }) => {
    for (let index = 1; index <= 6; index += 1) await createItem(seeded, `Đã kết thúc ${index}`, -(120 + index) * MINUTE)
    await createItem(seeded, 'Đang diễn ra', -5 * MINUTE)
    await createItem(seeded, 'Chưa bắt đầu', 5 * MINUTE)
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Tháng này' }).click()
    const section = page.getByRole('heading', { name: 'Sự kiện sắp tới', exact: true }).locator('xpath=../..')
    await expect(section.getByText('Đang diễn ra')).toBeVisible()
    await expect(section.getByText('Chưa bắt đầu')).toBeVisible()
    await expect(section.getByText(/Đã kết thúc/)).toHaveCount(0)
  })

  test('[US-71.AC2] dữ liệu đổi ở nơi khác: tổng quan tự cập nhật theo thời gian thực', async ({ member: { page, seeded } }) => {
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { name: 'Sự kiện sắp tới', exact: true })).toBeVisible()
    await expect(page.getByText('Vừa được tạo từ thiết bị khác')).toHaveCount(0)
    // Sự kiện phát ra trước khi socket nối xong sẽ không tới, nên tạo thêm nếu chưa thấy. Trang không tải lại.
    await expect(async () => {
      await createItem(seeded, 'Vừa được tạo từ thiết bị khác', 0)
      await expect(page.getByText('Vừa được tạo từ thiết bị khác').first()).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
  })

  test('[US-71.AC3] khoảng tùy chỉnh sai bị từ chối kèm thông báo', async ({ member: { page } }) => {
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Tùy chọn ngày' }).click()
    await page.getByRole('dialog', { name: 'Tùy chọn ngày' }).getByRole('button', { name: 'Áp dụng' }).click()
    await expect(page.getByText('Khoảng thời gian không hợp lệ')).toBeVisible()
  })

  test('[US-71.AC4, US-72.AC3] chưa có dữ liệu hiện trạng thái trống; lỗi tải có nút Thử lại', async ({ member: { page } }) => {
    await page.goto('/dashboard')
    for (const text of ['Không có nhiệm vụ quá hạn.', 'Chưa có ghi chú nào.', 'Chưa có dữ liệu hoạt động trong khoảng thời gian này.', 'Chưa có dữ liệu danh mục trong khoảng thời gian này.']) {
      await expect(page.getByText(text)).toBeVisible()
    }
    let fail = true
    await page.route('**/api/v1/dashboard/**', (route) => (fail && route.request().url().includes('recent-notes') ? route.fulfill({ status: 500, json: { success: false, code: 'INTERNAL_ERROR', message: 'lỗi' } }) : route.continue()))
    await page.reload()
    const retry = page.getByRole('button', { name: 'Thử lại' })
    await expect(retry).toHaveCount(1)
    fail = false
    await retry.click()
    await expect(page.getByText('Chưa có ghi chú nào.')).toBeVisible()
    await expect(retry).toHaveCount(0)
  })

  test('[US-72.AC1, US-72.AC2] chuyển tab biểu đồ; nhật ký theo tháng và năm, bấm ô xem chi tiết', async ({ member: { page, seeded } }) => {
    const id = await createItem(seeded, 'Đã làm xong', 0, 'task')
    await updateDocs('Event', { _id: id }, { isCompleted: true, completedAt: new Date().toISOString() })
    await page.goto('/dashboard')
    await expect(page.getByText(/Nhiệm vụ \(\d/)).toBeVisible()
    await page.getByRole('button', { name: 'Tin nhắn', exact: true }).or(page.getByRole('tab', { name: 'Tin nhắn' })).first().click()
    await expect(page.getByText('Tin nhắn nhóm (0)')).toBeVisible()
    const grid = page.getByRole('grid').first()
    const today = grid.getByRole('button', { name: new Date().toLocaleDateString('en-US', { timeZone: 'Asia/Ho_Chi_Minh', day: 'numeric' }), exact: true })
    await today.click()
    await expect(today).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/1 nhiệm vụ hoàn thành · 0 ghi chú cập nhật/).first()).toBeVisible()
    await expect(page.getByText('Ít', { exact: false }).last()).toBeVisible()
    await page.getByRole('button', { name: 'Chế độ xem nhật ký' }).click()
    await page.getByRole('option', { name: 'Cả năm' }).click()
    await expect(page.getByRole('grid').first().getByRole('button')).toHaveCount(12)
  })

  test('[US-74.AC1, US-74.AC2] tải PDF với lề tùy chỉnh, Excel và CSV từ trình duyệt', async ({ member: { page, seeded } }) => {
    await createItem(seeded, 'Mục trong báo cáo', 0)
    await page.goto('/dashboard')
    const download = async (format: string, button: string) => {
      await page.getByRole('button', { name: 'Xuất báo cáo' }).first().click()
      const dialog = page.getByRole('dialog', { name: 'Xuất báo cáo tổng quan' })
      await dialog.getByRole('button', { name: 'Định dạng xuất' }).click()
      await page.getByRole('option', { name: format }).click()
      if (format.startsWith('PDF')) {
        await dialog.getByRole('button', { name: 'Căn lề trang' }).click()
        await page.getByRole('option', { name: 'Tùy chỉnh (mm)' }).click()
        const margins = dialog.locator('input[type="number"]')
        await expect(margins).toHaveCount(4)
        await expect(margins.first()).toHaveAttribute('min', '5')
        await expect(margins.first()).toHaveAttribute('max', '50')
      }
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), dialog.getByRole('button', { name: button }).click()])
      const chunks: Buffer[] = []
      for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer)
      await page.getByRole('dialog', { name: 'Xuất báo cáo tổng quan' }).getByRole('button', { name: 'Đóng' }).last().click({ timeout: 3_000 }).catch(() => undefined)
      return { name: file.suggestedFilename(), body: Buffer.concat(chunks) }
    }
    const pdf = await download('PDF (Dạng giấy in)', 'Tải file PDF')
    expect([pdf.name.endsWith('.pdf'), pdf.body.subarray(0, 4).toString()]).toEqual([true, '%PDF'])
    const excel = await download('Excel (.xlsx - Bảng tính)', 'Tải file Excel')
    expect([excel.name.endsWith('.xlsx'), excel.body.subarray(0, 2).toString()]).toEqual([true, 'PK'])
    const csv = await download('CSV (Dữ liệu thô)', 'Tải file CSV')
    expect(csv.name.endsWith('.csv')).toBe(true)
    expect(csv.body.toString('utf8')).toContain('Mục trong báo cáo')
  })
})

test.describe('Thông báo', () => {
  test('[US-73.AC1, US-73.AC2, US-73.AC3] mở chuông tải lại, bấm thông báo thì điều hướng, đọc tất cả', async ({ member: { page, seeded } }) => {
    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: 'Xem thông báo' })).toBeVisible()
    const notify = (title: string, link: string) => insertDoc('Notification', { userId: seeded.user.id, type: 'system', title, message: title, link })
    await notify('Vào ghi chú', '/notes')
    await notify('Vào lịch', '/calendar')
    await bell(page)
    await page.getByText('Vào ghi chú').first().click()
    await expect(page).toHaveURL(/\/notes$/)
    await expect.poll(async () => (await findDocs('Notification', { userId: seeded.user.id, isRead: false })).length).toBe(1)
    await bell(page)
    await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).click()
    await expect.poll(async () => (await findDocs('Notification', { userId: seeded.user.id, isRead: false })).length).toBe(0)
    await expect(page.getByRole('button', { name: 'Xem thông báo' })).toHaveText('')
  })

  test('[US-73.AC4] từ chối lời mời ngay trong menu thông báo', async ({ member: { page, seeded } }) => {
    const owner = await seedUser()
    const id = await createItem(owner, 'Buổi không tham gia', 2 * DAY, 'event', { guests: [{ email: seeded.user.email }] })
    await expect.poll(async () => (await findDocs('Notification', { userId: seeded.user.id })).length).toBeGreaterThan(0)
    await page.goto('/dashboard')
    await bell(page)
    await page.getByRole('button', { name: 'Từ chối', exact: true }).first().click()
    await expect.poll(async () => (await findOne<{ guests: Array<{ status: string }> }>('Event', { _id: id })).guests[0]?.status).toBe('declined')
  })
})

test.describe('Quản trị', () => {
  const admin = async (page: Page, path: string) => {
    const seeded = await seedUser({ role: 'admin', fullName: 'Quản Trị Chính' })
    await signIn(page.context(), seeded)
    await page.goto(path)
    return seeded
  }
  const report = async (description = 'gửi liên tục') => {
    const offender = await seedUser({ fullName: 'Người Vi Phạm' })
    const reporter = await seedUser({ fullName: 'Người Tố Cáo' })
    const conversationId = randomUUID().replace(/-/g, '').slice(0, 24)
    const message = async (content: string, offset: number) => insertDoc<{ _id: string }>('ChatMessage', {
      groupId: conversationId, senderId: offender.user.id, clientMessageId: randomUUID(), content, createdAt: new Date(Date.now() + offset).toISOString(),
    })
    for (let index = 4; index >= 1; index -= 1) await message(`Trước ${index}`, -index * 60_000)
    const sentAt = new Date().toISOString()
    const target = await insertDoc<{ _id: string }>('ChatMessage', {
      groupId: conversationId, senderId: offender.user.id, clientMessageId: randomUUID(), content: 'Nội dung quảng cáo', createdAt: sentAt,
    })
    for (let index = 1; index <= 4; index += 1) await message(`Sau ${index}`, index * 60_000)
    await insertDoc('ViolationReport', {
      targetType: 'group_message', targetId: target._id, conversationId, reportedUserId: offender.user.id, contentSnapshot: 'Nội dung quảng cáo',
      messageCreatedAt: sentAt, reporters: [{ userId: reporter.user.id, reasonCategory: 'spam', description }],
    })
  }

  test('[US-75.AC1, US-75.AC5] 4 thẻ tổng hợp, mặc định 15 dòng, lọc vai trò, ẩn thao tác với chính mình', async ({ page }) => {
    for (let index = 0; index < 17; index += 1) await seedUser({ fullName: `Sinh Viên ${index}` })
    const me = await admin(page, '/admin/users')
    for (const label of ['Tổng tài khoản', 'Đang hoạt động', 'Chờ xác minh', 'Đang bị khóa']) await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
    const rows = page.getByRole('table').getByRole('row')
    await expect(rows).toHaveCount(16)
    await page.getByRole('combobox', { name: 'Tất cả vai trò' }).selectOption({ label: 'Quản trị viên' })
    await page.getByPlaceholder('Tìm theo tên, username hoặc email...').fill(me.user.email)
    await page.getByRole('button', { name: 'Tìm kiếm' }).click()
    await expect(rows).toHaveCount(2)
    await expect(page.getByRole('button', { name: `Khóa ${me.user.username}` })).toHaveCount(0)
  })

  test('[US-76.AC1, US-76.AC4] chi tiết báo cáo đủ ngữ cảnh; đã xử lý thì chỉ đọc', async ({ page }) => {
    await report()
    await admin(page, '/admin/reports')
    const statusFilter = page.getByRole('combobox', { name: 'Tất cả trạng thái' })
    await expect(statusFilter).toHaveValue('pending')
    await page.getByRole('button', { name: 'Xem & xử lý' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Chi tiết báo cáo vi phạm' })
    await expect(dialog.getByText('Người Vi Phạm').first()).toBeVisible()
    await expect(dialog.getByText('Người Tố Cáo').first()).toBeVisible()
    await expect(dialog.getByText('Chi tiết từ người báo cáo (1)')).toBeVisible()
    await expect(dialog.getByText('0 lần đã xử lý').or(dialog.getByText('Số lần vi phạm trước đó: 0')).first()).toBeVisible()
    for (const text of ['Trước 1', 'Trước 3', 'Sau 1', 'Sau 3']) await expect(dialog.getByText(text, { exact: true })).toBeVisible()
    for (const text of ['Trước 4', 'Sau 4']) await expect(dialog.getByText(text, { exact: true })).toHaveCount(0)
    await dialog.getByText('Không vi phạm (Bỏ qua)').click()
    await dialog.getByRole('button', { name: 'Xác nhận xử lý' }).click()
    await expect.poll(async () => (await findOne<{ status: string }>('ViolationReport', { contentSnapshot: 'Nội dung quảng cáo', 'reporters.description': 'gửi liên tục' })).status).toBe('dismissed')
    await page.getByRole('button', { name: 'Đóng chi tiết báo cáo' }).click({ timeout: 3_000 }).catch(() => undefined)
    await statusFilter.selectOption({ label: 'Không vi phạm' })
    await page.getByRole('button', { name: /Xem/ }).first().click()
    await expect(dialog.getByRole('button', { name: 'Xác nhận xử lý' })).toHaveCount(0)
    await expect(dialog.getByRole('radio')).toHaveCount(0)
  })

  test('[US-77.AC2, US-77.AC3] bộ lọc ngày báo lỗi tại chỗ; xuất PDF, Excel, CSV', async ({ page }) => {
    await admin(page, '/admin/stats')
    const from = page.locator('#stats-from-date')
    const to = page.locator('#stats-to-date')
    const apply = page.getByRole('button', { name: 'Áp dụng khoảng ngày' })
    // Ngày mặc định được điền sau khi số liệu tải xong.
    await expect(from).toHaveValue(/\d{4}-\d{2}-\d{2}/)
    await expect(page.getByRole('button', { name: 'Xuất báo cáo' })).toBeEnabled()
    await from.fill('')
    await apply.click()
    await expect(page.locator('#stats-from-error')).toBeVisible()
    await from.fill('2026-05-10')
    await to.fill('2026-05-01')
    await apply.click()
    await expect(page.locator('#stats-from-error, #stats-to-error').first()).toBeVisible()
    await from.fill('2024-01-01')
    await to.fill('2026-05-01')
    await apply.click()
    await expect(page.locator('#stats-from-error, #stats-to-error').first()).toContainText('365')

    for (const [format, button, magic, paper] of [['PDF (Dạng giấy in)', 'Tải file PDF', '%PDF', 'A5'], ['PDF (Dạng giấy in)', 'Tải file PDF', '%PDF', 'Letter'], ['Excel (.xlsx)', 'Tải file Excel', 'PK', ''], ['CSV (.csv)', 'Tải file CSV', '', '']]) {
      await page.getByRole('button', { name: 'Xuất báo cáo' }).click()
      const dialog = page.getByRole('dialog', { name: 'Xuất báo cáo thống kê' })
      await dialog.getByRole('button', { name: 'Định dạng xuất' }).click()
      await page.getByRole('option', { name: format }).click()
      if (paper) {
        await dialog.getByRole('button', { name: 'Khổ giấy' }).click()
        await page.getByRole('option', { name: new RegExp(`^${paper}`) }).click()
      }
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), dialog.getByRole('button', { name: button }).click()])
      const chunks: Buffer[] = []
      for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer)
      const body = Buffer.concat(chunks)
      expect(body.length).toBeGreaterThan(20)
      expect(body.subarray(0, magic!.length).toString()).toBe(magic)
      await dialog.getByRole('button', { name: 'Đóng' }).first().click({ timeout: 2_000 }).catch(() => undefined)
      await expect(dialog).toHaveCount(0)
    }
  })

  test('[US-79.AC2, US-79.AC3, US-79.AC4] xem trước, dọn từng mục và vô hiệu nút khi bằng 0', async ({ page }) => {
    const stale = await seedUser({ fullName: 'Chưa Xác Minh Lâu', status: 'pending', emailVerified: false, createdAt: new Date(Date.now() - 40 * DAY).toISOString() })
    await admin(page, '/admin/maintenance')
    const panel = page.getByRole('region', { name: 'Dọn dẹp dữ liệu thừa hệ thống' })
    const item = panel.locator('article, div').filter({ has: page.getByRole('heading', { name: /Tài khoản chưa kích hoạt/ }) }).filter({ has: page.getByRole('button', { name: 'Chi tiết' }) }).last()
    await expect(item.getByRole('button', { name: 'Chi tiết' })).toBeEnabled()
    await item.getByRole('button', { name: 'Chi tiết' }).click()
    await expect(page.getByRole('dialog').getByText(stale.user.email)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').getByRole('button', { name: /Đóng/ }).first().click({ timeout: 2_000 }).catch(() => undefined)
    await item.getByRole('button', { name: /Dọn mục này/ }).click()
    await page.getByRole('button', { name: 'Xác nhận dọn' }).click()
    await expect.poll(async () => (await findDocs('User', { _id: stale.user.id })).length).toBe(0)
    await expect(item.getByRole('button', { name: 'Chi tiết' })).toBeDisabled()
    await expect(item.getByRole('button', { name: /Dọn mục này/ })).toBeDisabled()
  })
})
