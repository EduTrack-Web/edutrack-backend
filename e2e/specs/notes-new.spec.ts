import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, type Seeded, test } from '../fixtures.js'

type StoredNote = { _id: string; title: string; plainText: string; background: string }
const notesOf = (seeded: Seeded) => findDocs<StoredNote>('Note', { ownerId: seeded.user.id })
const title = (page: Page) => page.locator('#note-title')
const editor = (page: Page) => page.locator('.ProseMirror').first()
const createButton = (page: Page) => page.getByRole('button', { name: 'Tạo ghi chú', exact: true })
const backToList = (page: Page) => page.getByRole('button', { name: 'Trở lại danh sách ghi chú' })
const savedUrl = /\/notes\/[a-f0-9]{24}$/

test('mở trình soạn rồi rời đi, chỉ đổi màu nền hoặc gõ rồi xóa hết: không có ghi chú nào được tạo', async ({ member: { page, seeded } }) => {
  await page.goto('/notes')
  await createButton(page).click()
  await expect(page).toHaveURL(/\/notes\/new$/)
  await expect(page.getByText('Ghi chú mới – chưa có nội dung')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tùy chọn ghi chú' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Xanh dương nhạt' }).or(page.getByRole('group', { name: 'Màu nền ghi chú' }).getByRole('button').nth(3)).first().click()
  await title(page).fill('   ')
  await page.waitForTimeout(1_800)
  await backToList(page).click()
  await expect(page).toHaveURL(/\/notes$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Bạn chưa có ghi chú nào').or(createButton(page)).first()).toBeVisible()
  expect(await notesOf(seeded)).toHaveLength(0)
})

test('gõ liên tục khi máy chủ trả lời chậm: chỉ một ghi chú, đủ chữ, con trỏ không nhảy', async ({ member: { page, seeded } }) => {
  let creates = 0
  await page.route(/\/api\/v1\/notes$/, async (route) => {
    if (route.request().method() === 'POST') {
      creates += 1
      await new Promise((resolve) => { setTimeout(resolve, 2_000) })
    }
    await route.continue()
  })
  await page.goto('/notes/new')
  await editor(page).click()
  const text = 'Gia tốc là đại lượng đặc trưng cho sự thay đổi của vận tốc'
  await page.keyboard.type(text, { delay: 90 })
  await expect(page).toHaveURL(savedUrl)
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type(' theo thời gian.')
  await expect(editor(page)).toHaveText(`${text} theo thời gian.`)
  await expect(page.getByRole('button', { name: 'Tùy chọn ghi chú' })).toBeVisible()
  await expect.poll(async () => (await notesOf(seeded)).map((note) => note.plainText), { timeout: 12_000 }).toEqual([`${text} theo thời gian.`])
  expect(creates).toBe(1)
  await page.reload()
  await expect(editor(page)).toHaveText(`${text} theo thời gian.`)
  await page.goBack()
  await expect(page).not.toHaveURL(/\/notes\/new/)
})

test('rời đi ngay sau khi gõ: Lưu tạo đúng một ghi chú, Ở lại thì soạn tiếp được', async ({ member: { page, seeded } }) => {
  await page.route(/\/api\/v1\/notes$/, async (route) => {
    if (route.request().method() === 'POST') await new Promise((resolve) => { setTimeout(resolve, 1_500) })
    await route.continue()
  })
  await page.goto('/notes')
  await createButton(page).click()
  await title(page).fill('Lưu nhanh')
  await backToList(page).click()
  const dialog = page.getByRole('dialog', { name: 'Nội dung chưa được lưu' })
  await dialog.getByRole('button', { name: 'Ở lại' }).click()
  await expect(page).toHaveURL(savedUrl)
  await title(page).fill('Lưu nhanh lần hai')
  await backToList(page).click()
  await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page).toHaveURL(/\/notes$/)
  await expect(page.getByRole('button', { name: 'Mở ghi chú Lưu nhanh lần hai' })).toBeVisible()

  await createButton(page).click()
  await title(page).fill('Ghi chú hai')
  await backToList(page).click()
  await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page).toHaveURL(/\/notes$/)
  await expect(page.getByRole('button', { name: 'Mở ghi chú Ghi chú hai' })).toBeVisible()
  expect((await notesOf(seeded)).map((note) => note.title).sort()).toEqual(['Ghi chú hai', 'Lưu nhanh lần hai'])
})

test('mất mạng khi đang soạn ghi chú mới: giữ bản nháp, lần tạo sau khôi phục và chỉ lưu một lần', async ({ member: { page, seeded } }) => {
  await page.goto('/notes')
  await createButton(page).click()
  await expect(title(page)).toBeVisible()
  await page.context().setOffline(true)
  await title(page).fill('Viết khi mất mạng')
  await expect(page.getByText('Chưa đồng bộ')).toBeVisible()
  await backToList(page).click()
  const dialog = page.getByRole('dialog', { name: 'Nội dung chưa được lưu' })
  await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(dialog.getByText(/khi bạn bấm Tạo ghi chú lần sau/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Rời khỏi' }).click()
  await page.context().setOffline(false)
  expect(await notesOf(seeded)).toHaveLength(0)

  await page.goto('/notes')
  await createButton(page).click()
  await expect(title(page)).toHaveValue('Viết khi mất mạng')
  await expect(page).toHaveURL(savedUrl)
  await expect.poll(async () => (await notesOf(seeded)).map((note) => note.title)).toEqual(['Viết khi mất mạng'])
  await page.goto('/notes/new')
  await expect(page.getByText('Ghi chú mới – chưa có nội dung')).toBeVisible()
  await expect(title(page)).toHaveValue('')
})

test('tạo từ sự kiện: bỏ trống thì không có ghi chú, có nội dung thì liên kết đúng mức quyền', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const start = new Date(Date.now() + 86_400_000)
  const created = await api.post('/calendar/events', {
    title: 'Buổi họp', entryType: 'event', startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString(),
  })
  const eventId = created.body.data.event.id as string
  await page.goto(`/notes/new?returnEventId=${eventId}&permission=comment`)
  await expect(page.getByRole('button', { name: 'Lưu và về sự kiện' })).toBeDisabled()
  await page.getByRole('button', { name: 'Về sự kiện', exact: true }).click()
  await expect(page).toHaveURL(/\/calendar/)
  expect(await notesOf(seeded)).toHaveLength(0)

  await page.goto(`/notes/new?returnEventId=${eventId}&permission=comment`)
  await title(page).fill('Biên bản')
  await page.getByRole('button', { name: 'Lưu và về sự kiện' }).click()
  await expect(page).toHaveURL(/\/calendar/)
  await page.getByRole('button', { name: 'Ghi chú liên quan 1' }).click()
  await expect(page.getByRole('region', { name: 'Ghi chú liên quan' }).getByText('Biên bản')).toBeVisible()
  const [note] = await notesOf(seeded)
  const links = await findDocs<{ eventId: string; eventPermission: string }>('NoteEventLink', { noteId: String(note?._id) })
  expect(links.map((link) => [link.eventId, link.eventPermission])).toEqual([[eventId, 'comment']])

  await api.delete(`/calendar/events/${eventId}`)
  await page.goto(`/notes/new?returnEventId=${eventId}`)
  await title(page).fill('Sự kiện đã mất')
  await expect(page.getByText('Không liên kết được với sự kiện. Ghi chú vẫn được lưu trong danh sách.')).toBeVisible()
  await expect(page).toHaveURL(savedUrl)
  expect(await notesOf(seeded)).toHaveLength(2)
})
