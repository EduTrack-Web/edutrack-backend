import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { Types } from 'mongoose'

import { adminReportsRepository } from '@/modules/admin/repositories/admin-reports.repository.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { ChatAttachmentModel } from '@/modules/chat/models/chat-attachment.model.js'
import { ChatGroupInvitationModel } from '@/modules/chat/models/chat-group-invitation.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { directConversationsService } from '@/modules/chat/services/direct-conversations.service.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { befriend, waitFor } from '../support/fixtures.js'

const message = (content: string, extra: Record<string, unknown> = {}) => ({ content, clientMessageId: randomUUID(), ...extra })

describe('Nghiệm thu Trò chuyện (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const person = async (overrides: Record<string, unknown> = {}) => {
    const user = await seedUser(overrides)
    return { ...user, api: clientFor(server.baseUrl, user) }
  }
  type Person = SeededUser & { api: ApiClient }
  const direct = async (a: Person, b: Person) => {
    const id = await befriend(a, b)
    return { id, path: `/chat/direct-conversations/${id}` }
  }
  const group = async (owner: Person, members: Person[]) => {
    for (const member of members) await befriend(owner, member).catch(() => undefined)
    const created = await owner.api.post('/chat/groups', { name: 'Nhóm thử', participantIds: members.map((item) => item.id) })
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.group.id as string
    return { id, path: `/chat/groups/${id}` }
  }
  const send = async (client: ApiClient, path: string, body: Record<string, unknown>) => {
    const sent = await client.post(`${path}/messages`, body)
    assert.equal(sent.status, 201, sent.text)
    return sent.body.data.message.id as string
  }
  const listOf = async (client: ApiClient, path: string, key: string) => {
    const result = await client.get(path)
    assert.equal(result.status, 200, result.text)
    return result.body.data[key] as Array<Record<string, unknown>>
  }
  const trio = async () => Promise.all([person(), person(), person()])

  it('[US-48.AC1][US-67.AC1] tùy chọn được lưu; chỉ báo đã xem khi cả hai cùng bật', async () => {
    const [a, b] = await Promise.all([person(), person()])
    const chat = await direct(a, b)
    await send(a.api, chat.path, message('Chào'))
    for (const [aShows, bShows, shared] of [[true, true, true], [true, false, false], [false, true, false]] as const) {
      await a.api.patch('/chat/preferences', { showReadReceipts: aShows })
      await b.api.patch('/chat/preferences', { showReadReceipts: bShows })
      // Phản hồi HTTP không trả cờ này; máy chủ dùng nó để quyết định phát sự kiện "đã xem".
      assert.equal((await directConversationsService.markAsRead(b.id, chat.id)).shareReadReceipt, shared)
    }
    const off = { showActivityStatus: false, soundEnabled: false, messageBannerEnabled: false }
    assert.equal((await a.api.patch('/chat/preferences', off)).status, 200)
    const saved = (await a.api.get('/chat/preferences')).body.data.preferences
    assert.deepEqual([saved.showActivityStatus, saved.soundEnabled, saved.messageBannerEnabled], [false, false, false])
  })

  it('[US-48.AC2][US-48.AC3] tự nhắn không tính chưa đọc; bị chặn thì không nhắn và không đọc được', async () => {
    const [a, b] = await Promise.all([person(), person()])
    const self = (await a.api.post('/chat/direct-conversations/self', {})).body.data.conversation.id as string
    await send(a.api, `/chat/direct-conversations/${self}`, message('Ghi nhớ'))
    const mine = (await listOf(a.api, '/chat/direct-conversations', 'conversations')).find((item) => item.id === self)
    assert.equal(mine?.unreadCount, 0)
    const chat = await direct(a, b)
    await send(a.api, chat.path, message('Trước khi chặn'))
    assert.equal((await b.api.post('/chat/blocked-users', { userId: a.id })).status, 201)
    for (const client of [a.api, b.api]) {
      assert.ok((await client.post(`${chat.path}/messages`, message('sau chặn'))).status >= 403)
      assert.ok((await client.get(`${chat.path}/messages`)).status >= 403)
    }
  })

  it('[US-50.AC1] ghim trong chat trực tiếp; ghim trong nhóm báo cho thành viên khác', async () => {
    const [a, b, c] = await trio()
    const chat = await direct(a, b)
    const id = await send(a.api, chat.path, message('Ghim tôi'))
    assert.equal((await b.api.post(`${chat.path}/messages/${id}/pin`, {})).status, 201)
    assert.equal((await listOf(a.api, `${chat.path}/pinned-messages`, 'pinnedMessages')).length, 1)
    const room = await group(c, [a, b])
    const groupMessage = await send(c.api, room.path, message('Lịch thi'))
    assert.equal((await c.api.post(`${room.path}/messages/${groupMessage}/pin`, {})).status, 201)
    const pinNotices = (userId: string) => NotificationModel.countDocuments({ userId, title: /đã ghim một tin nhắn/ })
    await waitFor(async () => await pinNotices(a.id) === 1 && await pinNotices(b.id) === 1)
    assert.equal(await pinNotices(c.id), 0)
  })

  it('[US-53.AC3] người ngoài và người bị chặn không tải được tệp đính kèm', async () => {
    const [a, b, outsider] = await trio()
    const chat = await direct(a, b)
    const attachment = await ChatAttachmentModel.create({
      ownerId: a.id, conversationType: 'direct', conversationId: chat.id, publicId: 'p', resourceType: 'raw',
      url: 'https://files.example.test/p', originalName: 'de.pdf', mimeType: 'application/pdf', sizeBytes: 10,
    })
    const download = (client: ApiClient) => client.get(`/chat/attachments/${attachment._id}`)
    assert.equal((await download(outsider.api)).status, 403)
    await b.api.post('/chat/blocked-users', { userId: a.id })
    assert.equal((await download(a.api)).status, 403)
  })

  it('[US-54.AC1][US-54.AC2][US-54.AC3] thêm thành viên; từ chối yêu cầu tham gia; phó nhóm không xóa được phó nhóm', async () => {
    const [owner, deputy, second] = await trio()
    const room = await group(owner, [deputy, second])
    const [friendUser, stranger, applicant] = await trio()
    await befriend(owner, friendUser)
    const added = await owner.api.post(`${room.path}/members`, { participantIds: [friendUser.id, stranger.id] })
    assert.ok(added.status < 300, added.text)
    assert.equal(await ChatGroupMemberModel.countDocuments({ groupId: room.id, userId: friendUser.id }), 1)
    assert.equal(await ChatGroupInvitationModel.countDocuments({ groupId: room.id, inviteeId: stranger.id, status: 'pending' }), 1)
    for (const member of [deputy, second]) {
      assert.equal((await owner.api.patch(`${room.path}/members/${member.id}`, { role: 'manager' })).status, 200)
    }
    assert.equal((await deputy.api.delete(`${room.path}/members/${second.id}`)).status, 403)
    await owner.api.patch(room.path, { requireJoinApproval: true })
    const invite = await owner.api.post(`${room.path}/invite-links`, {})
    const token = new URL(invite.body.data.invite.url).pathname.split('/').at(-1) as string
    assert.equal((await applicant.api.post(`/chat/group-invitations/${token}/membership`, {})).status, 202)
    const requestId = (await owner.api.get(room.path)).body.data.group.joinRequests[0].id as string
    const rejected = await deputy.api.post(`${room.path}/join-requests/${requestId}/reject`, {})
    assert.equal(rejected.status, 200, rejected.text)
    assert.equal(rejected.body.data.group.joinRequests.length, 0)
    assert.equal(await ChatGroupMemberModel.countDocuments({ groupId: room.id, userId: applicant.id }), 0)
  })

  it('[US-57.AC1] tìm người với từ khóa 1 đến 254 ký tự; hồ sơ tuân theo quyền riêng tư từng trường', async () => {
    const [viewer, target] = await Promise.all([person(), person()])
    const search = (query: string) => viewer.api.get(`/chat/friend-candidates?q=${encodeURIComponent(query)}`)
    assert.equal((await search('a'.repeat(254))).status, 200)
    assert.equal((await search('a'.repeat(255))).status, 422)
    assert.equal((await search('')).status, 422)
    await UserModel.updateOne({ _id: target.id }, { $set: { phone: '0912345678', gender: 'female', dateOfBirth: new Date('2004-05-06') } })
    const profile = async () => (await viewer.api.get(`/chat/users/${target.id}/profile`)).text
    for (const [visibility, shown] of [['everyone', true], ['private', false]] as const) {
      const result = await target.api.patch('/chat/preferences', {
        phoneVisibility: visibility, genderVisibility: visibility, dateOfBirthVisibility: visibility,
      })
      assert.equal(result.status, 200, result.text)
      const text = await profile()
      assert.deepEqual([text.includes('0912345678'), text.includes('female'), text.includes('2004-05-06')], [shown, shown, shown], text)
    }
  })

  it('[US-57.AC2][US-57.AC3][US-57.AC4] lời mời hiện ở Đã gửi và Đã nhận; thu hồi, từ chối; đã là bạn thì không mời lại', async () => {
    const [a, b] = await Promise.all([person(), person()])
    const invite = () => a.api.post('/chat/friend-requests', { identifier: b.email })
    const directions = async (client: ApiClient) => (await listOf(client, '/chat/friend-requests', 'requests')).map((item) => item.direction)
    const first = await invite()
    assert.equal(first.status, 201, first.text)
    assert.deepEqual([await directions(a.api), await directions(b.api)], [['outgoing'], ['incoming']])
    assert.equal((await a.api.delete(`/chat/sent-friend-requests/${first.body.data.request.id}`)).status, 200)
    assert.deepEqual(await directions(b.api), [])
    const second = await invite()
    assert.equal((await b.api.delete(`/chat/received-friend-requests/${second.body.data.request.id}`)).status, 200)
    assert.deepEqual(await directions(a.api), [])
    await befriend(a, b)
    assert.equal((await invite()).status, 409)
  })

  it('[US-58.AC1] chặn làm ẩn cuộc trò chuyện, ẩn khỏi tìm kiếm và không thêm được vào nhóm mới', async () => {
    const [a, b, c] = await trio()
    const chat = await direct(a, b)
    await befriend(a, c)
    await send(b.api, chat.path, message('Xin chào'))
    assert.equal((await a.api.post('/chat/blocked-users', { userId: b.id })).status, 201)
    assert.ok(!(await listOf(a.api, '/chat/direct-conversations', 'conversations')).some((item) => item.id === chat.id))
    const found = await listOf(b.api, `/chat/friend-candidates?q=${encodeURIComponent(a.username)}`, 'users')
    assert.ok(!found.some((item) => item.id === a.id))
    assert.equal((await a.api.post('/chat/groups', { name: 'Mới', participantIds: [b.id, c.id] })).status, 403)
  })

  it('[US-59.AC2][US-59.AC3] không sửa được tin đã bị quản trị viên gỡ và tin bình chọn', async () => {
    const [a, b, c] = await trio()
    const room = await group(a, [b, c])
    const removed = await send(a.api, room.path, message('Vi phạm'))
    await adminReportsRepository.markTargetMessageDeleted('group_message', removed)
    const poll = await send(a.api, room.path, message('', { poll: { question: 'Đi đâu?', options: ['A', 'B'], allowsMultiple: false } }))
    for (const id of [removed, poll]) {
      const result = await a.api.patch(`${room.path}/messages/${id}`, { content: 'Sửa' })
      assert.ok(result.status >= 400 && result.status < 500, result.text)
    }
    assert.notEqual((await ChatMessageModel.findById(removed).lean())?.content, 'Sửa')
  })

  it('[US-60.AC1][US-65.AC3] thu hồi thăm dò gỡ luôn bình chọn và không bỏ phiếu được nữa', async () => {
    const [a, b, c] = await trio()
    const room = await group(a, [b, c])
    const id = await send(a.api, room.path, message('', { poll: { question: 'Chọn?', options: ['A', 'B'], allowsMultiple: false } }))
    const vote = () => b.api.put(`${room.path}/messages/${id}/poll/votes`, { optionIds: ['opt_1'] })
    assert.equal((await vote()).status, 200)
    assert.equal((await a.api.delete(`${room.path}/messages/${id}`)).status, 200)
    const seen = (await listOf(c.api, `${room.path}/messages`, 'messages')).find((item) => item.id === id)
    assert.equal(seen?.content, 'Tin nhắn đã được thu hồi.')
    assert.ok(!seen?.poll, JSON.stringify(seen))
    assert.ok((await vote()).status >= 400)
  })

  it('[US-61.AC1] xóa phía tôi ẩn khỏi lịch sử, tin ghim và số chưa đọc của riêng người xóa', async () => {
    const [a, b, c] = await trio()
    const room = await group(a, [b, c])
    const id = await send(a.api, room.path, message('Chỉ ẩn phía tôi'))
    await a.api.post(`${room.path}/messages/${id}/pin`, {})
    const view = async (user: Person) => ({
      history: (await listOf(user.api, `${room.path}/messages`, 'messages')).some((item) => item.id === id),
      pinned: (await listOf(user.api, `${room.path}/pinned-messages`, 'pinnedMessages')).length,
      unread: (await listOf(user.api, '/chat/groups', 'groups')).find((item) => item.id === room.id)?.unreadCount,
    })
    assert.equal((await b.api.delete(`${room.path}/messages/${id}/me`)).status, 200)
    assert.deepEqual(await view(b), { history: false, pinned: 0, unread: 0 })
    assert.deepEqual(await view(c), { history: true, pinned: 1, unread: 1 })
  })

  it('[US-64.AC3] người tạo thăm dò và phó nhóm đóng được thăm dò', async () => {
    const [owner, creator, deputy] = await trio()
    const room = await group(owner, [creator, deputy])
    await owner.api.patch(`${room.path}/members/${deputy.id}`, { role: 'manager' })
    for (const closer of [creator, deputy]) {
      const id = await send(creator.api, room.path, message('', { poll: { question: 'Đóng?', options: ['A', 'B'], allowsMultiple: false } }))
      const result = await closer.api.post(`${room.path}/messages/${id}/poll/close`, {})
      assert.equal(result.status, 200, result.text)
      assert.ok((await owner.api.put(`${room.path}/messages/${id}/poll/votes`, { optionIds: ['opt_1'] })).status >= 400)
    }
  })

  it('[US-68.AC2] từ chối lời mời vào nhóm: lời mời biến khỏi danh sách, nhóm vẫn hoạt động', async () => {
    const [owner, member, stranger] = await trio()
    await befriend(owner, member)
    const created = await owner.api.post('/chat/groups', { name: 'Có người từ chối', participantIds: [member.id, stranger.id] })
    const id = created.body.data.group.id as string
    const invitations = await listOf(stranger.api, '/chat/group-invitations', 'invitations')
    assert.equal(invitations.length, 1)
    assert.equal((await stranger.api.delete(`/chat/group-invitations/${String(invitations[0]?.id)}`)).status, 200)
    assert.equal((await listOf(stranger.api, '/chat/group-invitations', 'invitations')).length, 0)
    assert.equal(await ChatGroupMemberModel.countDocuments({ groupId: id }), 2)
    await send(member.api, `/chat/groups/${id}`, message('Vẫn chạy'))
  })

  it('[US-69.AC3] tối đa 3 câu hỏi 200 ký tự, câu trả lời tối đa 500 ký tự', async () => {
    const [owner, a, b] = await trio()
    const room = await group(owner, [a, b])
    const questions = ['1', '2', '3'].map((index) => index.padEnd(200, '?'))
    const set = (joinQuestions: string[]) => owner.api.patch(room.path, { requireJoinApproval: true, joinQuestions })
    assert.equal((await set([...questions, 'bốn'])).status, 422)
    assert.equal((await set(['q'.repeat(201)])).status, 422)
    assert.equal((await set(questions)).status, 200)
    const invite = await owner.api.post(`${room.path}/invite-links`, {})
    const token = new URL(invite.body.data.invite.url).pathname.split('/').at(-1) as string
    const applicant = await person()
    const apply = (length: number) => applicant.api.post(`/chat/group-invitations/${token}/membership`, {
      answers: questions.map((question) => ({ question, answer: 'x'.repeat(length) })),
    })
    assert.equal((await apply(501)).status, 422)
    assert.equal((await apply(500)).status, 202)
  })

  it('[US-62.AC1] tìm kiếm trả tối đa 30 tin, loại tin bị quản trị viên gỡ, giới hạn 60 lượt mỗi phút', async () => {
    const [a, b, c] = await trio()
    const room = await group(a, [b, c])
    const sender = new Types.ObjectId(a.id)
    const template = (await ChatMessageModel.findById(await send(a.api, room.path, message('mốctìm 0'))).lean())!
    await ChatMessageModel.collection.insertMany(Array.from({ length: 34 }, (_, index) => ({
      ...template, _id: new Types.ObjectId(), senderId: sender, clientMessageId: randomUUID(), content: `mốctìm ${index + 1}`,
      ...(index === 33 ? { content: 'mốcgỡ', isDeletedByAdmin: true } : {}),
    })))
    const search = (query: string) => b.api.get(`/chat/messages?q=${encodeURIComponent(query)}`)
    assert.equal((await search('mốctìm')).body.data.messages.length, 30)
    assert.equal((await search('mốcgỡ')).body.data.messages.length, 0)
    let limited = 0
    for (let index = 0; index < 62 && limited !== 429; index += 1) limited = (await search('mốc')).status
    assert.equal(limited, 429)
  })
})
