import type { Browser, Page } from '@playwright/test'

import { apiAs, expect, findDocs, findOne, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const newNote = async (seeded: Seeded, title: string, text = 'nội dung') => {
  const api = await apiAs(seeded)
  const id = (await api.post('/notes', {})).body.data.note.id as string
  const saved = await api.patch(`/notes/${id}`, { title, content: doc(text) })
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  return id
}
const share = async (owner: Seeded, noteId: string, userId: string, permission: 'view' | 'comment' | 'edit') => {
  const result = await (await apiAs(owner)).put(`/notes/${noteId}/collaborators`, { userId, permission })
  expect(result.status, JSON.stringify(result.body)).toBe(200)
}
const openAs = async (browser: Browser, seeded: Seeded, path: string) => {
  const context = await browser.newContext()
  await signIn(context, seeded)
  const page = await context.newPage()
  await page.goto(path)
  return { context, page }
}
const editor = (page: Page) => page.locator('.ProseMirror').first()
const openTagDialog = async (page: Page) => {
  await page.getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
  await page.getByRole('menuitem', { name: /thẻ/i }).or(page.getByRole('button', { name: /Gắn thẻ/ })).first().click()
  return page.getByRole('dialog').filter({ hasText: 'Gắn thẻ ghi chú' })
}
type StoredNote = { title: string; background: string; content: unknown; deletedAt?: string | null }

test.describe('Ghi chú: soạn thảo', () => {
  test('[US-35.AC3] xóa trắng tiêu đề rồi lưu: ô tiêu đề hiện lại tiêu đề mặc định', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded, 'Tiêu đề sẽ bị xóa')
    await page.goto(`/notes/${id}`)
    const title = page.locator('#note-title')
    await expect(title).toHaveValue('Tiêu đề sẽ bị xóa')
    await title.fill('')
    await page.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect.poll(async () => (await findOne<StoredNote>('Note', { _id: id })).title).toBe('Ghi chú không tiêu đề')
    await page.reload()
    await expect(page.locator('#note-title')).toHaveAttribute('placeholder', 'Ghi chú không tiêu đề')
    await expect(page.locator('#note-title')).toHaveValue(/^(Ghi chú không tiêu đề)?$/)
  })

  test('[US-36.AC1] đủ định dạng văn bản, 6 màu nền, tự lưu và lưu thủ công', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded, 'Định dạng', 'gốc')
    await page.goto(`/notes/${id}`)
    const toolbar = page.getByRole('toolbar', { name: 'Định dạng ghi chú' })
    await editor(page).click()
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
    for (const [style, text] of [['Tiêu đề H1', 'mot'], ['Tiêu đề H2', 'hai'], ['Tiêu đề H3', 'ba']] as const) {
      await toolbar.getByRole('button', { name: 'Kiểu văn bản' }).click()
      await page.getByRole('option', { name: style }).click()
      // Con trỏ trở lại vùng soạn ở khung hình sau khi bấm thanh công cụ.
      await expect(editor(page)).toBeFocused()
      await page.keyboard.type(text)
      await page.keyboard.press('Enter')
    }
    for (const mark of ['In đậm', 'In nghiêng', 'Gạch chân']) await toolbar.getByRole('button', { name: mark }).click()
    await toolbar.locator('input[type="color"]').fill('#ff0000')
    await expect(editor(page)).toBeFocused()
    await page.keyboard.type('dam')
    await page.keyboard.press('Enter')
    for (const list of ['Danh sách dấu chấm', 'Danh sách đánh số']) {
      await toolbar.getByRole('button', { name: list }).click()
      await expect(editor(page)).toBeFocused()
      await page.keyboard.type('muc')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
    }
    await toolbar.getByRole('button', { name: 'Danh sách việc cần làm' }).click()
    await expect(editor(page)).toBeFocused()
    await page.keyboard.type('cha')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    await page.keyboard.type('con')
    // Không bấm Lưu: phải tự lưu trong chu kỳ 5 giây.
    await expect.poll(async () => JSON.stringify((await findOne<StoredNote>('Note', { _id: id })).content), { timeout: 12_000 }).toContain('"con"')
    const stored = JSON.stringify((await findOne<StoredNote>('Note', { _id: id })).content)
    for (const marker of ['"level":1', '"level":2', '"level":3', '"bold"', '"italic"', '"underline"', '#ff0000', 'bulletList', 'orderedList', 'taskList']) {
      expect(stored).toContain(marker)
    }
    expect(stored).toMatch(/"taskItem".*"taskList".*"con"/)

    const colors = page.getByRole('group', { name: 'Màu nền ghi chú' })
    await expect(colors.getByRole('button')).toHaveCount(6)
    const seen = new Set<string>()
    for (const name of ['Xanh lam', 'Xanh bạc hà', 'Vàng nhạt', 'Hồng nhạt', 'Tím nhạt', 'Mặc định']) {
      await colors.getByRole('button', { name }).click()
      await page.getByRole('button', { name: 'Lưu', exact: true }).click()
      await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible()
      await expect(colors.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
      seen.add((await findOne<StoredNote>('Note', { _id: id })).background)
    }
    expect(seen.size).toBe(6)
  })

  test('[US-36.AC2] mất mạng khi đang soạn: giữ bản nháp cục bộ và tự đồng bộ khi có mạng', async ({ member: { page, seeded }, context }) => {
    const id = await newNote(seeded, 'Ngoại tuyến', 'ban đầu')
    await page.goto(`/notes/${id}`)
    await expect(editor(page)).toContainText('ban đầu')
    await context.setOffline(true)
    await editor(page).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' viết lúc mất mạng')
    await expect(page.getByText('Chưa đồng bộ')).toBeVisible()
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), `edutrack:note-offline-draft:${id}`)).toContain('viết lúc mất mạng')
    expect(JSON.stringify((await findOne<StoredNote>('Note', { _id: id })).content)).not.toContain('viết lúc mất mạng')
    await context.setOffline(false)
    await expect.poll(async () => JSON.stringify((await findOne<StoredNote>('Note', { _id: id })).content), { timeout: 20_000 }).toContain('viết lúc mất mạng')
    await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible()
  })

  test('[US-36.AC3] nhiều người cùng mở: tối đa 4 ảnh đại diện kèm +N, vai trò và con trỏ trực tiếp', async ({ member: { page, seeded }, browser }) => {
    test.slow() // Mở 6 trình duyệt cùng lúc.
    const id = await newNote(seeded, 'Cộng tác', 'dòng chung')
    const others = await Promise.all(['An', 'Bình', 'Chi', 'Dũng', 'Em'].map((fullName) => seedUser({ fullName })))
    for (const other of others) await share(seeded, id, other.user.id, 'edit')
    await page.goto(`/notes/${id}`)
    const opened = []
    for (const other of others) opened.push(await openAs(browser, other, `/notes/${id}`))
    try {
      const presence = page.getByRole('group', { name: 'Đang xem ghi chú' })
      await expect(presence.locator('[title$="(Chỉnh sửa)"]')).toHaveCount(4)
      await expect(presence.getByText('+1')).toBeVisible()
      const first = opened[0]!.page
      await editor(first).click()
      await first.keyboard.press('End')
      await expect(page.locator('.note-remote-cursor-label').first()).toHaveText('An')
    } finally {
      await Promise.all(opened.map(({ context }) => context.close()))
    }
  })

  test('[US-36.AC4, US-36.AC5] chèn ảnh hợp lệ; tệp sai định dạng, quá 10 MB hoặc không phải ảnh bị từ chối', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded, 'Ảnh')
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    let uploads = 0
    await page.goto(`/notes/${id}`)
    const input = page.locator('.note-editor input[type="file"]')
    await input.setInputFiles({ name: 'tai-lieu.gif', mimeType: 'image/gif', buffer: png })
    await expect(page.getByText('Ảnh phải có định dạng JPEG, PNG hoặc WebP.')).toBeVisible()
    await input.setInputFiles({ name: 'to.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) })
    await expect(page.getByText('Dung lượng ảnh không được vượt quá 10 MB.')).toBeVisible()
    // Tệp đổi đuôi: máy chủ thật kiểm tra nội dung và từ chối.
    await input.setInputFiles({ name: 'gia.png', mimeType: 'image/png', buffer: Buffer.from('khong phai anh') })
    await expect(page.locator('.note-editor img')).toHaveCount(0)
    await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: /ảnh/i }).last()).toBeVisible()
    // Không có Cloudinary trong môi trường thử: giả lập phản hồi tải lên.
    await page.route('**/api/v1/note-images', (route) => {
      uploads += 1
      return route.fulfill({ json: { success: true, data: { image: { src: 'https://res.cloudinary.com/demo/image/upload/sample.png', publicId: `edutrack/notes/${seeded.user.id}/sample`, width: 1, height: 1, format: 'png' } } } })
    })
    await page.route('https://res.cloudinary.com/**', (route) => route.fulfill({ contentType: 'image/png', body: png }))
    await input.setInputFiles({ name: 'that.png', mimeType: 'image/png', buffer: png })
    await expect(editor(page).locator('img')).toHaveAttribute('src', /res\.cloudinary\.com/)
    expect(uploads).toBe(1)
    // Sao chép ảnh ngay trong ghi chú: ảnh đã tải lên thì được giữ.
    await editor(page).evaluate((element) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/html', element.querySelector('img')!.outerHTML)
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await expect(editor(page).locator('img')).toHaveCount(2)
  })
})

test.describe('Ghi chú: thẻ, thùng rác, bình luận', () => {
  test('[US-37.AC1, US-42.AC1] xác nhận xóa: rời danh sách, vào thùng rác kèm số ngày còn lại', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded, 'Ghi chú bỏ đi')
    await page.goto(`/notes/${id}`)
    await page.getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
    await page.getByRole('menuitem', { name: /Chuyển vào thùng rác|Xóa/ }).or(page.getByRole('button', { name: /Chuyển vào thùng rác|^Xóa/ })).first().click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Xóa ghi chú?' })
    await dialog.getByRole('button', { name: 'Chuyển vào thùng rác' }).click()
    await expect(page).toHaveURL(/\/notes$/)
    await expect(page.getByText('Bạn chưa có ghi chú nào')).toBeVisible()
    await page.goto('/notes/trash')
    await expect(page.getByText('Ghi chú bỏ đi')).toBeVisible()
    await expect(page.getByText(/Đã xóa .+/).first()).toBeVisible()
    await expect(page.getByText('Còn 30 ngày trước khi xóa vĩnh viễn')).toBeVisible()
    expect((await findOne<StoredNote>('Note', { _id: id })).deletedAt).toBeTruthy()
  })

  test('[US-44.AC1, US-44.AC2, US-38.AC3] 23 màu gợi ý, lỗi tên thẻ ngay dưới ô nhập, thẻ mới được chọn sẵn', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded, 'Gắn thẻ')
    await page.goto(`/notes/${id}`)
    const dialog = await openTagDialog(page)
    await expect(dialog.getByRole('group', { name: 'Chọn màu thẻ' }).getByRole('button', { name: /^Chọn màu #/ })).toHaveCount(23)
    const name = dialog.locator('#new-note-tag')
    const create = dialog.getByRole('button', { name: 'Tạo thẻ', exact: true })
    await expect(name).toHaveAttribute('maxlength', '50')
    await create.click()
    await expect(dialog.locator('#new-note-tag-error')).toBeVisible()
    await name.fill('Giải tích')
    await create.click()
    await expect(dialog.getByText('Đã chọn 1/10 thẻ')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Giải tích', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await name.fill('GIẢI TÍCH')
    await create.click()
    await expect(dialog.locator('#new-note-tag-error')).toHaveText('Tên thẻ đã được sử dụng.')
    expect(await findDocs('NoteTag', { ownerId: seeded.user.id })).toHaveLength(1)
    await dialog.getByRole('button', { name: 'Lưu thẻ' }).click()
    await expect(page.getByRole('group', { name: 'Thẻ của ghi chú' }).or(page.getByLabel('Thẻ của ghi chú')).getByText('Giải tích')).toBeVisible()
  })

  test('[US-38.AC2] đã đủ 10 thẻ: chọn thẻ thứ 11 bị từ chối kèm cảnh báo', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded, 'Đầy thẻ')
    const api = await apiAs(seeded)
    const tagIds: string[] = []
    for (let index = 1; index <= 11; index += 1) {
      tagIds.push((await api.post('/note-tags', { name: `Thẻ ${String(index).padStart(2, '0')}`, color: '#d50000' })).body.data.tag.id as string)
    }
    expect((await api.put(`/notes/${id}/tags`, { tagIds: tagIds.slice(0, 10) })).status).toBe(200)
    await page.goto(`/notes/${id}`)
    const dialog = await openTagDialog(page)
    await expect(dialog.getByText('Đã chọn 10/10 thẻ')).toBeVisible()
    await dialog.getByRole('button', { name: 'Thẻ 11', exact: true }).click()
    await expect(page.getByText(/tối đa 10|10 thẻ/i).filter({ hasNotText: 'Đã chọn' }).first()).toBeVisible()
    await expect(dialog.getByText('Đã chọn 10/10 thẻ')).toBeVisible()
  })

  test('[US-45.AC1, US-45.AC2] bình luận trống báo lỗi dưới ô; bình luận của người khác hiện tức thời', async ({ member: { page, seeded }, browser }) => {
    const id = await newNote(seeded, 'Thảo luận')
    const friend = await seedUser({ fullName: 'Người Nhận Xét' })
    await share(seeded, id, friend.user.id, 'comment')
    await page.goto(`/notes/${id}`)
    const comments = page.getByRole('region', { name: 'Nhận xét' })
    const input = comments.getByRole('textbox', { name: 'Viết nhận xét cho ghi chú…' })
    await expect(input).toHaveAttribute('maxlength', '1000')
    await input.fill('   ')
    await comments.getByRole('button', { name: 'Gửi nhận xét' }).click()
    await expect(comments.getByRole('alert')).toHaveText('Vui lòng nhập nội dung nhận xét.')
    const other = await openAs(browser, friend, `/notes/${id}`)
    try {
      await other.page.getByRole('textbox', { name: 'Viết nhận xét cho ghi chú…' }).fill('Ý kiến mới đến ngay')
      await other.page.getByRole('button', { name: 'Gửi nhận xét' }).click()
      await expect(comments.getByText('Ý kiến mới đến ngay')).toBeVisible()
    } finally {
      await other.context.close()
    }
  })

  test('[US-45.AC4] người chỉ xem đọc được bình luận nhưng không có biểu mẫu', async ({ member: { page, seeded } }) => {
    const owner = await seedUser()
    const id = await newNote(owner, 'Chỉ đọc')
    await (await apiAs(owner)).post(`/notes/${id}/comments`, { content: 'Bình luận của chủ' })
    await share(owner, id, seeded.user.id, 'view')
    await page.goto(`/notes/${id}`)
    const comments = page.getByRole('region', { name: 'Nhận xét' })
    await expect(comments.getByText('Bình luận của chủ')).toBeVisible()
    await expect(comments.getByRole('textbox')).toHaveCount(0)
    await expect(comments.getByRole('button', { name: 'Gửi nhận xét' })).toHaveCount(0)
  })
})

test.describe('Ghi chú: liên kết sự kiện', () => {
  const addEvent = async (seeded: Seeded, title: string) => {
    const start = new Date(Date.now() + 86_400_000)
    const result = await (await apiAs(seeded)).post('/calendar/events', {
      title, entryType: 'event', startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString(),
    })
    expect(result.status, JSON.stringify(result.body)).toBe(201)
    return result.body.data.event.id as string
  }

  test('[US-39.AC2, US-39.AC3] tìm sự kiện theo từ khóa, lọc ngày sai báo lỗi, liên kết hiện ở ghi chú', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded, 'Liên kết')
    const eventId = await addEvent(seeded, 'Seminar kiểm thử')
    await page.goto(`/notes/${id}`)
    await page.getByRole('button', { name: 'Liên kết sự kiện' }).click()
    const dialog = page.getByRole('dialog', { name: 'Liên kết sự kiện' })
    const dates = dialog.locator('input[type="date"]')
    await dates.nth(0).fill('2030-05-10')
    await dates.nth(1).fill('2030-05-01')
    await expect(dialog.getByText('Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.')).toBeVisible()
    await dates.nth(0).fill('2030-05-01')
    await dates.nth(1).fill('2030-05-10')
    await expect(dialog.getByText('Không có sự kiện để liên kết')).toBeVisible()
    await dates.nth(0).fill('')
    await dates.nth(1).fill('')
    await dialog.getByRole('textbox').first().fill('Seminar')
    await dialog.getByRole('radio', { name: /Seminar kiểm thử/ }).check()
    await dialog.getByRole('button', { name: 'Xác nhận liên kết' }).click()
    await expect(page.getByRole('region', { name: 'Sự kiện liên kết' }).getByRole('paragraph').filter({ hasText: 'Seminar kiểm thử' })).toBeVisible()
    await expect.poll(async () => (await findDocs<{ eventId: string }>('NoteEventLink', { noteId: id })).map((link) => link.eventId)).toEqual([eventId])
  })

  test('[US-39.AC1] tạo ghi chú mới từ chi tiết sự kiện mở trình soạn kèm nút Lưu và về sự kiện', async ({ member: { page, seeded } }) => {
    const eventId = await addEvent(seeded, 'Buổi họp nhóm')
    await page.goto(`/calendar?linkedEventId=${eventId}`)
    const detail = page.getByRole('dialog').first()
    await detail.getByRole('button', { name: /Tạo ghi chú/ }).first().click()
    await page.getByRole('menuitem', { name: 'Tạo ghi chú mới' }).click()
    const confirm = page.getByRole('button', { name: 'Lưu & tạo ghi chú' })
    const back = page.getByRole('button', { name: 'Lưu và về sự kiện' })
    await expect(confirm.or(back).first()).toBeVisible()
    if (await confirm.isVisible()) await confirm.click()
    await expect(page).toHaveURL(/\/notes\/[a-f0-9]{24}/)
    const noteId = page.url().match(/notes\/([a-f0-9]{24})/)?.[1] as string
    expect(await findDocs('NoteEventLink', { noteId, eventId })).toHaveLength(1)
    await back.click()
    await expect(page).toHaveURL(/\/calendar/)
    await expect(page.getByRole('dialog').first()).toBeVisible()
  })
})
