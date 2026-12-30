import '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { EventModel } from '@/modules/calendar/models/event.model.js'
import { NoteModel } from '@/modules/notes/models/note.model.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { createAccessToken } from '@/modules/auth/services/token.service.js'

import { type BrowserApp, type Page, skipWithoutBrowser, startBrowserApp } from '../support/browser.js'
import { befriend, waitFor } from '../support/fixtures.js'
import {
  connectTestDatabase, dropTestDatabase, latestOtpFor, type SeededUser, seedUser, startTestServer, VALID_PASSWORD,
} from '../support/test-context.js'

const WEB_PORT = 5199
const API_PORT = 5198

describe('E2E: Chrome thật → frontend đã build → API thật → MongoDB thật', { skip: skipWithoutBrowser }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let app: BrowserApp

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer(API_PORT, true)
    app = await startBrowserApp(WEB_PORT, API_PORT)
  })
  after(async () => { await app?.stop(); await server?.stop(); await dropTestDatabase() })

  const signedIn = async (user: SeededUser, path: string): Promise<Page> => {
    const page = await app.newPage()
    await page.setCookie('edutrack_access', createAccessToken(user.id, user.role))
    await page.goto(path)
    return page
  }

  it('[US-01.AC1][US-01.AC2][US-02.AC2][US-07.AC1][US-07.AC2] đăng ký → OTP → đăng nhập → thiết lập 4 bước → tổng quan', async () => {
    const page = await app.newPage()
    const email = 'nguoimoi@edutrack.test'
    await page.goto('/register')
    await page.fill('#fullName', 'Lan Anh')
    await page.fill('#email', email)
    await page.fill('#password', VALID_PASSWORD)
    await page.fill('#confirmPassword', VALID_PASSWORD)
    await page.clickSelector('form button[type=submit]')
    await page.waitFor(`document.querySelector('#otp')`)
    assert.equal((await UserModel.findOne({ email }).lean())?.status, 'pending')
    await page.fill('#otp', latestOtpFor(email))
    await page.clickSelector('form button[type=submit]')
    await page.waitPath('/login')
    await page.fill('#identifier', email)
    await page.fill('#password', VALID_PASSWORD)
    await page.clickSelector('form button[type=submit]')
    await page.waitPath('/onboarding')
    await page.clickText('Tiếp tục')
    await page.fill('#onboarding-username', 'lan-anh_01')
    await page.clickText('Tiếp tục')
    await page.fill('#onboarding-org', 'Đại học Kiểm Thử')
    await page.clickText('Tiếp tục')
    await page.clickText('Hoàn tất & Bắt đầu sử dụng')
    await page.waitPath('/dashboard')
    const saved = await UserModel.findOne({ email }).lean()
    assert.deepEqual([saved?.username, saved?.profileCompleted, saved?.organization], ['lan-anh_01', true, 'Đại học Kiểm Thử'])
    assert.deepEqual(page.errors, [])
  })

  it('[US-01.AC3] đăng ký sai hiện đồng thời lỗi ngay dưới từng trường', async () => {
    const page = await app.newPage()
    await page.goto('/register')
    await page.fill('#fullName', 'A')
    await page.fill('#email', 'sai-email')
    await page.fill('#password', 'yeu')
    await page.fill('#confirmPassword', 'khac')
    await page.clickSelector('form button[type=submit]')
    await page.waitFor(`document.querySelector('#fullName-error')`)
    const shown = await page.evaluate<string[]>(`[...document.querySelectorAll('form [id$="-error"]')].filter((el) => el.innerText).map((el) => el.id)`)
    assert.deepEqual(shown.sort(), ['confirmPassword-error', 'email-error', 'fullName-error', 'password-error'])
  })

  it('[US-07.AC3] bước tên đăng nhập báo lỗi ngay dưới ô với biên 2/31, dấu tiếng Việt, ký tự lạ và tên trùng', async () => {
    const taken = await seedUser({ username: 'da-co-nguoi' })
    const page = await signedIn(await seedUser({ profileCompleted: false }), '/onboarding')
    await page.waitPath('/onboarding')
    await page.clickText('Tiếp tục')
    for (const value of ['ab', 'a'.repeat(31), 'tênđẹp', 'a.b', 'a b', taken.username]) {
      await page.fill('#onboarding-username', value)
      await page.clickText('Tiếp tục')
      await page.waitFor(`document.querySelector('#onboarding-username-error')?.innerText.trim()`)
      assert.equal(await page.evaluate(`Boolean(document.querySelector('#onboarding-org'))`), false, value)
    }
    await page.fill('#onboarding-username', 'abc')
    await page.clickText('Tiếp tục')
    await page.waitFor(`document.querySelector('#onboarding-org')`)
  })

  it('[US-07.AC3] tên đăng nhập có khoảng trắng đầu/cuối bị từ chối khi chuyển bước', async () => {
    const page = await signedIn(await seedUser({ profileCompleted: false }), '/onboarding')
    await page.clickText('Tiếp tục')
    await page.fill('#onboarding-username', ' hop-le ')
    await page.clickText('Tiếp tục')
    await page.waitFor(`document.querySelector('#onboarding-username-error')?.innerText.trim()`)
    assert.equal(await page.evaluate(`Boolean(document.querySelector('#onboarding-org'))`), false)
  })

  it('[US-07.AC3] tên bị lấy trước khi hoàn tất: lỗi máy chủ hiện dưới ô tên đăng nhập ở bước 2', async () => {
    const user = await seedUser({ profileCompleted: false })
    const page = await signedIn(user, '/onboarding')
    await page.clickText('Tiếp tục')
    await page.fill('#onboarding-username', 'ten-bi-tranh')
    await page.clickText('Tiếp tục')
    await page.waitFor(`document.querySelector('#onboarding-org')`)
    await seedUser({ username: 'ten-bi-tranh' })
    await page.clickText('Tiếp tục')
    await page.clickText('Hoàn tất & Bắt đầu sử dụng')
    await page.waitFor(`document.querySelector('#onboarding-username-error')?.innerText.trim()`)
    assert.equal(await page.evaluate(`Boolean(document.querySelector('#onboarding-username'))`), true)
    assert.equal((await UserModel.findById(user.id).lean())?.profileCompleted, false)
  })

  it('[US-03.AC1][US-02.AC1] đăng nhập vào tổng quan, đăng xuất, trang bảo vệ chuyển về đăng nhập', async () => {
    const user = await seedUser()
    const page = await app.newPage()
    await page.goto('/login')
    await page.fill('#identifier', user.username)
    await page.fill('#password', VALID_PASSWORD)
    await page.clickSelector('form button[type=submit]')
    await page.waitPath('/dashboard')
    await page.clickText('Mở menu tài khoản')
    await page.clickText('Đăng xuất')
    await page.waitFor(`document.querySelector('[role=dialog], [aria-modal=true]')`)
    await page.clickText('Đăng xuất', `document.querySelector('[role=dialog], [aria-modal=true]')`)
    await page.waitFor(`location.pathname !== '/dashboard'`)
    await page.goto('/notes')
    await page.waitPath('/login')
  })

  it('[US-13.AC1][US-13.AC2][US-14.AC1][US-14.AC2] ngôn ngữ và chế độ tối đổi ngay, giữ sau khi tải lại', async () => {
    const page = await app.newPage()
    await page.goto('/login')
    await page.waitText('Đăng nhập')
    const wasDark = await page.evaluate<boolean>(`document.documentElement.classList.contains('dark')`)
    const controls = `[...document.querySelectorAll('button.glass-control')].filter((el) => el.offsetParent)`
    await page.click(`${controls}[0]`)
    await page.waitFor(`localStorage.getItem('edutrack-language') === 'EN'`)
    await page.click(`${controls}[1]`)
    await page.waitFor(`document.documentElement.classList.contains('dark') !== ${wasDark}`)
    const english = await page.text('form')
    await page.waitFor(`document.querySelector('#identifier')`)
    assert.ok(english && !/Đăng nhập|Mật khẩu/.test(english), english ?? '')
    await page.goto('/login')
    await page.waitFor(`document.querySelector('#identifier')`)
    assert.equal(await page.text('form'), english)
    assert.equal(await page.evaluate(`document.documentElement.classList.contains('dark')`), !wasDark)
  })

  it('[US-15.AC1][US-15.AC5][US-18.AC1][US-18.AC2] lịch: 5 chế độ xem, bắt lỗi tiêu đề, tạo sự kiện hiện trên lịch', async () => {
    const user = await seedUser()
    const page = await signedIn(user, '/calendar')
    for (const label of ['Ngày', 'Tuần', 'Năm', 'Danh sách', 'Tháng']) await page.clickText(label)
    await page.clickText('Hôm nay')
    await page.clickText('Tạo mới sự kiện')
    const title = 'input[placeholder="Thêm tiêu đề sự kiện..."]'
    await page.waitFor(`document.querySelector(${JSON.stringify(title)})`)
    await page.clickText('Lưu')
    await page.waitFor(`document.querySelector('#title-error')?.innerText`)
    assert.equal(await EventModel.countDocuments({ userId: user.id }), 0)
    await page.fill(title, 'Ôn tập E2E')
    await page.clickText('Lưu')
    await waitFor(async () => await EventModel.countDocuments({ userId: user.id, title: 'Ôn tập E2E' }) === 1, 8_000)
    await page.waitFor(`!document.querySelector(${JSON.stringify(title)}) && document.body.innerText.includes('Ôn tập E2E')`)
  })

  it('[US-35.AC1][US-35.AC2][US-36.AC1] ghi chú: tạo, giới hạn 200 ký tự, tự lưu sau 5 giây và còn nguyên khi tải lại', async () => {
    const user = await seedUser()
    const page = await signedIn(user, '/notes')
    await page.clickText('Tạo ghi chú')
    await page.waitFor(`document.querySelector('#note-title') && document.querySelector('.ProseMirror')`)
    await page.fill('#note-title', 'T'.repeat(201))
    assert.equal(await page.evaluate(`document.querySelector('#note-title').value.length`), 200)
    await page.fill('#note-title', 'Bài giảng')
    await page.fill('.ProseMirror', 'Nội dung tự lưu')
    const startedAt = Date.now()
    await waitFor(async () => (await NoteModel.findOne({ ownerId: user.id }).lean())?.plainText.includes('Nội dung tự lưu') ?? false, 9_000)
    assert.ok(Date.now() - startedAt < 7_000)
    const saved = await NoteModel.find({ ownerId: user.id }).lean()
    assert.equal(saved.length, 1)
    await page.waitPath(`/notes/${String(saved[0]?._id)}`)
    await page.goto(await page.evaluate<string>('location.pathname'))
    await page.waitText('Nội dung tự lưu')
    assert.equal(await page.evaluate(`document.querySelector('#note-title').value`), 'Bài giảng')
  })

  it('[US-48.AC1] hai trình duyệt: tin nhắn trực tiếp hiện ở người nhận mà không tải lại', async () => {
    const [sender, receiver] = [await seedUser(), await seedUser()]
    const conversationId = await befriend(sender, receiver)
    const path = `/chat/conversations/${conversationId}`
    const [from, to] = [await signedIn(sender, path), await signedIn(receiver, path)]
    const composer = '#direct-chat-message-content'
    await Promise.all([from, to].map((page) => page.waitFor(`document.querySelector('${composer}')`)))
    await from.fill(composer, 'Chào bạn từ E2E')
    await from.clickText('Gửi tin nhắn')
    await to.waitText('Chào bạn từ E2E')
  })

  it('[US-75.AC5][US-76.AC5] người dùng thường mở trang quản trị bị đưa về tổng quan', async () => {
    const page = await signedIn(await seedUser(), '/admin')
    await page.waitPath('/dashboard')
  })
})
