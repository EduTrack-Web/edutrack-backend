import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, findOne, type Seeded, test } from '../fixtures.js'

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const setup = async (seeded: Seeded) => {
  const api = await apiAs(seeded)
  const newNote = async (title: string, options: { tagIds?: string[]; folderId?: string } = {}) => {
    const id = (await api.post('/notes', { title: 'Ghi chú thử', ...(options.folderId ? { folderId: options.folderId } : {}) })).body.data.note.id as string
    await api.patch(`/notes/${id}`, { title, content: doc(`Nội dung ${title}`) })
    if (options.tagIds) await api.put(`/notes/${id}/tags`, { tagIds: options.tagIds })
    return id
  }
  const newTag = async (name: string, color = '#548383') => (await api.post('/note-tags', { name, color })).body.data.tag.id as string
  const newFolder = async (name: string, parentId: string | null = null) =>
    (await api.post('/note-folders', { name, parentId })).body.data.folder.id as string
  return { api, newNote, newTag, newFolder }
}
const card = (page: Page, title: string) => page.getByRole('button', { name: `Mở ghi chú ${title}`, exact: true })
const chooseAction = async (page: Page, title: string, action: string) => {
  await card(page, title).getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}
const chooseView = async (page: Page, name: string) => {
  await page.getByRole('button', { name: /^Kiểu xem danh sách/ }).click()
  await page.getByRole('radio', { name: new RegExp(`^${name}`) }).click()
}
const titlesIn = (page: Page, region: string | RegExp) =>
  page.getByRole('region', { name: region }).getByRole('button', { name: /^Mở ghi chú / })
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')?.replace('Mở ghi chú ', '')))
const folderButton = (page: Page, name: string) => page.getByRole('button', { name: `Mở danh mục ${name}`, exact: true })
const newFolderByForm = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Tạo danh mục', exact: true }).last().click()
  await page.locator('#note-folder-name').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('#note-folder-name')).toHaveCount(0)
}

test('ghim: lên nhóm Đã ghim, giữ sau khi tải lại, không đổi giờ sửa, tìm kiếm vẫn theo độ khớp', async ({ member: { page, seeded } }) => {
  const { newNote } = await setup(seeded)
  const oldest = await newNote('Ghi chú cũ')
  await newNote('Ghi chú giữa')
  await newNote('Ghi chú')
  const before = await findOne<{ updatedAt: string }>('Note', { _id: oldest })
  await page.goto('/notes')
  await expect(page.getByRole('heading', { name: 'Đã ghim' })).toHaveCount(0)
  await chooseAction(page, 'Ghi chú cũ', 'Ghim ghi chú')
  await expect(page.getByText('Đã ghim ghi chú.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Đã ghim' })).toBeVisible()
  expect(await titlesIn(page, 'Đã ghim')).toEqual(['Ghi chú cũ'])
  expect((await titlesIn(page, 'Khác')).sort()).toEqual(['Ghi chú', 'Ghi chú giữa'])
  expect((await findOne<{ updatedAt: string }>('Note', { _id: oldest })).updatedAt).toBe(before.updatedAt)

  await page.getByPlaceholder('Tìm theo tiêu đề hoặc nội dung').fill('Ghi chú')
  await expect(page.getByRole('heading', { name: 'Đã ghim' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Mở ghi chú / }).first()).toHaveAttribute('aria-label', 'Mở ghi chú Ghi chú')
  await page.getByRole('button', { name: 'Xóa từ khóa tìm kiếm' }).click()

  await chooseAction(page, 'Ghi chú cũ', 'Nhân bản ghi chú')
  await expect(card(page, 'Bản sao của Ghi chú cũ')).toBeVisible()
  expect(await titlesIn(page, 'Đã ghim')).toEqual(['Ghi chú cũ'])
  await chooseAction(page, 'Ghi chú cũ', 'Bỏ ghim')
  await expect(page.getByRole('heading', { name: 'Đã ghim' })).toHaveCount(0)
})

test('ghim lỗi máy chủ thì trả lại trạng thái cũ', async ({ member: { page, seeded } }) => {
  const { newNote } = await setup(seeded)
  await newNote('Không ghim được')
  await page.goto('/notes')
  await page.route('**/placement', (route) => route.fulfill({ status: 500, json: { success: false, code: 'INTERNAL_ERROR', message: 'Lỗi máy chủ.' } }))
  await chooseAction(page, 'Không ghim được', 'Ghim ghi chú')
  await expect(page.locator('.toast-error')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Đã ghim' })).toHaveCount(0)
})

test('xem theo thẻ: nhiều thẻ thì gộp nhóm, ghim đứng đầu, thu gọn được và nhớ sau khi tải lại', async ({ member: { page, seeded } }) => {
  const { api, newNote, newTag } = await setup(seeded)
  const [tet, hsk] = [await newTag('Tết', '#e11d48'), await newTag('HSK1.0')]
  const pinned = await newNote('HSK bài 1', { tagIds: [hsk] })
  for (let index = 2; index <= 7; index += 1) await newNote(`HSK bài ${index}`, { tagIds: [hsk] })
  await newNote('Từ vựng Tết', { tagIds: [tet, hsk] })
  await newNote('Lịch Tết', { tagIds: [tet] })
  await newNote('Chưa phân loại')
  await api.patch(`/notes/${pinned}/placement`, { isPinned: true })
  await page.goto('/notes')
  await chooseView(page, 'Theo thẻ')
  const groups = page.getByRole('region', { name: /^Nhóm thẻ / })
  await expect(groups).toHaveCount(4)
  expect(await groups.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))).toEqual([
    'Nhóm thẻ HSK1.0, 7 ghi chú', 'Nhóm thẻ HSK1.0 + Tết, 1 ghi chú', 'Nhóm thẻ Tết, 1 ghi chú', 'Nhóm thẻ Chưa gắn thẻ, 1 ghi chú',
  ])
  expect((await titlesIn(page, /^Nhóm thẻ HSK1.0, /))[0]).toBe('HSK bài 1')
  await expect(card(page, 'Từ vựng Tết')).toHaveCount(1)

  const header = groups.first().getByRole('button', { name: /^HSK1\.0 / })
  await header.click()
  await expect(header).toHaveAttribute('aria-expanded', 'false')
  await expect(card(page, 'HSK bài 7')).toHaveCount(0)
  await page.reload()
  await expect(groups).toHaveCount(4)
  await expect(card(page, 'HSK bài 7')).toHaveCount(0)
  await page.getByPlaceholder('Tìm theo tiêu đề hoặc nội dung').fill('HSK bài 7')
  await expect(card(page, 'HSK bài 7')).toBeVisible()
  await page.getByRole('button', { name: 'Xóa từ khóa tìm kiếm' }).click()
  await expect(card(page, 'HSK bài 7')).toHaveCount(0)
  await header.click()
  await expect(card(page, 'HSK bài 7')).toBeVisible()
  await page.getByRole('button', { name: 'Thu gọn tất cả' }).click()
  await expect(page.getByRole('button', { name: /^Mở ghi chú / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Mở tất cả' }).click()

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(groups.first().getByRole('button', { name: /^Mở ghi chú / })).toHaveCount(6)
  await groups.first().getByRole('button', { name: 'Xem thêm 1 ghi chú' }).click()
  await expect(groups.first().getByRole('button', { name: /^Mở ghi chú / })).toHaveCount(7)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

  await api.patch(`/note-tags/${tet}`, { name: 'An khang', color: '#0f766e' })
  await page.reload()
  await expect(groups.first()).toHaveAttribute('aria-label', 'Nhóm thẻ An khang, 1 ghi chú')
  await api.delete(`/note-tags/${tet}`)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Nhóm thẻ HSK1.0, 8 ghi chú' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Nhóm thẻ Chưa gắn thẻ, 2 ghi chú' })).toBeVisible()
})

test('danh mục: tạo lồng nhau, tạo ghi chú bên trong, quay lại đúng chỗ, xóa không mất ghi chú', async ({ member: { page, seeded } }) => {
  await page.goto('/notes?view=folders')
  await expect(page.getByText('Chưa có danh mục và ghi chú nào ở đây')).toBeVisible()
  await page.getByRole('button', { name: 'Tạo danh mục', exact: true }).click()
  await page.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page.getByText('Vui lòng nhập tên danh mục.')).toBeVisible()
  await expect(page.locator('#note-folder-name')).toBeFocused()
  await page.locator('#note-folder-name').fill('Học kỳ 1')
  await page.keyboard.press('Enter')
  await folderButton(page, 'Học kỳ 1').click()
  await expect(page.getByText('Danh mục này đang trống')).toBeVisible()
  await newFolderByForm(page, 'Toán')
  await folderButton(page, 'Toán').click()
  const url = page.url()

  await page.getByRole('button', { name: 'Tạo ghi chú', exact: true }).click()
  await expect(page.locator('#note-title')).toBeVisible()
  await page.locator('#note-title').fill('Đạo hàm')
  await expect(page.getByText('Đã lưu').first()).toBeVisible()
  await page.getByRole('button', { name: 'Trở lại danh sách ghi chú' }).click()
  await expect(page).toHaveURL(url)
  await expect(card(page, 'Đạo hàm')).toBeVisible()
  await page.reload()
  await expect(card(page, 'Đạo hàm')).toBeVisible()

  const path = page.getByRole('navigation', { name: 'Vị trí danh mục' })
  await path.getByRole('button', { name: 'Học kỳ 1' }).click()
  await expect(page.getByText('1 ghi chú', { exact: true })).toBeVisible()
  await expect(card(page, 'Đạo hàm')).toHaveCount(0)
  await page.getByPlaceholder('Tìm theo tiêu đề hoặc nội dung').fill('Đạo')
  await expect(card(page, 'Đạo hàm').getByText('Toán')).toBeVisible()
  await page.getByRole('button', { name: 'Xóa từ khóa tìm kiếm' }).click()

  await page.getByRole('button', { name: 'Tùy chọn danh mục Toán' }).click()
  await page.getByRole('button', { name: 'Đổi tên' }).click()
  await page.locator('#note-folder-name').fill('Giải tích')
  await page.keyboard.press('Enter')
  await expect(folderButton(page, 'Giải tích')).toBeVisible()
  await page.getByRole('button', { name: 'Tùy chọn danh mục Giải tích' }).click()
  await page.getByRole('button', { name: 'Xóa danh mục' }).click()
  await page.getByRole('dialog', { name: 'Xóa danh mục?' }).getByRole('button', { name: 'Xóa danh mục' }).click()
  await expect(folderButton(page, 'Giải tích')).toHaveCount(0)
  await expect(card(page, 'Đạo hàm')).toBeVisible()
  await page.goBack()
  expect((await findDocs<{ deletedAt: string | null }>('Note', { ownerId: seeded.user.id })).map((note) => note.deletedAt)).toEqual([null])
})

test('chuyển ghi chú và danh mục: tạo nhanh khi chuyển, chặn chuyển vào danh mục con và quá 5 cấp', async ({ member: { page, seeded } }) => {
  const { newNote, newFolder } = await setup(seeded)
  await newNote('Bài tập')
  let parent: string | null = null
  for (const name of ['Cấp 1', 'Cấp 2', 'Cấp 3', 'Cấp 4', 'Cấp 5']) parent = await newFolder(name, parent)
  await page.goto('/notes')
  await chooseAction(page, 'Bài tập', 'Chuyển vào danh mục')
  const dialog = page.getByRole('dialog', { name: 'Chuyển ghi chú vào danh mục' })
  await expect(dialog.getByRole('button', { name: 'Chuyển', exact: true })).toBeDisabled()
  await dialog.getByRole('radio', { name: 'Cấp 5' }).click()
  await expect(dialog.getByRole('button', { name: 'Tạo danh mục' })).toBeDisabled()
  await dialog.getByRole('radio', { name: 'Không nằm trong danh mục nào' }).click()
  await newFolderByForm(page, 'Mới')
  await expect(dialog.getByRole('radio', { name: 'Mới' })).toBeChecked()
  await dialog.getByRole('button', { name: 'Chuyển', exact: true }).click()
  await expect(page.getByText('Đã chuyển ghi chú vào “Mới”.')).toBeVisible()

  await chooseView(page, 'Theo danh mục')
  await expect(card(page, 'Bài tập')).toHaveCount(0)
  await page.getByRole('button', { name: 'Tùy chọn danh mục Cấp 1' }).click()
  await page.getByRole('button', { name: 'Chuyển đến' }).click()
  const move = page.getByRole('dialog', { name: 'Chuyển danh mục đến' })
  await expect(move.getByRole('radio', { name: 'Cấp 3' })).toBeDisabled()
  await expect(move.getByRole('radio', { name: 'Mới' })).toBeDisabled()
  await move.getByRole('button', { name: 'Hủy' }).click()
  await page.getByRole('button', { name: 'Tùy chọn danh mục Mới' }).click()
  await page.getByRole('button', { name: 'Chuyển đến' }).click()
  await move.getByRole('radio', { name: 'Cấp 2' }).click()
  await move.getByRole('button', { name: 'Chuyển', exact: true }).click()
  await expect(folderButton(page, 'Mới')).toHaveCount(0)
  await folderButton(page, 'Cấp 1').click()
  await folderButton(page, 'Cấp 2').click()
  await expect(folderButton(page, 'Mới')).toBeVisible()
})

test('kiểu xem mặc định lưu theo tài khoản và mở lại đúng kiểu đó', async ({ member: { page, seeded } }) => {
  const { newNote } = await setup(seeded)
  await newNote('Ghi chú mẫu')
  await page.goto('/notes')
  await chooseView(page, 'Theo thẻ')
  await page.getByRole('button', { name: /^Kiểu xem danh sách/ }).click()
  await page.getByRole('button', { name: 'Đặt làm mặc định' }).click()
  await expect(page.getByText('Đã đặt làm mặc định.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Đặt làm mặc định' })).toHaveCount(0)
  await page.evaluate(() => localStorage.clear())
  await page.goto('/notes')
  await expect(page.getByRole('region', { name: 'Nhóm thẻ Chưa gắn thẻ, 1 ghi chú' })).toBeVisible()
  await chooseView(page, 'Tất cả')
  await expect(page.getByRole('region', { name: /^Nhóm thẻ/ })).toHaveCount(0)
})

test('ghim và chuyển danh mục ngay trong trang soạn, lưu nội dung không làm mất ghim', async ({ member: { page, seeded } }) => {
  const { newNote, newFolder } = await setup(seeded)
  const id = await newNote('Trong trang soạn')
  const folderId = await newFolder('Lý')
  await page.goto(`/notes/${id}`)
  const menu = page.getByRole('button', { name: 'Tùy chọn ghi chú' })
  await menu.click()
  await page.getByRole('menuitem', { name: 'Ghim ghi chú' }).click()
  await expect(page.getByText('Đã ghim ghi chú.')).toBeVisible()
  await page.locator('#note-title').fill('Đã đổi tiêu đề')
  await expect.poll(async () => (await findOne<{ title: string }>('Note', { _id: id })).title).toBe('Đã đổi tiêu đề')
  await menu.click()
  await expect(page.getByRole('menuitem', { name: 'Bỏ ghim' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Chuyển vào danh mục' }).click()
  await page.getByRole('radio', { name: 'Lý' }).click()
  await page.getByRole('button', { name: 'Chuyển', exact: true }).click()
  await expect(page.getByText('Đã chuyển ghi chú vào “Lý”.')).toBeVisible()
  expect(await findOne('NotePlacement', { noteId: id })).toMatchObject({ isPinned: true, folderId })
})

test('danh mục đã bị xóa ở tab khác: báo rõ và tải lại danh sách', async ({ member: { page, seeded } }) => {
  const { api, newNote, newFolder } = await setup(seeded)
  const folderId = await newFolder('Sắp xóa')
  await newNote('Còn nguyên', { folderId })
  await page.goto(`/notes?view=folders&folder=${folderId}`)
  await expect(card(page, 'Còn nguyên')).toBeVisible()
  await api.delete(`/note-folders/${folderId}`)
  await page.getByRole('button', { name: 'Tạo ghi chú', exact: true }).click()
  await expect(page.getByText('Danh mục không còn tồn tại.')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Vị trí danh mục' }).getByText('Tất cả danh mục')).toHaveAttribute('aria-current', 'page')
  await expect(card(page, 'Còn nguyên')).toBeVisible()
})

test('máy chủ bản cũ chưa có ghim và danh mục: danh sách vẫn dùng được, chức năng mới được ẩn', async ({ member: { page, seeded } }) => {
  const { newNote } = await setup(seeded)
  await newNote('Bản cũ')
  await page.route(/\/api\/v1\/notes(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const body = await response.json() as { data: { notes: Array<Record<string, unknown>>; folders?: unknown; defaultView?: unknown } }
    delete body.data.folders
    delete body.data.defaultView
    for (const note of body.data.notes) { delete note.isPinned; delete note.folderId }
    return route.fulfill({ response, json: body })
  })
  await page.goto('/notes?view=folders')
  await card(page, 'Bản cũ').getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
  await expect(page.getByRole('menuitem', { name: 'Gắn thẻ' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Ghim ghi chú' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Kiểu xem danh sách/ }).click()
  await expect(page.getByRole('radio')).toHaveCount(2)
})

test('điện thoại: tên danh mục dài không làm hộp chọn và trang bị tràn ngang', async ({ member: { page, seeded } }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { newNote, newFolder } = await setup(seeded)
  await newFolder('Học kỳ 2 – các môn chuyên ngành công nghệ phần mềm')
  await newNote('Ghi chú điện thoại')
  await page.goto('/notes?view=folders')
  const expectNoOverflow = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expect(card(page, 'Ghi chú điện thoại')).toBeVisible()
  await expectNoOverflow()
  await chooseAction(page, 'Ghi chú điện thoại', 'Chuyển vào danh mục')
  const dialog = page.getByRole('dialog', { name: 'Chuyển ghi chú vào danh mục' })
  await dialog.getByRole('radio', { name: /^Học kỳ 2/ }).click()
  const box = (await dialog.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await dialog.getByRole('button', { name: 'Chuyển', exact: true }).click()
  await expect(page.getByText(/^Đã chuyển ghi chú vào/)).toBeVisible()
})

test.describe('điện thoại', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('nhập mã màu thẻ và tìm thẻ: bàn phím làm trang cuộn hay đổi cỡ thì ô nhập vẫn mở', async ({ member: { page, seeded } }) => {
    const { newNote, newTag } = await setup(seeded)
    await newTag('Toán')
    await newNote('Có thẻ')
    await page.goto('/notes')
    const keyboardAppears = () => page.evaluate(() => {
      document.querySelector('[aria-modal="true"]')?.dispatchEvent(new Event('scroll'))
      document.dispatchEvent(new Event('scroll', { bubbles: true }))
      window.dispatchEvent(new Event('resize'))
    })
    await page.getByRole('button', { name: 'Lọc theo thẻ' }).tap()
    const search = page.getByRole('textbox', { name: 'Tìm kiếm trong thẻ' })
    await search.tap()
    await keyboardAppears()
    await search.fill('Toá')
    await expect(page.getByRole('option', { name: /Toán/ })).toBeVisible()
    await page.keyboard.press('Escape')

    await chooseAction(page, 'Có thẻ', 'Gắn thẻ')
    await page.getByRole('button', { name: 'Tùy chỉnh màu' }).tap()
    const hex = page.getByRole('textbox', { name: 'Mã màu' })
    await hex.tap()
    await keyboardAppears()
    await expect(hex).toBeFocused()
    await hex.fill('#123456')
    await page.locator('#new-note-tag').fill('Lý')
    await page.getByRole('button', { name: 'Tạo thẻ', exact: true }).click()
    await expect.poll(async () => (await findDocs<{ name: string; color: string }>('NoteTag', { name: 'Lý' }))[0]?.color).toBe('#123456')
  })
})

test('đổi tên danh mục trong lúc danh sách đang tải: câu trả lời cũ không ghi đè tên mới', async ({ member: { page, seeded } }) => {
  const { newFolder } = await setup(seeded)
  await newFolder('Toán')
  await page.goto('/notes?view=folders')
  await expect(folderButton(page, 'Toán')).toBeVisible()
  let fetched = 0
  let release = () => undefined as void
  const held = new Promise<void>((resolve) => { release = () => resolve() })
  await page.route(/\/api\/v1\/notes(\?[^/]*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    fetched += 1
    await held
    await route.fulfill({ response })
  })
  await page.getByPlaceholder('Tìm theo tiêu đề hoặc nội dung').fill('x')
  await page.getByRole('button', { name: 'Xóa từ khóa tìm kiếm' }).click()
  await expect.poll(() => fetched).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Tùy chọn danh mục Toán' }).click()
  await page.getByRole('button', { name: 'Đổi tên' }).click()
  await page.locator('#note-folder-name').fill('Giải tích')
  await page.keyboard.press('Enter')
  await expect(folderButton(page, 'Giải tích')).toBeVisible()
  release()
  await page.waitForTimeout(1_000)
  await expect(folderButton(page, 'Giải tích')).toBeVisible()
  await expect(folderButton(page, 'Toán')).toHaveCount(0)
})
