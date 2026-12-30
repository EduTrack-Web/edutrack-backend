import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { befriend } from '../support/fixtures.js'

describe('Lời mời kết bạn và lời mời nhóm gửi tới người lạ', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer(0, true)
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const pair = async (): Promise<[SeededUser, SeededUser, ApiClient, ApiClient]> => {
    const [first, second] = [await seedUser(), await seedUser()]
    return [first, second, clientFor(server.baseUrl, first), clientFor(server.baseUrl, second)]
  }
  const unseen = async (client: ApiClient): Promise<number> => {
    const result = await client.get('/chat/requests/unseen-count')
    assert.equal(result.status, 200, result.text)
    return result.body.data.unseenCount as number
  }
  const requestFriend = async (client: ApiClient, target: SeededUser): Promise<string> => {
    const sent = await client.post('/chat/friend-requests', { identifier: target.email })
    assert.equal(sent.status, 201, sent.text)
    return sent.body.data.request.id as string
  }
  const conversationsOf = async (client: ApiClient) =>
    (await client.get('/chat/direct-conversations')).body.data.conversations as Array<Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any
  const messagesOf = async (client: ApiClient, conversationId: string) =>
    (await client.get(`/chat/direct-conversations/${conversationId}/messages`)).body.data.messages as Array<Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any

  const inviteStranger = async () => {
    const [leader, stranger, asLeader, asStranger] = await pair()
    const friend = await seedUser()
    await befriend(leader, friend)
    const created = await asLeader.post('/chat/groups', { name: 'Nhóm đồ án', participantIds: [friend.id, stranger.id] })
    assert.equal(created.status, 201, created.text)
    const groupId = created.body.data.group.id as string
    const invitationId = created.body.data.group.invitations[0].id as string
    const [conversation] = await conversationsOf(asStranger)
    assert.ok(conversation, 'Người lạ phải thấy cuộc trò chuyện')
    return { leader, stranger, asLeader, asStranger, groupId, invitationId, conversation, conversationId: conversation.id as string }
  }

  it('hướng dẫn gửi tin nhắn chỉ hiện một lần cho mỗi tài khoản', async () => {
    const [, , asFirst, asSecond] = await pair()
    const seen = async (client: ApiClient) => (await client.get('/chat/preferences')).body.data.composerGuideSeen
    assert.equal(await seen(asFirst), false)
    assert.equal((await asFirst.post('/chat/composer-guide/seen', {})).status, 200)
    assert.equal(await seen(asFirst), true)
    assert.equal(await seen(asSecond), false)
    const updated = await asFirst.patch('/chat/preferences', { soundEnabled: false })
    assert.equal(updated.status, 200, updated.text)
    assert.equal(await seen(asFirst), true)
    assert.equal((await asFirst.get('/chat/preferences')).body.data.preferences.soundEnabled, false)
  })

  it('lời mời kết bạn tạo thông báo, tăng số chưa xem; mở trang Lời mời thì về 0', async () => {
    const [sender, receiver, asSender, asReceiver] = await pair()
    const requestId = await requestFriend(asSender, receiver)
    const rows = await NotificationModel.find({ userId: receiver.id, type: 'friend_request' }).lean()
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.isRead, false)
    assert.equal(rows[0]!.link, '/chat/requests')
    assert.equal((rows[0]!.metadata as { requestId?: string }).requestId, requestId)
    assert.ok(rows[0]!.message.includes(sender.fullName))
    assert.equal(await unseen(asReceiver), 1)
    assert.equal(await unseen(asSender), 0)

    assert.equal((await asReceiver.post('/chat/requests/seen')).status, 200)
    assert.equal(await unseen(asReceiver), 0)
    assert.equal(await NotificationModel.countDocuments({ userId: receiver.id, type: 'friend_request', isRead: false }), 0)
    const requests = await asReceiver.get('/chat/friend-requests')
    assert.equal(requests.body.data.requests.length, 1, 'Đã xem nhưng lời mời vẫn còn chờ xử lý')

    const another = await seedUser()
    await requestFriend(clientFor(server.baseUrl, another), receiver)
    assert.equal(await unseen(asReceiver), 1, 'Lời mời đến sau khi đã xem vẫn được đếm')
  })

  it('thu hồi xóa thông báo; gửi lại không để trùng; chấp nhận thì thông báo thành đã đọc', async () => {
    const [, receiver, asSender, asReceiver] = await pair()
    const first = await requestFriend(asSender, receiver)
    assert.equal((await asSender.delete(`/chat/sent-friend-requests/${first}`)).status, 200)
    assert.equal(await NotificationModel.countDocuments({ userId: receiver.id }), 0)
    assert.equal(await unseen(asReceiver), 0)

    const second = await requestFriend(asSender, receiver)
    assert.equal(await NotificationModel.countDocuments({ userId: receiver.id, type: 'friend_request' }), 1)
    assert.equal((await asReceiver.post(`/chat/friend-requests/${second}/acceptance`)).status, 200)
    assert.equal(await NotificationModel.countDocuments({ userId: receiver.id, type: 'friend_request', isRead: false }), 0)
    assert.equal(await unseen(asReceiver), 0)
  })

  it('chặn khi lời mời kết bạn còn chờ thì xóa luôn thông báo, dù ai là người chặn', async () => {
    for (const blocker of ['receiver', 'sender'] as const) {
      const [sender, receiver, asSender, asReceiver] = await pair()
      await requestFriend(asSender, receiver)
      const blocked = blocker === 'receiver'
        ? await asReceiver.post('/chat/blocked-users', { userId: sender.id })
        : await asSender.post('/chat/blocked-users', { userId: receiver.id })
      assert.equal(blocked.status, 201, blocked.text)
      assert.equal(await NotificationModel.countDocuments({ userId: receiver.id, type: 'friend_request' }), 0)
      assert.equal(await unseen(asReceiver), 0)
    }
  })

  it('mời người lạ vào nhóm: họ nhận tin nhắn kèm thẻ mời, một thông báo và một tin chưa đọc', async () => {
    const { stranger, leader, asLeader, asStranger, groupId, invitationId, conversation, conversationId } = await inviteStranger()
    assert.equal(conversation.isStranger, true)
    assert.equal(conversation.participant.id, leader.id)
    assert.equal(conversation.participant.isOnline, false)
    assert.equal(conversation.unreadCount, 1)
    assert.equal(conversation.lastMessage.invitedGroupName, 'Nhóm đồ án')
    const [message] = await messagesOf(asStranger, conversationId)
    assert.deepEqual(message!.groupInvitation, { id: invitationId, groupId, groupName: 'Nhóm đồ án', status: 'pending' })
    assert.equal(await NotificationModel.countDocuments({ userId: stranger.id, type: 'group_invitation' }), 1)
    assert.equal(await unseen(asStranger), 0, 'Đã đếm bằng tin nhắn nên không đếm thêm')
    assert.equal((await conversationsOf(asLeader)).find((item) => item.id === conversationId)?.unreadCount, 0)

    await asLeader.post(`/chat/groups/${groupId}/members`, { participantIds: [stranger.id] })
    assert.equal(await DirectChatMessageModel.countDocuments({ conversationId }), 1, 'Mời lại khi còn chờ không gửi trùng')

    assert.equal((await asStranger.post(`/chat/direct-conversations/${conversationId}/read`)).status, 200)
    assert.equal((await conversationsOf(asStranger))[0]!.unreadCount, 0)
    assert.equal(await NotificationModel.countDocuments({ userId: stranger.id, type: 'group_invitation', isRead: false }), 0)
  })

  it('người lạ và trưởng nhóm chưa kết bạn thì không nhắn, thả cảm xúc hay ghim được', async () => {
    const { asLeader, asStranger, conversationId } = await inviteStranger()
    const [message] = await messagesOf(asStranger, conversationId)
    const base = `/chat/direct-conversations/${conversationId}/messages`
    for (const client of [asLeader, asStranger]) {
      const sent = await client.post(base, { content: 'Chào bạn', clientMessageId: randomUUID() })
      assert.equal(sent.status, 403, sent.text)
      assert.equal(sent.body.code, 'FRIENDSHIP_REQUIRED')
      assert.equal((await client.put(`${base}/${message!.id}/reaction`, { emoji: '👍' })).status, 403)
      assert.equal((await client.post(`${base}/${message!.id}/pin`)).status, 403)
    }
    assert.equal((await asLeader.patch(`${base}/${message!.id}`, { content: 'Sửa' })).status, 409)
    const outsider = clientFor(server.baseUrl, await seedUser())
    assert.equal((await outsider.get(base)).status, 404)
  })

  it('thẻ mời đổi trạng thái khi tham gia, từ chối hoặc bị trưởng nhóm hủy; mời lại gửi thẻ mới', async () => {
    const accepted = await inviteStranger()
    assert.equal((await accepted.asStranger.post(`/chat/group-invitations/${accepted.invitationId}/acceptance`)).status, 201)
    assert.equal((await messagesOf(accepted.asStranger, accepted.conversationId))[0]!.groupInvitation.status, 'accepted')
    assert.equal((await accepted.asStranger.get(`/chat/groups/${accepted.groupId}`)).status, 200)

    const declined = await inviteStranger()
    assert.equal((await declined.asStranger.delete(`/chat/group-invitations/${declined.invitationId}`)).status, 200)
    assert.equal((await messagesOf(declined.asStranger, declined.conversationId))[0]!.groupInvitation.status, 'unavailable')
    const again = await declined.asLeader.post(`/chat/groups/${declined.groupId}/members`, { participantIds: [declined.stranger.id] })
    assert.equal(again.status, 201, again.text)
    const messages = await messagesOf(declined.asStranger, declined.conversationId)
    assert.equal(messages.length, 2)
    assert.equal(messages.filter((item) => item.groupInvitation.status === 'pending').length, 1)

    const cancelled = await inviteStranger()
    const cancel = await cancelled.asLeader.delete(`/chat/groups/${cancelled.groupId}/invitations/${cancelled.invitationId}`)
    assert.equal(cancel.status, 200, cancel.text)
    assert.equal((await messagesOf(cancelled.asStranger, cancelled.conversationId))[0]!.groupInvitation.status, 'unavailable')
    assert.equal(await NotificationModel.countDocuments({ userId: cancelled.stranger.id, type: 'group_invitation' }), 0)
  })

  it('kết bạn từ cuộc trò chuyện người lạ: từ chối giữ nguyên cuộc trò chuyện, chấp nhận thì nhắn được', async () => {
    const { leader, stranger, asLeader, asStranger, conversationId } = await inviteStranger()
    const profile = await asStranger.get(`/chat/users/${leader.id}/profile`)
    assert.equal(profile.body.data.profile?.relation ?? profile.body.data.user?.relation, 'none', profile.text)

    const first = await requestFriend(asStranger, leader)
    assert.deepEqual((await conversationsOf(asLeader)).find((item) => item.id === conversationId)!.friendRequest, { id: first, direction: 'incoming' })
    assert.equal((await asLeader.delete(`/chat/received-friend-requests/${first}`)).status, 200)
    const [kept] = await conversationsOf(asStranger)
    assert.equal(kept!.id, conversationId)
    assert.equal(kept!.isStranger, true)
    assert.equal(kept!.friendRequest, undefined)
    assert.equal((await messagesOf(asStranger, conversationId)).length, 1)

    const second = await requestFriend(asLeader, stranger)
    assert.equal((await asStranger.post(`/chat/friend-requests/${second}/acceptance`)).status, 200)
    const [friends] = await conversationsOf(asStranger)
    assert.equal(friends!.id, conversationId)
    assert.equal(friends!.isStranger, undefined)
    const sent = await asStranger.post(`/chat/direct-conversations/${conversationId}/messages`, { content: 'Chào bạn', clientMessageId: randomUUID() })
    assert.equal(sent.status, 201, sent.text)
    assert.equal(await FriendshipModel.countDocuments({ _id: conversationId, status: 'accepted' }), 1)
  })

  it('mời bạn bè đã kết bạn không tạo cuộc trò chuyện người lạ', async () => {
    const [leader, friend, asLeader, asFriend] = await pair()
    const friend2 = await seedUser()
    await befriend(leader, friend)
    await befriend(leader, friend2)
    assert.equal((await asLeader.post('/chat/groups', { name: 'Nhóm bạn', participantIds: [friend.id, friend2.id] })).status, 201)
    const [conversation] = await conversationsOf(asFriend)
    assert.equal(conversation!.isStranger, undefined)
    assert.equal(await DirectChatMessageModel.countDocuments({ conversationId: conversation!.id }), 0)
  })

  it('ghi chú lưu được nền trắng và nền xanh đậm, từ chối màu lạ', async () => {
    const client = clientFor(server.baseUrl, await seedUser())
    const created = await client.post('/notes', { title: 'Ghi chú thử' })
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.note.id as string
    const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nội dung' }] }] }
    for (const background of ['white', 'navy']) {
      const saved = await client.patch(`/notes/${id}`, { title: 'Màu nền', content, background })
      assert.equal(saved.status, 200, saved.text)
      assert.equal((await client.get(`/notes/${id}`)).body.data.note.background, background)
    }
    assert.equal((await client.patch(`/notes/${id}`, { title: 'Màu nền', content, background: 'black' })).status, 422)
  })
})
