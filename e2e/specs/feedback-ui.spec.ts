import { randomUUID } from 'node:crypto'

import { apiAs, befriend, expect, seedUser, signIn, test } from '../fixtures.js'

test('trang đăng ký và đăng nhập ghi rõ việc đồng ý điều khoản, chính sách', async ({ page }) => {
  await page.goto('/register')
  await expect(page.getByText('Khi đăng ký, bạn đồng ý với')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Chính sách quyền riêng tư' }).first()).toBeVisible()
  await page.goto('/login')
  await expect(page.getByText('Khi tiếp tục với Google, bạn đồng ý với')).toBeVisible()
})

test('hộp thoại xóa tài khoản liệt kê trước nhóm chat sẽ chuyển cho ai', async ({ member: { page, seeded } }) => {
  const friends = [await seedUser(), await seedUser()]
  for (const friend of friends) await befriend(seeded.user, friend.user)
  const api = await apiAs(seeded)
  const created = await api.post('/chat/groups', { name: 'Nhóm chuyển quyền', participantIds: friends.map((friend) => friend.user.id) })
  expect(created.status).toBe(201)
  await page.goto('/account')
  await page.getByRole('button', { name: 'Xóa tài khoản' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/Giải tán nhóm: Nhóm chuyển quyền|Nhóm "Nhóm chuyển quyền":/)).toBeVisible()
  await expect(dialog.getByText('Tin nhắn đã gửi vẫn giữ')).toBeVisible()
})

test('danh sách hội thoại hiện nhãn sự kiện, ghi chú thay cho đường dẫn', async ({ browser }) => {
  const [sender, receiver] = [await seedUser(), await seedUser()]
  const { id } = await befriend(sender.user, receiver.user)
  const api = await apiAs(sender)
  const sent = await api.post(`/chat/direct-conversations/${id}/messages`, { content: 'Đề cương\n/notes/674012345678901234567890', clientMessageId: randomUUID() })
  expect(sent.status, JSON.stringify(sent.body)).toBe(201)
  const context = await browser.newContext({ locale: 'vi-VN' })
  await signIn(context, receiver)
  const page = await context.newPage()
  await page.goto('/chat')
  await expect(page.getByText('📝 Ghi chú: Đề cương').first()).toBeVisible()
  await expect(page.getByText('/notes/674012345678901234567890')).toHaveCount(0)
  await context.close()
})

test('đang chọn tiếng Anh thì lỗi từ máy chủ cũng hiện tiếng Anh', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('edutrack-language', 'EN'))
  await page.goto('/login')
  await page.locator('input[type=email], #identifier, #email').first().fill('khong.co@e2e.test')
  await page.locator('input[type=password]').fill('SaiMatKhau@1')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByText('Incorrect sign-in information.')).toBeVisible()
})

test('ảnh đại diện lớn được thu nhỏ trước khi tải lên', async ({ member: { page } }) => {
  await page.goto('/account')
  await page.getByRole('button', { name: 'Chỉnh sửa' }).first().click()
  const original = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1600
    const context = canvas.getContext('2d')!
    const pixels = context.createImageData(1600, 1600)
    for (let i = 0; i < pixels.data.length; i += 1) pixels.data[i] = i % 4 === 3 ? 255 : Math.random() * 256
    context.putImageData(pixels, 0, 0)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), 'image/png'))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'lon.png', { type: 'image/png' }))
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return blob.size
  })
  await page.getByRole('button', { name: 'Dùng ảnh này' }).click()
  await page.evaluate(() => {
    const send = window.fetch
    window.fetch = (input, init) => {
      const file = init?.body instanceof FormData ? init.body.get('avatar') : null
      if (file instanceof File) document.body.dataset.sent = `${file.type} ${file.size}`
      return send(input, init)
    }
  })
  const upload = page.waitForResponse((response) => response.url().endsWith('/users/me/avatar'))
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
  expect((await upload).ok()).toBe(true)
  const [type, size] = (await page.locator('body').getAttribute('data-sent'))!.split(' ')
  expect(type).toBe('image/webp')
  expect(original).toBeGreaterThan(7_000_000)
  expect(Number(size)).toBeLessThan(original / 4)
})
