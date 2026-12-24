import assert from 'node:assert/strict'
import test from 'node:test'
import type { Application } from 'express'
import mongoose from 'mongoose'

import { env } from '@/config/env.js'
import { CHAT_SOCKET_SERVER_KEY } from '@/modules/chat/realtime/chat.realtime.js'
import { getSystemHealthReport } from '@/modules/health/services/system-health.service.js'

const makeAppWithSocket = (socketServer: unknown): Application =>
  ({
    get: (key: string) => (key === CHAT_SOCKET_SERVER_KEY ? socketServer : undefined),
  }) as unknown as Application

test('getSystemHealthReport classifies healthy, degraded, unconfigured, and down states accurately', async (t) => {
  const mutableEnv = env as {
    resendApiKey?: string
    resendFromEmail?: string
    googleClientId?: string
    googleClientSecret?: string
    googleCallbackUrl?: string
  }
  const prevEnv = { ...mutableEnv }
  const prevReadyState = mongoose.connection.readyState

  t.after(() => {
    Object.assign(mutableEnv, prevEnv)
    Object.defineProperty(mongoose.connection, 'readyState', { value: prevReadyState, configurable: true })
  })

  mutableEnv.resendApiKey = 're_only_key'
  mutableEnv.resendFromEmail = undefined
  mutableEnv.googleClientId = undefined
  mutableEnv.googleClientSecret = undefined
  mutableEnv.googleCallbackUrl = undefined
  Object.defineProperty(mongoose.connection, 'readyState', { value: 2, configurable: true })

  const downReport = await getSystemHealthReport(makeAppWithSocket(undefined))
  assert.equal(downReport.overallStatus, 'down')
  assert.equal(downReport.services.find((s) => s.key === 'mongodb')?.status, 'degraded')
  assert.equal(downReport.services.find((s) => s.key === 'email')?.status, 'degraded')
  assert.equal(downReport.services.find((s) => s.key === 'googleOAuth')?.status, 'unconfigured')
  assert.equal(downReport.services.find((s) => s.key === 'socketIo')?.status, 'down')

  mutableEnv.resendApiKey = 're_key'
  mutableEnv.resendFromEmail = 'noreply@edutracksystem.site'
  mutableEnv.googleClientId = 'cid'
  mutableEnv.googleClientSecret = 'csec'
  mutableEnv.googleCallbackUrl = 'https://api.example.com/cb'

  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true })
  Object.defineProperty(mongoose.connection, 'db', {
    value: { admin: () => ({ ping: async () => ({ ok: 1 }) }) },
    configurable: true,
  })
  const probedUrls: string[] = []
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: unknown) => {
    probedUrls.push(String(input))
    return new Response('{}', { status: 200 })
  })
  const healthyReport = await getSystemHealthReport(makeAppWithSocket({ engine: { clientsCount: 4 } }))
  assert.equal(healthyReport.overallStatus, 'healthy')
  assert.deepEqual(probedUrls.sort(), ['https://accounts.google.com/.well-known/openid-configuration', 'https://api.resend.com/domains'])

  fetchMock.mock.mockImplementation(async (input: unknown) => {
    if (String(input).includes('resend')) throw new TypeError('fetch failed')
    return new Response('{"error":"invalid_client"}', { status: 401 })
  })
  const unreachableReport = await getSystemHealthReport(makeAppWithSocket({ engine: { clientsCount: 4 } }))
  assert.equal(unreachableReport.services.find((s) => s.key === 'email')?.status, 'down')
  assert.equal(unreachableReport.services.find((s) => s.key === 'googleOAuth')?.status, 'down')
  fetchMock.mock.mockImplementation(async () => new Response('{}', { status: 200 }))
  assert.equal(healthyReport.services.find((s) => s.key === 'email')?.details.sender, 'n***y@edutracksystem.site')
  assert.equal(healthyReport.services.find((s) => s.key === 'socketIo')?.details.connectedSockets, 4)

  mutableEnv.googleClientSecret = undefined
  Object.defineProperty(mongoose.connection, 'db', {
    value: {
      admin: () => ({
        ping: async () => {
          throw new Error('ping timeout')
        },
      }),
    },
    configurable: true,
  })
  const pingFailReport = await getSystemHealthReport(makeAppWithSocket({ engine: { clientsCount: 0 } }))
  assert.equal(pingFailReport.overallStatus, 'down')
  assert.equal(pingFailReport.services.find((s) => s.key === 'mongodb')?.status, 'down')
  assert.equal(pingFailReport.services.find((s) => s.key === 'googleOAuth')?.status, 'degraded')
})
