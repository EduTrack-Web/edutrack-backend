import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'

import { DirectChatMessageModel } from '@/modules/chat/models/direct-chat-message.model.js'
import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { befriend } from '../support/fixtures.js'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

describe('Xóa cuộc trò chuyện ở phía mình', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer(0, true)
  })
  after(async () => { await server?.stop(); await dropTestDatabase() })

  const person = async (role?: 'admin'): Promise<{ user: SeededUser; api: ApiClient }> => {
    const user = await seedUser(role ? { role } : {})
    return { user, api: clientFor(server.baseUrl, user) }
  }
  const friends = async () => {
    const [me, friend] = [await person(), await person()]
    const id = await befriend(me.user, friend.user)
    return { me, friend, id, base: `/chat/direct-conversations/${id}` }
  }
  const group = async () => {
    const { me, friend } = await friends()
    const third = await person()
    await befriend(friend.user, third.user)
    const created = await friend.api.post('/chat/groups', { name: 'Nhóm học', participantIds: [me.user.id, third.user.id] })
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.group.id as string
    return { me, friend, id, base: `/chat/groups/${id}` }
  }
  const send = async (api: ApiClient, base: string, content: string, extra: Row = {}): Promise<Row> => {
    const sent = await api.post(`${base}/messages`, { clientMessageId: randomUUID(), content, ...extra })
    assert.equal(sent.status, 201, sent.text)
    return sent.body.data.message
  }
  const texts = async (api: ApiClient, base: string): Promise<string[]> =>
    (await api.get(`${base}/messages`)).body.data.messages.map((item: Row) => item.content)
  const inList = async (api: ApiClient, kind: 'groups' | 'direct-conversations', id: string): Promise<Row | undefined> => {
    const { data } = (await api.get(`/chat/${kind}`)).body
    return (kind === 'groups' ? data.groups : data.conversations).find((item: Row) => item.id === id)
  }
  const found = async (api: ApiClient, query: string): Promise<number> =>
    (await api.get(`/chat/messages?q=${encodeURIComponent(query)}`)).body.data.messages.length
  const dashboardUnread = async (api: ApiClient): Promise<number> =>
    (await api.get('/dashboard/unread-messages')).body.data.totalUnread
  const clear = async (api: ApiClient, base: string) => {
    const result = await api.delete(`${base}/history/me`)
    assert.equal(result.status, 200, result.text)
    return result.body.data as Row
  }

  for (const kind of ['direct-conversations', 'groups'] as const) {
    it(`${kind}: tin cũ mất ở mọi nơi phía mình, người kia vẫn còn đủ`, async () => {
      const { me, friend, id, base } = kind === 'groups' ? await group() : await friends()
      const old = await send(friend.api, base, 'tincuđộcnhất https://vi-du.test/tai-lieu')
      await send(friend.api, base, 'tincuđộcnhất thứ hai')
      assert.equal((await friend.api.post(`${base}/messages/${old.id}/pin`)).status, 201)
      assert.equal((await inList(me.api, kind, id))!.unreadCount, 2)
      assert.equal(await dashboardUnread(me.api), 2)
      assert.equal(await found(me.api, 'tincuđộcnhất'), 2)

      const cleared = await clear(me.api, base)
      assert.equal(cleared.conversationId, id)
      assert.ok(Date.parse(cleared.clearedAt))

      assert.deepEqual(await texts(me.api, base), [])
      assert.equal((await me.api.get(`${base}/pinned-messages`)).body.data.pinnedMessages.length, 0)
      const archive = (await me.api.get(`${base}/archive`)).body.data as Row
      assert.ok(Object.values(archive).every((items) => !Array.isArray(items) || items.length === 0))
      assert.equal(await found(me.api, 'tincuđộcnhất'), 0)
      assert.equal(await dashboardUnread(me.api), 0)
      assert.equal((await me.api.get(`${base}/messages?anchor=${old.id}`)).status, 404)
      const reply = await me.api.post(`${base}/messages`, { clientMessageId: randomUUID(), content: 'trả lời', replyToMessageId: old.id })
      assert.equal(reply.body.code, 'CHAT_REPLY_TARGET_NOT_FOUND')
      const mine = await inList(me.api, kind, id)
      assert.equal(mine!.unreadCount, 0)
      assert.equal(mine!.lastMessage, undefined)
      assert.equal(mine!.isHidden, kind === 'groups' ? undefined : true)

      assert.equal((await texts(friend.api, base)).length, 2)
      assert.equal((await friend.api.get(`${base}/pinned-messages`)).body.data.pinnedMessages.length, 1)
      assert.equal(await found(friend.api, 'tincuđộcnhất'), 2)
      assert.equal((await inList(friend.api, kind, id))!.isHidden, undefined)

      const next = await send(friend.api, base, 'tin mới', { replyToMessageId: old.id })
      const shown = await inList(me.api, kind, id)
      assert.equal(shown!.isHidden, undefined)
      assert.equal(shown!.unreadCount, 1)
      assert.equal(shown!.lastMessage.content, 'tin mới')
      assert.deepEqual(await texts(me.api, base), ['tin mới'])
      const [mineView] = (await me.api.get(`${base}/messages`)).body.data.messages as Row[]
      assert.deepEqual(mineView!.replyTo, { id: old.id, isUnavailable: true })
      assert.equal(mineView!.id, next.id)

      await clear(me.api, base)
      assert.deepEqual(await texts(me.api, base), [])
    })
  }

  it('không báo đã xem cho người kia, không đổi thứ tự danh sách, không mất quan hệ bạn bè', async () => {
    const { me, friend, id, base } = await friends()
    await send(friend.api, base, 'xin chào')
    const before = await FriendshipModel.findById(id).lean()
    await clear(me.api, base)
    const row = await FriendshipModel.findById(id).lean()
    assert.equal(row!.updatedAt.getTime(), before!.updatedAt.getTime())
    assert.equal(row!.status, 'accepted')
    assert.equal((await inList(friend.api, 'direct-conversations', id))!.participantLastReadAt, undefined)
    assert.equal((await me.api.get('/chat/friendships')).body.data.friends.length, 1)
    assert.equal((await me.api.get(base)).status, 200)
  })

  it('cuộc trò chuyện chưa có tin và cuộc trò chuyện với chính mình cũng ẩn được, tự nhắn thì hiện lại', async () => {
    const { me, id, base } = await friends()
    await clear(me.api, base)
    assert.equal((await inList(me.api, 'direct-conversations', id))!.isHidden, true)

    const self = (await me.api.post('/chat/direct-conversations/self', {})).body.data.conversation.id as string
    const selfBase = `/chat/direct-conversations/${self}`
    await send(me.api, selfBase, 'việc cần nhớ')
    await clear(me.api, selfBase)
    assert.equal((await inList(me.api, 'direct-conversations', self))!.isHidden, true)
    await send(me.api, selfBase, 'việc mới')
    assert.equal((await inList(me.api, 'direct-conversations', self))!.isHidden, undefined)
    assert.deepEqual(await texts(me.api, selfBase), ['việc mới'])
  })

  it('người lạ mời vào nhóm: xóa cuộc trò chuyện vẫn còn lời mời đang chờ', async () => {
    const [leader, invitee, another] = [await person(), await person(), await person()]
    assert.equal((await leader.api.post('/chat/groups', { name: 'Nhóm lạ', participantIds: [invitee.user.id, another.user.id] })).status, 201)
    const [conversation] = (await invitee.api.get('/chat/direct-conversations')).body.data.conversations as Row[]
    await clear(invitee.api, `/chat/direct-conversations/${conversation!.id}`)
    assert.equal((await inList(invitee.api, 'direct-conversations', conversation!.id))!.isHidden, true)
    assert.equal((await invitee.api.get('/chat/group-invitations')).body.data.invitations.length, 1)
  })

  it('tin đã báo cáo vẫn còn cho quản trị viên', async () => {
    const { me, friend, base } = await friends()
    const bad = await send(friend.api, base, 'nội dung vi phạm')
    const reported = await me.api.post('/chat/messages/report', {
      targetType: 'direct_message', messageId: bad.id, reasonCategory: 'spam',
    })
    assert.ok(reported.status < 300, reported.text)
    await clear(me.api, base)
    const admin = await person('admin')
    const reports = await admin.api.get('/admin/reports?status=pending')
    assert.ok(reports.text.includes('nội dung vi phạm'))
    assert.equal(await DirectChatMessageModel.countDocuments({ _id: bad.id }), 1)
  })

  it('người ngoài và người đã rời nhóm không xóa được; thiếu CSRF bị từ chối', async () => {
    const { me, base } = await friends()
    const outsider = await person()
    assert.equal((await outsider.api.delete(`${base}/history/me`)).status, 404)
    assert.equal((await me.api.call('DELETE', `${base}/history/me`, undefined, { csrf: false })).status, 403)
    const team = await group()
    assert.equal((await outsider.api.delete(`${team.base}/history/me`)).status, 403)
    assert.equal((await team.me.api.delete(`${team.base}/members/me`)).status, 200)
    assert.equal((await team.me.api.delete(`${team.base}/history/me`)).status, 403)
    assert.equal((await me.api.delete('/chat/direct-conversations/khong-hop-le/history/me')).status, 404)
  })
})
