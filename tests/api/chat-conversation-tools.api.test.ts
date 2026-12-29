import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { after, before, describe, it, mock } from 'node:test'

import { ViolationReportModel } from '@/modules/admin/models/violation-report.model.js'
import { ChatGroupModel } from '@/modules/chat/models/chat-group.model.js'
import { chatAttachmentStorageService } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { NotificationModel } from '@/modules/notifications/models/notification.model.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'
import { befriend } from '../support/fixtures.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const png = () => new Blob([PNG], { type: 'image/png' })
const pdf = () => new Blob([new TextEncoder().encode('%PDF-1.4 tai lieu')], { type: 'application/pdf' })
const tokenOf = (result: { body: { data: { invite: { url: string } } } }) => result.body.data.invite.url.split('/').at(-1)!

describe('Công cụ trong cuộc trò chuyện', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let owner: SeededUser
  let manager: SeededUser
  let member: SeededUser
  let other: SeededUser
  let outsider: SeededUser
  let admin: SeededUser
  const as = {} as Record<'owner' | 'manager' | 'member' | 'other' | 'outsider' | 'admin', ApiClient>
  const savedAvatars: string[] = []

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer(0, true)
    owner = await seedUser(); manager = await seedUser(); member = await seedUser(); other = await seedUser(); outsider = await seedUser()
    admin = await seedUser({ role: 'admin' })
    for (const [key, user] of Object.entries({ owner, manager, member, other, outsider, admin })) {
      as[key as keyof typeof as] = clientFor(server.baseUrl, user)
    }
    for (const friend of [manager, member, other]) await befriend(owner, friend)
    let uploads = 0
    mock.method(chatAttachmentStorageService, 'uploadFile', async (_file: unknown, meta: { mimeType: string }) => {
      uploads += 1
      return { publicId: `t-${uploads}`, url: `https://files.test/${uploads}`, resourceType: meta.mimeType.startsWith('image/') ? 'image' as const : 'raw' as const }
    })
  })
  after(async () => {
    mock.restoreAll()
    await Promise.all(savedAvatars.map((file) => rm(file, { force: true })))
    await server?.stop()
    await dropTestDatabase()
  })

  const newGroup = async (): Promise<string> => {
    const created = await as.owner.post('/chat/groups', { name: 'Nhóm học', participantIds: [manager.id, member.id, other.id] })
    assert.equal(created.status, 201, created.text)
    const id = created.body.data.group.id as string
    assert.equal((await as.owner.patch(`/chat/groups/${id}/members/${manager.id}`, { role: 'manager' })).status, 200)
    return id
  }
  const avatarForm = () => { const data = new FormData(); data.append('avatar', png(), 'nhom.png'); return data }
  const uploadAvatar = async (client: ApiClient, id: string) => {
    const result = await client.put(`/chat/groups/${id}/avatar`, avatarForm())
    if (result.status === 200) savedAvatars.push(path.join(process.cwd(), 'public', result.body.data.group.avatarUrl))
    return result.status
  }
  const send = async (client: ApiClient, base: string, file?: [Blob, string], content = '') => {
    const data = new FormData()
    data.append('clientMessageId', randomUUID())
    data.append('content', content)
    if (file) data.append('file', ...file)
    const result = await client.post(`${base}/messages`, data)
    assert.equal(result.status, 201, result.text)
    return result.body.data.message.id as string
  }

  it('thành viên chỉ đổi tên, đổi ảnh, chia sẻ nhóm khi trưởng nhóm cho phép', async () => {
    const id = await newGroup()
    const group = `/chat/groups/${id}`
    const detail = async () => (await as.member.get(group)).body.data.group
    const flags = async () => { const item = await detail(); return [item.canEditName, item.canEditAvatar, item.canShareLink, item.canManageSettings, item.canManagePermissions] }

    assert.deepEqual(await flags(), [false, false, false, false, false])
    assert.equal((await as.member.patch(group, { name: 'Tên mới' })).status, 403)
    assert.equal(await uploadAvatar(as.member, id), 403)
    assert.equal((await as.member.post(`${group}/invite-links`, {})).status, 403)

    const allow = { memberPermissions: { editName: true, editAvatar: true, shareLink: true } }
    assert.equal((await as.member.patch(group, allow)).status, 403)
    assert.equal((await as.manager.patch(group, allow)).status, 403, 'Phó nhóm không tự cấp quyền cho thành viên')
    assert.equal((await as.owner.patch(group, { memberPermissions: { editName: 'yes' } })).status, 422)
    assert.equal((await as.owner.patch(group, { memberPermissions: { canManageSettings: true } })).status, 422)
    assert.equal((await as.owner.patch(group, allow)).status, 200)

    assert.deepEqual(await flags(), [true, true, true, false, false])
    assert.equal((await as.member.patch(group, { name: 'Tên mới' })).body.data.group.name, 'Tên mới')
    assert.equal((await as.member.patch(group, { name: 'X', historyVisibility: 'from_join' })).status, 403)
    assert.equal((await as.member.patch(group, allow)).status, 403, 'Quyền đổi tên không kéo theo quyền thiết lập')
    assert.equal(await uploadAvatar(as.member, id), 200)
    assert.ok((await detail()).avatarUrl)
    assert.equal((await as.outsider.patch(group, { name: 'Lạ' })).status, 404)

    assert.equal((await as.owner.patch(group, { memberPermissions: { editName: false } })).status, 200)
    assert.deepEqual(await flags(), [false, true, true, false, false], 'Đổi một quyền không làm mất quyền khác')
  })

  it('liên kết do thành viên tạo không làm hỏng liên kết của người khác và hết hiệu lực khi bị thu quyền', async () => {
    const id = await newGroup()
    const group = `/chat/groups/${id}`
    await as.owner.patch(group, { memberPermissions: { shareLink: true } })
    const byOwner = tokenOf(await as.owner.post(`${group}/invite-links`, {}))
    const byMember = tokenOf(await as.member.post(`${group}/invite-links`, {}))
    const byOther = tokenOf(await as.other.post(`${group}/invite-links`, {}))
    const status = async (token: string) => (await as.outsider.get(`/chat/group-invitations/${token}`)).status
    assert.deepEqual([await status(byOwner), await status(byMember), await status(byOther)], [200, 200, 200])

    assert.equal((await as.owner.patch(group, { memberPermissions: { shareLink: false } })).status, 200)
    assert.deepEqual([await status(byOwner), await status(byMember), await status(byOther)], [200, 410, 410])
  })

  it('nhóm cũ chưa có thiết lập vẫn giữ quyền như trước', async () => {
    const id = await newGroup()
    await ChatGroupModel.collection.updateOne({ _id: (await ChatGroupModel.findById(id))!._id }, { $unset: { memberPermissions: '' } })
    const group = (await as.member.get(`/chat/groups/${id}`)).body.data.group
    assert.deepEqual(group.memberPermissions, { editName: false, editAvatar: false, shareLink: false })
    assert.equal((await as.manager.patch(`/chat/groups/${id}`, { name: 'Phó nhóm đổi' })).status, 200)
    assert.equal((await as.owner.patch(`/chat/groups/${id}`, { memberPermissions: { editName: true } })).body.data.group.memberPermissions.editName, true)
  })

  it('mục Ảnh và Tệp chỉ chứa thứ người xem còn thấy trong cuộc trò chuyện', async () => {
    const id = await newGroup()
    const conversations = (await as.owner.get('/chat/direct-conversations')).body.data.conversations as Array<{ id: string; participant: { id: string } }>
    const direct = `/chat/direct-conversations/${conversations.find((item) => item.participant.id === member.id)!.id}`
    for (const base of [`/chat/groups/${id}`, direct]) {
      const archive = async (client: ApiClient) => {
        const { images, files, links } = (await client.get(`${base}/archive`)).body.data
        return [images, files].map((list: Array<{ attachment: { originalName: string } }>) => list.map((item) => item.attachment.originalName)).concat([links.length])
      }
      await send(as.owner, base, undefined, 'xem https://example.com')
      const first = await send(as.owner, base, [png(), 'mot.png'])
      const second = await send(as.owner, base, [png(), 'hai.png'], 'kèm chữ')
      const file = await send(as.owner, base, [pdf(), 'de-cuong.pdf'])
      assert.deepEqual(await archive(as.member), [['hai.png', 'mot.png'], ['de-cuong.pdf'], 1])

      assert.equal((await as.member.delete(`${base}/messages/${second}/me`)).status, 200)
      assert.deepEqual(await archive(as.member), [['mot.png'], ['de-cuong.pdf'], 1])
      assert.deepEqual(await archive(as.owner), [['hai.png', 'mot.png'], ['de-cuong.pdf'], 1])

      assert.equal((await as.owner.delete(`${base}/messages/${first}`)).status, 200)
      assert.equal((await as.owner.delete(`${base}/messages/${file}`)).status, 200)
      assert.deepEqual(await archive(as.member), [[], [], 1])
      assert.ok((await as.outsider.get(`${base}/archive`)).status >= 403)
    }
  })

  it('người vào sau không thấy ảnh gửi trước đó khi nhóm chỉ cho xem từ lúc tham gia', async () => {
    const id = await newGroup()
    const group = `/chat/groups/${id}`
    await as.owner.patch(group, { historyVisibility: 'from_join' })
    await send(as.owner, group, [png(), 'cu.png'])
    const token = tokenOf(await as.owner.post(`${group}/invite-links`, {}))
    assert.equal((await as.outsider.post(`/chat/group-invitations/${token}/membership`, {})).status, 201)
    assert.deepEqual((await as.outsider.get(`${group}/archive`)).body.data.images, [])
  })

  it('báo cáo tài khoản và nhóm: chặn báo cáo sai, gộp nhiều người báo cáo', async () => {
    const id = await newGroup()
    const report = (client: ApiClient, targetType: string, targetId: string, extra = {}) =>
      client.post('/chat/reports', { targetType, targetId, reasonCategory: 'spam', ...extra })
    assert.equal((await report(as.member, 'user', member.id)).body.code, 'CANNOT_REPORT_SELF')
    assert.equal((await report(as.owner, 'group', id)).body.code, 'CANNOT_REPORT_SELF')
    assert.equal((await report(as.outsider, 'group', id)).status, 404)
    assert.equal((await report(as.member, 'user', '6740123456789012345678ff')).status, 404)
    assert.equal((await report(as.member, 'direct_message', other.id)).status, 400)
    assert.equal((await report(as.member, 'user', other.id, { reasonCategory: 'other' })).status, 400)
    assert.equal((await as.member.call('POST', '/chat/reports', { targetType: 'user', targetId: other.id, reasonCategory: 'spam' }, { csrf: false })).status, 403)

    assert.equal((await report(as.member, 'user', other.id)).status, 201)
    assert.equal((await report(as.member, 'user', other.id)).body.code, 'ALREADY_REPORTED')
    assert.equal((await report(as.manager, 'user', other.id, { reasonCategory: 'harassment' })).body.data.reportCount, 2)
    assert.equal(await ViolationReportModel.countDocuments({ targetType: 'user', targetId: other.id }), 1)
    assert.equal((await report(as.member, 'group', id)).status, 201)
    const stored = await ViolationReportModel.findOne({ targetType: 'group', targetId: id }).lean()
    assert.deepEqual([String(stored?.reportedUserId), stored?.contentSnapshot], [owner.id, 'Nhóm học'])
  })

  it('quản trị viên xem và xử lý báo cáo tài khoản, không gỡ nhầm nội dung', async () => {
    const target = await seedUser()
    const { reportId } = (await as.member.post('/chat/reports', { targetType: 'user', targetId: target.id, reasonCategory: 'harassment' })).body.data
    const list = await as.admin.get('/admin/reports?status=pending')
    assert.ok(list.body.data.items.some((item: { id: string }) => item.id === reportId), list.text)
    const detail = await as.admin.get(`/admin/reports/${reportId}`)
    assert.deepEqual([detail.body.data.report?.contextMessages ?? detail.body.data.contextMessages], [[]])

    const resolve = (body: Record<string, unknown>) => as.admin.post(`/admin/reports/${reportId}/resolve`, body)
    assert.equal((await resolve({ action: 'delete_content' })).body.code, 'REPORT_HAS_NO_CONTENT')
    assert.equal((await ViolationReportModel.findById(reportId).lean())?.status, 'pending')
    const warned = await resolve({ action: 'warn_user', resolutionNote: 'Vui lòng giữ lịch sự', deleteContent: true })
    assert.equal(warned.status, 200, warned.text)
    assert.equal((await ViolationReportModel.findById(reportId).lean())?.contentDeleted, false)
    assert.equal(await NotificationModel.countDocuments({ userId: target.id, message: 'Vui lòng giữ lịch sự' }), 1)
  })

  it('báo cáo được tin nhắn chỉ có ảnh', async () => {
    const id = await newGroup()
    const messageId = await send(as.owner, `/chat/groups/${id}`, [png(), 'phan-cam.png'])
    const result = await as.member.post('/chat/messages/report', { targetType: 'group_message', messageId, reasonCategory: 'inappropriate' })
    assert.equal(result.status, 201, result.text)
    assert.equal((await ViolationReportModel.findOne({ targetId: messageId }).lean())?.contentSnapshot, '[Ảnh] phan-cam.png')
  })
})
