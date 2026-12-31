import { isolatedMongoUri, sentEmails } from '../tests/support/isolated-env.js'

import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import mongoose from 'mongoose'

import { createAccessToken } from '@/modules/auth/services/token.service.js'
import { disconnectChatUserSockets } from '@/modules/chat/realtime/chat.realtime.js'
import { chatAttachmentStorageService } from '@/modules/chat/services/chat-attachment-storage.service.js'
import { noteFileStorageService } from '@/modules/notes/services/note-file-storage.service.js'

import { befriend } from '../tests/support/fixtures.js'
import { connectTestDatabase, dropTestDatabase, seedUser, startTestServer } from '../tests/support/test-context.js'

export const PORTS = { web: 5199, api: 5198, control: 5194 } as const

const frontendDir = process.env.EDUTRACK_TEST_FRONTEND_DIR?.trim()
if (!isolatedMongoUri) throw new Error('Thiếu EDUTRACK_TEST_MONGO_URI (MongoDB cục bộ)')
if (!frontendDir) throw new Error('Thiếu EDUTRACK_TEST_FRONTEND_DIR')
const webDir = resolve(frontendDir)
const vite = join(webDir, 'node_modules/vite/bin/vite.js')

const readJson = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> : {}
}

const uploadedFiles: Array<{ buffer: Buffer; mimeType: string }> = []
chatAttachmentStorageService.uploadFile = async (file, meta) => {
  const index = uploadedFiles.push({ buffer: file.buffer, mimeType: meta.mimeType }) - 1
  return { publicId: `e2e-${index}`, url: `http://127.0.0.1:${PORTS.control}/files/${index}`, resourceType: meta.resourceType }
}

noteFileStorageService.upload = async (buffer) => {
  const index = uploadedFiles.push({ buffer, mimeType: 'application/octet-stream' }) - 1
  return { publicId: `e2e-note-${index}`, url: `http://127.0.0.1:${PORTS.control}/files/${index}` }
}

const main = async (): Promise<void> => {
  await connectTestDatabase()
  const api = await startTestServer(PORTS.api, true)
  const workDir = await mkdtemp(join(tmpdir(), 'edutrack-playwright-'))
  const dist = join(workDir, 'dist')
  const build = spawn(process.execPath, [vite, 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: webDir, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production', VITE_API_BASE_URL: `http://localhost:${PORTS.api}/api/v1` },
  })
  const [buildCode] = await once(build, 'exit') as [number]
  if (buildCode !== 0) throw new Error('Build frontend thất bại')
  const preview: ChildProcess = spawn(process.execPath, [vite, 'preview', '--outDir', dist, '--port', String(PORTS.web), '--strictPort'], { cwd: webDir, stdio: 'ignore' })

  let stopping = false
  const shutdown = async (): Promise<void> => {
    if (stopping) return
    stopping = true
    preview.kill()
    control.close()
    await api.stop()
    await dropTestDatabase()
    await rm(workDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
    process.exit(0)
  }

  const control = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (req.method === 'GET' && url.pathname === '/health') {
        const web = await fetch(`http://localhost:${PORTS.web}`).then((r) => r.ok).catch(() => false)
        return web ? send(200, { ok: true }) : send(503, { ok: false })
      }
      const stored = uploadedFiles[Number(url.pathname.match(/^\/files\/(\d+)$/)?.[1] ?? -1)]
      if (req.method === 'GET' && stored) {
        res.writeHead(200, { 'content-type': stored.mimeType })
        return void res.end(stored.buffer)
      }
      if (req.method === 'POST' && url.pathname === '/users') {
        const user = await seedUser((await readJson(req)).overrides as Record<string, unknown> ?? {})
        return send(200, { user, token: createAccessToken(user.id, user.role) })
      }
      if (req.method === 'POST' && url.pathname === '/friends') {
        const { a, b } = await readJson(req) as { a: { id: string }; b: { id: string } }
        return send(200, { id: await befriend(a as never, b as never) })
      }
      if (req.method === 'POST' && url.pathname === '/drop-sockets') {
        disconnectChatUserSockets(String((await readJson(req)).userId))
        return send(200, { ok: true })
      }
      if (req.method === 'GET' && url.pathname === '/otp') {
        const email = url.searchParams.get('email') ?? ''
        const code = sentEmails.filter((mail) => mail.to === email).at(-1)?.text.match(/\b\d{6}\b/)?.[0]
        return code ? send(200, { code }) : send(404, { code: null })
      }
      const model = url.pathname.match(/^\/db\/(\w+)$/)?.[1]
      if (model && mongoose.models[model]) {
        const body = await readJson(req)
        if (req.method === 'POST' && url.pathname.startsWith('/db/')) {
          if (body.filter) return send(200, await mongoose.models[model].find(body.filter as object).lean())
          if (body.update) return send(200, await mongoose.models[model].updateMany(body.where as object, body.update as object))
          return send(200, await mongoose.models[model].create(body.doc as object))
        }
      }
      if (req.method === 'POST' && url.pathname === '/shutdown') {
        send(200, { ok: true })
        return void setTimeout(() => void shutdown(), 50)
      }
      send(404, { error: 'not found' })
    } catch (error) {
      send(500, { error: error instanceof Error ? error.message : String(error) })
    }
  })
  control.listen(PORTS.control, '127.0.0.1')
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void shutdown())
  console.log(`[e2e] API http://localhost:${PORTS.api} · web http://localhost:${PORTS.web} · db ${mongoose.connection.name}`)
}

main().catch(async (error) => {
  console.error(error)
  await dropTestDatabase().catch(() => undefined)
  process.exit(1)
})
