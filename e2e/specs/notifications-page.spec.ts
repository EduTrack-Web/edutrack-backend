import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, findOne, insertDoc, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const DAY_MS = 86_400_000

const add = (seeded: Seeded, title: string, fields: Record<string, unknown> = {}) =>
  insertDoc<{ _id: string }>('Notification', { userId: seeded.user.id, type: 'system', title, message: `Nội dung ${title}`, ...fields })

const row = (page: Page, title: string) => page.getByRole('main').getByRole('listitem').filter({ hasText: title })
const bell = (page: Page) => page.getByRole('button', { name: 'Xem thông báo' })
const titlesOf = async (seeded: Seeded) => (await findDocs<{ title: string }>('Notification', { userId: seeded.user.id })).map((item) => item.title).sort()

test.describe('Trang thông báo', () => {
  test('mở từ chuông, chia theo ngày, lọc theo loại và chưa đọc', async ({ member: { page, seeded } }) => {
    await add(seeded, 'Nhắc họp', { type: 'event_reminder', link: '/calendar' })
    await add(seeded, 'Xin xem ghi chú', { link: '/notes/65f000000000000000000001' })
    await add(seeded, 'Kết bạn', { type: 'friend_request', link: '/chat/requests', isRead: true })
    await add(seeded, 'Tin hệ thống cũ', { createdAt: new Date(Date.now() - DAY_MS) })
    await page.goto('/dashboard')
    await bell(page).click()
    await page.getByRole('link', { name: 'Xem tất cả thông báo →' }).click()
    await expect(page).toHaveURL(/\/notifications$/)

    await expect(page.getByRole('region', { name: 'Hôm nay' }).getByRole('listitem')).toHaveCount(3)
    await expect(page.getByRole('region', { name: 'Hôm qua' }).getByRole('listitem')).toHaveCount(1)
    await expect(page.getByRole('button', { name: /^Tất cả/ }).getByLabel('3 chưa đọc')).toBeVisible()

    await page.getByRole('button', { name: /^Ghi chú/ }).click()
    await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
    await expect(row(page, 'Xin xem ghi chú')).toBeVisible()
    await page.getByRole('button', { name: /^Trò chuyện/ }).click()
    await expect(row(page, 'Kết bạn')).toBeVisible()
    await page.getByRole('button', { name: 'Chỉ hiện chưa đọc' }).click()
    await expect(page.getByText('Bạn đã đọc hết thông báo.')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Chỉ hiện chưa đọc' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('chọn nhiều để đánh dấu đọc, chưa đọc và xóa; chuông và tab khác cập nhật ngay', async ({ context, member: { page, seeded } }) => {
    for (const title of ['A', 'B', 'C']) await add(seeded, `Tin ${title}`)
    const other = await context.newPage()
    await other.goto('/notifications')
    await page.goto('/notifications')
    await expect(bell(other)).toHaveText('3')

    await page.getByRole('checkbox', { name: 'Chọn thông báo Tin A' }).check()
    await page.getByRole('checkbox', { name: 'Chọn thông báo Tin B' }).check()
    const bar = page.getByRole('toolbar', { name: 'Thao tác với thông báo đã chọn' })
    await bar.getByRole('button', { name: 'Đánh dấu đã đọc' }).click()
    await expect(bar).toBeHidden()
    await expect(bell(page)).toHaveText('1')
    await expect(bell(other)).toHaveText('1')
    await expect(row(other, 'Tin A').getByRole('button', { name: 'Đánh dấu chưa đọc' })).toBeVisible()

    await row(page, 'Tin A').getByRole('button', { name: 'Đánh dấu chưa đọc' }).click()
    await expect(bell(other)).toHaveText('2')

    await page.getByRole('checkbox', { name: 'Chọn thông báo Tin A' }).check()
    await bar.getByRole('button', { name: 'Chọn tất cả' }).click()
    await expect(bar).toContainText('Đã chọn 3')
    await bar.getByRole('button', { name: 'Bỏ chọn tất cả' }).click()
    await row(page, 'Tin C').getByRole('button', { name: 'Xóa' }).click()
    await expect(row(other, 'Tin C')).toHaveCount(0)
    expect(await titlesOf(seeded)).toEqual(['Tin A', 'Tin B'])
  })

  test('đọc tất cả trong chuông cập nhật trang; xóa đã đọc phải xác nhận', async ({ member: { page, seeded } }) => {
    await add(seeded, 'Đã đọc', { isRead: true })
    await add(seeded, 'Chưa đọc')
    await page.goto('/notifications')
    await page.getByRole('button', { name: 'Xóa tất cả đã đọc' }).click()
    const dialog = page.getByRole('dialog', { name: 'Xóa tất cả thông báo đã đọc?' })
    await dialog.getByRole('button', { name: 'Hủy' }).click()
    expect(await titlesOf(seeded)).toHaveLength(2)
    await page.getByRole('button', { name: 'Xóa tất cả đã đọc' }).click()
    await dialog.getByRole('button', { name: 'Xóa', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(await titlesOf(seeded)).toEqual(['Chưa đọc'])

    await bell(page).click()
    await page.getByRole('button', { name: 'Đánh dấu đã đọc', exact: true }).click()
    await expect(row(page, 'Chưa đọc').getByRole('button', { name: 'Đánh dấu chưa đọc' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Đọc tất cả' })).toBeDisabled()
  })

  test('trả lời lời mời ngay trên trang; xóa thông báo không xóa lời mời', async ({ context, page }) => {
    const [owner, guest] = [await seedUser(), await seedUser()]
    const start = new Date(Date.now() + DAY_MS)
    const ownerApi = await apiAs(owner)
    const invite = async (title: string) => (await ownerApi.post('/calendar/events', {
      title, entryType: 'event', startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString(), guests: [{ email: guest.user.email }],
    })).body.data.event.id as string
    const [accepted, deleted] = [await invite('Buổi một'), await invite('Buổi hai')]
    await expect.poll(async () => (await titlesOf(guest)).length).toBe(2)
    const guestStatus = async (id: string) => (await findOne<{ guests: Array<{ status: string }> }>('Event', { _id: id })).guests[0]?.status

    await signIn(context, guest)
    await page.goto('/notifications')
    await row(page, 'Buổi một').getByRole('button', { name: 'Tham gia', exact: true }).click()
    await expect(row(page, 'Buổi một').getByText('✓ Đã chấp nhận tham gia')).toBeVisible()
    await expect(bell(page)).toHaveText('1')
    expect(await guestStatus(accepted)).toBe('accepted')

    await row(page, 'Buổi hai').getByRole('button', { name: 'Xóa' }).click()
    const dialog = page.getByRole('dialog', { name: 'Xóa 1 thông báo?' })
    await expect(dialog).toContainText('bạn vẫn trả lời được trong sự kiện')
    await dialog.getByRole('button', { name: 'Xóa', exact: true }).click()
    await expect(row(page, 'Buổi hai')).toHaveCount(0)
    expect(await guestStatus(deleted)).toBe('pending')
  })

  test('tải thêm thông báo cũ và mở đúng màn hình', async ({ member: { page, seeded } }) => {
    for (let index = 0; index < 35; index += 1) {
      await add(seeded, `Tin số ${index}`, { createdAt: new Date(Date.now() - index * 60_000), link: '/account' })
    }
    await page.goto('/notifications')
    await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(30)
    await page.getByRole('button', { name: 'Xem thêm thông báo cũ hơn' }).click()
    await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(35)
    await expect(page.getByRole('button', { name: 'Xem thêm thông báo cũ hơn' })).toHaveCount(0)
    await row(page, 'Tin số 34').getByRole('button', { name: /Nội dung Tin số 34/ }).click()
    await expect(page).toHaveURL(/\/account$/)
    await expect.poll(async () => (await findDocs<{ isRead: boolean }>('Notification', { title: 'Tin số 34', userId: seeded.user.id }))[0]?.isRead).toBe(true)
  })
})
