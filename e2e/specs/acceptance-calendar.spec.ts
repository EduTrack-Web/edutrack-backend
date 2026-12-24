import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, findOne, insertDoc, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const settings = { timeZone: 'Asia/Ho_Chi_Minh', defaultDurationMinutes: 60, reminders: [], archived: false, privacy: 'private' }
const slot = (offsetDays = 0) => {
  // Tháng hiện tại theo giờ Việt Nam, cùng múi giờ với trình duyệt kiểm thử.
  const now = new Date(Date.now() + 7 * 3_600_000)
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15 + offsetDays, 2))
  return { startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString() }
}
const newCategory = async (seeded: Seeded, name: string, extra: Record<string, unknown> = {}) => {
  const result = await (await apiAs(seeded)).post('/calendar/categories', { name, color: '#2563EB', settings, ...extra })
  expect(result.status, JSON.stringify(result.body)).toBe(201)
  return result.body.data.category.id as string
}
const newEvent = async (seeded: Seeded, title: string, extra: Record<string, unknown> = {}) => {
  const result = await (await apiAs(seeded)).post('/calendar/events', { title, entryType: 'event', ...slot(), ...extra })
  expect(result.status, JSON.stringify(result.body)).toBe(201)
  return result.body.data.event.id as string
}
const openCategoryMenu = async (page: Page, name: string) => {
  await page.getByText(name, { exact: true }).first().hover()
  await page.getByRole('button', { name: new RegExp(`Tùy chọn.*${name}|${name}.*tùy chọn`, 'i') }).click()
}
const openEvent = async (page: Page, title: string) => {
  await page.goto('/calendar/list')
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Sửa', exact: true }).first().click()
  const dialog = page.getByRole('dialog').first()
  // Biểu mẫu nạp dữ liệu ở tick sau khi mở, phải chờ rồi mới gõ.
  await expect(dialog.getByRole('heading', { name: title }).or(dialog.locator(`input[value="${title}"]`)).first()).toBeVisible()
  return dialog
}

test.describe('Nghiệm thu giao diện: Lịch', () => {
  test('[US-27.AC3] hộp thoại xóa lịch nói rõ sự kiện bên trong cũng bị xóa', async ({ member: { page, seeded } }) => {
    const id = await newCategory(seeded, 'Lịch Sắp Xóa')
    await newEvent(seeded, 'Sẽ mất', { calendarId: id })
    await page.goto('/calendar/month')
    await openCategoryMenu(page, 'Lịch Sắp Xóa')
    await page.getByRole('button', { name: 'Chỉnh sửa lịch' }).or(page.getByRole('menuitem', { name: 'Chỉnh sửa lịch' })).click()
    await page.getByRole('button', { name: 'Xóa vĩnh viễn lịch' }).click()
    await expect(page.getByText('cùng toàn bộ sự kiện bên trong')).toBeVisible()
    await page.getByRole('button', { name: 'Xóa vĩnh viễn', exact: true }).click()
    await expect.poll(async () => (await findDocs('Event', { title: 'Sẽ mất' })).length).toBe(0)
  })

  test('[US-27.AC4][US-34.AC3] tên lịch trùng báo lỗi dưới ô; chủ sở hữu không có lựa chọn rời lịch', async ({ member: { page, seeded } }) => {
    await newCategory(seeded, 'Lịch Của Tôi')
    await page.goto('/calendar/month')
    await page.getByRole('button', { name: 'Tạo lịch mới' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder(/Ví dụ: Lịch học kỳ 1/).fill('lịch của tôi')
    await dialog.getByRole('button', { name: 'Tạo lịch', exact: true }).click()
    await expect(dialog.getByText(/đã tồn tại|đã có|trùng/i).first()).toBeVisible()
    await expect(dialog).toBeVisible()
    await page.goto('/calendar/month')
    await openCategoryMenu(page, 'Lịch Của Tôi')
    await expect(page.getByRole('button', { name: 'Rời lịch' })).toHaveCount(0)
  })

  test('[US-15.AC5][US-26.AC4] biểu mẫu báo lỗi từng trường cùng lúc và không lưu', async ({ member: { page, seeded } }) => {
    const id = await newEvent(seeded, 'Sửa sai')
    const dialog = await openEvent(page, 'Sửa sai')
    await dialog.getByPlaceholder('Thêm tiêu đề sự kiện...').fill('')
    await dialog.getByRole('button', { name: 'Cập nhật', exact: true }).click()
    await expect(dialog.locator('#title-error')).toBeVisible()
    expect((await findOne<{ title: string }>('Event', { _id: id })).title).toBe('Sửa sai')
  })

  test('[US-16.AC1] chủ sự kiện sửa tiêu đề qua giao diện và thấy trên lịch', async ({ member: { page, seeded } }) => {
    const id = await newEvent(seeded, 'Tên cũ')
    const dialog = await openEvent(page, 'Tên cũ')
    await dialog.getByPlaceholder('Thêm tiêu đề sự kiện...').fill('Tên đã sửa')
    await dialog.getByRole('button', { name: 'Cập nhật', exact: true }).click()
    await expect.poll(async () => (await findOne<{ title: string }>('Event', { _id: id })).title).toBe('Tên đã sửa')
    await expect(page.getByText('Tên đã sửa').first()).toBeVisible()
  })

  test('[US-16.AC4] sửa lần đầu của chuỗi lặp: hỏi phạm vi, ẩn "lần này và các lần tiếp theo"', async ({ member: { page, seeded } }) => {
    await newEvent(seeded, 'Chuỗi sửa', { recurrence: { frequency: 'daily', interval: 1, count: 3 } })
    const dialog = await openEvent(page, 'Chuỗi sửa')
    await dialog.getByPlaceholder('Thêm tiêu đề sự kiện...').fill('Chuỗi đã sửa')
    await dialog.getByRole('button', { name: 'Cập nhật', exact: true }).click()
    await expect(page.getByText('Chỉ lần này', { exact: true })).toBeVisible()
    await expect(page.getByText('Tất cả các lần trong chuỗi', { exact: true })).toBeVisible()
    await expect(page.getByText('Lần này và các lần tiếp theo', { exact: true })).toHaveCount(0)
  })

  test('[US-16.AC5] sự kiện Google chỉ đọc mở ở chế độ chỉ xem', async ({ member: { page, seeded } }) => {
    await insertDoc('Event', { userId: seeded.user.id, title: 'Chỉ đọc Google', entryType: 'event', ...slot(), isGoogleReadOnly: true, syncOrigin: 'google', recurrence: { frequency: 'none' } })
    const dialog = await openEvent(page, 'Chỉ đọc Google')
    await expect(dialog.getByRole('heading', { name: 'Chỉ đọc Google' })).toBeVisible()
    await expect(dialog.getByRole('textbox')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Cập nhật', exact: true })).toHaveCount(0)
  })

  test('[US-17.AC1] xóa sự kiện đơn rồi hoàn tác trong thời hạn', async ({ member: { page, seeded } }) => {
    await newEvent(seeded, 'Xóa rồi hoàn tác')
    await page.goto('/calendar/list')
    await page.getByRole('button', { name: /^Xóa/ }).first().click()
    await page.getByRole('button', { name: 'Xác nhận xóa' }).click()
    await expect(page.getByText('Xóa rồi hoàn tác', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Hoàn tác', exact: true }).click()
    await expect(page.getByText('Xóa rồi hoàn tác', { exact: true }).first()).toBeVisible()
    await page.waitForTimeout(9_000)
    expect(await findDocs('Event', { title: 'Xóa rồi hoàn tác' })).toHaveLength(1)
  })

  test('[US-17.AC2] xóa một lần của chuỗi: chọn phạm vi, các lần khác còn lại', async ({ member: { page, seeded } }) => {
    const id = await newEvent(seeded, 'Chuỗi xóa', { recurrence: { frequency: 'daily', interval: 1, count: 3 } })
    await page.goto('/calendar/list')
    await page.getByRole('button', { name: /^Xóa/ }).first().click()
    await expect(page.getByText('Chỉ lần này', { exact: true })).toBeVisible()
    await page.getByText('Chỉ lần này', { exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: /Xóa|Xác nhận|Đồng ý/ }).last().click()
    await expect.poll(async () => (await findOne<{ exceptionDates: string[] }>('Event', { _id: id })).exceptionDates.length, { timeout: 15_000 }).toBe(1)
  })

  test('[US-18.AC1][US-18.AC2] đổi chế độ xem được ghi nhớ; nút Hôm nay quay về ngày hiện tại', async ({ member: { page } }) => {
    await page.goto('/calendar/month')
    await page.getByRole('button', { name: 'Tuần', exact: true }).click()
    await expect(page).toHaveURL(/\/calendar\/week/)
    await page.goto('/dashboard')
    await page.goto('/calendar')
    await expect(page).toHaveURL(/\/calendar\/week/)
    await page.goto('/calendar/month')
    const month = page.getByText(/tháng \d{1,2}.*\d{4}/i).first()
    const current = await month.innerText()
    await page.getByRole('button', { name: 'Sau', exact: true }).click()
    await expect(month).not.toHaveText(current)
    await page.getByRole('button', { name: 'Hôm nay', exact: true }).click()
    await expect(month).toHaveText(current, { ignoreCase: true })
  })

  test('[US-24.AC1] đổi ngày bắt đầu tuần rồi Lưu: giữ sau khi tải lại', async ({ member: { page } }) => {
    await page.goto('/calendar/month')
    const header = page.getByText(/^(T2|CN)$/).first()
    const before = (await header.innerText()).trim()
    await page.getByRole('button', { name: 'Cài đặt lịch' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(before === 'T2' ? 'Chủ nhật' : 'Thứ Hai', { exact: true }).click()
    await dialog.getByRole('button', { name: /^Lưu/ }).click()
    await expect(header).not.toHaveText(before)
    await page.reload()
    await expect(header).not.toHaveText(before)
  })

  test('[US-25.AC2][US-25.AC3][US-25.AC4] tắt từng nhóm ngày lễ ở thanh bên; chi tiết ngày lễ chỉ đọc', async ({ member: { page } }) => {
    await page.goto('/calendar/year')
    await page.goto('/calendar/list')
    await page.goto('/calendar/month')
    const holiday = page.getByText('Tết Dương lịch').first()
    for (let index = 0; index < 12 && !(await holiday.isVisible()); index += 1) {
      await page.getByRole('button', { name: /Tháng sau|Kỳ sau|Tiếp theo|Sau/ }).first().click()
      await page.waitForTimeout(150)
    }
    await holiday.click()
    const detail = page.getByRole('dialog')
    await expect(detail).toContainText('Tết Dương lịch')
    await expect(detail.getByRole('button', { name: /^(Lưu|Xóa|Chỉnh sửa)/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.goto('/calendar/month')
    for (let index = 0; index < 12 && !(await holiday.isVisible()); index += 1) {
      await page.getByRole('button', { name: /Tháng sau|Kỳ sau|Tiếp theo|Sau/ }).first().click()
      await page.waitForTimeout(150)
    }
    await page.getByRole('button', { name: 'Ngày lễ ở Việt Nam', exact: true }).click()
    await page.getByRole('button', { name: 'Ngày nghỉ lễ chính thức' }).click()
    await expect(page.getByRole('button', { name: 'Ngày nghỉ lễ chính thức' })).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: 'Ngày lễ & Kỷ niệm' }).click()
    await expect(page.getByText('Tết Dương lịch')).toHaveCount(0)
  })

  test('[US-29.AC3][US-29.AC4] lịch công khai: khách phải đăng nhập để theo dõi, chủ không có nút, riêng tư thì từ chối', async ({ context, page }) => {
    const owner = await seedUser()
    const id = await newCategory(owner, 'Lịch Mở', { settings: { ...settings, privacy: 'public' } })
    const api = await apiAs(owner)
    const token = (await api.post(`/calendar/categories/${id}/public-token`)).body.data.publicToken as string
    await page.goto(`/calendar/public/${token}`)
    await page.getByRole('button', { name: '+ Theo dõi lịch' }).click()
    await expect(page).toHaveURL(/\/login/)
    await signIn(context, owner)
    await page.goto(`/calendar/public/${token}`)
    await expect(page.getByText('Lịch Mở').first()).toBeVisible()
    await expect(page.getByRole('button', { name: /Theo dõi/ })).toHaveCount(0)
    await api.put(`/calendar/categories/${id}`, { settings })
    await page.reload()
    await expect(page.getByText(/không tồn tại|riêng tư/).first()).toBeVisible()
  })

  test('[US-30.AC2][US-30.AC3][US-31.AC2] nhập .ics sai định dạng báo lỗi; thành viên chỉ xem không nhập được', async ({ context, page }) => {
    const owner = await seedUser()
    const viewer = await seedUser()
    await newCategory(owner, 'Lịch Tệp', { sharedWith: [{ email: viewer.user.email, role: 'viewer' }] })
    const openIcs = async () => {
      await page.goto('/calendar/month')
      await openCategoryMenu(page, 'Lịch Tệp')
      await page.getByRole('button', { name: /\.ics/i }).or(page.getByRole('menuitem', { name: /\.ics/i })).first().click()
      return page.getByRole('dialog')
    }
    await signIn(context, owner)
    let dialog = await openIcs()
    await dialog.locator('input[type=file]').setInputFiles({ name: 'sai.ics', mimeType: 'text/calendar', buffer: Buffer.from('không phải lịch') })
    await expect(dialog.getByText('Không tìm thấy sự kiện (VEVENT) hợp lệ')).toBeVisible()
    await dialog.locator('input[type=file]').setInputFiles({ name: 'to.ics', mimeType: 'text/calendar', buffer: Buffer.alloc(1_048_577, 'x') })
    await expect(dialog.getByText('Tệp .ics không được vượt quá 1 MB.')).toBeVisible()
    await signIn(context, viewer)
    dialog = await openIcs()
    await expect(dialog.getByText('nên chỉ có thể xuất file')).toBeVisible()
    await expect(dialog.locator('input[type=file]')).toHaveCount(0)
    await page.goto('/calendar/month')
    await openCategoryMenu(page, 'Nhiệm vụ & Deadline')
    await expect(page.getByText('Chỉ hiện lịch này')).toBeVisible()
    await expect(page.getByRole('button', { name: /\.ics/i })).toHaveCount(0)
  })

  test('[US-28.AC5] thành viên chỉnh sửa sự kiện không mở được phần cài đặt và chia sẻ lịch', async ({ context, page }) => {
    const owner = await seedUser()
    const editor = await seedUser()
    await newCategory(owner, 'Lịch Biên Tập', { sharedWith: [{ email: editor.user.email, role: 'editor' }] })
    await signIn(context, editor)
    await page.goto('/calendar/month')
    await openCategoryMenu(page, 'Lịch Biên Tập')
    await expect(page.getByRole('button', { name: 'Chỉnh sửa lịch' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Xóa lịch' })).toHaveCount(0)
  })

  test('[US-33.AC2] khách đã từ chối mở lại sự kiện và tham gia lại', async ({ context, page }) => {
    const owner = await seedUser()
    const guest = await seedUser()
    const id = await newEvent(owner, 'Mời lại', { guests: [{ email: guest.user.email }] })
    await (await apiAs(guest)).patch(`/calendar/events/${id}/invitations/me`, { status: 'declined' })
    await signIn(context, guest)
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Xem thông báo' }).click()
    await page.getByText('Lời mời tham gia sự kiện: Mời lại').first().click()
    await page.getByRole('dialog').getByRole('button', { name: /Tham gia lại/ }).first().click()
    await expect.poll(async () => (await findOne<{ guests: Array<{ status: string }> }>('Event', { _id: id })).guests[0]?.status).toBe('accepted')
    await expect.poll(async () => (await findDocs('Notification', { userId: owner.user.id, type: 'event_response' })).length).toBeGreaterThan(1)
  })
})

test.describe('Nghiệm thu giao diện: Lịch - sao chép, hoàn tác, kéo thả, ngày lễ, AI', () => {
  type Stored = { _id: string; title: string; startDate: string; endDate: string; calendarId?: string; guests?: unknown[]; shareToken?: string | null }
  const HOUR = 3_600_000
  // Cố định đồng hồ trình duyệt giữa tháng để kết quả không phụ thuộc ngày chạy.
  const NOW = new Date('2027-01-15T03:00:00Z')
  test.beforeEach(({ member: { page } }) => page.clock.setFixedTime(NOW))
  const at = (offset: number) => {
    const start = new Date(Math.floor((NOW.getTime() + offset) / HOUR) * HOUR)
    return { startDate: start.toISOString(), endDate: new Date(start.getTime() + 2 * HOUR).toISOString() }
  }
  const copyFromList = async (page: Page, title: string) => {
    await page.goto('/calendar/list')
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible()
    await page.getByRole('button', { name: 'Sao chép', exact: true }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect.poll(async () => (await findDocs('Event', { title: `Bản sao - ${title}` })).length).toBe(1)
    return findOne<Stored>('Event', { title: `Bản sao - ${title}` })
  }

  // SRS US-15.AC2/AC3 chưa cập nhật theo quyết định này nên không gắn mã tiêu chí.
  for (const [label, offset] of [['tương lai', 48 * HOUR], ['quá khứ', -72 * HOUR]] as const) {
    test(`sao chép sự kiện ${label}: bắt đầu hôm nay đúng giờ gốc, không mang theo khách mời và liên kết`, async ({ member: { page, seeded } }) => {
      const guest = await seedUser()
      const title = offset > 0 ? 'Sắp tới' : 'Đã qua'
      const id = await newEvent(seeded, title, { ...at(offset), guests: [{ email: guest.user.email }] })
      expect((await (await apiAs(seeded)).post(`/calendar/events/${id}/share`, { requiresApproval: false })).status).toBeLessThan(300)
      const copy = await copyFromList(page, title)
      expect([copy.guests ?? [], copy.shareToken ?? null]).toEqual([[], null])
      expect(new Date(copy.endDate).getTime() - new Date(copy.startDate).getTime()).toBe(2 * HOUR)
      const day = (value: string | number) => new Date(value).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
      expect(day(copy.startDate)).toBe(day(NOW.getTime()))
    })
  }

  test('[US-15.AC4] sao chép từ lịch chỉ xem: tự chọn lịch mình được thêm sự kiện', async ({ member: { page, seeded } }) => {
    const owner = await seedUser()
    const shared = await newCategory(owner, 'Chỉ Được Xem', { sharedWith: [{ email: seeded.user.email, role: 'viewer' }] })
    await newEvent(owner, 'Của người khác', { calendarId: shared, ...at(48 * HOUR) })
    const copy = await copyFromList(page, 'Của người khác')
    expect(String(copy.calendarId)).not.toBe(shared)
    const category = await findOne<{ userId: string; name: string }>('CalendarCategory', { _id: copy.calendarId })
    expect([String(category.userId), category.name]).not.toContain('Nhiệm vụ & Deadline')
    expect(String(category.userId)).toBe(seeded.user.id)
  })

  test('[US-15.AC5] nhiều trường sai cùng lúc hiện lỗi đồng thời và không lưu', async ({ member: { page, seeded } }) => {
    await newEvent(seeded, 'Sắp bị sửa sai', at(48 * HOUR))
    const dialog = await openEvent(page, 'Sắp bị sửa sai')
    // Chờ biểu mẫu nạp xong dữ liệu rồi mới gõ.
    await expect(dialog.locator('input[type="text"]').first()).toHaveValue('Sắp bị sửa sai')
    await page.waitForLoadState('networkidle')
    await dialog.getByPlaceholder('Thêm hội nghị truyền hình trên Google Meet, Zoom...').fill('khong-phai-url')
    await dialog.locator('input[type="text"]').first().fill('')
    await dialog.getByRole('button', { name: 'Cập nhật', exact: true }).click()
    await expect(dialog.locator('#title-error')).toBeVisible()
    await expect(dialog.locator('#online-meeting-url-error')).toHaveText('Link họp trực tuyến không đúng định dạng URL')
    expect((await findDocs('Event', { title: 'Sắp bị sửa sai' }))).toHaveLength(1)
  })

  test('[US-17.AC1] xóa sự kiện đơn: hoàn tác khôi phục, nút hoàn tác tự mất sau 8 giây', async ({ member: { page, seeded } }) => {
    await newEvent(seeded, 'Xóa rồi lấy lại', at(48 * HOUR))
    await page.goto('/calendar/list')
    const remove = async () => {
      await page.getByRole('button', { name: /^Xóa/ }).first().click()
      await page.getByRole('dialog').getByRole('button', { name: /^(Xác nhận xóa|Xóa)$/ }).click()
      await expect.poll(async () => (await findDocs('Event', { title: 'Xóa rồi lấy lại' })).length).toBe(0)
    }
    const undo = page.getByRole('button', { name: 'Hoàn tác', exact: true })
    await remove()
    await undo.click()
    await expect.poll(async () => (await findDocs('Event', { title: 'Xóa rồi lấy lại' })).length).toBe(1)
    await page.reload()
    await remove()
    await expect(undo).toBeVisible()
    await page.waitForTimeout(6_000)
    await expect(undo).toBeVisible()
    await expect(undo).toHaveCount(0, { timeout: 4_000 })
  })

  test('[US-17.AC2] chuỗi lặp: chỉ lần này thì có hoàn tác, toàn bộ chuỗi thì không', async ({ member: { page, seeded } }) => {
    await newEvent(seeded, 'Chuỗi xóa', { ...at(48 * HOUR), recurrence: { frequency: 'daily', interval: 1, count: 3 } })
    await page.goto('/calendar/list')
    const rows = page.getByText('Chuỗi xóa', { exact: true })
    await expect(rows).toHaveCount(3)
    const dialog = page.getByRole('dialog')
    const open = (row: number) => page.getByRole('button', { name: /^Xóa/ }).nth(row).click()
    // Lần đầu của chuỗi không có lựa chọn "các lần tiếp theo".
    await open(0)
    await expect(dialog.getByText('Chỉ lần này')).toBeVisible()
    await expect(dialog.getByText('Lần này và các lần tiếp theo')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.reload()
    await open(1)
    for (const option of ['Chỉ lần này', 'Lần này và các lần tiếp theo', 'Tất cả các lần trong chuỗi']) await expect(dialog.getByText(option)).toBeVisible()
    await page.reload()
    const remove = async (scope: string) => {
      await open(0)
      await dialog.getByText(scope).click()
      await dialog.getByRole('button', { name: /^(Xóa|Xác nhận xóa)$/ }).click()
    }
    await remove('Chỉ lần này')
    await expect(rows).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Hoàn tác', exact: true })).toBeVisible()
    await page.reload()
    await remove('Tất cả các lần trong chuỗi')
    await expect(rows).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Hoàn tác', exact: true })).toHaveCount(0)
  })

  test('[US-19.AC2] chế độ Ngày: kéo cạnh dưới đổi thời lượng theo bước 15 phút, có hoàn tác', async ({ member: { page, seeded } }) => {
    const id = await newEvent(seeded, 'Kéo dãn', { startDate: '2027-01-15T02:00:00.000Z', endDate: '2027-01-15T03:00:00.000Z' })
    await page.goto('/calendar/day')
    const handle = page.getByRole('button', { name: 'Kéo đổi thời lượng' }).or(page.getByLabel('Kéo đổi thời lượng')).first()
    await handle.scrollIntoViewIfNeeded()
    await handle.hover()
    const box = (await handle.boundingBox())!
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 60, { steps: 10 })
    await page.mouse.up()
    const length = async () => {
      const stored = await findOne<Stored>('Event', { _id: id })
      return (new Date(stored.endDate).getTime() - new Date(stored.startDate).getTime()) / 60_000
    }
    await expect.poll(length).toBeGreaterThan(60)
    expect((await length()) % 15).toBe(0)
    await expect(page.getByRole('button', { name: 'Hoàn tác', exact: true })).toBeVisible()
  })

  test('[US-19.AC4, US-19.AC5] ngày lễ không kéo được; kéo sự kiện lịch chỉ xem bị từ chối', async ({ member: { page, seeded } }) => {
    await page.clock.setFixedTime(new Date('2027-01-15T03:00:00Z'))
    const owner = await seedUser()
    const shared = await newCategory(owner, 'Xem Thôi', { sharedWith: [{ email: seeded.user.email, role: 'viewer' }] })
    const id = await newEvent(owner, 'Không được kéo', { calendarId: shared, startDate: '2027-01-12T02:00:00.000Z', endDate: '2027-01-12T03:00:00.000Z' })
    await page.goto('/calendar/month')
    const holiday = page.getByRole('button', { name: /Tết Dương lịch/ }).first()
    await expect(holiday).toBeVisible()
    expect(await holiday.evaluate((el) => (el.closest('[draggable]') as HTMLElement | null)?.getAttribute('draggable') ?? 'false')).toBe('false')
    const chip = page.locator('[draggable]').filter({ hasText: 'Không được kéo' }).first()
    await expect(chip).toBeVisible()
    await chip.dragTo(page.locator('div.group.relative').filter({ hasText: /^20(?!\d)/ }).first())
    await expect(page.getByText(/không có quyền|chỉ có quyền|Không thể/i).first()).toBeVisible()
    expect(new Date((await findOne<Stored>('Event', { _id: id })).startDate).toISOString()).toBe('2027-01-12T02:00:00.000Z')
    await page.reload()
    await expect(chip).toBeVisible()
  })

  test('[US-25.AC1, US-25.AC2, US-25.AC3, US-25.AC4] ngày lễ hiện ở 4 chế độ, chỉ đọc, bật tắt trên thanh bên', async ({ member: { page } }) => {
    await page.clock.setFixedTime(new Date('2027-01-01T03:00:00Z'))
    const holiday = page.getByRole('main').getByText(/Tết Dương lịch/).first()
    for (const view of ['day', 'week', 'list', 'month']) {
      await page.goto(`/calendar/${view}`)
      await expect(holiday, view).toBeVisible()
    }
    await holiday.click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Ngày lễ ở Việt Nam' })
    await expect(dialog.getByText(/Tết Dương lịch/).first()).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Sửa|Xóa|Lưu/ })).toHaveCount(0)
    await expect(dialog.locator('input, textarea')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Đóng chi tiết ngày lễ' }).click()
    await page.getByRole('button', { name: 'Ngày lễ ở Việt Nam', exact: true }).click()
    await page.getByRole('button', { name: 'Ngày nghỉ lễ chính thức' }).click()
    await expect(holiday).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByText('Ngày lễ ở Việt Nam', { exact: true }).first().click()
    await expect(page.getByRole('checkbox', { name: 'Ngày lễ ở Việt Nam' })).not.toBeChecked()
    await expect(page.getByText(/Tết Dương lịch|Ông Công/)).toHaveCount(0)
  })

  test('[US-32.AC1, US-32.AC2] điền nhanh: mô tả quá ngắn báo lỗi; gợi ý điền vào biểu mẫu mà không lưu', async ({ member: { page } }) => {
    await page.goto('/calendar/month')
    await page.getByRole('button', { name: 'Tạo mới sự kiện' }).click()
    await page.getByRole('menuitem', { name: /Sự kiện/ }).click({ timeout: 2_000 }).catch(() => undefined)
    const dialog = page.getByRole('dialog').first()
    const prompt = dialog.getByRole('textbox', { name: 'Mô tả lịch trình bằng ngôn ngữ tự nhiên' })
    await expect(prompt).toHaveAttribute('maxlength', '500')
    await prompt.fill('ab')
    await dialog.getByRole('button', { name: 'Điền bằng AI' }).click()
    await expect(dialog.getByText('Vui lòng nhập mô tả ít nhất 3 ký tự để AI phân tích.')).toBeVisible()
    // Không gọi dịch vụ AI thật: giả lập bản nháp máy chủ trả về.
    await page.route('**/api/v1/calendar/events/parse-natural-language', (route) => route.fulfill({ json: { success: true, data: { draft: {
      entryType: 'event', title: 'Họp nhóm đồ án', description: 'Bàn kiểm thử', startDate: '2027-03-02T02:00:00.000Z', endDate: '2027-03-02T03:00:00.000Z', deadline: null,
      isAllDay: false, location: 'Phòng A101', onlineMeetingUrl: '', priority: 'medium', recurrence: { frequency: 'none' }, reminders: [], checklist: [],
    } } } }))
    await prompt.fill('Họp nhóm đồ án 9h sáng mai ở A101')
    await dialog.getByRole('button', { name: 'Điền bằng AI' }).click()
    await expect(dialog.locator('input[value="Họp nhóm đồ án"]')).toHaveCount(1)
    await expect(dialog.locator('input[value="Phòng A101"]')).toHaveCount(1)
    expect(await findDocs('Event', { title: 'Họp nhóm đồ án' })).toHaveLength(0)
  })

  test('[NFR-09] tiêu đề tháng không bị cắt ở 1280 px', async ({ member: { page } }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/calendar/month')
    const title = page.getByRole('main').getByRole('heading', { name: /tháng \d{1,2}.*\d{4}/i }).first()
    await expect(title).toBeVisible()
    expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  })
})
