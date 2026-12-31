import type { Page, Route } from '@playwright/test'

import { apiAs, expect, findDocs, type Seeded, test } from '../fixtures.js'

const notesOf = (seeded: Seeded) => findDocs<{ _id: string; title: string }>('Note', { ownerId: seeded.user.id })
const createButton = (page: Page) => page.getByRole('button', { name: 'Tạo ghi chú', exact: true })
const warning = (page: Page) => page.getByRole('alertdialog', { name: /^Bạn đang có \d+ ghi chú trống$/ })
const noteUrl = /\/notes\/[a-f0-9]{24}/
const noteIdOf = (page: Page) => page.url().match(/notes\/([a-f0-9]{24})/)?.[1] as string

test('[US-35.AC1] tạo ngay ghi chú trống; lần sau được cảnh báo và chọn dùng lại, tạo mới hoặc hủy', async ({ member: { page, seeded } }) => {
  await page.goto('/notes')
  await createButton(page).click()
  await expect(page).toHaveURL(noteUrl)
  await expect(warning(page)).toHaveCount(0)
  const first = noteIdOf(page)
  expect((await notesOf(seeded)).map((note) => note.title)).toEqual(['Ghi chú không tiêu đề'])

  await page.goto('/notes')
  await createButton(page).click()
  await expect(warning(page)).toContainText('Bạn đang có 1 ghi chú trống')
  await page.keyboard.press('Escape')
  await expect(warning(page)).toHaveCount(0)
  await createButton(page).click()
  await warning(page).getByRole('button', { name: 'Dùng ghi chú trống' }).click()
  await expect(page).toHaveURL(new RegExp(`/notes/${first}$`))
  expect(await notesOf(seeded)).toHaveLength(1)

  await page.goto('/notes')
  await createButton(page).click()
  await warning(page).getByRole('button', { name: 'Vẫn tạo mới' }).click()
  await expect(page).toHaveURL(noteUrl)
  expect(noteIdOf(page)).not.toBe(first)
  expect(await notesOf(seeded)).toHaveLength(2)

  const api = await apiAs(seeded)
  for (const note of await notesOf(seeded)) {
    await api.patch(`/notes/${note._id}`, { title: 'Đã có tên', content: { type: 'doc', content: [{ type: 'paragraph' }] } })
  }
  await page.goto('/notes')
  await createButton(page).click()
  await expect(page).toHaveURL(noteUrl)
  await expect(warning(page)).toHaveCount(0)
})

test('dùng lại ghi chú trống khi đang ở trong danh mục thì ghi chú nằm trong danh mục đó', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const noteId = (await api.post('/notes', {})).body.data.note.id as string
  const folderId = (await api.post('/note-folders', { name: 'Toán', parentId: null })).body.data.folder.id as string
  await page.goto(`/notes?view=folders&folder=${folderId}`)
  await createButton(page).click()
  await warning(page).getByRole('button', { name: 'Dùng ghi chú trống' }).click()
  await expect(page).toHaveURL(new RegExp(`/notes/${noteId}`))
  const [placement] = await findDocs<{ folderId: string }>('NotePlacement', { noteId })
  expect(String(placement?.folderId)).toBe(folderId)
})

test('[US-39.AC1] tạo từ sự kiện khi đã có ghi chú trống: dùng lại thì liên kết đúng ghi chú đó', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const blankId = (await api.post('/notes', {})).body.data.note.id as string
  const start = new Date(Date.now() + 86_400_000)
  const created = await api.post('/calendar/events', {
    title: 'Buổi họp', entryType: 'event', startDate: start.toISOString(), endDate: new Date(start.getTime() + 3_600_000).toISOString(),
  })
  const eventId = created.body.data.event.id as string
  await page.goto(`/calendar?linkedEventId=${eventId}`)
  const createFromEvent = async () => {
    await page.getByRole('dialog').first().getByRole('button', { name: /Tạo ghi chú/ }).first().click()
    await page.getByRole('menuitem', { name: 'Tạo ghi chú mới' }).click()
  }
  await createFromEvent()
  await expect(warning(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(warning(page)).toHaveCount(0)
  await expect(page.getByRole('dialog').first()).toBeVisible()
  await createFromEvent()
  await warning(page).getByRole('button', { name: 'Dùng ghi chú trống' }).click()
  await expect(page).toHaveURL(new RegExp(`/notes/${blankId}\\?returnEventId=${eventId}`))
  await expect(page.getByRole('button', { name: 'Lưu và về sự kiện' })).toBeVisible()
  expect(await notesOf(seeded)).toHaveLength(1)
  expect(await findDocs('NoteEventLink', { noteId: blankId, eventId })).toHaveLength(1)
})

test('[US-36.AC1] lưu thủ công khi rời ghi chú, trình soạn không có nút Lưu thừa', async ({ member: { page, seeded } }) => {
  await page.goto('/notes')
  await createButton(page).click()
  await page.locator('#note-title').fill('Lưu tay')
  await expect(page.getByRole('button', { name: 'Lưu', exact: true })).toHaveCount(0)
  await page.goBack()
  await page.getByRole('dialog', { name: 'Nội dung chưa được lưu' }).getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page).toHaveURL(/\/notes$/)
  expect((await notesOf(seeded))[0]?.title).toBe('Lưu tay')
})

test('lưu lỗi: có nút Thử lại; từ sự kiện chỉ có một nút, lưu lỗi thì hỏi trước khi rời', async ({ member: { page, seeded } }) => {
  const api = await apiAs(seeded)
  const noteId = (await api.post('/notes', {})).body.data.note.id as string
  const start = Date.now() + 86_400_000
  const eventId = (await api.post('/calendar/events', {
    title: 'Buổi họp', entryType: 'event', startDate: new Date(start).toISOString(), endDate: new Date(start + 3_600_000).toISOString(),
  })).body.data.event.id as string
  expect((await api.post(`/notes/${noteId}/events`, { eventId })).status).toBe(201)
  await page.goto(`/notes/${noteId}`)
  const blockSave = async (route: Route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: {} }) : route.fallback())
  await page.route(/\/api\/v1\/notes\/[a-f0-9]{24}$/, blockSave)
  await page.locator('#note-title').fill('Bị lỗi')
  const retry = page.getByRole('button', { name: 'Thử lại', exact: true })
  await expect(retry).toBeVisible({ timeout: 15_000 })
  await page.unroute(/\/api\/v1\/notes\/[a-f0-9]{24}$/, blockSave)
  await retry.click()
  await expect(retry).toHaveCount(0)
  await expect.poll(async () => (await notesOf(seeded))[0]?.title).toBe('Bị lỗi')

  await page.goto(`/notes/${noteId}?returnEventId=${eventId}`)
  const back = page.getByRole('button', { name: 'Lưu và về sự kiện', exact: true })
  await expect(back).toHaveCount(1)
  await page.route(/\/api\/v1\/notes\/[a-f0-9]{24}$/, blockSave)
  await page.locator('#note-title').fill('Chưa lưu được')
  await back.click()
  await expect(page.getByRole('dialog', { name: 'Nội dung chưa được lưu' })).toBeVisible()
  await expect(page).toHaveURL(/\/notes\//)
})
