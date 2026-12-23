import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import { ChatGroupInvitationModel } from '@/modules/chat/models/chat-group-invitation.model.js'
import { ChatGroupMemberModel } from '@/modules/chat/models/chat-group-member.model.js'
import { ChatMessageModel } from '@/modules/chat/models/chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { befriend, waitFor } from '../support/fixtures.js'

const message = (content: string, extra: Record<string, unknown> = {}) => ({ content, clientMessageId: randomUUID(), ...extra })

describe('API trò chuyện (HTTP thật + MongoDB thật)', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let friend: SeededUser
  let friend2: SeededUser
  let stranger: SeededUser
  let asOwner: ApiClient
  let asFriend: ApiClient
  let asFriend2: ApiClient
  let asStranger: ApiClient
  let groupId = ''

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    ;[owner, friend, friend2, stranger] = [await seedUser(), await seedUser(), await seedUser(), await seedUser()]
    ;[asOwner, asFriend, asFriend2, asStranger] = [owner, friend, friend2, stranger]
      .map((user) => clientFor(server.baseUrl, user)) as [ApiClient, ApiClient, ApiClient, ApiClient]
    await befriend(owner, friend)
    await befriend(owner, friend2)
    const created = await asOwner.post('/chat/groups', { name: 'Nhóm học', participantIds: [friend.id, friend2.id] })
    assert.equal(created.status, 201, created.text)
    groupId = created.body.data.group.id
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const send = async (client: ApiClient, body: Record<string, unknown>): Promise<string> => {
    const sent = await client.post(`/chat/groups/${groupId}/messages`, body)
    assert.equal(sent.status, 201, sent.text)
    return sent.body.data.message.id as string
  }

  it('[US-47.AC1][US-47.AC3][US-47.AC4] tạo nhóm: bạn vào thẳng, người lạ nhận lời mời, dữ liệu sai và người bị chặn bị từ chối', async () => {
    const created = await asOwner.post('/chat/groups', { name: 'N'.repeat(100), participantIds: [friend.id, stranger.id] })
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.group.id as string
    const members = await ChatGroupMemberModel.find({ groupId: id }).lean()
    assert.deepEqual(members.map((item) => [String(item.userId), item.role]).sort(), [[owner.id, 'owner'], [friend.id, 'member']].sort())
    assert.equal(await ChatGroupInvitationModel.countDocuments({ groupId: id, inviteeId: stranger.id, status: 'pending' }), 1)
    const invalid = await asOwner.post('/chat/groups', { name: 'N'.repeat(101), participantIds: [friend.id] })
    assert.equal(invalid.status, 422)
    assert.deepEqual(Object.keys(invalid.body.fieldErrors).sort(), ['name', 'participantIds'])
    const blocker = await seedUser()
    assert.equal((await clientFor(server.baseUrl, blocker).post('/chat/blocked-users', { userId: owner.id })).status, 201)
    const blocked = await asOwner.post('/chat/groups', { name: 'Bị chặn', participantIds: [friend.id, blocker.id] })
    assert.ok(blocked.status >= 400 && blocked.status < 500, blocked.text)
  })

  it('[US-48.AC1][US-48.AC2][US-48.AC3][US-48.AC4] chat trực tiếp: bạn bè, tự nhắn, người lạ và phân trang 30 tin', async () => {
    const conversation = await FriendshipModel.findOne({ $or: [{ userAId: owner.id, userBId: friend.id }, { userAId: friend.id, userBId: owner.id }] }).lean()
    const path = `/chat/direct-conversations/${String(conversation?._id)}/messages`
    for (let index = 0; index < 31; index += 1) assert.equal((await asOwner.post(path, message(`Tin ${index}`))).status, 201)
    const first = await asFriend.get(path)
    assert.equal(first.body.data.messages.length, 30)
    const older = await asFriend.get(`${path}?cursor=${encodeURIComponent(first.body.data.nextCursor)}`)
    assert.deepEqual(older.body.data.messages.map((item: { content: string }) => item.content), ['Tin 0'])
    assert.equal(older.body.data.nextCursor, null)
    assert.ok((await asStranger.get(path)).status >= 403)
    assert.ok((await asStranger.post(path, message('chen vào'))).status >= 403)
    const self = await asOwner.post('/chat/direct-conversations/self', {})
    assert.equal(self.status, 200, self.text)
    assert.equal((await asOwner.post(`/chat/direct-conversations/${self.body.data.conversation.id}/messages`, message('Ghi nhớ'))).status, 201)
  })

  it('[US-49.AC1][US-49.AC2][US-49.AC3][US-49.AC5] nhóm: 5000/5001 ký tự, trả lời, nhắc tên, cảm xúc thay thế, người ngoài bị từ chối', async () => {
    const first = await send(asOwner, message('a'.repeat(5_000)))
    assert.equal((await asOwner.post(`/chat/groups/${groupId}/messages`, message('a'.repeat(5_001)))).status, 422)
    const reply = await send(asFriend, message(`@${friend2.fullName} xem nhé`, { replyToMessageId: first, mentionUserIds: [friend2.id] }))
    assert.equal(String((await ChatMessageModel.findById(reply).lean())?.replyToMessageId), first)
    await waitFor(async () => Boolean(await NotificationModel.exists({ userId: friend2.id, type: 'chat_mention' })))
    const react = (emoji: string) => asFriend.put(`/chat/groups/${groupId}/messages/${first}/reaction`, { emoji })
    const stored = async () => (await ChatMessageModel.findById(first).lean())?.reactions.map((item) => item.emoji)
    assert.equal((await react('👍')).status, 200)
    assert.equal((await react('❤️')).status, 200)
    assert.deepEqual(await stored(), ['❤️'])
    await react('❤️')
    assert.deepEqual(await stored(), [])
    assert.equal((await react('🔥')).status, 422)
    assert.ok((await asStranger.post(`/chat/groups/${groupId}/messages`, message('lạ'))).status >= 403)
  })

  it('[US-50.AC1][US-50.AC3][US-50.AC4] chỉ trưởng/phó nhóm ghim và bỏ ghim, tin gốc vẫn còn', async () => {
    const id = await send(asFriend, message('Quan trọng'))
    const pin = `/chat/groups/${groupId}/messages/${id}/pin`
    assert.equal((await asFriend.post(pin, {})).status, 403)
    assert.equal((await asOwner.post(pin, {})).status, 201)
    const pinned = async () => (await asFriend.get(`/chat/groups/${groupId}/pinned-messages`)).body.data.pinnedMessages.length
    assert.equal(await pinned(), 1)
    assert.equal((await asFriend.delete(pin)).status, 403)
    assert.equal((await asOwner.delete(pin)).status, 200)
    assert.equal(await pinned(), 0)
    assert.equal((await ChatMessageModel.findById(id).lean())?.content, 'Quan trọng')
  })

  it('[US-59.AC1][US-59.AC2][US-59.AC3][US-60.AC1][US-60.AC2][US-60.AC3] sửa và thu hồi: đúng tác giả, đúng mốc 12 giờ', async () => {
    const id = await send(asFriend, message('Bản đầu'))
    const path = `/chat/groups/${groupId}/messages/${id}`
    assert.ok([403, 404].includes((await asFriend2.patch(path, { content: 'Mạo danh' })).status))
    assert.equal((await asFriend.patch(path, { content: '  ' })).status, 422)
    const edited = await asFriend.patch(path, { content: 'Bản sửa' })
    assert.equal(edited.status, 200)
    assert.equal(edited.body.data.message.isEdited, true)
    assert.ok([403, 404].includes((await asFriend2.delete(path)).status))
    await ChatMessageModel.collection.updateOne({ _id: (await ChatMessageModel.findById(id))!._id }, { $set: { createdAt: new Date(Date.now() - 12 * 3_600_000 - 60_000) } })
    const late = await asFriend.delete(path)
    assert.ok(late.status >= 400 && late.status < 500)
    const fresh = await send(asFriend, message('Sẽ thu hồi'))
    await asOwner.post(`/chat/groups/${groupId}/messages/${fresh}/pin`, {})
    await asOwner.put(`/chat/groups/${groupId}/messages/${fresh}/reaction`, { emoji: '👍' })
    const recalled = await asFriend.delete(`/chat/groups/${groupId}/messages/${fresh}`)
    assert.equal(recalled.status, 200, recalled.text)
    assert.equal(recalled.body.data.message.content, 'Tin nhắn đã được thu hồi.')
    const stored = await ChatMessageModel.findById(fresh).lean()
    assert.deepEqual([stored?.isRecalled, stored?.isPinned, stored?.reactions.length], [true, false, 0])
    assert.ok((await asFriend.patch(`/chat/groups/${groupId}/messages/${fresh}`, { content: 'x' })).status >= 400)
  })

  it('[US-61.AC1][US-62.AC1] xóa phía tôi và tìm kiếm: chỉ ẩn với người xóa, loại tin thu hồi, không lộ cho người ngoài', async () => {
    const id = await send(asOwner, message('từkhóađộcnhất một'))
    const recalled = await send(asOwner, message('từkhóađộcnhất hai'))
    await asOwner.delete(`/chat/groups/${groupId}/messages/${recalled}`)
    const search = async (client: ApiClient) => (await client.get(`/chat/messages?q=${encodeURIComponent('từkhóađộcnhất')}`)).body.data.messages.length as number
    assert.equal(await search(asFriend), 1)
    assert.equal((await asFriend.delete(`/chat/groups/${groupId}/messages/${id}/me`)).status, 200)
    assert.deepEqual([await search(asFriend), await search(asFriend2), await search(asStranger)], [0, 1, 0])
    assert.equal((await asOwner.get(`/chat/messages?q=${'a'.repeat(255)}`)).status, 422)
  })

  it('[US-64.AC1][US-64.AC2][US-64.AC3][US-65.AC1][US-65.AC3] thăm dò: biên dữ liệu, đổi/bỏ phiếu và đóng', async () => {
    const poll = (question: string, options: string[]) => asOwner.post(`/chat/groups/${groupId}/messages`, message('', { poll: { question, options, allowsMultiple: false } }))
    for (const [question, options] of [
      ['', ['A', 'B']], ['q'.repeat(201), ['A', 'B']], ['Q', ['A']], ['Q', Array.from({ length: 11 }, (_, index) => `${index}`)], ['Q', ['A', 'b'.repeat(121)]],
    ] as Array<[string, string[]]>) {
      const result = await poll(question, options)
      assert.equal(result.status, 422)
      assert.ok(result.body.fieldErrors.poll)
    }
    const created = await poll('q'.repeat(200), Array.from({ length: 10 }, (_, index) => `${index}`.padEnd(120, 'x')))
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.message.id as string
    const vote = (optionIds: string[]) => asFriend.put(`/chat/groups/${groupId}/messages/${id}/poll/votes`, { optionIds })
    const voted = async () => (await ChatMessageModel.findById(id).lean())?.poll?.options.filter((option) => option.voterIds.length).map((option) => option.id)
    assert.equal((await vote(['opt_1'])).status, 200)
    assert.equal((await vote(['opt_2'])).status, 200)
    assert.deepEqual(await voted(), ['opt_2'])
    assert.equal((await vote([])).status, 200)
    assert.deepEqual(await voted(), [])
    assert.equal((await asFriend.post(`/chat/groups/${groupId}/messages/${id}/poll/close`, {})).status, 403)
    assert.equal((await asOwner.post(`/chat/groups/${groupId}/messages/${id}/poll/close`, {})).status, 200)
    assert.ok((await vote(['opt_1'])).status >= 400)
    assert.deepEqual(await voted(), [])
  })

  it('[US-64.AC2] thăm dò có phương án trùng bị từ chối', async () => {
    const result = await asOwner.post(`/chat/groups/${groupId}/messages`, message('', { poll: { question: 'Trùng?', options: ['A', 'a', 'B'], allowsMultiple: false } }))
    assert.equal(result.status, 422)
    assert.match(result.body.fieldErrors.poll, /trùng/)
  })

  it('[US-54.AC1][US-54.AC3][US-54.AC4][US-55.AC1][US-55.AC3][US-56.AC1][US-56.AC3] quản lý nhóm theo vai trò', async () => {
    const created = await asOwner.post('/chat/groups', { name: 'Vai trò', participantIds: [friend.id, friend2.id] })
    const path = `/chat/groups/${created.body.data.group.id}`
    assert.equal((await asFriend.patch(path, { name: 'Chiếm' })).status, 403)
    assert.equal((await asOwner.patch(path, { name: 'Tên mới', description: 'd'.repeat(500) })).status, 200)
    assert.equal((await asOwner.patch(path, { description: 'd'.repeat(501) })).status, 422)
    assert.equal((await asOwner.patch(`${path}/members/${friend.id}`, { role: 'manager' })).status, 200)
    assert.equal((await asFriend.delete(`${path}/members/${owner.id}`)).status, 403)
    assert.equal((await asFriend.delete(`${path}/members/${friend2.id}`)).status, 200)
    assert.ok((await asOwner.delete(`${path}/members/me`)).status >= 400)
    assert.equal((await asOwner.patch(`${path}/members/${friend.id}`, { role: 'owner' })).status, 200)
    const roles = Object.fromEntries((await ChatGroupMemberModel.find({ groupId: created.body.data.group.id }).lean()).map((item) => [String(item.userId), item.role]))
    assert.deepEqual(roles, { [owner.id]: 'manager', [friend.id]: 'owner' })
    assert.equal((await asOwner.delete(`${path}/members/me`)).status, 200)
  })

  it('[US-69.AC1][US-69.AC2][US-69.AC3][US-69.AC4][US-54.AC2] liên kết mời: tạo mới thu hồi cũ, tham gia thẳng, duyệt có câu hỏi, tắt', async () => {
    const link = async () => {
      const result = await asOwner.post(`/chat/groups/${groupId}/invite-links`, {})
      assert.equal(result.status, 201, result.text)
      const remaining = Date.parse(result.body.data.invite.expiresAt) - Date.now()
      assert.ok(Math.abs(remaining - 7 * 86_400_000) < 60_000)
      return new URL(result.body.data.invite.url).pathname.split('/').at(-1) as string
    }
    const old = await link()
    const current = await link()
    const [joiner, applicant] = [await seedUser(), await seedUser()]
    const [asJoiner, asApplicant] = [clientFor(server.baseUrl, joiner), clientFor(server.baseUrl, applicant)]
    assert.ok((await asJoiner.post(`/chat/group-invitations/${old}/membership`, {})).status >= 400)
    assert.equal((await asJoiner.post(`/chat/group-invitations/${current}/membership`, {})).status, 201)
    await asOwner.patch(`/chat/groups/${groupId}`, { requireJoinApproval: true, joinQuestions: ['Bạn học lớp nào?'] })
    assert.equal((await asApplicant.post(`/chat/group-invitations/${current}/membership`, { answers: [] })).status, 422)
    assert.equal((await asApplicant.post(`/chat/group-invitations/${current}/membership`, { answers: [{ question: 'Bạn học lớp nào?', answer: 'SE01' }] })).status, 202)
    assert.equal(await ChatGroupMemberModel.countDocuments({ groupId, userId: applicant.id }), 0)
    const detail = await asOwner.get(`/chat/groups/${groupId}`)
    const requestId = detail.body.data.group.joinRequests[0].id as string
    assert.equal((await asFriend.post(`/chat/groups/${groupId}/join-requests/${requestId}/approve`, {})).status, 403)
    assert.ok((await asOwner.post(`/chat/groups/${groupId}/join-requests/${requestId}/approve`, {})).status < 300)
    assert.equal(await ChatGroupMemberModel.countDocuments({ groupId, userId: applicant.id }), 1)
    await asOwner.patch(`/chat/groups/${groupId}`, { inviteLinksEnabled: false })
    assert.ok((await clientFor(server.baseUrl, await seedUser()).post(`/chat/group-invitations/${current}/membership`, {})).status >= 400)
  })

  it('[US-57.AC2][US-57.AC3][US-57.AC4][US-58.AC1][US-58.AC2][US-58.AC3] kết bạn và chặn', async () => {
    const [a, b] = [await seedUser(), await seedUser()]
    const [asA, asB] = [clientFor(server.baseUrl, a), clientFor(server.baseUrl, b)]
    assert.ok((await asA.post('/chat/friend-requests', { identifier: a.email })).status >= 400)
    const request = await asA.post('/chat/friend-requests', { identifier: b.username })
    assert.equal(request.status, 201, request.text)
    assert.equal((await asA.post('/chat/friend-requests', { identifier: b.email })).status, 409)
    const requestId = String((await FriendshipModel.findOne({ requestedById: a.id }).lean())?._id)
    assert.ok((await asA.post(`/chat/friend-requests/${requestId}/acceptance`, {})).status >= 400)
    assert.equal((await asB.post(`/chat/friend-requests/${requestId}/acceptance`, {})).status, 200)
    assert.equal((await FriendshipModel.findById(requestId).lean())?.status, 'accepted')
    assert.ok((await asB.post('/chat/blocked-users', { userId: b.id })).status >= 400)
    assert.equal((await asB.post('/chat/blocked-users', { userId: a.id })).status, 201)
    assert.equal(await FriendshipModel.countDocuments({ _id: requestId }), 0)
    assert.ok((await asA.get(`/chat/users/${b.id}/profile`)).status >= 403)
    assert.ok((await asA.post('/chat/friend-requests', { identifier: b.email })).status >= 400)
    assert.equal((await asB.delete(`/chat/blocked-users/${a.id}`)).status, 200)
    assert.equal((await asA.get('/chat/friendships')).body.data.friends.length, 0)
  })

  it('[US-57.AC1][US-67.AC2] hồ sơ chỉ hiện trường được phép theo mức riêng tư', async () => {
    const email = async (viewer: ApiClient) => (await viewer.get(`/chat/users/${friend.id}/profile`)).text.includes(friend.email)
    for (const [visibility, forFriend, forStranger] of [['everyone', true, true], ['friends', true, false], ['private', false, false]] as const) {
      assert.equal((await asFriend.patch('/chat/preferences', { emailVisibility: visibility })).status, 200)
      assert.deepEqual([await email(asOwner), await email(asStranger)], [forFriend, forStranger], visibility)
    }
  })

  it('[US-66.AC1][US-66.AC2][US-66.AC3] báo cáo tin: gộp người báo cáo, bắt mô tả, chống trùng và tự báo cáo', async () => {
    const id = await send(asFriend, message('Nội dung xấu'))
    const report = (client: ApiClient, extra: Record<string, unknown> = {}) =>
      client.post('/chat/messages/report', { targetType: 'group_message', messageId: id, reasonCategory: 'spam', ...extra })
    assert.equal((await report(asOwner)).status, 201)
    assert.equal((await report(asFriend2, { reasonCategory: 'other', description: 'tệ' })).status, 400)
    assert.equal((await report(asFriend2, { reasonCategory: 'other', description: 'Rất tệ' })).status, 201)
    const stored = await ViolationReportModel.find({ targetId: id }).lean()
    assert.deepEqual([stored.length, stored[0]?.reportCount, stored[0]?.status], [1, 2, 'pending'])
    assert.ok((await report(asOwner)).status >= 400)
    assert.ok((await report(asFriend)).status >= 400)
  })
})
