import type { Page } from '@playwright/test'

import { apiAs, expect, findDocs, test, type Seeded } from '../fixtures.js'

const base = (() => {
  const day = new Date()
  day.setDate(day.getDate() + 7)
  day.setHours(9, 0, 0, 0)
  return day
})()
const week = (index: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + index * 7, 9)
const dayText = (index: number) => week(index).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

const post = async (seeded: Seeded, path: string, body: unknown) => {
  const response = await (await apiAs(seeded)).post(path, body)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body.data
}
const newSeries = async (seeded: Seeded) => (await post(seeded, '/calendar/events', {
  title: 'Học nhóm', startDate: week(0).toISOString(), endDate: new Date(week(0).getTime() + 3_600_000).toISOString(),
  recurrence: { frequency: 'weekly', interval: 1 },
})).event.id as string
const newNote = async (seeded: Seeded, title: string) => (await post(seeded, '/notes', { title })).note.id as string
const newFolder = async (seeded: Seeded, name: string, parentId: string | null = null) =>
  (await post(seeded, '/note-folders', { name, parentId })).folder.id as string
const openOn = async (page: Page, eventId: string, index: number) => {
  await page.goto(`/calendar?linkedEventId=${eventId}&occurrence=${encodeURIComponent(week(index).toISOString())}`)
  await expect(page.getByRole('textbox', { name: 'Ngày bắt đầu' })).toHaveValue(dayText(index))
  await expect(page).toHaveURL(/\/calendar\/\w+$/)
}
const section = (page: Page) => page.getByRole('region', { name: 'Ghi chú liên quan' })
const addFrom = async (page: Page, item: string, title: string, scope?: string) => {
  await section(page).getByRole('button', { name: 'Tạo ghi chú', exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
  const picker = page.getByRole('dialog', { name: item })
  await picker.getByRole('button', { name: title }).click()
  if (scope) {
    await picker.getByRole('button', { name: 'Áp dụng cho' }).click()
    await page.getByRole('option', { name: scope }).click()
  }
  return picker
}
const save = async (page: Page) => {
  await page.getByRole('dialog').getByRole('button', { name: /^(Lưu|Cập nhật)$/ }).click()
}
const NOTE = 'Chọn từ ghi chú đã có'
const FOLDER = 'Chọn danh mục ghi chú'
const noteTitles = async (seeded: Seeded, eventId: string, index: number) =>
  ((await (await apiAs(seeded)).get(`/notes/events/${eventId}/linked-notes?occurrence=${week(index).toISOString()}`)).body.data.notes as { title: string }[]).map((note) => note.title)

test.describe('Ghi chú và danh mục trong sự kiện lặp lại', () => {
  test('gắn ghi chú cho một lần, danh mục từ lần này trở đi; lần khác không bị gắn theo', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    await newNote(seeded, 'Đề cương')
    await newFolder(seeded, 'Đề thi', await newFolder(seeded, 'Tài liệu'))
    await openOn(page, eventId, 1)

    const notePicker = await addFrom(page, NOTE, 'Đề cương')
    await expect(notePicker.getByRole('button', { name: 'Áp dụng cho' })).toHaveText(/Chỉ lần này/)
    await notePicker.getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    const folderPicker = await addFrom(page, FOLDER, 'Đề thi', 'Lần này và các lần tiếp theo')
    await expect(folderPicker.getByText('Tài liệu', { exact: true })).toHaveCount(2)
    await folderPicker.getByRole('button', { name: /^Liên kết danh mục/ }).click()
    await expect(section(page).getByText('Chờ lưu')).toHaveCount(2)
    await expect(section(page).getByText(`Chỉ ngày ${dayText(1)}`)).toBeVisible()
    await expect(section(page).getByText(`Từ ngày ${dayText(1)}`)).toBeVisible()
    expect(await findDocs('NoteEventLink', { eventId })).toEqual([])
    await save(page)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await openOn(page, eventId, 0)
    await expect(section(page).getByRole('button', { name: /^Ghi chú liên quan 0/ })).toBeVisible()
    await expect(section(page).getByText('Danh mục: Đề thi')).toHaveCount(0)
    await openOn(page, eventId, 2)
    await expect(section(page).getByText('Danh mục: Đề thi')).toBeVisible()
    await expect(section(page).getByRole('button', { name: 'Mở ghi chú: Đề cương' })).toHaveCount(0)

    await addFrom(page, NOTE, 'Đề cương', 'Tất cả các lần trong chuỗi')
    await page.getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    await save(page)
    await expect.poll(() => Promise.all([0, 1, 2].map((index) => noteTitles(seeded, eventId, index)))).toEqual([['Đề cương'], ['Đề cương'], ['Đề cương']])
  })

  test('gỡ liên kết hỏi phạm vi, hoàn tác được, chỉ có hiệu lực khi lưu', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    const noteId = await newNote(seeded, 'Biên bản')
    await post(seeded, `/notes/${noteId}/events`, { eventId, eventPermission: 'view' })
    await openOn(page, eventId, 1)
    await section(page).getByRole('button', { name: /^Ghi chú liên quan/ }).click()
    await expect(section(page).getByText('Tất cả các lần')).toBeVisible()

    const remove = section(page).getByRole('button', { name: 'Gỡ liên kết: Biên bản' })
    const question = page.getByRole('dialog').filter({ hasText: 'Gỡ liên kết khỏi sự kiện lặp lại' }).last()
    await remove.click()
    await expect(question.getByText('“Biên bản” đang gắn với một chuỗi lặp lại.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(section(page).getByText('Sẽ gỡ khi lưu')).toHaveCount(0)
    await remove.click()
    await question.getByRole('button', { name: 'Gỡ liên kết', exact: true }).click()
    await expect(section(page).getByText('Sẽ gỡ khi lưu')).toBeVisible()
    await section(page).getByRole('button', { name: 'Hoàn tác' }).click()
    await expect(section(page).getByText('Sẽ gỡ khi lưu')).toHaveCount(0)
    await remove.click()
    await question.getByRole('button', { name: 'Gỡ liên kết', exact: true }).click()
    expect(await noteTitles(seeded, eventId, 1)).toEqual(['Biên bản'])
    await save(page)
    await expect.poll(() => Promise.all([0, 1, 2].map((index) => noteTitles(seeded, eventId, index)))).toEqual([['Biên bản'], [], ['Biên bản']])
  })

  test('vừa đổi tên một lần vừa gắn ghi chú: lần đó tách ra vẫn có ghi chú, chuỗi còn lại thì không', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    const noteId = await newNote(seeded, 'Riêng tuần này')
    await openOn(page, eventId, 1)
    await page.getByPlaceholder('Thêm tiêu đề sự kiện').fill('Học nhóm tuần 2')
    await (await addFrom(page, NOTE, 'Riêng tuần này')).getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    await save(page)
    const scope = page.getByRole('dialog').filter({ hasText: 'Cập nhật sự kiện lặp lại' }).last()
    await scope.getByRole('button', { name: 'Lưu thay đổi' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const [single] = await findDocs<{ _id: unknown }>('Event', { recurringEventId: eventId })
    expect(await noteTitles(seeded, String(single?._id), 1)).toEqual(['Riêng tuần này'])
    expect(await findDocs('NoteEventLink', { noteId })).toHaveLength(1)
  })

  test('sự kiện mới: gắn ghi chú và danh mục trước khi lưu, áp dụng cho mọi lần', async ({ member: { page, seeded } }) => {
    const noteId = await newNote(seeded, 'Mục lục')
    const folderId = await newFolder(seeded, 'Bài giảng')
    await page.goto('/calendar?create=1')
    await page.getByPlaceholder('Thêm tiêu đề sự kiện').fill('Chuỗi mới')
    const notePicker = await addFrom(page, NOTE, 'Mục lục')
    await expect(notePicker.getByRole('button', { name: 'Áp dụng cho' })).toHaveCount(0)
    await notePicker.getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    await (await addFrom(page, FOLDER, 'Bài giảng')).getByRole('button', { name: /^Liên kết danh mục/ }).click()
    await expect(section(page).getByText('Chờ lưu')).toHaveCount(2)
    await save(page)
    await expect.poll(async () => (await findDocs('NoteFolderEventLink', { folderId })).length).toBe(1)
    const links = await findDocs<{ occurrences: unknown[] }>('NoteEventLink', { noteId })
    expect(links.map((link) => link.occurrences)).toEqual([[]])
  })

  test('tạo ghi chú mới từ một lần rồi quay về đúng lần đó', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    await openOn(page, eventId, 2)
    await section(page).getByRole('button', { name: 'Tạo ghi chú', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Tạo ghi chú mới' }).click()
    const prompt = page.getByRole('dialog', { name: 'Tạo ghi chú mới' })
    await expect(prompt.getByRole('button', { name: 'Áp dụng cho' })).toHaveText(/Chỉ lần này/)
    await prompt.getByRole('button', { name: 'Tạo ghi chú mới' }).click()
    await expect(page).toHaveURL(/\/notes\/[a-f\d]{24}\?returnEventId=/)
    await expect(page.getByText(`Áp dụng cho: Chỉ ngày ${dayText(2)}`).first()).toBeAttached()
    await page.getByRole('button', { name: 'Lưu và về sự kiện' }).click()
    await expect(page.getByRole('textbox', { name: 'Ngày bắt đầu' })).toHaveValue(dayText(2))
  })

  test('máy chủ bản cũ: không hiện lựa chọn phạm vi, liên kết vẫn chạy như trước', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    await newNote(seeded, 'Bản cũ')
    await page.route(/\/events\/[a-f\d]{24}(\/linked-notes)?\?occurrence=/, async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      delete body.data.canScope
      await route.fulfill({ response, json: body })
    })
    await openOn(page, eventId, 1)
    const picker = await addFrom(page, NOTE, 'Bản cũ')
    await expect(picker.getByRole('button', { name: 'Áp dụng cho' })).toHaveCount(0)
    await picker.getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    await save(page)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(() => noteTitles(seeded, eventId, 0)).toEqual(['Bản cũ'])
    await page.unrouteAll({ behavior: 'wait' })
  })
})
