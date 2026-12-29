import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it, mock } from 'node:test'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { chatAttachmentStorageService } from '@/modules/chat/services/chat-attachment-storage.service.js'

import { ApiClient, clientFor, connectTestDatabase, dropTestDatabase, seedUser, startTestServer } from '../support/test-context.js'
import { befriend } from '../support/fixtures.js'

const MB = 1024 * 1024
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const png = (size = 16) => { const bytes = new Uint8Array(size); bytes.set(PNG); return new Blob([bytes], { type: 'image/png' }) }

describe('Gửi nhiều tệp trong một lần', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let sender: ApiClient
  let path: string
  let conversationId: string
  let groupPath: string
  let friendId: string
  let uploads = 0
  let failAt = 0

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer(0, true)
    const [me, friend, other] = [await seedUser(), await seedUser(), await seedUser()]
    friendId = friend.id
    await befriend(me, friend)
    await befriend(me, other)
    sender = clientFor(server.baseUrl, me)
    const conversations = (await sender.get('/chat/direct-conversations')).body.data.conversations
    conversationId = conversations.find((item: { participant: { id: string } }) => item.participant.id === friend.id).id
    path = `/chat/direct-conversations/${conversationId}/messages`
    const group = await sender.post('/chat/groups', { name: 'Nhóm ảnh', participantIds: [friend.id, other.id] })
    groupPath = `/chat/groups/${group.body.data.group.id}/messages`
    mock.method(chatAttachmentStorageService, 'uploadFile', async () => {
      uploads += 1
      if (uploads === failAt) throw new Error('mất kết nối kho tệp')
      return { publicId: `test-${uploads}`, url: `https://files.test/${uploads}`, resourceType: 'image' as const }
    })
  })
  beforeEach(() => { uploads = 0; failAt = 0 })
  after(async () => { mock.restoreAll(); await server?.stop(); await dropTestDatabase() })

  const form = (files: Blob[], fields: Record<string, string> = {}, names?: string[]) => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ clientMessageId: randomUUID(), ...fields })) data.append(key, value)
    files.forEach((file, index) => data.append('files', file, names?.[index] ?? `anh-${index + 1}.png`))
    return data
  }
  const total = () => DirectChatMessageModel.countDocuments({ conversationId })

  it('[US-53.AC1] 10 tệp trong một yêu cầu thành 10 tin đúng thứ tự, nội dung nằm ở tin đầu', async () => {
    const id = randomUUID()
    const data = form(Array.from({ length: 10 }, () => png()), { clientMessageId: id, content: 'Ảnh nhóm' })
    const result = await sender.post(path, data)
    assert.equal(result.status, 201, result.text)
    const messages = result.body.data.messages as Array<{ clientMessageId: string; content: string; attachment: { originalName: string } }>
    assert.deepEqual(messages.map((item) => item.attachment.originalName), Array.from({ length: 10 }, (_, index) => `anh-${index + 1}.png`))
    assert.deepEqual(messages.map((item) => item.content), ['Ảnh nhóm', ...Array(9).fill('')])
    assert.deepEqual(messages.map((item) => item.clientMessageId), [id, ...Array.from({ length: 9 }, (_, index) => `${id}_${index + 1}`)])
    assert.equal(result.body.data.message.clientMessageId, id)

    const before = await total()
    assert.equal((await sender.post(path, form(Array.from({ length: 10 }, () => png()), { clientMessageId: id, content: 'Ảnh nhóm' }))).status, 200)
    assert.equal(await total(), before, 'Gửi lại cùng mã không tạo tin trùng')
    assert.equal(uploads, 10, 'Gửi lại không tải tệp lên lần nữa')
  })

  it('[US-53.AC2][NFR-05] máy chủ từ chối 11 tệp, tổng trên 50 MB hoặc có một tệp hỏng và không tạo tin nào', async () => {
    const before = await total()
    const cases: Array<[FormData, string]> = [
      [form(Array.from({ length: 11 }, () => png())), 'TOO_MANY_ATTACHMENTS'],
      [form([png(26 * MB), png(25 * MB)]), 'ATTACHMENTS_TOTAL_TOO_LARGE'],
      [form([png(), new Blob(['khong phai anh'], { type: 'image/png' })]), 'ATTACHMENT_SIGNATURE_MISMATCH'],
      [form([png(), png()], {}, ['a.png', 'b.exe']), 'UNSUPPORTED_ATTACHMENT_TYPE'],
      [form([png(), png()], { clientMessageId: 'x'.repeat(128) }), 'VALIDATION_ERROR'],
    ]
    const mixed = form(Array.from({ length: 10 }, () => png()))
    mixed.append('file', png(), 'them.png')
    cases.push([mixed, 'TOO_MANY_ATTACHMENTS'])
    for (const [data, code] of cases) {
      const result = await sender.post(path, data)
      assert.deepEqual([result.status, result.body.code], [422, code], result.text)
    }
    assert.equal(await total(), before)
    assert.equal(uploads, 0)
    const accepted = await sender.post(path, form([png(26 * MB), png(24 * MB)]))
    assert.equal(accepted.status, 201, accepted.text)
  })

  it('[US-53.AC1] lỗi giữa chừng: tệp đã gửi giữ nguyên, gửi lại từng tệp còn thiếu không bị trùng', async () => {
    const id = randomUUID()
    const before = await total()
    failAt = 2
    assert.ok((await sender.post(path, form([png(), png(), png()], { clientMessageId: id }))).status >= 500)
    assert.equal(await total(), before + 1)
    for (const index of [1, 2]) {
      const data = new FormData()
      data.append('clientMessageId', `${id}_${index}`)
      data.append('file', png(), `anh-${index + 1}.png`)
      assert.equal((await sender.post(path, data)).status, 201)
    }
    assert.equal(await total(), before + 3)
  })

  it('[US-53.AC1] nhóm nhận nhiều tệp và vẫn nhắc tên được khi kèm tệp', async () => {
    const data = form([png(), png()], { content: '@bạn xem ảnh' })
    data.append('mentionUserIds[]', friendId)
    const result = await sender.post(groupPath, data)
    assert.equal(result.status, 201, result.text)
    assert.equal(result.body.data.messages.length, 2)
    assert.deepEqual(result.body.data.messages[0].mentions.map((item: { id: string }) => item.id), [friendId])
    assert.equal(await ChatMessageModel.countDocuments({ clientMessageId: result.body.data.message.clientMessageId }), 1)
  })

  it('[US-57.AC1] tên đăng nhập tự sinh từ họ tên dài không vượt 30 ký tự và tìm được', async () => {
    const email = `ten-dai-${randomUUID().slice(0, 8)}@example.com`
    const guest = new ApiClient(server.baseUrl)
    const registered = await guest.post('/auth/registrations', {
      fullName: 'Nguyễn Hoàng Phương Thảo Nguyên Trần Lê Minh Khuê', email, password: 'MatKhau@123', confirmPassword: 'MatKhau@123',
    })
    assert.equal(registered.status, 201, registered.text)
    const user = await UserModel.findOneAndUpdate({ email }, { $set: { status: 'active', emailVerified: true } }, { new: true }).lean()
    assert.match(user!.username, /^[a-z0-9_-]{3,30}$/)
    const found = await sender.get(`/chat/friend-candidates?q=${user!.username}`)
    assert.deepEqual(found.body.data.users.map((item: { id: string }) => item.id), [String(user!._id)])
  })
})
