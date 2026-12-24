import type { Page } from '@playwright/test'

import { apiAs, expect, findOne, test, type Seeded } from '../fixtures.js'

type Json = { type: string; attrs?: Record<string, unknown>; marks?: unknown[]; text?: string; content?: Json[] }

const editor = (page: Page) => page.locator('.ProseMirror').first()
const paste = (page: Page, data: Record<string, string>) => editor(page).evaluate((element, formats) => {
  const clipboardData = new DataTransfer()
  for (const [type, value] of Object.entries(formats)) clipboardData.setData(type, value)
  element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
}, data)
const openNewNote = async (page: Page, seeded: Seeded) => {
  const id = (await (await apiAs(seeded)).post('/notes', {})).body.data.note.id as string
  await page.goto(`/notes/${id}`)
  await editor(page).click()
  return id
}
const save = async (page: Page) => {
  const response = page.waitForResponse((item) => item.request().method() === 'PATCH' && item.url().includes('/notes/'))
  await page.getByRole('button', { name: 'Lưu', exact: true }).click()
  const result = await response
  expect(result.status(), result.request().postData() ?? '').toBe(200)
}
const storedContent = async (id: string) => (await findOne<{ content: Json }>('Note', { _id: id })).content.content ?? []

const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style><!-- p.MsoNormal {margin:0cm; font-family:"Times New Roman";} --></style></head><body lang=VI><!--StartFragment-->
<h1><span style='color:#2F5496;mso-themecolor:accent1'>Chương 6. Kiểm thử<o:p></o:p></span></h1>
<p class=MsoNormal><b><span style='font-size:13.0pt;line-height:150%'>Mục tiêu:</span></b><span style='font-size:13.0pt;color:windowtext'> bảo đảm </span><i><span style='color:red'>chất lượng</span></i><u><span style='mso-ansi-language:VI'> đầy đủ</span></u><o:p></o:p></p>
<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]><span>Ý thứ nhất</span></p>
<!--EndFragment--></body></html>`

// Mỗi ca nêu dấu hiệu phải còn trong JSON đã lưu và chữ phải còn sau khi tải lại.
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
    json: [/"level":2/, /#3d3d3a/], shown: ['Kết quả', 'Chi tiết', 'Tệp notes.ts và liên kết', 'Trích dẫn', 'if (ok) {', '\u00a0\u00a0save()', '}'],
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
    json: [/"bold"/], shown: ['Mã | Kết quả', 'US-36  | Đạt'],
  },
  { name: 'bảng Markdown dạng chữ', text: '| Mã | Kết quả |\n|---|---|\n| US-36 | Đạt |', json: [], shown: ['| Mã | Kết quả |', '| US-36 | Đạt |'] },
]

test.describe('Ghi chú: dán nội dung (DEV-24)', () => {
  for (const { name, html, text, json, shown } of CASES) {
    test(`[US-36.AC1] dán ${name}: lưu được và còn nguyên sau khi tải lại`, async ({ member: { page, seeded } }) => {
      const id = await openNewNote(page, seeded)
      await paste(page, { 'text/plain': text, ...(html ? { 'text/html': html } : {}) })
      await save(page)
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
    await save(page)
    const content = JSON.stringify(await storedContent(id))
    expect(content).toContain('`npm test`')
    expect(content).toMatch(/"hardBreak"/)
    expect(content).toMatch(/"start":0/)
  })

  test('[US-36.AC4] dán ảnh ngoài thì báo và bỏ ảnh, phần chữ vẫn lưu', async ({ member: { page, seeded } }) => {
    const id = await openNewNote(page, seeded)
    await paste(page, { 'text/plain': 'x', 'text/html': '<p>Trước ảnh</p><img src="https://example.com/a.png"><p>Sau ảnh</p>' })
    await expect(page.getByText('Ảnh dán từ nơi khác chưa được lưu.')).toBeVisible()
    await save(page)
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
