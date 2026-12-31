import type { Page } from '@playwright/test'

import { apiAs, expect, findOne, saveNoteByLeaving, selectToLineStart, test, type Seeded } from '../fixtures.js'

type Json = { type: string; attrs?: Record<string, unknown>; marks?: unknown[]; text?: string; content?: Json[] }

const editor = (page: Page) => page.locator('.ProseMirror').first()
const paste = (page: Page, data: Record<string, string>) => editor(page).evaluate((element, formats) => {
  const clipboardData = new DataTransfer()
  for (const [type, value] of Object.entries(formats)) clipboardData.setData(type, value)
  element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
}, data)
const openNewNote = async (page: Page, seeded: Seeded) => {
  const id = (await (await apiAs(seeded)).post('/notes', { title: 'Ghi chú thử' })).body.data.note.id as string
  await page.goto(`/notes/${id}`)
  await editor(page).click()
  return id
}
const storedContent = async (id: string) => (await findOne<{ content: Json }>('Note', { _id: id })).content.content ?? []

const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style><!-- p.MsoNormal {margin:0cm; font-family:"Times New Roman";} --></style></head><body lang=VI><!--StartFragment-->
<h1><span style='color:#2F5496;mso-themecolor:accent1'>Chương 6. Kiểm thử<o:p></o:p></span></h1>
<p class=MsoNormal><b><span style='font-size:13.0pt;line-height:150%'>Mục tiêu:</span></b><span style='font-size:13.0pt;color:windowtext'> bảo đảm </span><i><span style='color:red'>chất lượng</span></i><u><span style='mso-ansi-language:VI'> đầy đủ</span></u><o:p></o:p></p>
<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]><span>Ý thứ nhất</span></p>
<!--EndFragment--></body></html>`

const CASES: Array<{ name: string; html?: string; text: string; json: RegExp[]; shown: string[] }> = [
  { name: 'văn bản thuần, tiếng Việt và Unicode', text: 'Đặng Thị Ngọc Ưu – học kỳ Ⅰ 📘\nDòng hai: ∑ ≤ 日本語', json: [/📘/], shown: ['Đặng Thị Ngọc Ưu – học kỳ Ⅰ 📘', 'Dòng hai: ∑ ≤ 日本語'] },
  {
    name: 'văn bản có định dạng từ Word', html: WORD, text: 'Word',
    json: [/"level":1/, /#2f5496/, /"bold"/, /"italic"/, /"underline"/, /#ff0000/],
    shown: ['Chương 6. Kiểm thử', 'Mục tiêu: bảo đảm chất lượng đầy đủ', 'Ý thứ nhất'],
  },
  {
    name: 'báo cáo Claude: mã, liên kết, trích dẫn, đường kẻ', text: 'Claude',
    html: '<h2 style="color: rgb(20, 20, 19)">Kết quả</h2><h4>Chi tiết</h4><p><span style="color: rgb(61, 61, 58); font-weight: 400">Tệp </span><code>notes.ts</code> và <a href="https://example.com">liên kết</a></p><blockquote><p>Trích dẫn</p></blockquote><hr><pre><code>if (ok) {\n  save()\n}</code></pre>',
    json: [/"level":2/, /#3d3d3a/, /"href":"https:\/\/example\.com"/, /"blockquote"/, /"horizontalRule"/, /"codeBlock"/],
    shown: ['Kết quả', 'Chi tiết', 'Tệp notes.ts và liên kết', 'Trích dẫn', 'if (ok) {', '  save()', '}'],
  },
  {
    name: 'danh sách có và không có thứ tự, lồng nhau', text: 'Danh sách',
    html: '<ol type="a" start="3"><li>Bước ba<ul><li>Ý con</li></ul></li><li><p>Bước bốn</p><h3>Đề mục trong danh sách</h3></li></ol><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Việc xong</p><ul><li>Con của việc</li></ul></li></ul>',
    json: [/"orderedList","attrs":\{"start":3,"type":null\}/, /"bulletList"/, /"checked":true/],
    shown: ['Bước ba', 'Ý con', 'Bước bốn', 'Đề mục trong danh sách', 'Việc xong', 'Con của việc'],
  },
  {
    name: 'bảng HTML', text: 'Bảng',
    html: '<table><thead><tr><th>Mã</th><th>Kết quả</th></tr></thead><tbody><tr><td><p class=MsoNormal><b>US-36</b></p></td><td>Đạt</td></tr></tbody></table>',
    json: [/"bold"/, /"tableHeader"/, /"tableCell"/], shown: ['Mã', 'Kết quả', 'US-36', 'Đạt'],
  },
  { name: 'bảng Markdown dạng chữ', text: '| Mã | Kết quả |\n|---|---|\n| US-36 | Đạt |', json: [], shown: ['| Mã | Kết quả |', '| US-36 | Đạt |'] },
]

test.describe('Ghi chú: dán nội dung (DEV-24)', () => {
  for (const { name, html, text, json, shown } of CASES) {
    test(`[US-36.AC1] dán ${name}: lưu được và còn nguyên sau khi tải lại`, async ({ member: { page, seeded } }) => {
      const id = await openNewNote(page, seeded)
      await paste(page, { 'text/plain': text, ...(html ? { 'text/html': html } : {}) })
      await saveNoteByLeaving(page)
      const content = JSON.stringify(await storedContent(id))
      for (const marker of json) expect(content).toMatch(marker)
      await page.reload()
      for (const value of shown) await expect(editor(page)).toContainText(value)
      expect(JSON.stringify(await storedContent(id))).toBe(content)
    })
  }

  test('[US-36.AC1] gõ `mã`, "0." và ngắt dòng trong chữ đậm vẫn lưu được', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await page.keyboard.type('chạy `npm test` nhé')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+B')
    await page.keyboard.type('đậm')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('dòng dưới')
    await page.keyboard.press('Control+B')
    await page.keyboard.press('Enter')
    await page.keyboard.type('0. mục không')
    await saveNoteByLeaving(page)
    const content = JSON.stringify(await storedContent(id))
    expect(content).toContain('`npm test`')
    expect(content).toMatch(/"hardBreak"/)
    expect(content).toMatch(/"start":0/)
  })

  test('[US-36.AC4] dán ảnh ngoài thì báo và bỏ ảnh, phần chữ vẫn lưu', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await paste(page, { 'text/plain': 'x', 'text/html': '<p>Trước ảnh</p><img src="https://example.com/a.png"><p>Sau ảnh</p>' })
    await expect(page.getByText('Ảnh dán từ nơi khác chưa được lưu.')).toBeVisible()
    await saveNoteByLeaving(page)
    const content = JSON.stringify(await storedContent(id))
    expect(content).toContain('Sau ảnh')
    expect(content).not.toContain('"image"')
  })

  test('[US-36.AC2] máy chủ từ chối lưu: nội dung còn sau khi tải lại và tự lưu khi hết lỗi', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    let rejected = 0
    await page.route(`**/api/v1/notes/${id}`, (route) => {
      if (route.request().method() !== 'PATCH' || rejected < 0) return route.continue()
      rejected += 1
      return route.fulfill({ status: 422, json: { success: false, code: 'VALIDATION_ERROR', message: 'Dữ liệu không hợp lệ.' } })
    })
    await page.keyboard.type('Đoạn quan trọng')
    await expect(page.getByText('Lưu thất bại – đã giữ bản nháp trên máy')).toBeVisible()
    expect(rejected).toBeGreaterThan(0)
    rejected = -1
    page.once('dialog', (dialog) => void dialog.accept())
    await page.reload()
    await expect(editor(page)).toContainText('Đoạn quan trọng')
    await expect.poll(async () => JSON.stringify(await storedContent(id))).toContain('Đoạn quan trọng')
  })
})

const CHAT_GPT = String.raw`\[
\begin{aligned}
\sin\widehat{MAN}&=\frac{MN}{AN}\\[5pt]
\Rightarrow AN&=\frac{MN}{\sin\widehat{MAN}}
\end{aligned}
\]`
const KATEX_HTML = '<p>Ta có <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>a</mi></mrow><annotation encoding="application/x-tex">a^2+b^2</annotation></semantics></math></span><span class="katex-html">a2+b2</span></span> nên</p><p><span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">c=\\sqrt{d}</annotation></semantics></math></span></span></span></p>'
const flatten = (node: Json): Json[] => [node, ...(node.content ?? []).flatMap(flatten)]
const formulas = async (id: string) => (await storedContent(id)).flatMap(flatten)
  .filter((node) => node.type.startsWith('math')).map((node) => [node.type, node.attrs?.latex])

test.describe('Ghi chú: dán công thức và bảng có màu', () => {
  for (const { name, data, expected } of [
    { name: 'chữ thường nhiều dòng', data: { 'text/plain': `Cho tam giác\n\n${CHAT_GPT}\n\nVới \\(a^2\\) và giá $5 hay $10` }, expected: ['mathBlock', 'mathInline'] },
    { name: 'mỗi dòng một đoạn HTML', data: { 'text/plain': 'x', 'text/html': `<p>Cho tam giác</p>${CHAT_GPT.split('\n').map((line) => `<p>${line.replace(/&/g, '&amp;')}</p>`).join('')}<p>Với \\(a^2\\) và giá $5 hay $10</p>` }, expected: ['mathBlock', 'mathInline'] },
    { name: 'công thức đã dựng sẵn trên trang', data: { 'text/plain': 'x', 'text/html': KATEX_HTML }, expected: ['mathInline', 'mathBlock'] },
  ]) {
    test(`công thức chép từ AI thành công thức thật: ${name}`, async ({ member: { page, seeded } }) => {
      const id = await openNewNote(page, seeded)
      await paste(page, data)
      await expect(editor(page).locator('.note-formula .katex-html')).toHaveCount(expected.length)
      await expect(editor(page).locator('.katex-error, .note-formula-source')).toHaveCount(0)
      await page.keyboard.type('gõ tiếp')
      await expect(editor(page).locator('.note-formula')).toHaveCount(expected.length)
      await saveNoteByLeaving(page)
      expect((await formulas(id)).map(([type]) => type)).toEqual(expected)
      if (name !== 'công thức đã dựng sẵn trên trang') await expect(editor(page)).toContainText('giá $5 hay $10')
      const words = (await storedContent(id)).flatMap(flatten).map((node) => node.text ?? '').join('')
      expect(words).not.toMatch(/\\/)
    })
  }

  test('công thức trong khối mã, dán giữ nguyên chữ và trong danh sách', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await page.keyboard.type('- ')
    await paste(page, { 'text/plain': 'ý \\[x^2\\]' })
    await expect(editor(page).locator('li .note-formula .katex-html')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await paste(page, { 'text/plain': 'x', 'text/html': '<pre><code>\\(giữ nguyên\\)</code></pre>' })
    await saveNoteByLeaving(page)
    expect(await formulas(id)).toEqual([['mathInline', 'x^2']])
    await expect(editor(page).locator('pre')).toHaveText('\\(giữ nguyên\\)')
  })

  test('dán công thức có dấu ngoặc của ChatGPT vào hộp công thức; chữ LaTeX đang chọn đưa sẵn vào hộp', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    const toolbar = page.getByRole('toolbar', { name: 'Định dạng ghi chú' })
    const openDialog = async () => {
      await toolbar.getByRole('button', { name: 'Chèn', exact: true }).click()
      await page.getByRole('dialog', { name: 'Chèn', exact: true }).getByRole('button', { name: 'Công thức', exact: true }).click()
    }
    const dialog = page.getByRole('dialog', { name: 'Chèn công thức' })
    await openDialog()
    await dialog.getByRole('textbox').evaluate((element, text) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, CHAT_GPT)
    await expect(dialog.getByRole('checkbox')).toBeChecked()
    await expect(dialog.getByRole('group', { name: 'Xem trước công thức' }).locator('.katex-display')).toBeVisible()
    await dialog.getByRole('button', { name: 'Chèn', exact: true }).click()
    await page.keyboard.type('\\(y_1\\)')
    await selectToLineStart(page)
    await openDialog()
    await expect(dialog.getByRole('textbox')).toHaveValue('y_1')
    await dialog.getByRole('button', { name: 'Chèn', exact: true }).click()
    await saveNoteByLeaving(page)
    expect((await formulas(id)).map(([type]) => type)).toEqual(['mathBlock', 'mathInline'])
    expect((await storedContent(id)).flatMap(flatten).some((node) => node.text?.includes('y_1'))).toBe(false)
  })

  const EXCEL = '<html><head><style><!-- .xl65 {color:white; background:#2F7D5B; mso-pattern:black none;} --></style></head><body><table><tr><td class=xl65>Điểm</td><td>10</td></tr></table></body></html>'
  const WORD_TABLE = '<table><tr style="background:#1F3864"><td style="background:#1F3864"><p><b><span style="color:white">Mã</span></b></p></td><td bgcolor="#1F3864"><p><span style="color:white">Kết quả</span></p></td></tr><tr><td><p><span style="color:black">US-36</span></p></td><td style="background:white"><p><span style="color:#1F3864">Đạt</span></p></td></tr></table>'
  const contrasts = (page: Page) => editor(page).evaluate((root) => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgb = (colors: string[]) => {
      context.fillStyle = '#fff'
      context.fillRect(0, 0, 1, 1)
      for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1) }
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
    }
    const luminance = (channels: number[]) => {
      const [red = 0, green = 0, blue = 0] = channels.map((channel) => channel / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const result: Record<string, number> = {}
    while (walker.nextNode()) {
      const text = walker.currentNode
      if (!text.textContent?.trim()) continue
      const backgrounds: string[] = []
      for (let element = text.parentElement; element; element = element.parentElement) backgrounds.unshift(getComputedStyle(element).backgroundColor)
      const [first, second] = [luminance(rgb(backgrounds)), luminance(rgb([getComputedStyle(text.parentElement!).color]))].sort((a, b) => b - a)
      result[text.textContent] = (first! + 0.05) / (second! + 0.05)
    }
    return result
  })

  test('bảng Word và Excel giữ màu nền; chữ đọc được ở nền sáng, nền tối và cả 8 màu nền ghi chú', async ({ member: { page, seeded } }) => {
    test.slow()
    const id = await openNewNote(page, seeded)
    await paste(page, { 'text/plain': 'x', 'text/html': `${WORD_TABLE}<p><span style="color:#000000">Chữ đen</span> <span style="color:#1F3864">Chữ xanh đậm</span> <span style="color:#434343">Chữ xám</span></p>` })
    await page.keyboard.press('Control+End')
    await paste(page, { 'text/plain': 'x', 'text/html': EXCEL })
    await saveNoteByLeaving(page)
    const cells = (await storedContent(id)).flatMap(flatten).filter((node) => node.type === 'tableCell' || node.type === 'tableHeader')
    expect(cells.map((cell) => cell.attrs?.background)).toEqual(['#1f3864', '#1f3864', undefined, undefined, '#2f7d5b', undefined])
    expect(JSON.stringify(await storedContent(id))).not.toMatch(/#000000|#ffffff/)

    const api = await apiAs(seeded)
    const content = { type: 'doc', content: [...await storedContent(id), { type: 'paragraph', content: ['#000000', '#ffffff', '#1f3864', '#facc15', '#b91c1c'].flatMap((color) => [
      { type: 'text', text: `cũ ${color}`, marks: [{ type: 'textStyle', attrs: { color } }] },
      { type: 'text', text: `tô ${color}`, marks: [{ type: 'textStyle', attrs: { color } }, { type: 'highlight', attrs: { color: '#fff3a3' } }] },
    ]) }] }
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => localStorage.setItem('edutrack-theme', value), theme)
      for (const background of ['default', 'white', 'navy', 'blue', 'mint', 'yellow', 'rose', 'lavender']) {
        const saved = await api.patch(`/notes/${id}`, { title: 'Ghi chú thử', content, background, contentFormat: 2 })
        expect(saved.status, JSON.stringify(saved.body)).toBe(200)
        await page.goto(`/notes/${id}`)
        await expect(editor(page)).toContainText('Chữ đen')
        await page.waitForTimeout(350)
        if (process.env.SHOTS && ['default', 'navy', 'yellow'].includes(background)) await page.screenshot({ path: `${process.env.SHOTS}/paste-${theme}-${background}.png`, fullPage: true })
        for (const [text, ratio] of Object.entries(await contrasts(page))) {
          expect(ratio, `${theme}/${background}: ${text}`).toBeGreaterThan(3)
        }
      }
    }
  })

  test('đổi màu nền ô, hàng, cột, cả bảng; hoàn tác, chép trong ghi chú và thẻ xem trước', async ({ member: { page, seeded } }) => {
    await openNewNote(page, seeded)
    await page.getByRole('toolbar', { name: 'Định dạng ghi chú' }).getByRole('button', { name: 'Chèn', exact: true }).click()
    await page.getByRole('dialog', { name: 'Chèn', exact: true }).getByRole('button', { name: 'Bảng', exact: true }).click()
    await expect(editor(page)).toBeFocused()
    await page.keyboard.type('Mã')
    const menu = page.getByRole('dialog', { name: 'Chỉnh bảng' })
    const paint = async (scope: string, color: string) => {
      await menu.getByRole('button', { name: scope, exact: true }).click()
      await menu.getByRole('button', { name: color, exact: true }).click()
    }
    const colored = () => editor(page).locator('[data-cell-tone]')
    await page.getByRole('button', { name: 'Chỉnh bảng' }).click()
    await paint('Ô', 'Màu nền 7')
    await expect(colored()).toHaveCount(1)
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/table-menu.png` })
    await paint('Hàng', 'Màu nền 7')
    await expect(colored()).toHaveCount(3)
    await expect(editor(page).locator('th').first()).toHaveCSS('color', 'rgb(243, 249, 255)')
    await paint('Cột', 'Màu nền 3')
    await expect(colored()).toHaveCount(5)
    await menu.getByRole('button', { name: 'Màu khác' }).click()
    await menu.getByRole('textbox', { name: 'Mã màu' }).fill('#123456')
    await expect(editor(page).locator('th').first()).toHaveCSS('background-color', 'rgb(18, 52, 86)')
    await menu.getByRole('button', { name: 'Cả bảng' }).click()
    await menu.getByRole('button', { name: 'Bỏ màu' }).click()
    await expect(colored()).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(editor(page)).toBeFocused()
    await page.keyboard.press('Control+Z')
    await expect(colored()).not.toHaveCount(0)
    const kept = await colored().count()
    await page.keyboard.press('Control+A')
    const html = await editor(page).evaluate((element) => {
      const clipboardData = new DataTransfer()
      element.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }))
      return clipboardData.getData('text/html')
    })
    await page.keyboard.press('Control+End')
    await page.waitForTimeout(100)
    await paste(page, { 'text/plain': 'x', 'text/html': html })
    await expect(colored()).toHaveCount(kept * 2)
    await saveNoteByLeaving(page)
    await expect(colored()).toHaveCount(kept * 2)
    await page.goto('/notes')
    await expect(page.locator('.note-preview [data-cell-tone]').first()).toBeVisible()
  })
})

test('hộp công thức trên điện thoại: có nút đóng, hai nút nằm cùng một hàng', async ({ member: { page, seeded } }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await openNewNote(page, seeded)
  const insert = page.getByRole('toolbar', { name: 'Định dạng ghi chú' }).getByRole('button', { name: 'Chèn', exact: true })
  await insert.evaluate((button) => button.scrollIntoView({ inline: 'center', block: 'center' }))
  const dialog = page.getByRole('dialog', { name: 'Chèn công thức' })
  await expect(async () => {
    await insert.click()
    await page.getByRole('dialog', { name: 'Chèn', exact: true }).getByRole('button', { name: 'Công thức', exact: true }).click({ timeout: 1500 })
    await expect(dialog).toBeVisible()
  }).toPass()
  const [cancel, submit] = await Promise.all(['Hủy', 'Chèn'].map((name) => dialog.getByRole('button', { name, exact: true }).boundingBox()))
  expect(cancel?.y).toBe(submit?.y)
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click()
  await expect(dialog).toHaveCount(0)
})
