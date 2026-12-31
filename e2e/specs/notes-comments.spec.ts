import type { Page } from '@playwright/test'

import { apiAs, befriend, expect, findOne, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const PARAGRAPHS = Array.from({ length: 30 }, (_, index) => `Đoạn ${index + 1} có chữ chung và phần riêng số ${index + 1}.`)
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const editor = (page: Page) => page.locator('.ProseMirror').first()
const line = (page: Page, index: number) => editor(page).locator('p').nth(index - 1)
const panel = (page: Page) => page.getByRole('region', { name: 'Nhận xét' })
const card = (page: Page, text: string) => page.locator('[data-comment-card]').filter({ hasText: text })
const input = (page: Page) => page.getByRole('textbox', { name: 'Viết nhận xét cho ghi chú…' })
const topOf = async (target: ReturnType<Page['locator']>) => (await target.boundingBox())!.y

const newNote = async (owner: Seeded, texts = PARAGRAPHS) => {
  const api = await apiAs(owner)
  const id = (await api.post('/notes', { title: 'x' })).body.data.note.id as string
  expect((await api.patch(`/notes/${id}`, { title: 'Bài có nhận xét', content: { type: 'doc', content: texts.map(paragraph) } })).status).toBe(200)
  return id
}
const selectIn = async (page: Page, index: number, text: string) => {
  await line(page, index).scrollIntoViewIfNeeded()
  await line(page, index).evaluate((element, value) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent!.indexOf(value)
      if (start < 0) continue
      ;(element.closest('.ProseMirror') as HTMLElement).focus()
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + value.length)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      return
    }
    throw new Error(`Không thấy "${value}"`)
  }, text)
  await page.getByRole('button', { name: 'Nhận xét đoạn này' }).click()
}
const comment = async (page: Page, index: number, text: string, content: string) => {
  await selectIn(page, index, text)
  await expect(input(page)).toBeFocused()
  await input(page).fill(content)
  await page.getByRole('button', { name: 'Gửi nhận xét' }).click()
  await expect(page.locator('form textarea')).toHaveCount(0)
}

test.describe('Ghi chú: nhận xét theo đoạn chữ', () => {
  test('máy tính: thẻ nằm ngang đoạn chữ, tô sáng khi chọn, đúng chỗ dù chữ lặp lại và sau khi tải lại', async ({ member: { page, seeded } }) => {
    await page.setViewportSize({ width: 1366, height: 900 })
    const id = await newNote(seeded)
    await page.goto(`/notes/${id}`)
    await comment(page, 20, 'chữ chung', 'Ý kiến ở đoạn hai mươi')
    await comment(page, 25, 'chữ chung', 'Ý kiến ở đoạn hai lăm')
    for (const reload of [false, true]) {
      if (reload) await page.reload()
      for (const [index, text] of [[20, 'Ý kiến ở đoạn hai mươi'], [25, 'Ý kiến ở đoạn hai lăm']] as const) {
        await expect(line(page, index).locator('.note-comment-mark')).toHaveText('chữ chung')
        await expect.poll(async () => Math.abs(await topOf(card(page, text)) - await topOf(line(page, index).locator('.note-comment-mark')))).toBeLessThan(12)
      }
    }
    await expect(page.locator('.note-comment-mark')).toHaveCount(2)
    await line(page, 20).locator('.note-comment-mark').click()
    await expect(page.locator('.note-comment-mark.is-active')).toHaveCount(1)
    await expect(line(page, 20).locator('.note-comment-mark')).toHaveClass(/is-active/)
    await card(page, 'Ý kiến ở đoạn hai lăm').click()
    await expect(line(page, 25).locator('.note-comment-mark')).toHaveClass(/is-active/)
    await expect(line(page, 20).locator('.note-comment-mark')).not.toHaveClass(/is-active/)
  })

  test('nhiều nhận xét cùng chỗ gộp một thẻ, các chỗ sát nhau không đè lên nhau', async ({ member: { page, seeded } }) => {
    await page.setViewportSize({ width: 1366, height: 900 })
    const id = await newNote(seeded)
    await page.goto(`/notes/${id}`)
    await comment(page, 15, 'chữ chung', 'Thứ nhất')
    await card(page, 'Thứ nhất').getByRole('button', { name: 'Nhận xét thêm tại đây' }).click()
    await input(page).fill('Thứ hai')
    await page.getByRole('button', { name: 'Gửi nhận xét' }).click()
    await expect(card(page, 'Thứ nhất')).toContainText('Thứ hai')
    await expect(page.locator('[data-comment-card]')).toHaveCount(1)
    await comment(page, 15, 'phần riêng', 'Chỗ khác cùng dòng')
    await comment(page, 16, 'phần riêng', 'Dòng kế tiếp')
    await expect(page.locator('[data-comment-card]')).toHaveCount(3)
    await expect(card(page, 'Thứ nhất').getByRole('button', { name: 'Xem thêm 1 nhận xét' })).toBeVisible()
    const isApart = () => page.locator('[data-comment-card]').evaluateAll((cards) => {
      const boxes = cards.map((element) => element.getBoundingClientRect()).sort((a, b) => a.top - b.top)
      return boxes.every((box, index) => index === 0 || box.top >= boxes[index - 1]!.bottom)
    })
    await expect.poll(isApart).toBe(true)
    await expect.poll(async () => Math.abs(await topOf(card(page, 'Dòng kế tiếp')) - await topOf(line(page, 16).locator('.note-comment-mark')))).toBeLessThan(12)
    await card(page, 'Thứ nhất').getByRole('button', { name: 'Xem thêm 1 nhận xét' }).click()
    await expect(card(page, 'Thứ nhất')).toContainText('Thứ hai')
    await expect.poll(isApart).toBe(true)
    const stored = await findOne<{ quote: string; anchor: { start: number } }>('NoteComment', { noteId: id, content: 'Thứ hai' })
    expect(stored.quote).toBe('chữ chung')
    expect(stored.anchor.start).toBeGreaterThan(0)
  })

  test('sửa chữ phía trên thì thẻ đi theo; xóa đoạn được nhận xét thì nhận xét vẫn còn ở phần chung', async ({ member: { page, seeded } }) => {
    await page.setViewportSize({ width: 1366, height: 900 })
    const id = await newNote(seeded, PARAGRAPHS.slice(0, 12))
    await page.goto(`/notes/${id}`)
    await comment(page, 10, 'phần riêng số 10', 'Theo đoạn mười')
    await line(page, 1).click()
    await page.keyboard.press('End')
    for (let index = 0; index < 4; index += 1) await page.keyboard.press('Enter')
    await expect(line(page, 14)).toHaveText('Đoạn 10 có chữ chung và phần riêng số 10.')
    await expect.poll(async () => Math.abs(await topOf(card(page, 'Theo đoạn mười')) - await topOf(page.locator('.note-comment-mark')))).toBeLessThan(12)
    await page.locator('.note-comment-mark').click({ clickCount: 3 })
    await page.keyboard.press('Delete')
    await expect(page.locator('.note-comment-mark')).toHaveCount(0)
    await expect(panel(page).getByText('Đoạn được nhận xét đã thay đổi')).toBeVisible()
    await expect(panel(page).getByText('Theo đoạn mười')).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect(page.locator('.note-comment-mark')).toHaveText('phần riêng số 10')
  })

  test('người chỉ có quyền nhận xét: chọn chữ và gửi được, chủ ghi chú thấy ngay đúng chỗ', async ({ member: { page, seeded }, browser }) => {
    await page.setViewportSize({ width: 1366, height: 900 })
    const id = await newNote(seeded)
    const friend = await seedUser({ fullName: 'Bạn Góp Ý' })
    await befriend(seeded.user, friend.user)
    await (await apiAs(seeded)).put(`/notes/${id}/collaborators`, { userId: friend.user.id, permission: 'comment' })
    await page.goto(`/notes/${id}`)
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } })
    try {
      await signIn(context, friend)
      const other = await context.newPage()
      await other.goto(`/notes/${id}`)
      await comment(other, 12, 'chữ chung', 'Góp ý từ bạn')
      await expect(card(page, 'Góp ý từ bạn')).toBeVisible()
      await expect(line(page, 12).locator('.note-comment-mark')).toHaveText('chữ chung')
      await expect(card(other, 'Góp ý từ bạn')).toBeVisible()
      await card(page, 'Góp ý từ bạn').getByRole('button', { name: 'Xóa nhận xét' }).click()
      await expect(other.locator('.note-comment-mark')).toHaveCount(0)
    } finally {
      await context.close()
    }
  })

  test('mạng chậm: đóng khung khi đang gửi thì không tự mở lại, nhận xét đang viết tiếp không bị xóa', async ({ member: { page, seeded } }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    const id = await newNote(seeded)
    await page.goto(`/notes/${id}`)
    let release = () => undefined as void
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route(/\/comments$/, async (route) => {
      if (route.request().method() === 'POST') await held
      await route.continue()
    })
    await selectIn(page, 8, 'chữ chung')
    await input(page).fill('Gửi trước')
    await page.getByRole('button', { name: 'Gửi nhận xét' }).click()
    const sheet = page.getByRole('dialog', { name: 'Nhận xét' })
    await sheet.getByRole('button', { name: 'Đóng nhận xét' }).click()
    await selectIn(page, 12, 'phần riêng số 12')
    await input(page).fill('Đang viết tiếp')
    release()
    await expect(panel(page).getByText('Gửi trước')).toBeAttached()
    await expect(page.getByRole('button', { name: 'Gửi nhận xét' })).toBeEnabled()
    await expect(input(page)).toHaveValue('Đang viết tiếp')
    await sheet.getByRole('button', { name: 'Đóng nhận xét' }).click()
    await expect(sheet).toHaveCount(0)
    await page.unrouteAll({ behavior: 'wait' })
  })

  for (const [name, width, height] of [['điện thoại', 360, 740], ['máy tính bảng', 820, 1100]] as const) {
    test(`${name}: chạm đoạn tô sáng mở khung dưới màn hình, chữ không bị che, chuyển qua lại được`, async ({ member: { page, seeded } }) => {
      await page.setViewportSize({ width, height })
      const id = await newNote(seeded)
      await page.goto(`/notes/${id}`)
      await comment(page, 8, 'chữ chung', 'Nhận xét tám')
      const sheet = page.getByRole('dialog', { name: 'Nhận xét' })
      await expect(sheet).toContainText('Nhận xét tám')
      await sheet.getByRole('button', { name: 'Đóng nhận xét' }).click()
      await expect(sheet).toHaveCount(0)
      await comment(page, 28, 'chữ chung', 'Nhận xét hai tám')
      await expect(sheet).toContainText('Nhận xét hai tám')
      await sheet.getByRole('button', { name: 'Nhận xét trước' }).click()
      await expect(sheet).toContainText('Nhận xét tám')
      await expect.poll(async () => {
        const mark = (await line(page, 8).locator('.note-comment-mark').boundingBox())!
        return mark.y > 130 && mark.y + mark.height < (await sheet.boundingBox())!.y
      }).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await sheet.getByRole('button', { name: 'Đóng nhận xét' }).click()
      await line(page, 8).locator('.note-comment-mark').click()
      await expect(sheet).toContainText('Nhận xét tám')
      await page.waitForTimeout(700)
      await line(page, 8).locator('.note-comment-mark').click()
      await expect(sheet).toHaveCount(0)
      await expect(panel(page).getByText('Nhận xét hai tám')).toBeAttached()
    })
  }

  test('nhận xét cũ chỉ có đoạn trích vẫn tìm được chỗ; nhận xét chung không bị mất', async ({ member: { page, seeded } }) => {
    await page.setViewportSize({ width: 1366, height: 900 })
    const id = await newNote(seeded)
    const api = await apiAs(seeded)
    await api.post(`/notes/${id}/comments`, { content: 'Bản cũ', quote: 'phần riêng số 14' })
    await api.post(`/notes/${id}/comments`, { content: 'Góp ý cả bài' })
    await page.goto(`/notes/${id}`)
    await expect(line(page, 14).locator('.note-comment-mark')).toHaveText('phần riêng số 14')
    await expect(card(page, 'Bản cũ')).toBeVisible()
    await panel(page).getByRole('button', { name: /Nhận xét chung/ }).click()
    await expect(panel(page).getByText('Góp ý cả bài')).toBeVisible()
    await panel(page).getByRole('button', { name: 'Thêm nhận xét' }).click()
    await expect(input(page)).toBeVisible()
  })
})
