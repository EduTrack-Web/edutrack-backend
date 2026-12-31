import { skipWithoutMongo } from '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, it } from 'node:test'

import { NoteFileModel } from '@/modules/notes/models/note-file.model.js'
import { noteFileStorageService } from '@/modules/notes/services/note-file-storage.service.js'

import {
  type ApiClient, clientFor, connectTestDatabase, dropTestDatabase, type SeededUser, seedUser, startTestServer,
} from '../support/test-context.js'

const PDF = Buffer.from('%PDF-1.4 nội dung')
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const doc = (...content: unknown[]) => ({ type: 'doc', content })
const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })

describe('API tệp trong ghi chú và định dạng nội dung mới', { skip: skipWithoutMongo }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let cloud: Server
  let owner: SeededUser
  let friend: SeededUser
  let asOwner: ApiClient
  let asFriend: ApiClient
  let asStranger: ApiClient
  let noteId: string
  const stored: Buffer[] = []
  const removed: string[] = []

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer()
    cloud = createServer((request, response) => { response.end(stored[Number(request.url?.slice(1))]) }).listen(0, '127.0.0.1')
    await once(cloud, 'listening')
    noteFileStorageService.upload = async (buffer) => {
      const index = stored.push(buffer) - 1
      return { publicId: `file-${index}`, url: `http://127.0.0.1:${(cloud.address() as AddressInfo).port}/${index}` }
    }
    noteFileStorageService.remove = async (publicId) => { removed.push(publicId) }
  })
  after(async () => { cloud?.close(); await server?.stop(); await dropTestDatabase() })
  beforeEach(async () => {
    ;[owner, friend] = [await seedUser(), await seedUser()]
    ;[asOwner, asFriend, asStranger] = [clientFor(server.baseUrl, owner), clientFor(server.baseUrl, friend), clientFor(server.baseUrl, await seedUser())]
    noteId = (await asOwner.post('/notes', { title: 'Bài' })).body.data.note.id as string
    removed.length = 0
  })

  const upload = (client: ApiClient, name: string, content: Buffer, id = noteId) => {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(content)]), name)
    return client.post(`/notes/${id}/files`, form)
  }
  const save = (client: ApiClient, content: unknown, contentFormat: number | undefined = 2, id = noteId) =>
    client.patch(`/notes/${id}`, { title: 'Bài', content, ...(contentFormat ? { contentFormat } : {}) })
  const nodeOf = (file: { id: string; name: string; size: number; mimeType: string }) =>
    ({ type: 'noteFile', attrs: { fileId: file.id, name: file.name, size: file.size, mimeType: file.mimeType } })

  it('tải lên, lưu, tải về theo quyền xem ghi chú; mất quyền thì không tải được', async () => {
    const created = await upload(asOwner, 'Đề cương.pdf', PDF)
    assert.equal(created.status, 201, created.text)
    const file = created.body.data.file
    assert.deepEqual([file.name, file.size, file.mimeType], ['Đề cương.pdf', PDF.length, 'application/pdf'])
    assert.equal(JSON.stringify(created.body).includes('127.0.0.1'), false)
    assert.equal((await save(asOwner, doc(nodeOf(file)))).status, 200)

    const path = `/notes/${noteId}/files/${file.id}`
    assert.equal((await asOwner.get(path)).status, 200)
    assert.equal((await asFriend.get(path)).status, 404)
    await asOwner.put(`/notes/${noteId}/collaborators`, { userId: friend.id, permission: 'view' })
    assert.equal((await asFriend.get(path)).status, 200)
    assert.equal((await upload(asFriend, 'a.pdf', PDF)).status, 403)
    await asOwner.delete(`/notes/${noteId}/collaborators/${friend.id}`)
    assert.equal((await asFriend.get(path)).status, 404)
    assert.equal((await asStranger.get(path)).status, 404)
    assert.equal((await fetch(`${server.baseUrl}${path}`)).status, 401)
  })

  it('từ chối tệp sai loại, sai nội dung, quá 10 MB và vượt số lượng', async () => {
    for (const [name, content, ok] of [
      ['a.exe', PDF, false], ['a.html', PDF, false], ['a.pdf', Buffer.from('<script>'), false], ['a.docx', ZIP, false],
      ['a.docx', Buffer.concat([ZIP, Buffer.from('xl/workbook.xml')]), false],
      ['a.xlsx', Buffer.concat([ZIP, Buffer.from('xl/workbook.xml')]), true],
      ['a.mp4', Buffer.from('0000ftypisom'), true], ['a.mp4', PDF, false],
      ['a.webm', Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('B\x82\x84webm')]), true],
    ] as const) assert.equal((await upload(asOwner, name, content)).status, ok ? 201 : 422, name)
    const large = await upload(asOwner, 'a.pdf', Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]))
    assert.deepEqual([large.status, large.body.error?.code ?? large.body.code], [422, 'NOTE_FILE_TOO_LARGE'])
    const sample = (await NoteFileModel.findOne({ noteId }).lean())!
    await NoteFileModel.insertMany(Array.from({ length: 27 }, (_, index) => ({ ...sample, _id: undefined, publicId: `x${index}` })))
    assert.equal((await upload(asOwner, 'a.pdf', PDF)).status, 422)
  })

  it('không gắn được tệp của ghi chú khác; nhân bản dùng chung tệp và chỉ xóa khi không còn ai dùng', async () => {
    const file = (await upload(asOwner, 'a.pdf', PDF)).body.data.file
    await save(asOwner, doc(nodeOf(file)))
    const otherId = (await asFriend.post('/notes', {})).body.data.note.id as string
    assert.equal((await save(asFriend, doc(nodeOf(file)), 2, otherId)).status, 422)
    assert.equal((await asFriend.post('/notes', { content: doc(nodeOf(file)) })).status, 422)

    const copy = await asOwner.post(`/notes/${noteId}/copies`, { language: 'vi' })
    assert.equal(copy.status, 201, copy.text)
    const copyId = copy.body.data.note.id as string
    const copiedFileId = copy.body.data.note.content.content[0].attrs.fileId as string
    assert.notEqual(copiedFileId, file.id)
    await asOwner.delete(`/notes/${noteId}`)
    assert.equal((await asOwner.get(`/notes/${noteId}/files/${file.id}`)).status, 404)
    assert.equal((await asOwner.delete(`/trash/notes/${noteId}`)).status, 200)
    assert.deepEqual(removed, [])
    assert.equal((await asOwner.get(`/notes/${copyId}/files/${copiedFileId}`)).status, 200)
    await asOwner.delete(`/notes/${copyId}`)
    await asOwner.delete(`/trash/notes/${copyId}`)
    assert.equal(removed.length, 1)
    assert.equal(await NoteFileModel.countDocuments({ ownerId: owner.id }), 0)
  })

  it('trang bản cũ không ghi đè được ghi chú có nội dung mới, ghi chú thường vẫn lưu như trước', async () => {
    assert.equal((await asOwner.get(`/notes/${noteId}`)).body.data.contentFormat, 2)
    assert.equal((await save(asOwner, doc(text('cũ')), 0)).status, 200)
    const table = doc({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [text('ô')] }] }] })
    assert.equal((await save(asOwner, table)).status, 200)
    const outdated = await save(asOwner, doc(text('mất bảng')), 0)
    assert.equal(outdated.status, 409)
    assert.deepEqual((await asOwner.get(`/notes/${noteId}`)).body.data.note.content, table)
    assert.equal((await save(asOwner, doc(text('đã bỏ bảng')))).status, 200)
    assert.equal((await save(asOwner, doc(text('lại lưu được')), 0)).status, 200)
  })
})
