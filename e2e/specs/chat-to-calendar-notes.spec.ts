import { randomUUID } from 'node:crypto'

import type { Locator, Page } from '@playwright/test'

import { apiAs, befriend, expect, findDocs, findOne, seedUser, signIn, test, type Seeded } from '../fixtures.js'

const AI_EVENT = '**/api/v1/calendar/events/parse-natural-language'
const AI_NOTE = '**/api/v1/notes/ai-suggestions'
const draft = (extra: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    draft: {
      entryType: 'event', title: 'Họp nhóm đồ án', description: '', startDate: '2031-03-02T02:00:00.000Z', endDate: '2031-03-02T03:00:00.000Z', deadline: null,
      isAllDay: false, location: 'Phòng A101', onlineMeetingUrl: '', priority: 'medium', recurrence: { frequency: 'none' }, reminders: [], checklist: [], ...extra,
    },
  },
})
const pair = async () => {
  const [me, friend] = [await seedUser({ fullName: 'Minh Anh' }), await seedUser({ fullName: 'Bạn Học' })]
  const { id } = await befriend(me.user, friend.user)
  const api = await apiAs(friend)
  const send = async (content: string) => {
    const sent = await api.post(`/chat/direct-conversations/${id}/messages`, { clientMessageId: randomUUID(), content })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    return sent.body.data.message.id as string
  }
  return { me, friend, send, path: `/chat/conversations/${id}` }
}
const open = async (page: Page, seeded: Seeded, path: string) => {
  await signIn(page.context(), seeded)
  await page.goto(path)
  await page.getByRole('button', { name: 'Đã hiểu' }).click({ timeout: 2_000 }).catch(() => undefined)
}
const pick = async (page: Page, id: string, item: string) => {
  const bubble = page.locator(`#chat-message-${id}`)
  await bubble.hover()
  await bubble.getByRole('button', { name: 'Tùy chọn tin nhắn' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}
const TO_EVENT = 'Tạo sự kiện'
const TO_NOTE = 'Lưu vào Ghi chú'
const titleOf = (dialog: Locator) => dialog.getByPlaceholder('Thêm tiêu đề sự kiện')
const promptOf = (dialog: Locator) => dialog.getByRole('textbox', { name: 'Mô tả lịch trình bằng ngôn ngữ tự nhiên' })

test.describe('Từ tin nhắn sang Lịch', () => {
  test('lịch tải chậm: báo đang mở, hủy hoặc rời trang thì biểu mẫu không tự bật lên', async ({ page }) => {
    const { me, send, path } = await pair()
    const id = await send('Họp nhóm đồ án')
    await page.route(AI_EVENT, (route) => route.fulfill({ json: draft() }))
    let release = () => {}
    let waiting = new Promise<void>((resolve) => { release = resolve })
    await page.route('**/calendar/events', async (route) => { await waiting; await route.fallback() })
    const opening = page.getByText('Đang mở trang tạo sự kiện…')
    const form = page.getByRole('dialog')

    await open(page, me, path)
    await pick(page, id, TO_EVENT)
    await expect(opening).toBeVisible()
    await page.getByRole('button', { name: 'Hủy', exact: true }).click()
    await expect(opening).toHaveCount(0)
    release()
    await expect(page.getByText('Đang tải dữ liệu lịch...')).toHaveCount(0)
    await page.waitForTimeout(300)
    await expect(form).toHaveCount(0)

    waiting = new Promise<void>((resolve) => { release = resolve })
    await page.goto(path)
    await pick(page, id, TO_EVENT)
    await expect(opening).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    release()
    await page.waitForTimeout(300)
    await expect(opening).toHaveCount(0)
    await expect(form).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`${path}$`))

    await pick(page, id, TO_EVENT)
    await expect(titleOf(form)).toHaveValue('Họp nhóm đồ án')
    await expect(opening).toHaveCount(0)
  })

  test('mở sự kiện liên kết đang tải mà rời trang thì không bị kéo về Lịch', async ({ page }) => {
    const { me } = await pair()
    const created = await (await apiAs(me)).post('/calendar/events', { title: 'Ôn thi', startDate: '2031-03-03T02:00:00.000Z', endDate: '2031-03-03T03:00:00.000Z' })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const eventId = created.body.data.event.id as string
    let release = () => {}
    const waiting = new Promise<void>((resolve) => { release = resolve })
    await page.route(`**/calendar/events/${eventId}`, async (route) => { await waiting; await route.fallback() })
    await open(page, me, '/notes?view=shared')
    await page.evaluate((id) => { window.history.pushState({}, '', `/calendar?linkedEventId=${id}`); window.dispatchEvent(new PopStateEvent('popstate')) }, eventId)
    await expect(page.getByText('Đang mở sự kiện…')).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/\/notes\?view=shared$/)
    release()
    await page.waitForTimeout(400)
    await expect(page).toHaveURL(/\/notes\?view=shared$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('mở biểu mẫu của Lịch, AI tự đọc và điền, chỉ lưu khi người dùng bấm Lưu; quay lại đúng cuộc trò chuyện', async ({ page }) => {
    const { me, send, path } = await pair()
    const id = await send('Họp nhóm đồ án 9h ngày 2/3 ở A101')
    const asked: string[] = []
    await page.route(AI_EVENT, (route) => {
      asked.push((route.request().postDataJSON() as { text: string }).text)
      return route.fulfill({ json: draft() })
    })
    await open(page, me, path)
    await pick(page, id, TO_EVENT)
    const dialog = page.getByRole('dialog')
    await expect(page).toHaveURL(/\/calendar\/\w+$/)
    await expect(promptOf(dialog)).toHaveValue('Họp nhóm đồ án 9h ngày 2/3 ở A101')
    await expect(titleOf(dialog)).toHaveValue('Họp nhóm đồ án')
    await expect(dialog.getByText('AI đã điền từ tin nhắn. Hãy kiểm tra lại trước khi lưu.')).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Ngày bắt đầu' })).toHaveValue('02/03/2031')
    await expect(dialog.getByRole('textbox', { name: 'Giờ bắt đầu' })).toHaveValue('09:00')
    await expect(dialog.locator('input[value="Phòng A101"]')).toHaveCount(1)
    expect(asked).toEqual(['Họp nhóm đồ án 9h ngày 2/3 ở A101'])
    expect(await findDocs('Event', { userId: me.user.id })).toHaveLength(0)

    await titleOf(dialog).fill('Họp nhóm tôi sửa')
    await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect.poll(async () => (await findDocs<{ title: string }>('Event', { userId: me.user.id })).map((event) => event.title)).toEqual(['Họp nhóm tôi sửa'])
    await expect(dialog).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Tạo mới sự kiện' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.locator(`#chat-message-${id}`)).toBeVisible()
    expect(asked).toHaveLength(1)
  })

  test('AI trả lời chậm: phần người dùng đã sửa được giữ, phần chưa sửa mới được điền', async ({ page }) => {
    const { me, send, path } = await pair()
    const id = await send('Nộp báo cáo thực tập')
    let answer = () => undefined as void
    const waiting = new Promise<void>((resolve) => { answer = resolve })
    await page.route(AI_EVENT, async (route) => { await waiting; await route.fulfill({ json: draft({ title: 'Tiêu đề của AI' }) }) })
    await open(page, me, path)
    await pick(page, id, TO_EVENT)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/AI đang đọc tin nhắn/)).toBeVisible()
    await expect(titleOf(dialog)).toHaveValue('Nộp báo cáo thực tập')
    await titleOf(dialog).fill('Tiêu đề tôi tự nhập')
    await dialog.getByRole('textbox', { name: 'Giờ bắt đầu' }).fill('07:15')
    await dialog.getByRole('textbox', { name: 'Giờ bắt đầu' }).press('Tab')
    answer()
    await expect(dialog.getByText('AI đã điền từ tin nhắn. Hãy kiểm tra lại trước khi lưu.')).toBeVisible()
    await expect(titleOf(dialog)).toHaveValue('Tiêu đề tôi tự nhập')
    await expect(dialog.getByRole('textbox', { name: 'Giờ bắt đầu' })).toHaveValue('07:15')
    await expect(dialog.locator('input[value="Phòng A101"]')).toHaveCount(1)
  })

  test('AI hỏng: vẫn giữ nội dung tin nhắn để tự điền; tin dài nằm đủ trong mô tả; mở sự kiện mới sau đó thì trống', async ({ page }) => {
    const { me, send, path } = await pair()
    const long = `Kế hoạch ôn thi\n${'x'.repeat(700)}`
    const [id, short] = [await send(long), await send('ok')]
    let calls = 0
    await page.route(AI_EVENT, (route) => {
      calls += 1
      return route.fulfill({ status: 503, json: { success: false, code: 'AI_NOT_CONFIGURED', message: 'Tính năng AI chưa được cấu hình API key trên máy chủ.' } })
    })
    await open(page, me, path)
    await pick(page, id, TO_EVENT)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('alert').filter({ hasText: 'AI chưa đọc được tin nhắn này' })).toBeVisible()
    await expect(titleOf(dialog)).toHaveValue(`Kế hoạch ôn thi ${'x'.repeat(104)}`)
    await expect(dialog.getByText(/AI chỉ đọc 500 ký tự đầu/)).toBeVisible()
    await expect(dialog.locator('textarea').filter({ hasText: 'x'.repeat(700) })).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Hủy', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(await findDocs('Event', { userId: me.user.id })).toHaveLength(0)
    await page.getByRole('button', { name: 'Tạo mới sự kiện' }).click()
    await page.getByRole('menuitem', { name: /Sự kiện/ }).click({ timeout: 2_000 }).catch(() => undefined)
    await expect(titleOf(dialog)).toHaveValue('')
    await expect(promptOf(dialog)).toHaveValue('')

    await page.goto(path)
    await pick(page, short, TO_EVENT)
    await expect(titleOf(dialog)).toHaveValue('ok')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    expect(calls).toBe(1)
  })

  test('đang đính kèm tệp chưa gửi: không rời trò chuyện nên tệp không mất; chữ đang soạn vẫn còn khi quay lại', async ({ page }) => {
    const { me, send, path } = await pair()
    const id = await send('Học nhóm tối nay')
    await page.route(AI_EVENT, (route) => route.fulfill({ json: draft() }))
    await open(page, me, path)
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'de-cuong.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') })
    await expect(page.getByText('de-cuong.pdf')).toBeVisible()
    await pick(page, id, TO_EVENT)
    await expect(page.getByText(/Bạn còn tệp đính kèm chưa gửi/)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await pick(page, id, TO_NOTE)
    await expect(page.getByText('Đã lưu tin nhắn vào Ghi chú.')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.getByText('de-cuong.pdf')).toBeVisible()
    await page.getByRole('button', { name: 'Gỡ tệp de-cuong.pdf' }).click()
    await page.getByPlaceholder('Nhập tin nhắn…').fill('Đang soạn dở')
    await pick(page, id, TO_EVENT)
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.goBack()
    await expect(page.getByPlaceholder('Nhập tin nhắn…')).toHaveValue('Đang soạn dở')
  })
})

test.describe('Từ tin nhắn sang Ghi chú', () => {
  test('mở trình soạn ghi chú có sẵn nội dung, tiêu đề được chọn để gõ đè; chỉ có một ghi chú', async ({ page }) => {
    const { me, send, path } = await pair()
    const id = await send('Công thức cần nhớ\nE = mc2')
    await open(page, me, path)
    await pick(page, id, TO_NOTE)
    await expect(page).toHaveURL(/\/notes\/[a-f\d]{24}$/)
    await expect(page.getByText('Đã lưu tin nhắn vào Ghi chú.')).toBeVisible()
    await expect(page.locator('.ProseMirror')).toContainText('Bạn Học')
    await expect(page.locator('.ProseMirror')).toContainText('E = mc2')
    await expect(page.locator('#note-title')).toHaveValue('Công thức cần nhớ')
    await expect(page.locator('#note-title')).toBeFocused()
    await page.keyboard.type('Vật lý 12')
    await expect(page.locator('#note-title')).toHaveValue('Vật lý 12')
    await expect.poll(async () => (await findDocs<{ title: string }>('Note', { ownerId: me.user.id })).map((note) => note.title)).toEqual(['Vật lý 12'])
    await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
  })

  test('AI gợi ý tiêu đề và ý chính: chỉ áp dụng khi bấm dùng, tin gốc giữ nguyên; AI hỏng thì báo rõ', async ({ page }) => {
    const { me, send, path } = await pair()
    const id = await send('Mai 9h họp nhóm ở A101, nhớ mang đề cương')
    let isBroken = true
    await page.route(AI_NOTE, (route) => (isBroken
      ? route.fulfill({ status: 404, json: { success: false, message: 'Not found' } })
      : route.fulfill({ json: { success: true, data: { suggestion: { title: 'Họp nhóm ở A101', points: ['Họp 9h ngày mai', 'Mang đề cương'] } } } })))
    await open(page, me, path)
    await pick(page, id, TO_NOTE)
    const assist = page.getByRole('region', { name: 'Ghi chú tạo từ tin nhắn' })
    await assist.getByRole('button', { name: 'Gợi ý bằng AI' }).click()
    await expect(assist.getByRole('alert')).toContainText('AI chưa gợi ý được lúc này')
    isBroken = false
    await assist.getByRole('button', { name: 'Gợi ý bằng AI' }).click()
    await expect(assist).toContainText('Họp nhóm ở A101')
    await expect(page.locator('#note-title')).toHaveValue('Mai 9h họp nhóm ở A101, nhớ mang đề cương')
    await assist.getByRole('button', { name: 'Dùng tiêu đề này' }).click()
    await assist.getByRole('button', { name: 'Thêm vào cuối ghi chú' }).click()
    await expect(page.locator('#note-title')).toHaveValue('Họp nhóm ở A101')
    await expect(page.locator('.ProseMirror li')).toHaveText(['Họp 9h ngày mai', 'Mang đề cương'])
    await expect(page.locator('.ProseMirror')).toContainText('nhớ mang đề cương')
    await expect.poll(async () => {
      const note = await findOne<{ title: string; content: unknown }>('Note', { ownerId: me.user.id })
      return [note.title, JSON.stringify(note.content).includes('Họp 9h ngày mai'), JSON.stringify(note.content).includes('nhớ mang đề cương')]
    }).toEqual(['Họp nhóm ở A101', true, true])
    await assist.getByRole('button', { name: 'Đóng gợi ý' }).click()
    await expect(assist).toHaveCount(0)
  })

  test('lưu nội dung bị lỗi rồi bấm lại: không sinh ghi chú trống thừa', async ({ page }) => {
    const { me, send, path } = await pair()
    const id = await send('Lưu lại giúp mình')
    let isFailing = true
    await page.route(/\/api\/v1\/notes\/[a-f\d]{24}$/, (route) => (route.request().method() === 'PATCH' && isFailing
      ? route.fulfill({ status: 500, json: { success: false, code: 'INTERNAL_ERROR', message: 'Lỗi máy chủ' } })
      : route.continue()))
    await open(page, me, path)
    await pick(page, id, TO_NOTE)
    await expect(page.getByText('Lỗi máy chủ')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    isFailing = false
    await page.getByRole('menuitem', { name: TO_NOTE }).click()
    await expect(page.locator('#note-title')).toHaveValue('Lưu lại giúp mình')
    expect(await findDocs('Note', { ownerId: me.user.id })).toHaveLength(1)
  })

  test('điện thoại 390 px: khung gợi ý và biểu mẫu sự kiện không tràn ngang', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 })
    const { me, send, path } = await pair()
    const id = await send(`Link ${'https://example.edu.vn/'.repeat(6)} nhớ xem`)
    await page.route(AI_EVENT, (route) => route.fulfill({ json: draft() }))
    await page.route(AI_NOTE, (route) => route.fulfill({ json: { success: true, data: { suggestion: { title: 'T'.repeat(80), points: ['p'.repeat(200)] } } } }))
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    await open(page, me, path)
    await pick(page, id, TO_EVENT)
    await expect(titleOf(page.getByRole('dialog'))).toHaveValue('Họp nhóm đồ án')
    expect(await overflow()).toBeLessThanOrEqual(0)
    await page.goto(path)
    await pick(page, id, TO_NOTE)
    await page.getByRole('button', { name: 'Gợi ý bằng AI' }).click()
    await expect(page.getByRole('button', { name: 'Dùng tiêu đề này' })).toBeVisible()
    expect(await overflow()).toBeLessThanOrEqual(0)
  })
})
