import { apiAs, expect, findOne, test } from '../fixtures.js'

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

test.describe('Phân hệ Quản lý ghi chú', () => {
  test('[US-40.AC3] chưa có ghi chú và lọc không có kết quả hiển thị đúng hai trạng thái trống', async ({ member: { page, seeded } }) => {
    await page.goto('/notes')
    await expect(page.getByText('Bạn chưa có ghi chú nào')).toBeVisible()
    const api = await apiAs(seeded)
    const created = await api.post('/notes', {})
    await api.patch(`/notes/${created.body.data.note.id}`, { title: 'Ôn tập giải tích', content: doc('đạo hàm') })
    await page.reload()
    await expect(page.getByText('Ôn tập giải tích')).toBeVisible()
    await page.getByPlaceholder('Tìm theo tiêu đề hoặc nội dung').fill('khong-ton-tai-xyz')
    await expect(page.getByText('Không tìm thấy ghi chú phù hợp')).toBeVisible()
    await expect(page.getByText('Bạn chưa có ghi chú nào')).toHaveCount(0)
  })

  test('[US-37.AC2] hủy hộp thoại xóa: ghi chú vẫn được giữ nguyên', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const id = (await api.post('/notes', {})).body.data.note.id as string
    await api.patch(`/notes/${id}`, { title: 'Không được xóa', content: doc('giữ lại') })
    await page.goto(`/notes/${id}`)
    await page.getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
    await page.getByRole('menuitem', { name: /Chuyển vào thùng rác|Xóa/ }).or(page.getByRole('button', { name: /Chuyển vào thùng rác|^Xóa/ })).first().click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Xóa ghi chú?' })
    await dialog.getByRole('button', { name: 'Hủy', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const stored = await findOne<{ deletedAt?: string | null; title: string }>('Note', { _id: id })
    expect([stored.title, stored.deletedAt ?? null]).toEqual(['Không được xóa', null])
    await expect(page).toHaveURL(new RegExp(`/notes/${id}`))
  })

  test('[US-36.AC6] rời trang khi còn thay đổi chưa lưu: hiện hộp thoại, chọn Ở lại thì giữ trang', async ({ member: { page, seeded } }) => {
    const api = await apiAs(seeded)
    const id = (await api.post('/notes', {})).body.data.note.id as string
    await page.goto(`/notes/${id}`)
    // Giữ yêu cầu lưu chưa hoàn tất để trạng thái "chưa lưu" kéo dài trong lúc người dùng rời trang.
    await page.route(`**/api/v1/notes/${id}`, async (route) => {
      if (route.request().method() === 'PATCH') return new Promise(() => undefined)
      return route.continue()
    })
    await page.locator('.ProseMirror').first().click()
    await page.keyboard.type('Nội dung đang soạn dở')
    await page.getByRole('link', { name: 'Tổng quan' }).first().click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Nội dung chưa được lưu' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Ở lại' }).click()
    await expect(page).toHaveURL(new RegExp(`/notes/${id}`))
    await page.getByRole('link', { name: 'Tổng quan' }).first().click()
    await page.getByRole('dialog').filter({ hasText: 'Nội dung chưa được lưu' }).getByRole('button', { name: 'Rời khỏi' }).click()
    await expect(page).toHaveURL(/\/dashboard/)
  })
})
