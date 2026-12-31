import type { Page } from '@playwright/test'

import { apiAs, befriend, expect, findOne, saveNoteByLeaving, selectToLineStart, seedUser, signIn, test, type Seeded } from '../fixtures.js'

type Json = { type: string; attrs?: Record<string, unknown>; marks?: Array<{ type: string; attrs?: Record<string, unknown> }>; text?: string; content?: Json[] }

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64')
const PDF = Buffer.from('%PDF-1.4\nnội dung thử\n%%EOF')

const editor = (page: Page) => page.locator('.ProseMirror').first()
const tool = (page: Page, name: string) => page.getByRole('toolbar', { name: 'Định dạng ghi chú' }).getByRole('button', { name, exact: true })
const insert = async (page: Page, name: string) => {
  await tool(page, 'Chèn').click()
  await page.getByRole('dialog', { name: 'Chèn', exact: true }).getByRole('button', { name, exact: true }).click()
  if (name !== 'Công thức') await expect(editor(page)).toBeFocused()
}
const stored = async (id: string) => (await findOne<{ content: Json }>('Note', { _id: id })).content
const flatten = (node: Json): Json[] => [node, ...(node.content ?? []).flatMap(flatten)]
const storedNodes = async (id: string, type: string) => flatten(await stored(id)).filter((node) => node.type === type)
const newNote = async (owner: Seeded, title = 'Ghi chú thử') =>
  (await (await apiAs(owner)).post('/notes', { title })).body.data.note.id as string
const openNewNote = async (page: Page, seeded: Seeded) => {
  const id = await newNote(seeded)
  await page.goto(`/notes/${id}`)
  await editor(page).click()
  return id
}
const stubImages = async (page: Page, userId: string, size = { width: 400, height: 200 }) => {
  let index = 0
  await page.route('**/api/v1/note-images', (route) => {
    index += 1
    const publicId = `edutrack/notes/${userId}/anh${index}`
    return route.fulfill({ json: { success: true, data: { image: { src: `https://res.cloudinary.com/demo/image/upload/${publicId}.png`, publicId, ...size, format: 'png' } } } })
  })
  await page.route('https://res.cloudinary.com/**', (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}"><rect width="100%" height="100%" fill="teal"/></svg>`,
  }))
}

test.describe('Ghi chú: trình soạn nâng cao', () => {
  test('gạch ngang, tô nền, căn lề, thụt lề, liên kết lưu được và còn sau khi tải lại', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await tool(page, 'Gạch ngang').click()
    await expect(editor(page)).toBeFocused()
    await page.keyboard.type('bỏ đi')
    await tool(page, 'Gạch ngang').click()
    await expect(editor(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.type('quan trọng')
    await selectToLineStart(page)
    await tool(page, 'Tô nền chữ').click()
    await page.getByRole('button', { name: 'Màu nền 1' }).click()
    await tool(page, 'Căn lề và thụt lề').click()
    await page.getByRole('button', { name: 'Căn giữa' }).click()
    await tool(page, 'Căn lề và thụt lề').click()
    await page.getByRole('button', { name: 'Tăng thụt lề' }).click()
    await page.keyboard.press('Escape')
    await expect(editor(page)).toBeFocused()
    await expect(async () => {
      await page.keyboard.press('End')
      expect(await page.evaluate(() => new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done(window.getSelection()?.isCollapsed)))
      }))).toBe(true)
    }).toPass()
    await page.keyboard.press('Enter')
    await tool(page, 'Liên kết').click()
    const address = page.getByRole('textbox', { name: 'Địa chỉ liên kết' })
    await address.fill('javascript:alert(1)')
    await address.press('Enter')
    await expect(page.getByText('Liên kết không hợp lệ.')).toBeVisible()
    await address.fill('example.com/bai-giang')
    await address.press('Enter')
    await expect(editor(page).locator('a')).toHaveAttribute('href', 'https://example.com/bai-giang')
    await saveNoteByLeaving(page)
    const content = JSON.stringify(await stored(id))
    expect(content).toContain('"type":"strike"')
    expect(content).toMatch(/"highlight","attrs":\{"color":"#fff3a3"\}/)
    expect(content).toMatch(/"textAlign":"center"/)
    expect(content).toMatch(/"indent":1/)
    expect(content).toMatch(/"link","attrs":\{"href":"https:\/\/example.com\/bai-giang"\}/)
    await expect(editor(page).locator('s')).toHaveText('bỏ đi')
    await expect(editor(page).locator('mark')).toHaveText('quan trọng')
    await expect(editor(page).locator('a')).toHaveAttribute('rel', /noopener/)
    expect(JSON.stringify(await stored(id))).toBe(content)
  })

  test('bảng: chèn, thêm hàng cột, gộp ô, xóa bảng; bảng rộng cuộn trong ghi chú trên điện thoại', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await insert(page, 'Bảng')
    await expect(editor(page).locator('tr')).toHaveCount(3)
    await page.keyboard.type('Môn')
    await page.keyboard.press('Tab')
    await page.keyboard.type('Điểm')
    const act = async (name: string) => {
      await page.getByRole('button', { name: 'Chỉnh bảng' }).click()
      await page.getByRole('dialog', { name: 'Chỉnh bảng' }).getByRole('button', { name }).click()
    }
    await act('Thêm hàng phía dưới')
    await act('Thêm cột bên phải')
    await expect(editor(page).locator('tr')).toHaveCount(4)
    await expect(editor(page).locator('tr').first().locator('th')).toHaveCount(4)
    for (let index = 0; index < 4; index += 1) await act('Thêm cột bên phải')
    await saveNoteByLeaving(page)
    const [table] = await storedNodes(id, 'table')
    expect([table?.content?.length, table?.content?.[0]?.content?.length]).toEqual([4, 8])
    await page.setViewportSize({ width: 360, height: 740 })
    await page.reload()
    await expect(editor(page).locator('th').first()).toHaveText('Môn')
    const widths = await page.evaluate(() => {
      const wrapper = document.querySelector('.tableWrapper')!
      return { page: document.documentElement.scrollWidth, inner: wrapper.scrollWidth, outer: wrapper.clientWidth }
    })
    expect(widths.page).toBeLessThanOrEqual(360)
    expect(widths.inner).toBeGreaterThan(widths.outer)
    await editor(page).locator('th').first().click()
    await act('Xóa bảng')
    await expect(editor(page).locator('table')).toHaveCount(0)
  })

  test('trích dẫn, khối mã, đường kẻ và phím hoàn tác', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await insert(page, 'Trích dẫn')
    await page.keyboard.type('Lời trích')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await insert(page, 'Khối mã')
    await page.keyboard.type('if (a) {')
    await page.keyboard.press('Enter')
    await page.keyboard.type('  b()')
    await page.keyboard.press('Control+Enter')
    await insert(page, 'Đường kẻ ngang')
    await expect(editor(page).locator('hr')).toHaveCount(1)
    await tool(page, 'Hoàn tác').click()
    await expect(editor(page).locator('hr')).toHaveCount(0)
    await tool(page, 'Làm lại').click()
    await expect(editor(page).locator('hr')).toHaveCount(1)
    await saveNoteByLeaving(page)
    await expect(editor(page).locator('blockquote')).toHaveText('Lời trích')
    expect((await storedNodes(id, 'codeBlock'))[0]?.content?.[0]?.text).toBe('if (a) {\n  b()')
    await page.goto('/notes')
    await expect(page.locator('.note-preview blockquote')).toHaveText('Lời trích')
    await expect(page.locator('.note-preview pre')).toContainText('b()')
  })

  test('công thức: xem trước, báo sai cú pháp, sửa và xóa', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await insert(page, 'Công thức')
    const dialog = page.getByRole('dialog', { name: 'Chèn công thức' })
    const input = dialog.getByRole('textbox', { name: 'Công thức (LaTeX)' })
    await input.fill('\\frac{1}{')
    await expect(dialog.getByRole('alert')).toHaveText('Công thức chưa đúng cú pháp.')
    await expect(dialog.getByRole('button', { name: 'Chèn', exact: true })).toBeDisabled()
    await input.fill('')
    await dialog.getByRole('button', { name: '\\frac{a}{b}', exact: true }).click()
    await expect(input).toBeFocused()
    await page.keyboard.type('1')
    await expect(input).toHaveValue('\\frac{1}{}')
    await input.fill('\\frac{1}{2}')
    await expect(dialog.getByRole('group', { name: 'Xem trước công thức' }).locator('.katex')).toBeVisible()
    await dialog.getByRole('button', { name: 'Chèn', exact: true }).click()
    await expect(editor(page).locator('.note-formula .katex')).toBeVisible()
    await editor(page).locator('.note-formula-content').click()
    const edit = page.getByRole('dialog', { name: 'Sửa công thức' })
    await edit.getByRole('textbox').fill('x^2')
    await edit.getByRole('button', { name: 'Cập nhật' }).click()
    await saveNoteByLeaving(page)
    expect((await storedNodes(id, 'mathInline')).map((node) => node.attrs)).toEqual([{ latex: 'x^2' }])
    await page.goto('/notes')
    await expect(page.locator('.note-preview .katex')).toBeVisible()
    await page.goto(`/notes/${id}`)
    await editor(page).locator('.note-formula-content').click()
    await edit.getByRole('button', { name: 'Xóa công thức' }).click()
    await expect(editor(page).locator('.note-formula')).toHaveCount(0)
  })

  test('ảnh: chèn nhiều ảnh đúng thứ tự, dán ảnh, căn lề, đổi cỡ bằng nút và kéo góc', async ({ member: { page, seeded } }) => {
    await stubImages(page, seeded.user.id)
    await openNewNote(page, seeded)
    let sent: Json | undefined
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && /\/notes\/[0-9a-f]{24}$/.test(request.url())) sent = (request.postDataJSON() as { content: Json }).content
    })
    await page.locator('.note-editor input[accept*="image"]').setInputFiles([
      { name: 'mot.png', mimeType: 'image/png', buffer: PNG },
      { name: 'hai.png', mimeType: 'image/png', buffer: PNG },
    ])
    await expect(editor(page).locator('img')).toHaveCount(2)
    await editor(page).evaluate((element, bytes) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([new Uint8Array(bytes)], 'ba.png', { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, [...PNG])
    await expect(editor(page).locator('img')).toHaveCount(3)
    await page.keyboard.type('Chữ sau ảnh')
    await expect(editor(page).locator('img')).toHaveCount(3)
    const first = editor(page).locator('img').first()
    await first.click()
    const tools = page.getByRole('toolbar', { name: 'Chỉnh ảnh' })
    await tools.getByRole('button', { name: 'Căn phải' }).click()
    await tools.getByRole('button', { name: 'Rộng 25%' }).click()
    const quarter = (await first.boundingBox())!.width
    const handle = editor(page).locator('.note-image-handle').first()
    const box = (await handle.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 60, box.y + 20, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => Math.round((await first.boundingBox())!.width - quarter)).toBe(60)
    const sentImages = () => flatten(sent ?? { type: 'doc' }).filter((node) => node.type === 'image')
    await expect.poll(() => sentImages()[0]?.attrs?.width, { timeout: 12_000 }).toBe(Math.round(quarter + 60))
    const images = sentImages()
    expect(images.map((image) => image.attrs?.alt)).toEqual(['mot.png', 'hai.png', 'ba.png'])
    expect(images[0]?.attrs).toMatchObject({ align: 'right', width: Math.round(quarter + 60) })
    expect(Number(images[0]?.attrs?.height)).toBe(Math.round(Math.round(quarter + 60) / 2))
  })

  test('tệp: tải lên, tải xuống, người xem mở được, tệp sai loại bị từ chối, nhân bản vẫn mở được', async ({ member: { page, seeded }, browser }) => {
    const id = await openNewNote(page, seeded)
    const input = page.locator('.note-editor input[accept*=".pdf"]')
    await input.setInputFiles({ name: 'ma-doc.exe', mimeType: 'application/octet-stream', buffer: PDF })
    await expect(page.getByText('Chỉ hỗ trợ tệp PDF, DOCX, PPTX, XLSX và video MP4, WebM.')).toBeVisible()
    await input.setInputFiles({ name: 'gia.pdf', mimeType: 'application/pdf', buffer: Buffer.from('không phải pdf') })
    await expect(editor(page).locator('.note-file')).toHaveCount(0)
    await page.keyboard.type('Trước tệp')
    await input.setInputFiles({ name: 'Đề cương.pdf', mimeType: 'application/pdf', buffer: PDF })
    const card = editor(page).locator('.note-file')
    await expect(card).toContainText('Đề cương.pdf')
    await saveNoteByLeaving(page)
    const download = page.waitForEvent('download')
    await card.getByRole('button', { name: /Tải xuống/ }).click()
    expect((await download).suggestedFilename()).toBe('Đề cương.pdf')

    const viewer = await seedUser({ fullName: 'Người Xem' })
    await befriend(seeded.user, viewer.user)
    const owner = await apiAs(seeded)
    expect((await owner.put(`/notes/${id}/collaborators`, { userId: viewer.user.id, permission: 'view' })).status).toBeLessThan(300)
    const context = await browser.newContext()
    try {
      await signIn(context, viewer)
      const viewerPage = await context.newPage()
      await viewerPage.goto(`/notes/${id}`)
      const viewed = viewerPage.waitForEvent('download')
      await viewerPage.locator('.note-file').getByRole('button', { name: /Tải xuống/ }).click()
      expect((await viewed).suggestedFilename()).toBe('Đề cương.pdf')
      await expect(viewerPage.getByRole('toolbar', { name: 'Định dạng ghi chú' })).toHaveCount(0)
    } finally {
      await context.close()
    }
    const copy = await owner.post(`/notes/${id}/copies`, { language: 'vi' })
    await page.goto(`/notes/${copy.body.data.note.id}`)
    const copied = page.waitForEvent('download')
    await page.locator('.note-file').getByRole('button', { name: /Tải xuống/ }).click()
    expect((await copied).suggestedFilename()).toBe('Đề cương.pdf')
  })

  test('hai người cùng mở: định dạng mới tới người kia, con trỏ của họ không bị nhảy', async ({ member: { page, seeded }, browser }) => {
    const id = await newNote(seeded)
    const owner = await apiAs(seeded)
    await owner.patch(`/notes/${id}`, { title: 'Chung', contentFormat: 2, content: { type: 'doc', content: ['một', 'hai', 'ba'].map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) } })
    const friend = await seedUser({ fullName: 'Bạn Cùng Sửa' })
    await befriend(seeded.user, friend.user)
    await owner.put(`/notes/${id}/collaborators`, { userId: friend.user.id, permission: 'edit' })
    const context = await browser.newContext()
    try {
      await signIn(context, friend)
      const other = await context.newPage()
      await other.goto(`/notes/${id}`)
      await editor(other).getByText('ba', { exact: true }).click()
      await other.keyboard.press('End')
      await page.goto(`/notes/${id}`)
      await expect(page.getByRole('group', { name: 'Đang xem ghi chú' })).toBeVisible()
      await editor(page).getByText('một', { exact: true }).click()
      await page.keyboard.press('Home')
      await page.keyboard.type('Dòng số ')
      await insert(page, 'Bảng')
      await expect(editor(other).locator('table')).toHaveCount(1, { timeout: 15_000 })
      await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible()
      await other.keyboard.type(' bốn')
      await expect(editor(other).getByText('ba bốn', { exact: true })).toBeVisible()
      await expect(editor(page).getByText('ba bốn', { exact: true })).toBeVisible({ timeout: 15_000 })
    } finally {
      await context.close()
    }
  })

  test('máy chủ bản cũ: chỉ hiện công cụ cũ, không gửi định dạng mới', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded)
    let sent: Record<string, unknown> | undefined
    await page.route(`**/api/v1/notes/${id}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        sent = route.request().postDataJSON() as Record<string, unknown>
        return route.continue()
      }
      const response = await route.fetch()
      const body = await response.json() as { data: { contentFormat?: number } }
      delete body.data.contentFormat
      return route.fulfill({ response, json: body })
    })
    await page.goto(`/notes/${id}`)
    await editor(page).click()
    await expect(tool(page, 'In đậm')).toBeVisible()
    await expect(tool(page, 'Chèn')).toHaveCount(0)
    await editor(page).evaluate((element) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/html', '<table><tr><td>A</td><td>B</td></tr></table><blockquote><p>Trích</p></blockquote>')
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await expect(editor(page)).toContainText('A | B')
    await expect.poll(() => sent).toBeTruthy()
    expect(sent).not.toHaveProperty('contentFormat')
    await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible()
  })

  test('nội dung trang không đọc được: khóa soạn, không ghi đè', async ({ member: { page, seeded } }) => {
    const id = await newNote(seeded)
    await (await apiAs(seeded)).patch(`/notes/${id}`, { title: 'Có bảng', contentFormat: 2, content: { type: 'doc', content: [{ type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Giữ lại' }] }] }] } })
    const before = JSON.stringify(await stored(id))
    let patches = 0
    await page.route(`**/api/v1/notes/${id}`, async (route) => {
      if (route.request().method() === 'PATCH') patches += 1
      if (route.request().method() !== 'GET') return route.continue()
      const response = await route.fetch()
      const body = await response.json() as { data: { contentFormat?: number } }
      delete body.data.contentFormat
      return route.fulfill({ response, json: body })
    })
    await page.goto(`/notes/${id}`)
    await expect(page.getByText('Nội dung ghi chú không tương thích với editor.')).toBeVisible()
    await expect(page.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'false')
    await page.waitForTimeout(6_000)
    expect(patches).toBe(0)
    expect(JSON.stringify(await stored(id))).toBe(before)
  })
})
