import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'

import type { Browser, Locator, Page } from '@playwright/test'

import { API, apiAs, befriend, expect, findDocs, findOne, seedUser, signIn, test, VALID_PASSWORD, type Seeded } from '../fixtures.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')

const upload = async (page: Page, path: string, file: { name: string; mimeType: string; buffer: Buffer }) => {
  const csrf = await (await page.request.get(`${API}/auth/csrf-token`)).json() as { data: { csrfToken: string } }
  const sent = await page.request.post(`${API}${path}`, {
    headers: { 'x-csrf-token': csrf.data.csrfToken },
    multipart: { content: '', clientMessageId: randomUUID(), file },
  })
  expect(sent.status(), await sent.text()).toBe(201)
  return ((await sent.json()) as { data: { message: { id: string } } }).data.message.id
}

const pageOf = async (browser: Browser, seeded: Seeded) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  await signIn(context, seeded)
  return context.newPage()
}

const newGroup = async () => {
  const [owner, member, third] = await Promise.all([
    seedUser({ fullName: 'Trưởng Nhóm' }), seedUser({ fullName: 'Thành Viên' }), seedUser({ fullName: 'Người Thứ Ba' }),
  ])
  await befriend(owner.user, member.user)
  await befriend(owner.user, third.user)
  const api = await apiAs(owner)
  const created = await api.post('/chat/groups', { name: 'Nhóm Quyền', participantIds: [member.user.id, third.user.id] })
  expect(created.status).toBe(201)
  return { owner, member, third, api, groupId: created.body.data.group.id as string }
}

const paintedPicture = (page: Page) => page.evaluate(async () => {
  const canvas = document.createElement('canvas')
  canvas.width = 800
  canvas.height = 400
  const context = canvas.getContext('2d')!
  context.fillStyle = '#ff0000'
  context.fillRect(0, 0, 400, 400)
  context.fillStyle = '#0000ff'
  context.fillRect(400, 0, 400, 400)
  return canvas.toDataURL('image/png').split(',')[1]!
})

const drag = async (page: Page, target: Locator, dx: number) => {
  const box = (await target.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 6 })
  await page.mouse.up()
}

const fillLogin = async (page: Page, seeded: Seeded) => {
  await page.locator('#identifier').fill(seeded.user.username)
  await page.locator('#password').fill(VALID_PASSWORD)
  await page.locator('form button[type=submit]').click()
}

test.use({ viewport: { width: 1600, height: 900 } })

test.describe('Ảnh và tệp trong cuộc trò chuyện', () => {
  test('nhấn ảnh thì xem ngay trong trang; mục Ảnh và Tệp tự cập nhật', async ({ member: { page, seeded }, browser }) => {
    const friend = await seedUser({ fullName: 'Bạn Gửi Ảnh' })
    const { id } = await befriend(seeded.user, friend.user)
    const path = `/chat/direct-conversations/${id}/messages`
    const other = await pageOf(browser, friend)
    await upload(other, path, { name: 'mot.png', mimeType: 'image/png', buffer: PNG })
    const secondId = await upload(other, path, { name: 'hai.png', mimeType: 'image/png', buffer: PNG })
    await upload(other, path, { name: 'de-cuong.pdf', mimeType: 'application/pdf', buffer: PDF })

    await page.goto(`/chat/conversations/${id}`)
    const info = page.getByRole('complementary', { name: 'Thông tin trò chuyện' })
    await expect(info.getByRole('button', { name: 'Ảnh (2)' })).toBeVisible()
    await expect(info.getByRole('button', { name: 'Tệp (1)' })).toBeVisible()

    await page.locator('article').getByRole('button', { name: 'Xem ảnh hai.png' }).click()
    const viewer = page.getByRole('dialog', { name: 'Xem ảnh' })
    await expect(viewer.getByText('hai.png')).toBeVisible()
    await expect(viewer.getByText('2/2')).toBeVisible()
    expect(page.context().pages()).toHaveLength(1)
    await expect(page).toHaveURL(new RegExp(`/chat/conversations/${id}`))
    await page.keyboard.press('ArrowLeft')
    await expect(viewer.getByText('mot.png')).toBeVisible()
    await expect(viewer.getByRole('button', { name: 'Ảnh trước' })).toHaveCount(0)
    await viewer.getByRole('button', { name: 'Ảnh sau' }).click()
    await expect(viewer.getByText('hai.png')).toBeVisible()
    await viewer.getByRole('img').click()
    await expect(viewer).toBeVisible()
    await viewer.getByRole('button', { name: 'Phóng to' }).click()
    await expect(viewer.getByRole('button', { name: 'Thu nhỏ' })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)

    await info.getByRole('button', { name: 'Tệp (1)' }).click()
    const [file] = await Promise.all([page.waitForEvent('download'), info.getByText('de-cuong.pdf').click()])
    expect(file.suggestedFilename()).toBe('de-cuong.pdf')
    await info.getByRole('button', { name: 'Ảnh (2)' }).click()
    await info.getByRole('button', { name: 'Xem ảnh mot.png' }).click()
    await expect(viewer.getByText('mot.png')).toBeVisible()
    await page.mouse.click(300, 700)
    await expect(viewer).toHaveCount(0)

    await upload(other, path, { name: 'ba.png', mimeType: 'image/png', buffer: PNG })
    await expect(info.getByRole('button', { name: 'Ảnh (3)' })).toBeVisible()
    const recalled = await (await apiAs(friend)).delete(`/chat/direct-conversations/${id}/messages/${secondId}`)
    expect(recalled.status, JSON.stringify(recalled.body)).toBeLessThan(300)
    await expect(info.getByRole('button', { name: 'Ảnh (2)' })).toBeVisible()
    await other.context().close()
  })

  test('điện thoại: đóng ảnh bằng Esc thì bảng thông tin vẫn mở', async ({ member: { page, seeded }, browser }) => {
    const friend = await seedUser()
    const { id } = await befriend(seeded.user, friend.user)
    const other = await pageOf(browser, friend)
    await upload(other, `/chat/direct-conversations/${id}/messages`, { name: 'mot.png', mimeType: 'image/png', buffer: PNG })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/chat/conversations/${id}`)
    await page.getByRole('button', { name: 'Mở thông tin trò chuyện' }).click()
    const info = page.getByRole('dialog', { name: 'Thông tin trò chuyện' })
    await info.getByRole('button', { name: 'Ảnh (1)' }).click()
    await info.getByRole('button', { name: 'Xem ảnh mot.png' }).click()
    const viewer = page.getByRole('dialog', { name: 'Xem ảnh' })
    await expect(viewer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    await expect(info).toBeVisible()
    await other.context().close()
  })
})

test.describe('Chặn và báo cáo', () => {
  test('từ thông tin trò chuyện: báo cáo rồi chặn; quản trị viên thấy đúng loại báo cáo', async ({ member: { page, seeded }, browser }) => {
    const friend = await seedUser({ fullName: 'Người Làm Phiền' })
    const { id } = await befriend(seeded.user, friend.user)
    await page.goto(`/chat/conversations/${id}`)
    const info = page.getByRole('complementary', { name: 'Thông tin trò chuyện' })
    await info.getByRole('button', { name: 'Báo cáo vi phạm' }).click()
    const report = page.getByRole('dialog', { name: 'Báo cáo người dùng' })
    await expect(report.getByText('Người Làm Phiền')).toBeVisible()
    await report.getByRole('radio', { name: 'Quấy rối, xúc phạm hoặc công kích' }).check()
    await report.getByRole('button', { name: 'Gửi báo cáo' }).click()
    await expect(report).toHaveCount(0)
    const saved = await findOne<{ targetType: string }>('ViolationReport', { targetId: friend.user.id })
    expect(saved.targetType).toBe('user')

    await info.getByRole('button', { name: 'Chặn người dùng' }).click()
    await page.getByRole('dialog', { name: 'Chặn Người Làm Phiền?' }).getByRole('button', { name: 'Chặn người dùng' }).click()
    await expect(page).toHaveURL(/\/chat$/)
    expect(await findDocs('UserBlock', { blockedId: friend.user.id })).toHaveLength(1)

    const admin = await pageOf(browser, await seedUser({ role: 'admin' }))
    await admin.goto('/admin/reports')
    const row = admin.getByRole('row').filter({ hasText: `@${friend.user.username}` })
    await expect(row.getByText('Tài khoản người dùng')).toBeVisible()
    await row.getByRole('button').click()
    const detail = admin.getByRole('dialog')
    await expect(detail.getByRole('radio')).toHaveCount(3)
    await expect(detail.locator('input[value=delete_content]')).toHaveCount(0)
    await detail.locator('input[value=warn_user]').check()
    await expect(detail.getByRole('checkbox')).toHaveCount(0)
    await detail.locator('#report-resolution-note').fill('Nhắc nhở lần đầu')
    await detail.locator('button[type=submit]').click()
    await expect.poll(async () => (await findOne<{ status: string }>('ViolationReport', { targetId: friend.user.id })).status).toBe('resolved')
    await admin.context().close()
  })

  test('trong nhóm: báo cáo nhóm, chặn rồi bỏ chặn từ thông tin tài khoản', async ({ page }) => {
    const { member, third, groupId } = await newGroup()
    await signIn(page.context(), member)
    await page.goto(`/chat/groups/${groupId}`)
    const info = page.getByRole('complementary', { name: 'Thông tin nhóm' })
    await info.getByRole('button', { name: 'Báo cáo nhóm' }).click()
    const report = page.getByRole('dialog', { name: 'Báo cáo nhóm trò chuyện' })
    await report.getByRole('button', { name: 'Gửi báo cáo' }).click()
    await expect(report).toHaveCount(0)
    expect(await findDocs('ViolationReport', { targetId: groupId, targetType: 'group' })).toHaveLength(1)

    const profile = page.getByRole('dialog', { name: 'Thông tin tài khoản' })
    await info.getByRole('button', { name: /^N ?Người Thứ Ba/ }).click()
    await profile.getByRole('button', { name: 'Chặn tài khoản' }).click()
    await page.getByRole('dialog', { name: 'Chặn Người Thứ Ba?' }).getByRole('button', { name: 'Chặn người dùng' }).click()
    await expect.poll(async () => (await findDocs('UserBlock', { blockedId: third.user.id })).length).toBe(1)
    await expect(page).toHaveURL(new RegExp(groupId))
    await info.getByRole('button', { name: /^N ?Người Thứ Ba/ }).click()
    await profile.getByRole('button', { name: 'Bỏ chặn' }).click()
    await expect.poll(async () => (await findDocs('UserBlock', { blockedId: third.user.id })).length).toBe(0)

    await info.getByRole('button', { name: /^T ?Thành Viên/ }).click()
    await expect(profile).toBeVisible()
    await page.waitForTimeout(500)
    await expect(profile.getByRole('button', { name: /Chặn|Báo cáo/ })).toHaveCount(0)
  })
})

test.describe('Mở liên kết khi chưa đăng nhập', () => {
  test('đăng nhập xong vào thẳng nội dung, kể cả khi mở trang đăng nhập ở tab khác rồi tải lại', async ({ page: first, context }) => {
    const { member, groupId } = await newGroup()
    await first.goto(`/chat/groups/${groupId}`)
    await expect(first).toHaveURL(`/login?returnUrl=${encodeURIComponent(`/chat/groups/${groupId}`)}`)
    const page = await context.newPage()
    await page.goto(first.url())
    await page.reload()
    await fillLogin(page, member)
    await expect(page).toHaveURL(new RegExp(`/chat/groups/${groupId}`))
    await expect(page.getByRole('heading', { name: 'Nhóm Quyền' }).first()).toBeVisible()
    await page.getByRole('link', { name: 'Tổng quan' }).first().click()
    await expect(page).toHaveURL(/\/dashboard/)
  })

  test('đăng nhập bằng Google (quay về /dashboard) vẫn vào đúng liên kết', async ({ page }) => {
    const { member, groupId } = await newGroup()
    await page.goto(`/chat/groups/${groupId}`)
    await expect(page).toHaveURL(`/login?returnUrl=${encodeURIComponent(`/chat/groups/${groupId}`)}`)
    await signIn(page.context(), member)
    await page.goto('/dashboard')
    await expect(page).toHaveURL(new RegExp(`/chat/groups/${groupId}`))
  })

  test('tài khoản mới: hoàn tất giới thiệu xong mới vào liên kết', async ({ page }) => {
    const seeded = await seedUser({ profileCompleted: false })
    await page.goto('/notes/trash')
    await expect(page).toHaveURL(/\/login/)
    await fillLogin(page, seeded)
    await expect(page).toHaveURL(/\/onboarding/)
    await page.getByRole('button', { name: 'Bỏ qua & Vào trang chủ' }).click()
    await expect(page).toHaveURL(/\/notes\/trash/)
  })

  test('lịch công khai: đăng nhập xong quay lại lịch; tự đăng xuất rồi đăng nhập với địa chỉ web khác thì vào trang chủ', async ({ page }) => {
    const [owner, guest] = await Promise.all([seedUser(), seedUser()])
    const api = await apiAs(owner)
    const created = await api.post('/calendar/categories', { name: 'Lịch Chia Sẻ', color: '#2563eb', settings: { timeZone: 'Asia/Ho_Chi_Minh', defaultDurationMinutes: 60, reminders: [], archived: false, privacy: 'public' } })
    expect(created.status, JSON.stringify(created.body)).toBeLessThan(300)
    const categoryId = (created.body.data.category ?? created.body.data).id as string
    const token = (await api.post(`/calendar/categories/${categoryId}/public-token`)).body.data.publicToken as string
    await page.goto(`/calendar/public/${token}`)
    await page.getByRole('button', { name: '+ Theo dõi lịch' }).click()
    await expect(page).toHaveURL(`/login?returnUrl=${encodeURIComponent(`/calendar/public/${token}`)}`)
    await fillLogin(page, guest)
    await expect(page).toHaveURL(new RegExp(`/calendar/public/${token}`))
    await page.goto('/notes')
    await page.getByRole('button', { name: 'Mở menu tài khoản' }).click()
    await page.getByText('Đăng xuất', { exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Đăng xuất' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.goto(`/login?returnUrl=${encodeURIComponent('//evil.example/a')}`)
    await fillLogin(page, guest)
    await expect(page).toHaveURL('/dashboard')
  })

  test('đã đăng nhập sẵn: returnUrl vào thẳng trang đó, dẫn ra web khác thì về trang chủ', async ({ member: { page } }) => {
    await page.goto('/calendar')
    await expect(page.getByRole('link', { name: 'Tổng quan' }).first()).toBeVisible()
    await page.goto('/login?returnUrl=%2Fnotes%2Ftrash')
    await expect(page).toHaveURL('/notes/trash')
    for (const outside of ['https://evil.example/a', '//evil.example/a', '/.//evil.example/a']) {
      await page.goto(`/login?returnUrl=${encodeURIComponent(outside)}`)
      await expect(page).toHaveURL('/dashboard')
    }
  })
})

test.describe('Ảnh đại diện và quyền trong nhóm', () => {
  test('căn chỉnh ảnh: phần được chọn là phần được lưu; hủy thì giữ ảnh cũ', async ({ member: { page } }) => {
    await page.goto('/account')
    await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click()
    const input = page.locator('input[type=file]')
    const picture = { name: 'hai-mau.png', mimeType: 'image/png', buffer: Buffer.from(await paintedPicture(page), 'base64') }
    const dialog = page.getByRole('dialog', { name: 'Chỉnh ảnh đại diện' })
    await input.setInputFiles(picture)
    await dialog.getByRole('button', { name: 'Hủy' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('Đã chọn')).toHaveCount(0)

    await input.setInputFiles(picture)
    const zoom = dialog.getByRole('slider', { name: 'Mức phóng to' })
    await dialog.getByRole('button', { name: 'Phóng to' }).click()
    await expect(zoom).toHaveValue('1.25')
    await dialog.getByRole('button', { name: 'Đặt lại' }).click()
    await expect(zoom).toHaveValue('1')
    await drag(page, dialog.getByRole('group', { name: 'Khung căn chỉnh ảnh' }), 400)
    await dialog.getByRole('button', { name: 'Dùng ảnh này' }).click()
    await expect(page.getByText('Đã chọn')).toBeVisible()
    const colours = await page.locator('img[src^="blob:"]').first().evaluate((image: HTMLImageElement) => {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const at = (x: number) => [...context.getImageData(x, canvas.height / 2, 1, 1).data]
      return { size: [canvas.width, canvas.height], left: at(8), right: at(canvas.width - 9) }
    })
    expect(colours.size).toEqual([400, 400])
    for (const colour of [colours.left, colours.right]) {
      expect(colour[0]).toBeGreaterThan(200)
      expect(colour[2]).toBeLessThan(60)
    }

    await input.setInputFiles({ name: 'hong.png', mimeType: 'image/png', buffer: Buffer.from('khong phai anh') })
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Dùng ảnh này' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })

  test('trưởng nhóm cấp quyền: thành viên đổi ảnh, đổi tên, chia sẻ nhóm; danh sách nhóm của người khác đổi theo ngay', async ({ page, browser }) => {
    const { owner, member, groupId } = await newGroup()
    await signIn(page.context(), owner)
    await page.goto(`/chat/groups/${groupId}`)
    const memberPage = await pageOf(browser, member)
    await memberPage.goto(`/chat/groups/${groupId}`)
    const info = page.getByRole('complementary', { name: 'Thông tin nhóm' })
    const memberInfo = memberPage.getByRole('complementary', { name: 'Thông tin nhóm' })
    await expect(memberInfo.getByRole('button', { name: /^T ?Trưởng Nhóm/ })).toBeVisible()
    const tools = ['Đổi ảnh đại diện nhóm', 'Đổi tên', 'Link mời']
    for (const name of tools) await expect(memberInfo.getByRole('button', { name })).toHaveCount(0)

    await info.getByRole('button', { name: 'Tùy chọn & Liên kết tham gia' }).click()
    for (const name of ['Đổi tên nhóm', 'Đổi ảnh nhóm', 'Chia sẻ liên kết mời']) {
      await info.getByRole('switch', { name }).click()
      await expect(info.getByRole('switch', { name })).toBeChecked()
    }
    for (const name of tools) await expect(memberInfo.getByRole('button', { name })).toBeVisible()

    await page.goto('/chat')
    const sidebar = page.getByRole('complementary', { name: 'Danh sách đoạn chat và tìm kiếm' })
    await expect(sidebar.getByText('Nhóm Quyền')).toBeVisible()
    await memberInfo.locator('input[type=file]').setInputFiles({ name: 'nhom.png', mimeType: 'image/png', buffer: Buffer.from(await paintedPicture(memberPage), 'base64') })
    await memberPage.getByRole('button', { name: 'Dùng ảnh này' }).click()
    await expect(sidebar.locator('img[src*="uploads/"]')).toBeVisible()
    await memberInfo.getByRole('button', { name: 'Đổi tên' }).click()
    await expect(memberInfo.getByLabel('Mô tả nhóm')).toHaveCount(0)
    await memberInfo.getByLabel('Tên nhóm').fill('Tên Do Thành Viên Đặt')
    await memberInfo.getByRole('button', { name: 'Lưu' }).click()
    await expect(sidebar.getByText('Tên Do Thành Viên Đặt')).toBeVisible()
    await memberInfo.getByRole('button', { name: 'Link mời' }).click()
    await expect(memberInfo.getByRole('button', { name: 'Chép link' })).toBeVisible()
    await expect(memberInfo.getByRole('switch')).toHaveCount(0)

    await page.goto(`/chat/groups/${groupId}`)
    await info.getByRole('button', { name: 'Tùy chọn & Liên kết tham gia' }).click()
    await info.getByRole('switch', { name: 'Chia sẻ liên kết mời' }).click()
    await expect(memberInfo.getByRole('button', { name: /Link mời|Chép link/ })).toHaveCount(0)
    const group = await findOne<{ avatarUrl?: string }>('ChatGroup', { _id: groupId })
    if (group.avatarUrl) await unlink(`public/${group.avatarUrl.split('/').slice(-3).join('/')}`).catch(() => undefined)
    await memberPage.context().close()
  })
})
