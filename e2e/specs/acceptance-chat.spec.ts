import { randomUUID } from 'node:crypto'

import type { Browser, Page } from '@playwright/test'

import { apiAs, befriend, expect, findDocs, findOne, insertDoc, seedUser, signIn, test, updateDocs, type Seeded } from '../fixtures.js'

const message = (content: string, extra: Record<string, unknown> = {}) => ({ content, clientMessageId: randomUUID(), ...extra })
const person = (fullName: string) => seedUser({ fullName })

const newGroup = async () => {
  const [owner, friend, third] = [await person('Trưởng Nhóm'), await person('Thành Viên'), await person('Bạn Ba')]
  await befriend(owner.user, friend.user)
  await befriend(owner.user, third.user)
  const api = await apiAs(owner)
  const created = await api.post('/chat/groups', { name: `Nhóm ${randomUUID().slice(0, 6)}`, participantIds: [friend.user.id, third.user.id] })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  return { owner, friend, third, api, groupId: created.body.data.group.id as string }
}
const send = async (seeded: Seeded, groupId: string, content: string, extra: Record<string, unknown> = {}) => {
  const result = await (await apiAs(seeded)).post(`/chat/groups/${groupId}/messages`, message(content, extra))
  expect(result.status, JSON.stringify(result.body)).toBe(201)
  return result.body.data.message.id as string
}
const dismissGuide = async (page: Page) => {
  await page.getByRole('button', { name: 'Đã hiểu' }).click({ timeout: 3_000 }).catch(() => undefined)
}
const open = async (page: Page, seeded: Seeded, path: string) => {
  await signIn(page.context(), seeded)
  await page.goto(path)
  await dismissGuide(page)
}
const openAs = async (browser: Browser, seeded: Seeded, path: string) => {
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
  const page = await context.newPage()
  await open(page, seeded, path)
  return page
}
const composer = (page: Page) => page.getByPlaceholder('Nhập tin nhắn…')
const messageMenu = async (page: Page, id: string) => {
  const bubble = page.locator(`#chat-message-${id}`)
  await bubble.hover()
  await bubble.getByRole('button', { name: 'Tùy chọn tin nhắn' }).click()
}
const openPlus = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'Mở tiện ích cuộc trò chuyện' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}
const createPoll = async (page: Page) => {
  await openPlus(page, 'Tạo bình chọn')
  return page.getByRole('dialog').filter({ hasText: 'Tạo cuộc bình chọn' })
}

test.describe('Trò chuyện: nhóm và tin nhắn', () => {
  test('[US-47.AC3] tạo nhóm thiếu tên hoặc thành viên: lỗi hiện tại từng trường', async ({ page }) => {
    const { owner } = await newGroup()
    await open(page, owner, '/chat')
    await page.getByRole('button', { name: 'Tạo nhóm mới' }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Tạo nhóm trò chuyện' })
    await dialog.getByRole('button', { name: 'Tạo nhóm', exact: true }).click()
    await expect(dialog.locator('#chat-group-name-error')).toContainText('Tên nhóm phải có từ')
    await expect(dialog.locator('p.text-red-600').filter({ hasText: /2/ }).last()).toBeVisible()
    expect(await findDocs('ChatGroup', { ownerId: owner.user.id })).toHaveLength(1)
  })

  test('[US-49.AC1] 24 biểu tượng, tin quá 5.000 ký tự tự tách, thành viên nhận tức thời', async ({ page, browser }) => {
    const { owner, friend, groupId } = await newGroup()
    await open(page, owner, `/chat/groups/${groupId}`)
    const other = await openAs(browser, friend, `/chat/groups/${groupId}`)
    await expect(composer(other)).toBeVisible()
    await page.getByRole('button', { name: 'Chèn biểu tượng cảm xúc' }).click()
    const picker = page.getByRole('group', { name: 'Chèn biểu tượng cảm xúc' })
    await expect(picker.getByRole('button')).toHaveCount(24)
    await picker.getByRole('button', { name: '🔥' }).click()
    await expect(composer(page)).toHaveValue('🔥')
    await expect(composer(page)).toBeFocused()
    await composer(page).fill(`${'a'.repeat(4_900)} ${'b'.repeat(2_000)}`)
    await composer(page).press('Enter')
    await expect.poll(async () => (await findDocs<{ content: string }>('ChatMessage', { groupId, senderId: owner.user.id })).map((m) => m.content.length).sort()).toEqual([2_000, 4_900])
    await expect(other.getByRole('region', { name: /Trò chuyện trong nhóm/ }).getByText('b'.repeat(2_000))).toBeVisible()
    await other.context().close()
  })

  test('[US-49.AC2] gõ @ chọn từ gợi ý: người được nhắc thấy dấu nhắc tên trên thanh bên', async ({ page, browser }) => {
    const { owner, friend, groupId } = await newGroup()
    const other = await openAs(browser, friend, '/chat')
    await open(page, owner, `/chat/groups/${groupId}`)
    await composer(page).pressSequentially('@Thà')
    const list = page.getByRole('listbox', { name: 'Nhắc tên thành viên nhóm' })
    await list.getByRole('option', { name: /Thành Viên/ }).click()
    await composer(page).pressSequentially('xem giúp')
    await composer(page).press('Enter')
    await expect(other.getByLabel('1 lượt nhắc tên chưa đọc')).toBeVisible()
    await other.context().close()
  })

  test('[US-59.AC1] sửa tin nhắn: nội dung mới kèm nhãn Đã chỉnh sửa', async ({ page }) => {
    const { owner, groupId } = await newGroup()
    const id = await send(owner, groupId, 'Bản nháp đầu')
    await open(page, owner, `/chat/groups/${groupId}`)
    await messageMenu(page, id)
    await page.getByRole('menuitem', { name: 'Chỉnh sửa' }).or(page.getByRole('button', { name: 'Chỉnh sửa', exact: true })).first().click()
    const field = page.locator(`#chat-message-${id} textarea`)
    await expect(field).toHaveValue('Bản nháp đầu')
    await field.fill('Nội dung đã sửa')
    await field.press('Enter')
    await expect(page.locator(`#chat-message-${id}`).getByText('Nội dung đã sửa')).toBeVisible()
    await expect(page.locator(`#chat-message-${id}`).getByText('Đã chỉnh sửa')).toBeVisible()
  })

  test('[US-60.AC2] tin quá 12 giờ: không còn thao tác thu hồi, chỉ có gợi ý', async ({ page }) => {
    const { owner, groupId } = await newGroup()
    const fresh = await send(owner, groupId, 'Tin mới gửi')
    const old = await insertDoc<{ _id: string }>('ChatMessage', {
      groupId, senderId: owner.user.id, content: 'Tin hôm qua', clientMessageId: randomUUID(), createdAt: new Date(Date.now() - 13 * 3_600_000).toISOString(),
    })
    await open(page, owner, `/chat/groups/${groupId}`)
    await messageMenu(page, fresh)
    await expect(page.getByText('Thu hồi với mọi người')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('heading').first().click()
    await messageMenu(page, old._id)
    await expect(page.getByText('Quá 12 giờ, chỉ có thể xóa ở phía bạn.')).toBeVisible()
    await expect(page.getByText('Thu hồi với mọi người')).toHaveCount(0)
  })

  test('[US-62.AC2] bấm kết quả tìm kiếm: mở đúng chỗ và làm nổi bật tin nhắn', async ({ page }) => {
    const { owner, groupId } = await newGroup()
    const id = await send(owner, groupId, 'Mật khẩu phòng lab là kim-cuong')
    for (let index = 1; index <= 25; index += 1) await send(owner, groupId, `Dòng ${index}`)
    await open(page, owner, '/chat')
    await page.getByPlaceholder(/Tìm tài khoản, đoạn chat/).or(page.getByLabel('Tìm tài khoản, đoạn chat hoặc tin nhắn')).first().fill('kim-cuong')
    await page.getByRole('button', { name: /kim-cuong/ }).or(page.getByRole('link', { name: /kim-cuong/ })).first().click()
    const target = page.locator(`#chat-message-${id}`)
    await expect(target).toBeInViewport()
    await expect(target).toHaveClass(/ring-2/)
  })

  test('[US-63.AC1] bảng bên phải tách hai mục Đã ghim và Liên kết', async ({ page }) => {
    const { owner, api, groupId } = await newGroup()
    const pinned = await send(owner, groupId, 'Ghim tin này')
    expect((await api.post(`/chat/groups/${groupId}/messages/${pinned}/pin`)).status).toBeLessThan(300)
    await send(owner, groupId, 'Tài liệu https://example.com/tai-lieu')
    await open(page, owner, `/chat/groups/${groupId}`)
    await expect(page.getByRole('button', { name: 'Đã ghim (1)' })).toBeVisible()
    await page.getByRole('button', { name: 'Liên kết (1)' }).click()
    await expect(page.getByRole('link', { name: /example\.com/ }).last()).toBeVisible()
  })

  test('[US-55.AC1, US-55.AC3] thành viên xác nhận rời nhóm; trưởng nhóm không có nút rời', async ({ page, browser }) => {
    const { owner, friend, groupId } = await newGroup()
    const leader = await openAs(browser, owner, `/chat/groups/${groupId}`)
    await expect(composer(leader)).toBeVisible()
    await expect(leader.getByRole('button', { name: 'Rời nhóm' })).toHaveCount(0)
    await leader.context().close()
    await open(page, friend, `/chat/groups/${groupId}`)
    await page.getByRole('button', { name: 'Rời nhóm' }).click()
    const prompt = page.getByText('Bạn chắc chắn muốn rời khỏi nhóm này?')
    await prompt.locator('..').getByRole('button', { name: 'Xác nhận rời' }).click()
    await expect(page).not.toHaveURL(new RegExp(groupId))
    await expect.poll(async () => (await findDocs<{ status?: string }>('ChatGroupMember', { groupId, userId: friend.user.id })).filter((m) => !/left|removed/.test(m.status ?? 'active')).length).toBe(0)
  })

  test('[US-68.AC1] nhận lời mời vào nhóm: thành thành viên và được đưa vào nhóm', async ({ page }) => {
    const { api, groupId } = await newGroup()
    const invitee = await person('Người Được Mời')
    const invited = await api.post(`/chat/groups/${groupId}/members`, { participantIds: [invitee.user.id] })
    expect(invited.status, JSON.stringify(invited.body)).toBeLessThan(300)
    await open(page, invitee, '/chat/requests')
    await page.getByRole('button', { name: 'Tham gia nhóm' }).click()
    await expect(page).toHaveURL(new RegExp(`/chat/groups/${groupId}`))
    await expect(composer(page)).toBeVisible()
  })
})

test.describe('Trò chuyện: bình chọn và báo cáo', () => {
  test('[US-64.AC1, US-64.AC2, US-65.AC1] lỗi tại trường, tạo bình chọn hiện ngay, phần trăm cập nhật tức thời', async ({ page, browser }) => {
    const { owner, friend, groupId } = await newGroup()
    await open(page, owner, `/chat/groups/${groupId}`)
    const other = await openAs(browser, friend, `/chat/groups/${groupId}`)
    await expect(composer(other)).toBeVisible()
    const dialog = await createPoll(page)
    const submit = dialog.getByRole('button', { name: 'Tạo bình chọn', exact: true })
    await expect(dialog.locator('#poll-question-input')).toHaveAttribute('maxlength', '200')
    await expect(dialog.getByRole('textbox', { name: 'Lựa chọn 1' })).toHaveAttribute('maxlength', '120')
    await submit.click()
    await expect(dialog.locator('#poll-question-error')).toHaveText('Vui lòng nhập câu hỏi bình chọn.')
    await expect(dialog.locator('#poll-options-error')).toContainText('Cần từ 2 đến 10')
    await dialog.locator('#poll-question-input').fill('Họp ngày nào?')
    await dialog.getByRole('textbox', { name: 'Lựa chọn 1' }).fill('Thứ bảy')
    await dialog.getByRole('textbox', { name: 'Lựa chọn 2' }).fill('thứ bảy')
    await submit.click()
    await expect(dialog.locator('#poll-options-error')).toHaveText('Các lựa chọn bình chọn không được trùng nhau.')
    for (let index = 3; index <= 10; index += 1) await dialog.getByRole('button', { name: 'Thêm lựa chọn' }).click()
    await expect(dialog.getByRole('button', { name: 'Thêm lựa chọn' })).toHaveCount(0)
    await dialog.getByRole('textbox', { name: 'Lựa chọn 2' }).fill('Chủ nhật')
    await expect(dialog.getByRole('checkbox', { name: 'Cho phép chọn nhiều phương án' })).not.toBeChecked()
    await submit.click()
    await expect(other.getByText('Họp ngày nào?').last()).toBeVisible()
    const option = (name: string) => other.getByRole('button', { name: new RegExp(`^(✓\\s*)?${name}\\b`) }).first()
    await option('Thứ bảy').click()
    await expect(page.getByText('1 lượt bình chọn')).toBeVisible()
    await expect(page.getByRole('button', { name: /Thứ bảy.*100%/s }).first()).toBeVisible()
    await option('Chủ nhật').click()
    await expect(page.getByRole('button', { name: /Chủ nhật.*100%/s }).first()).toBeVisible()
    await option('Chủ nhật').click()
    await expect(page.getByText('0 lượt bình chọn')).toBeVisible()
    await other.context().close()
  })

  test('[US-66.AC2] lý do Khác: mô tả trống hoặc dưới 5 ký tự bị báo lỗi tại ô mô tả', async ({ page }) => {
    const { owner, friend, groupId } = await newGroup()
    const id = await send(owner, groupId, 'Quảng cáo')
    await open(page, friend, `/chat/groups/${groupId}`)
    await messageMenu(page, id)
    await page.getByText('Báo cáo vi phạm').click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Báo cáo tin nhắn vi phạm' })
    await dialog.getByRole('radio', { name: 'Lý do khác' }).check()
    const submit = dialog.getByRole('button', { name: 'Gửi báo cáo' })
    const error = dialog.locator('#report-message-description-error')
    for (const text of ['', 'abcd']) {
      await dialog.locator('#report-message-description').fill(text)
      await submit.click()
      await expect(error).toContainText('ít nhất 5 ký tự')
    }
    await expect(dialog.locator('#report-message-description')).toHaveAttribute('maxlength', '500')
    expect(await findDocs('ViolationReport', { targetId: id })).toHaveLength(0)
  })

  test('[US-69.AC4] liên kết mời bị thu hồi, hết hạn hoặc thiếu câu trả lời: báo rõ lý do', async ({ page }) => {
    const { api, groupId } = await newGroup()
    const settings = await api.patch(`/chat/groups/${groupId}`, { requireJoinApproval: true, joinQuestions: ['Bạn học lớp nào?'] })
    expect(settings.status, JSON.stringify(settings.body)).toBeLessThan(300)
    const linkResult = await api.post(`/chat/groups/${groupId}/invite-links`, {})
    expect(linkResult.status, JSON.stringify(linkResult.body)).toBeLessThan(300)
    const token = JSON.stringify(linkResult.body).match(/\/chat\/join\/([^"]+)/)?.[1] as string
    const stranger = await person('Người Lạ')
    await open(page, stranger, `/chat/join/${token}`)
    await page.getByRole('button', { name: 'Gửi yêu cầu tham gia' }).click()
    await expect(page.getByText('Vui lòng trả lời đầy đủ câu hỏi trước khi gửi yêu cầu.')).toBeVisible()
    await updateDocs('ChatGroupInviteLink', { groupId }, { expiresAt: new Date(Date.now() - 1000).toISOString() })
    await page.reload()
    await expect(page.getByText('Không thể sử dụng liên kết')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Gửi yêu cầu tham gia' })).toHaveCount(0)
  })
})

test.describe('Trò chuyện: chia sẻ và tích hợp', () => {
  const hour = 3_600_000
  const createEvent = async (seeded: Seeded, title: string, start: number) => {
    const result = await (await apiAs(seeded)).post('/calendar/events', {
      title, entryType: 'event', startDate: new Date(start).toISOString(), endDate: new Date(start + hour).toISOString(),
    })
    expect(result.status, JSON.stringify(result.body)).toBe(201)
    return result.body.data.event.id as string
  }
  const shareLink = async (seeded: Seeded, eventId: string) => {
    const result = await (await apiAs(seeded)).post(`/calendar/events/${eventId}/share`, { requiresApproval: false })
    expect(result.status, JSON.stringify(result.body)).toBeLessThan(300)
    return `/calendar/shared/${result.body.data.shareToken as string}`
  }

  test('[US-51.AC1, US-52.AC1] chia sẻ sự kiện từ nút dấu + rồi thẻ ghi Sự kiện của bạn', async ({ page }) => {
    const { owner, groupId } = await newGroup()
    const eventId = await createEvent(owner, 'Ngày hội việc làm', Date.now() + 48 * hour)
    await open(page, owner, `/chat/groups/${groupId}`)
    await openPlus(page, 'Chia sẻ sự kiện lịch')
    const dialog = page.getByRole('dialog').filter({ hasText: 'Chia sẻ sự kiện vào trò chuyện' })
    await expect(dialog.getByRole('button', { name: /^Tất cả \(\d+\)/ })).toBeVisible()
    await dialog.getByRole('button', { name: /^Sắp tới \(\d+\)/ }).click()
    await dialog.getByPlaceholder('Tìm sự kiện theo tiêu đề, địa điểm...').fill('Ngày hội')
    await dialog.getByRole('checkbox', { name: /Ngày hội việc làm/ }).check()
    await dialog.getByRole('button', { name: 'Gửi (1)' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Sự kiện của bạn')).toBeVisible()
    await expect.poll(async () => (await findDocs<{ content: string }>('ChatMessage', { groupId }))[0]?.content ?? '').toContain('/calendar/shared/')
    expect((await findOne<{ shareToken?: string }>('Event', { _id: eventId })).shareToken).toBeTruthy()
  })

  test('[US-52.AC2, US-52.AC3, US-52.AC4, US-52.AC5] nhãn thẻ sự kiện theo người xem', async ({ page }) => {
    const { owner, friend, groupId } = await newGroup()
    const start = Date.now() + 72 * hour
    const free = await createEvent(owner, 'Giờ trống', start + 24 * hour)
    const busy = await createEvent(owner, 'Giờ trùng', start)
    const joined = await createEvent(owner, 'Đã nhận lời', start + 48 * hour)
    const past = await createEvent(owner, 'Chuyện cũ', Date.now() - 48 * hour)
    await createEvent(friend, 'Lớp của tôi', start - hour / 2)
    for (const id of [free, busy, joined, past]) await send(owner, groupId, `Mời\n${await shareLink(owner, id)}`)
    expect((await (await apiAs(owner)).put(`/calendar/events/${joined}`, { title: 'Đã nhận lời', entryType: 'event', startDate: new Date(start + 48 * hour).toISOString(), endDate: new Date(start + 49 * hour).toISOString(), guests: [{ email: friend.user.email }] })).status).toBe(200)
    expect((await (await apiAs(friend)).patch(`/calendar/events/${joined}/invitations/me`, { status: 'accepted' })).status).toBe(200)
    await open(page, friend, `/chat/groups/${groupId}`)
    await expect(page.getByText('Khung giờ trống')).toBeVisible()
    await expect(page.getByText('Trùng với 1 lịch của bạn · Lớp của tôi')).toBeVisible()
    await expect(page.getByText('Đã tham gia', { exact: true })).toBeVisible()
    await expect(page.getByText('Sự kiện đã qua')).toBeVisible()
  })

  test('[US-51.AC2] chia sẻ ghi chú: người được cấp quyền mở xem được, người khác thì không', async ({ page, browser }) => {
    const { owner, friend, third, groupId } = await newGroup()
    const api = await apiAs(owner)
    const noteId = (await api.post('/notes', { title: 'Ghi chú thử' })).body.data.note.id as string
    await api.patch(`/notes/${noteId}`, { title: 'Đề cương chung', content: { type: 'doc', content: [] } })
    await api.put(`/notes/${noteId}/collaborators`, { userId: friend.user.id, permission: 'view' })
    await open(page, owner, `/chat/groups/${groupId}`)
    await openPlus(page, 'Chia sẻ ghi chú')
    const dialog = page.getByRole('dialog').filter({ hasText: 'Chia sẻ ghi chú vào trò chuyện' })
    await dialog.getByPlaceholder('Tìm ghi chú theo tiêu đề, nội dung...').fill('Đề cương')
    await dialog.getByRole('button', { name: /Đề cương chung|Chia sẻ/ }).filter({ hasText: /Đề cương|Chia sẻ/ }).first().click()
    await expect.poll(async () => (await findDocs<{ content: string }>('ChatMessage', { groupId }))[0]?.content ?? '').toContain(`/notes/${noteId}`)
    const allowed = await openAs(browser, friend, `/notes/${noteId}`)
    await expect(allowed.locator('#note-title')).toHaveValue('Đề cương chung')
    const denied = await openAs(browser, third, `/notes/${noteId}`)
    await expect(denied.locator('#note-title')).toHaveCount(0)
    await expect(denied.getByRole('button', { name: /Yêu cầu|Gửi yêu cầu/ })).toBeVisible()
    await allowed.context().close()
    await denied.context().close()
  })

  test('[US-70.AC1] lưu tin nhắn thành ghi chú: tiêu đề tối đa 80 ký tự, nội dung kèm người gửi', async ({ page }) => {
    const { owner, friend, groupId } = await newGroup()
    const line = `Tổng kết buổi họp ${'y'.repeat(100)}`
    const id = await send(owner, groupId, `${line}\nchi tiết phía dưới`)
    await open(page, friend, `/chat/groups/${groupId}`)
    await messageMenu(page, id)
    expect(await page.locator(`#chat-message-${id}`).evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBe(0)
    await page.getByText('Lưu vào Ghi chú').click()
    await expect.poll(async () => (await findDocs<{ title: string }>('Note', { ownerId: friend.user.id })).map((n) => n.title)).toEqual([Array.from(line).slice(0, 80).join('')])
    const note = await findOne<{ content: unknown }>('Note', { ownerId: friend.user.id })
    expect(JSON.stringify(note.content)).toContain('Trưởng Nhóm')
  })

  test('[US-70.AC2, US-70.AC3] biểu mẫu từ tin nhắn: giờ kết thúc sai báo lỗi, sửa đúng thì tạo', async ({ page }) => {
    const { owner, groupId } = await newGroup()
    const id = await send(owner, groupId, 'Nộp báo cáo thực tập')
    await open(page, owner, `/chat/groups/${groupId}`)
    await page.route('**/calendar/events/parse-natural-language', (route) => route.fulfill({ status: 503, json: { success: false, code: 'AI_NOT_CONFIGURED', message: 'Chưa có AI' } }))
    await messageMenu(page, id)
    await page.getByRole('menuitem', { name: 'Tạo sự kiện' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByPlaceholder('Thêm tiêu đề sự kiện')).toHaveValue('Nộp báo cáo thực tập')
    const setTime = async (label: string, time: string) => {
      await dialog.getByRole('textbox', { name: `Ngày ${label}` }).fill('02/03/2031')
      await dialog.getByRole('textbox', { name: `Giờ ${label}` }).fill(time)
    }
    await setTime('bắt đầu', '10:00')
    await setTime('kết thúc', '09:00')
    await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect(dialog.getByText('Thời gian kết thúc không được sớm hơn thời gian bắt đầu')).toBeVisible()
    expect(await findDocs('Event', { userId: owner.user.id })).toHaveLength(0)
    await setTime('kết thúc', '11:00')
    await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect.poll(async () => (await findDocs<{ title: string }>('Event', { userId: owner.user.id })).map((e) => e.title)).toEqual(['Nộp báo cáo thực tập'])
  })
})
