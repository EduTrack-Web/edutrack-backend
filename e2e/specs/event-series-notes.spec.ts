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
const addFrom = async (page: Page, item: string, title: string) => {
  await section(page).getByRole('button', { name: 'Tạo ghi chú', exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
  const picker = page.getByRole('dialog', { name: item })
  await picker.getByRole('button', { name: title }).click()
  return picker
}
const save = async (page: Page) => {
  await page.getByRole('dialog').getByRole('button', { name: /^(Lưu|Cập nhật)$/ }).click()
}
const scopeDialog = (page: Page) => page.getByRole('dialog').filter({ hasText: 'Cập nhật sự kiện lặp lại' }).last()
const saveFor = async (page: Page, scope: string) => {
  await save(page)
  await scopeDialog(page).getByText(scope, { exact: true }).click()
  await scopeDialog(page).getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
const THIS = 'Chỉ lần này'
const FOLLOWING = 'Lần này và các lần tiếp theo'
const ALL = 'Tất cả các lần trong chuỗi'
const NOTE = 'Chọn từ ghi chú đã có'
const FOLDER = 'Chọn danh mục ghi chú'
const noteTitles = async (seeded: Seeded, eventId: string, index: number) =>
  ((await (await apiAs(seeded)).get(`/notes/events/${eventId}/linked-notes?occurrence=${week(index).toISOString()}`)).body.data.notes as { title: string }[]).map((note) => note.title)

test.describe('Ghi chú và danh mục trong sự kiện lặp lại', () => {
  test('gắn ghi chú và danh mục: bấm Cập nhật thì hỏi một lần cho cả hai, lần khác không bị gắn theo', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    await newNote(seeded, 'Đề cương')
    await newFolder(seeded, 'Đề thi', await newFolder(seeded, 'Tài liệu'))
    await openOn(page, eventId, 1)

    const notePicker = await addFrom(page, NOTE, 'Đề cương')
    await expect(notePicker.getByRole('button', { name: 'Áp dụng cho' })).toHaveCount(0)
    await notePicker.getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    const folderPicker = await addFrom(page, FOLDER, 'Đề thi')
    await expect(folderPicker.getByText('Tài liệu', { exact: true })).toHaveCount(2)
    await folderPicker.getByRole('button', { name: /^Liên kết danh mục/ }).click()
    await expect(section(page).getByText('Chờ lưu')).toHaveCount(2)
    await save(page)
    await expect(scopeDialog(page)).toBeVisible()
    expect(await findDocs('NoteEventLink', { eventId })).toEqual([])
    await scopeDialog(page).getByRole('button', { name: 'Hủy' }).click()
    await expect(section(page).getByText('Chờ lưu')).toHaveCount(2)
    await saveFor(page, FOLLOWING)
    expect(await findDocs('Event', { recurringEventId: eventId })).toEqual([])

    await openOn(page, eventId, 0)
    await expect(section(page).getByRole('button', { name: /^Ghi chú liên quan 0/ })).toBeVisible()
    await expect(section(page).getByText('Danh mục: Đề thi')).toHaveCount(0)
    await openOn(page, eventId, 2)
    await expect(section(page).getByText('Danh mục: Đề thi')).toBeVisible()
    await section(page).getByRole('button', { name: /^Ghi chú liên quan 1/ }).click()
    await expect(section(page).getByText(`Từ ngày ${dayText(1)}`)).toHaveCount(2)

    await addFrom(page, NOTE, 'Đề cương')
    await page.getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    await saveFor(page, ALL)
    await expect.poll(() => Promise.all([0, 1, 2].map((index) => noteTitles(seeded, eventId, index)))).toEqual([['Đề cương'], ['Đề cương'], ['Đề cương']])
  })

  test('gỡ liên kết hoàn tác được, chỉ hỏi phạm vi khi lưu', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    const noteId = await newNote(seeded, 'Biên bản')
    await post(seeded, `/notes/${noteId}/events`, { eventId, eventPermission: 'view' })
    await openOn(page, eventId, 1)
    await section(page).getByRole('button', { name: /^Ghi chú liên quan/ }).click()

    const remove = section(page).getByRole('button', { name: 'Gỡ liên kết: Biên bản' })
    await remove.click()
    await expect(section(page).getByText('Sẽ gỡ khi lưu')).toBeVisible()
    await section(page).getByRole('button', { name: 'Hoàn tác' }).click()
    await expect(section(page).getByText('Sẽ gỡ khi lưu')).toHaveCount(0)
    await remove.click()
    expect(await noteTitles(seeded, eventId, 1)).toEqual(['Biên bản'])
    await saveFor(page, THIS)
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

  test('mở lần lặp bằng cách bấm trên lịch: gắn ghi chú vẫn được hỏi; gỡ ghi chú chỉ của một ngày thì không', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    await newNote(seeded, 'Từ lịch')
    const openByClick = async () => {
      await page.goto('/calendar')
      await page.getByRole('button', { name: 'Ngày', exact: true }).click()
      for (let index = 0; index < 14; index += 1) await page.getByRole('button', { name: 'Sau', exact: true }).click()
      await page.getByTitle(/^Học nhóm/).first().click()
      await expect(page.getByRole('textbox', { name: 'Ngày bắt đầu' })).toHaveValue(dayText(1))
    }
    await openByClick()
    await (await addFrom(page, NOTE, 'Từ lịch')).getByRole('button', { name: /^Liên kết ghi chú/ }).click()
    await saveFor(page, THIS)
    expect(await Promise.all([0, 1, 2].map((index) => noteTitles(seeded, eventId, index)))).toEqual([[], ['Từ lịch'], []])

    await openByClick()
    await section(page).getByRole('button', { name: /^Ghi chú liên quan/ }).click()
    await section(page).getByRole('button', { name: 'Gỡ liên kết: Từ lịch' }).click()
    await save(page)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await noteTitles(seeded, eventId, 1)).toEqual([])
  })

  test('đổi tên rồi tạo ghi chú mới cho một lần: chỉ lần đó đổi tên và có ghi chú', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    await openOn(page, eventId, 1)
    await page.getByPlaceholder('Thêm tiêu đề sự kiện').fill('Buổi ôn tập')
    await section(page).getByRole('button', { name: 'Tạo ghi chú', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Tạo ghi chú mới' }).click()
    const prompt = page.getByRole('dialog', { name: 'Lưu để tạo ghi chú mới?' })
    await expect(prompt.getByRole('button', { name: 'Áp dụng cho' })).toHaveText(/Chỉ lần này/)
    await prompt.getByRole('button', { name: /tạo ghi chú/i }).click()
    await expect(page).toHaveURL(/\/notes\/[a-f\d]{24}\?returnEventId=/)
    const [series] = await findDocs<{ title: string }>('Event', { _id: eventId })
    const [single] = await findDocs<{ _id: unknown; title: string }>('Event', { recurringEventId: eventId })
    expect([series?.title, single?.title]).toEqual(['Học nhóm', 'Buổi ôn tập'])
    expect(await findDocs('NoteEventLink', { eventId })).toEqual([])
    expect(await findDocs('NoteEventLink', { eventId: String(single?._id) })).toHaveLength(1)
  })

  test('chưa tải xong liên kết thì chưa cho thêm, để không gắn nhầm cho cả chuỗi', async ({ member: { page, seeded } }) => {
    const eventId = await newSeries(seeded)
    let release = () => undefined as void
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route(/\/linked-notes\?occurrence=/, async (route) => {
      await held
      await route.continue()
    })
    await openOn(page, eventId, 1)
    const add = section(page).getByRole('button', { name: 'Tạo ghi chú', exact: true })
    await expect(add).toBeDisabled()
    release()
    await expect(add).toBeEnabled()
    await page.unrouteAll({ behavior: 'wait' })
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
