import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, type Seeded, seedUser, test } from '../fixtures.js'

const setup = async (seeded: Seeded) => {
  const api = await apiAs(seeded)
  const newNote = async (title: string, folderId?: string) =>
    (await api.post('/notes', { title, ...(folderId ? { folderId } : {}) })).body.data.note.id as string
  const newFolder = async (name: string, parentId: string | null = null) =>
    (await api.post('/note-folders', { name, parentId })).body.data.folder.id as string
  return { api, newNote, newFolder }
}
const card = (page: Page, title: string) => page.locator('[data-note-id]').filter({ hasText: title })
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Ghi chú đang chọn' })
const titles = (page: Page) => page.locator('[data-note-id]')
  .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')?.replace('Mở ghi chú ', '')))
const folderOf = async (noteId: string) =>
  String((await findDocs<{ folderId: string | null }>('NotePlacement', { noteId }))[0]?.folderId ?? null)
const moveTo = async (page: Page, folder: string) => {
  await bar(page).getByRole('button', { name: 'Chuyển vào danh mục' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: folder }).click()
  await dialog.getByRole('button', { name: 'Chuyển', exact: true }).click()
}

test('Ctrl chọn từng cái, Shift chọn cả dãy, chuyển một lần vào danh mục; Esc để thoát', async ({ member: { page, seeded } }) => {
  const { newNote, newFolder } = await setup(seeded)
  const folderId = await newFolder('Toán')
  const ids: string[] = []
  for (const name of ['Một', 'Hai', 'Ba', 'Bốn', 'Năm']) ids.push(await newNote(name))
  await page.goto('/notes')
  await card(page, 'Năm').click({ modifiers: ['Control'] })
  await expect(bar(page).getByText('Đã chọn 1')).toBeVisible()
  await expect(page).toHaveURL(/\/notes$/)
  await card(page, 'Hai').click({ modifiers: ['Shift'] })
  await expect(bar(page).getByText('Đã chọn 4')).toBeVisible()
  await card(page, 'Ba').click()
  await expect(bar(page).getByText('Đã chọn 3')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Chọn ghi chú Ba' })).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')

  await bar(page).getByRole('button', { name: 'Chuyển vào danh mục' }).click()
  await expect(page.getByRole('heading', { name: 'Chuyển 3 ghi chú vào danh mục' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(bar(page)).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy' }).click()
  await moveTo(page, 'Toán')
  await expect(page.getByText('Đã chuyển 3 ghi chú vào “Toán”.')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  expect(await Promise.all(ids.map(folderOf))).toEqual(['null', folderId, 'null', folderId, folderId])

  await card(page, 'Một').click({ modifiers: ['Control'] })
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await card(page, 'Một').click()
  await expect(page).toHaveURL(new RegExp(`/notes/${ids[0]}`))
})

test('điện thoại: nút Chọn, chạm để chọn, chọn tất cả rồi đưa ra khỏi danh mục', async ({ member: { page, seeded } }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { newNote, newFolder } = await setup(seeded)
  const folderId = await newFolder('Lý')
  const ids = [await newNote('Quang học', folderId), await newNote('Cơ học', folderId), await newNote('Bên ngoài')]
  await page.goto(`/notes?view=folders&folder=${folderId}`)
  await page.getByRole('button', { name: 'Chọn', exact: true }).click()
  await expect(bar(page).getByRole('button', { name: 'Chuyển vào danh mục' })).toBeDisabled()
  await card(page, 'Cơ học').click()
  await expect(bar(page).getByText('Đã chọn 1')).toBeVisible()
  await bar(page).getByRole('button', { name: 'Chọn tất cả' }).click()
  await expect(bar(page).getByText('Đã chọn 2')).toBeVisible()
  const box = await bar(page).boundingBox()
  expect(box && box.x >= 12 && box.x + box.width <= 378).toBe(true)
  await moveTo(page, 'Không nằm trong danh mục nào')
  await expect(page.getByText('Đã đưa 2 ghi chú ra khỏi danh mục.')).toBeVisible()
  await expect(page.getByText('Danh mục này đang trống')).toBeVisible()
  expect(await Promise.all(ids.map(folderOf))).toEqual(['null', 'null', 'null'])
})

test('đổi danh mục thì bỏ chọn; ghi chú bị xóa ở nơi khác được báo và các ghi chú còn lại vẫn chuyển', async ({ member: { page, seeded } }) => {
  const { api, newNote, newFolder } = await setup(seeded)
  await newFolder('Hóa')
  const [kept, gone] = [await newNote('Còn lại'), await newNote('Bị xóa')]
  await page.goto('/notes?view=folders')
  await card(page, 'Còn lại').click({ modifiers: ['Control'] })
  await page.getByRole('button', { name: 'Mở danh mục Hóa' }).click()
  await expect(bar(page)).toHaveCount(0)
  await page.goBack()
  await expect(card(page, 'Còn lại')).toBeVisible()
  await card(page, 'Còn lại').click({ modifiers: ['Control'] })
  await card(page, 'Bị xóa').click()
  await api.delete(`/notes/${gone}`)
  await moveTo(page, 'Hóa')
  await expect(page.getByText(/Đã chuyển 1 ghi chú vào “Hóa”/)).toBeVisible()
  await expect(page.getByText(/1 ghi chú không chuyển được/)).toBeVisible()
  await expect(card(page, 'Bị xóa')).toHaveCount(0)
  expect(await folderOf(kept)).not.toBe('null')

  const last = await newNote('Cũng bị xóa')
  await page.reload()
  await card(page, 'Cũng bị xóa').click({ modifiers: ['Control'] })
  await api.delete(`/notes/${last}`)
  await moveTo(page, 'Hóa')
  await expect(page.getByText(/1 ghi chú không chuyển được/)).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(card(page, 'Cũng bị xóa')).toHaveCount(0)
})

test('thanh chọn luôn nằm cuối màn hình dù danh sách ngắn, đủ chỗ ở điện thoại nhỏ', async ({ member: { page, seeded } }) => {
  const { newNote, newFolder } = await setup(seeded)
  await newNote('Duy nhất')
  const empty = await newFolder('Trống')
  for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size)
    for (const url of ['/notes', `/notes?view=folders&folder=${empty}`]) {
      await page.goto(url)
      await page.getByRole('button', { name: 'Chọn', exact: true }).click()
      const box = await bar(page).boundingBox()
      const footerTop = (await page.locator('footer').boundingBox())?.y ?? 0
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(Math.min(size.height, footerTop) - 30)
      expect((box?.x ?? 0)).toBeGreaterThanOrEqual(12)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(size.width - 12)
      expect(await bar(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
    }
  }
})

test('chọn nhiều rồi chuyển vào thùng rác: có xác nhận, bỏ qua ghi chú của người khác, khôi phục được', async ({ member: { page, seeded } }) => {
  const { newNote } = await setup(seeded)
  const [one, two] = [await newNote('Bỏ một'), await newNote('Bỏ hai')]
  await newNote('Giữ lại')
  const other = await seedUser()
  const otherApi = await apiAs(other)
  const shared = (await otherApi.post('/notes', { title: 'Của bạn' })).body.data.note.id as string
  await otherApi.put(`/notes/${shared}/collaborators`, { userId: seeded.user.id, permission: 'edit' })
  await page.goto('/notes')
  for (const name of ['Bỏ một', 'Bỏ hai', 'Của bạn']) await card(page, name).click({ modifiers: ['Control'] })
  await bar(page).getByRole('button', { name: 'Chuyển vào thùng rác' }).click()
  const dialog = page.getByRole('dialog', { name: 'Chuyển 2 ghi chú vào thùng rác?' })
  await expect(dialog).toContainText('1 ghi chú được giữ nguyên vì bạn không có quyền xóa')
  await dialog.getByRole('button', { name: 'Hủy' }).click()
  await expect(bar(page)).toContainText('Đã chọn 3')
  await bar(page).getByRole('button', { name: 'Chuyển vào thùng rác' }).click()
  await dialog.getByRole('button', { name: 'Chuyển vào thùng rác' }).click()
  await expect(page.getByText('Đã chuyển 2 ghi chú vào thùng rác.')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await expect(card(page, 'Bỏ một')).toHaveCount(0)
  await expect(card(page, 'Của bạn')).toBeVisible()
  for (const id of [one, two]) expect((await findDocs<{ deletedAt: string | null }>('Note', { _id: id }))[0]?.deletedAt).toBeTruthy()
  expect((await findDocs<{ deletedAt: string | null }>('Note', { _id: shared }))[0]?.deletedAt).toBeNull()

  await card(page, 'Của bạn').click({ modifiers: ['Control'] })
  await bar(page).getByRole('button', { name: 'Chuyển vào thùng rác' }).click()
  await expect(page.getByText('Bạn không có quyền xóa các ghi chú đã chọn.')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('sắp xếp trong danh mục: sửa gần nhất, A–Z, Z–A; giữ khi mở ghi chú rồi quay lại', async ({ member: { page, seeded } }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { api, newNote, newFolder } = await setup(seeded)
  const folderId = await newFolder('Văn')
  for (const name of ['Bài 10', 'Ánh trăng', 'Bài 2']) await newNote(name, folderId)
  const pinned = await newNote('Đọc trước', folderId)
  await api.patch(`/notes/${pinned}/placement`, { isPinned: true })
  await newFolder('An', folderId)
  await newFolder('Bình', folderId)
  await page.goto(`/notes?view=folders&folder=${folderId}`)
  const sort = async (name: string) => {
    await page.getByRole('button', { name: 'Sắp xếp trong danh mục' }).click()
    await page.getByRole('option', { name }).click()
  }
  const inOrder = async () => {
    const boxes = await page.locator('[data-note-id]').evaluateAll((nodes) => nodes.map((node) => {
      const { x, y } = node.getBoundingClientRect()
      return { x, y, name: node.getAttribute('aria-label')?.replace('Mở ghi chú ', '') }
    }))
    return boxes.sort((left, right) => (Math.abs(left.y - right.y) < 8 ? left.x - right.x : left.y - right.y)).map((box) => box.name)
  }
  await expect(card(page, 'Đọc trước')).toBeVisible()
  expect(await inOrder()).toEqual(['Đọc trước', 'Bài 2', 'Ánh trăng', 'Bài 10'])
  await sort('Tên A–Z')
  await expect.poll(inOrder).toEqual(['Đọc trước', 'Ánh trăng', 'Bài 2', 'Bài 10'])
  await sort('Tên Z–A')
  await expect.poll(inOrder).toEqual(['Đọc trước', 'Bài 10', 'Bài 2', 'Ánh trăng'])
  await expect(page.getByRole('list', { name: 'Danh mục' }).getByRole('listitem').first()).toContainText('Bình')
  await card(page, 'Bài 2').click()
  await page.getByRole('button', { name: 'Trở lại danh sách ghi chú' }).click()
  await expect(page).toHaveURL(/sort=za/)
  await expect.poll(inOrder).toEqual(['Đọc trước', 'Bài 10', 'Bài 2', 'Ánh trăng'])
  expect(await titles(page)).toHaveLength(4)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
