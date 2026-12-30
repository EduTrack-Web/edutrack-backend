import type { Browser, Page } from '@playwright/test'

import { apiAs, expect, findDocs, findOne, type Seeded, seedUser, signIn, test } from '../fixtures.js'

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const newFolder = async (seeded: Seeded, name: string, parentId: string | null = null) =>
  (await (await apiAs(seeded)).post('/note-folders', { name, parentId })).body.data.folder.id as string
const newNote = async (seeded: Seeded, title: string, folderId: string | null = null) => {
  const api = await apiAs(seeded)
  const id = (await api.post('/notes', { title, folderId })).body.data.note.id as string
  await api.patch(`/notes/${id}`, { title, content: doc(`Nội dung ${title}`) })
  return id
}
const shareFolder = async (owner: Seeded, folderId: string, target: Seeded, permission: string) => {
  const shared = await (await apiAs(owner)).put(`/note-folders/${folderId}/collaborators`, { userId: target.user.id, permission })
  expect(shared.status, JSON.stringify(shared.body)).toBe(200)
}
const openAs = async (browser: Browser, seeded: Seeded, path: string): Promise<Page> => {
  const context = await browser.newContext()
  await signIn(context, seeded)
  const page = await context.newPage()
  await page.goto(path)
  return page
}
const folder = (page: Page, name: string) => page.getByRole('button', { name: `Mở danh mục ${name}`, exact: true })
const card = (page: Page, title: string) => page.getByRole('button', { name: `Mở ghi chú ${title}`, exact: true })
const createButton = (page: Page) => page.getByRole('button', { name: 'Tạo ghi chú', exact: true })
const openShareDialog = async (page: Page, name: string) => {
  await page.getByRole('button', { name: `Tùy chọn danh mục ${name}`, exact: true }).click()
  await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click()
  return page.getByRole('dialog', { name: `Chia sẻ danh mục “${name}”` })
}
const choose = async (page: Page, scope: ReturnType<Page['getByRole']>, label: string, option: string) => {
  await scope.getByRole('button', { name: label }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test('chủ danh mục chia sẻ: người nhận thấy danh mục, chỉ xem thì không thêm hay sửa được', async ({ browser, member: { page, seeded } }) => {
  const guest = await seedUser()
  const root = await newFolder(seeded, 'Nhóm học')
  await newFolder(seeded, 'Chương một', root)
  await newNote(seeded, 'Đề cương', root)
  await page.goto('/notes?view=folders')
  const dialog = await openShareDialog(page, 'Nhóm học')
  await dialog.getByRole('textbox').first().fill(guest.user.username)
  await dialog.getByRole('button', { name: 'Thêm', exact: true }).click()
  await expect(page.getByText(`${guest.user.fullName} sẽ truy cập được mọi ghi chú`)).toBeVisible()
  expect(await findDocs('NoteFolderShare', { folderId: root })).toHaveLength(0)
  await page.getByRole('dialog').last().getByRole('button', { name: 'Xác nhận chia sẻ', exact: true }).click()
  await expect(dialog.getByRole('list', { name: 'Người có quyền truy cập' }).getByText(guest.user.fullName)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Đang chia sẻ')).toBeVisible()

  const other = await openAs(browser, guest, '/notes?view=folders')
  const shared = other.getByRole('region', { name: 'Được chia sẻ với tôi' })
  await expect(shared.getByText(`${seeded.user.fullName} · Chỉ xem`)).toBeVisible()
  await expect(shared.getByRole('button', { name: /^Tùy chọn danh mục/ })).toHaveCount(0)
  await folder(other, 'Nhóm học').click()
  await expect(folder(other, 'Chương một')).toBeVisible()
  await expect(card(other, 'Đề cương')).toBeVisible()
  await expect(createButton(other).first()).toBeDisabled()
  await expect(other.getByRole('button', { name: 'Tạo danh mục', exact: true })).toBeDisabled()
  await card(other, 'Đề cương').getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
  await expect(other.getByRole('menuitem', { name: /thùng rác/i })).toHaveCount(0)
  await other.context().close()
})

test('người có quyền sửa: thêm ghi chú của mình, xóa và khôi phục ghi chú của chủ', async ({ browser, member: { page, seeded } }) => {
  const editor = await seedUser()
  const root = await newFolder(seeded, 'Đồ án')
  const ownerNote = await newNote(seeded, 'Kế hoạch', root)
  const mine = await newNote(editor, 'Phần của tôi')
  await shareFolder(seeded, root, editor, 'edit')

  const other = await openAs(browser, editor, '/notes')
  await card(other, 'Phần của tôi').getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
  await other.getByRole('menuitem', { name: 'Chuyển vào danh mục', exact: true }).click()
  const picker = other.getByRole('dialog')
  await picker.getByText('Đồ án', { exact: true }).click()
  await expect(picker.getByRole('status')).toContainText('đang được chia sẻ')
  await picker.getByRole('button', { name: 'Chuyển', exact: true }).click()
  await expect(picker).toHaveCount(0)
  expect((await findOne<{ folderId: string }>('NotePlacement', { noteId: mine })).folderId).toBe(root)

  await other.goto(`/notes?view=folders&folder=${root}`)
  await expect(createButton(other).first()).toBeEnabled()
  await card(other, 'Kế hoạch').getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
  await page.goto(`/notes/${ownerNote}`)
  await expect(page.getByText('Nội dung Kế hoạch')).toBeVisible()
  await other.getByRole('menuitem', { name: /thùng rác/i }).click()
  const confirm = other.getByRole('dialog')
  await expect(confirm).toContainText(seeded.user.fullName)
  await confirm.getByRole('button', { name: 'Chuyển vào thùng rác', exact: true }).click()
  await expect(card(other, 'Kế hoạch')).toHaveCount(0)
  await expect(card(other, 'Phần của tôi')).toBeVisible()
  await expect(page.getByText('Nội dung Kế hoạch')).toHaveCount(0)

  await page.goto('/notes/trash')
  await expect(page.getByText(`Người xóa: ${editor.user.fullName}`)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Xóa vĩnh viễn Kế hoạch' })).toBeVisible()
  await other.goto('/notes/trash')
  await expect(other.getByText(`Chủ sở hữu: ${seeded.user.fullName}`)).toBeVisible()
  await expect(other.getByRole('button', { name: /^Xóa vĩnh viễn/ })).toHaveCount(0)
  await other.getByRole('button', { name: 'Khôi phục', exact: true }).click()
  await expect(other.getByText('Thùng rác đang trống')).toBeVisible()
  await other.goto(`/notes?view=folders&folder=${root}`)
  await expect(card(other, 'Kế hoạch')).toBeVisible()

  await other.goto(`/notes/${ownerNote}`)
  await other.getByRole('button', { name: 'Tùy chọn ghi chú' }).click()
  await expect(other.getByRole('menuitem', { name: /thùng rác/i })).toHaveCount(0)
  await other.context().close()
})

test('thu hồi quyền khi đang mở ghi chú: người kia bị đưa ra ngay', async ({ browser, member: { page, seeded } }) => {
  const editor = await seedUser()
  const root = await newFolder(seeded, 'Tạm thời')
  const note = await newNote(seeded, 'Bản nháp chung', root)
  await shareFolder(seeded, root, editor, 'edit')
  const other = await openAs(browser, editor, `/notes/${note}`)
  await expect(other.getByText('Nội dung Bản nháp chung')).toBeVisible()
  await page.goto(`/notes/${note}`)
  await expect(page.getByText('Nội dung Bản nháp chung')).toBeVisible()

  const manager = await openAs(browser, seeded, '/notes?view=folders')
  const dialog = await openShareDialog(manager, 'Tạm thời')
  await dialog.getByRole('button', { name: `Thu hồi quyền của ${editor.user.fullName}` }).click()
  await manager.getByRole('dialog').last().getByRole('button', { name: 'Thu hồi quyền', exact: true }).click()
  await expect(dialog.getByText('Chưa chia sẻ với ai.')).toBeVisible()
  await expect(other.getByText('Nội dung Bản nháp chung')).toHaveCount(0)
  await expect(other.getByText('Bạn chưa có quyền truy cập ghi chú này')).toBeVisible()
  await expect(page.getByText('Nội dung Bản nháp chung')).toBeVisible()
  await manager.context().close()
  await other.context().close()
})

test('liên kết sự kiện: ghi chú thêm sau tự chia sẻ cho người đã nhận lời, gỡ liên kết thì mất quyền', async ({ browser, member: { page, seeded } }) => {
  const [joined, invited] = [await seedUser(), await seedUser()]
  const start = Date.now() + 3 * 3_600_000
  const eventId = (await (await apiAs(seeded)).post('/calendar/events', {
    title: 'Họp nhóm', entryType: 'event', startDate: new Date(start).toISOString(), endDate: new Date(start + 3_600_000).toISOString(),
    guests: [{ email: joined.user.email }, { email: invited.user.email }],
  })).body.data.event.id as string
  expect((await (await apiAs(joined)).patch(`/calendar/events/${eventId}/invitations/me`, { status: 'accepted' })).status).toBe(200)
  const root = await newFolder(seeded, 'Tài liệu họp')

  await page.goto('/notes?view=folders')
  const dialog = await openShareDialog(page, 'Tài liệu họp')
  await expect(dialog.getByText('Ghi chú thêm vào danh mục sau này cũng tự chia sẻ cho họ.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Liên kết sự kiện', exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Tìm sự kiện theo tên' }).fill('Họp')
  await dialog.getByRole('button', { name: 'Liên kết', exact: true }).click()
  await expect(dialog.getByRole('list', { name: 'Sự kiện liên kết' }).getByText('Họp nhóm')).toBeVisible()
  await choose(page, dialog, 'Quyền của người tham gia Họp nhóm', 'Nhận xét')
  await expect.poll(async () => (await findOne<{ eventPermission: string }>('NoteFolderEventLink', { folderId: root })).eventPermission).toBe('comment')

  const later = await newNote(seeded, 'Biên bản', root)
  expect((await (await apiAs(joined)).get(`/notes/${later}`)).body.data.note.access.role).toBe('comment')
  expect((await (await apiAs(invited)).get(`/notes/${later}`)).status).toBe(403)

  const guestPage = await openAs(browser, joined, `/calendar?linkedEventId=${eventId}`)
  await expect(guestPage.getByRole('list', { name: 'Danh mục đã liên kết' })).toBeVisible()
  await expect(guestPage.getByRole('button', { name: /^Gỡ liên kết danh mục/ })).toHaveCount(0)
  await folder(guestPage, 'Tài liệu họp').click()
  await expect(card(guestPage, 'Biên bản')).toBeVisible()
  await guestPage.context().close()

  await page.goto(`/calendar?linkedEventId=${eventId}`)
  await page.getByRole('button', { name: 'Gỡ liên kết danh mục Tài liệu họp' }).click()
  await expect(page.getByText('Sẽ gỡ khi lưu')).toBeVisible()
  expect((await (await apiAs(joined)).get(`/notes/${later}`)).status).toBe(200)
  await page.getByRole('dialog').getByRole('button', { name: 'Cập nhật', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await (await apiAs(joined)).get(`/notes/${later}`)).status).toBe(403)
})

test('máy chủ bản cũ chưa hỗ trợ: ẩn nút chia sẻ danh mục, danh mục vẫn dùng được', async ({ member: { page, seeded } }) => {
  await newFolder(seeded, 'Bản cũ')
  await page.route(/\/api\/v1\/notes(\?.*)?$/, async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    delete body.data.sharedFolders
    await route.fulfill({ response, json: body })
  })
  await page.goto('/notes?view=folders')
  await page.getByRole('button', { name: 'Tùy chọn danh mục Bản cũ' }).click()
  await expect(page.getByRole('button', { name: 'Đổi tên' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Chia sẻ', exact: true })).toHaveCount(0)
})
