import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { Types } from 'mongoose'

import { env } from '@/config/env.js'
import { adminStatsService } from '@/modules/admin/services/admin-stats.service.js'
import { UserModel } from '@/modules/auth/models/user.model.js'
import { createAccessToken } from '@/modules/auth/services/token.service.js'
import { notesService } from '@/modules/notes/services/notes.service.js'
import { notificationService } from '@/modules/notifications/services/notification.service.js'

const mutableEnv = env as { jwtAccessSecret?: string }
mutableEnv.jwtAccessSecret ??= 'test-integration-jwt-secret-32-chars'

const { createApp } = await import('@/app.js')

const withServer = async (run: (baseUrl: string) => Promise<void>): Promise<void> => {
  const server = createApp().listen(0, '127.0.0.1')
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  try {
    const address = server.address() as AddressInfo
    await run(`http://127.0.0.1:${address.port}`)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()))
    })
  }
}

const getCsrfSession = async (baseUrl: string): Promise<{ cookieHeader: string; csrfToken: string }> => {
  const res = await fetch(`${baseUrl}/api/v1/auth/csrf-token`)
  assert.equal(res.status, 200)
  const body = (await res.json()) as { data: { csrfToken: string } }
  return {
    cookieHeader: `edutrack_csrf=${body.data.csrfToken}`,
    csrfToken: body.data.csrfToken,
  }
}

const stubAuthUserLookup = (role: 'user' | 'admin', status: 'active' | 'locked' = 'active') => ({
  select: () => ({
    lean: async () => ({ _id: new Types.ObjectId(), role, status }),
  }),
})

test('HTTP integration enforces CSRF token on authenticated state-changing requests and executes Notes CRUD route', async (t) => {
  const userId = new Types.ObjectId().toString()
  const accessToken = createAccessToken(userId, 'user')

  t.mock.method(UserModel, 'findById', () => stubAuthUserLookup('user', 'active') as never)
  t.mock.method(notesService, 'createNote', async () =>
    ({
      id: 'note-1',
      title: 'Ghi chú không tiêu đề',
      version: 1,
      background: 'default',
      content: { type: 'doc', content: [] },
      plainText: '',
      isSharedWithMe: false,
      access: { role: 'owner', canView: true, canComment: true, canEdit: true, canManageAccess: true },
      tags: [],
      linkedEvents: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }) as never,
  )

  await withServer(async (baseUrl) => {
    const csrf = await getCsrfSession(baseUrl)

    // Missing CSRF header -> 403 CSRF_TOKEN_MISSING.
    const noCsrfRes = await fetch(`${baseUrl}/api/v1/notes`, {
      method: 'POST',
      headers: { Cookie: `edutrack_access=${accessToken}` },
    })
    assert.equal(noCsrfRes.status, 403)
    assert.equal(((await noCsrfRes.json()) as { code: string }).code, 'CSRF_TOKEN_MISSING')

    // Valid JWT cookie + CSRF cookie/header -> 201 Created.
    const createdRes = await fetch(`${baseUrl}/api/v1/notes`, {
      method: 'POST',
      headers: {
        Cookie: `edutrack_access=${accessToken}; ${csrf.cookieHeader}`,
        'x-csrf-token': csrf.csrfToken,
      },
    })
    assert.equal(createdRes.status, 201)
    const createdBody = (await createdRes.json()) as { success: boolean; data: { note: { id: string } } }
    assert.equal(createdBody.success, true)
    assert.equal(createdBody.data.note.id, 'note-1')
  })
})

test('HTTP integration enforces role authorization on admin routes and propagates validation errors', async (t) => {
  const userId = new Types.ObjectId().toString()
  const adminId = new Types.ObjectId().toString()
  const userToken = createAccessToken(userId, 'user')
  const adminToken = createAccessToken(adminId, 'admin')

  let currentRole: 'user' | 'admin' = 'user'
  t.mock.method(UserModel, 'findById', () => stubAuthUserLookup(currentRole, 'active') as never)
  t.mock.method(adminStatsService, 'getOverview', async () =>
    ({
      range: { from: '2026-12-01', to: '2026-12-22', preset: '30days' },
      users: { total: 5, active: 5, pending: 0, locked: 0, newInPeriod: 2, activeInPeriod: 4 },
      features: { eventsCreated: 10, tasksCreated: 4, tasksCompleted: 2, taskCompletionRate: 50, notesCreated: 3, messagesSent: 8 },
      moderation: { totalReportsInPeriod: 0, pendingReportsTotal: 0, resolvedInPeriod: 0, dismissedInPeriod: 0 },
      timeseries: [],
    }) as never,
  )
  t.mock.method(notificationService, 'getNotifications', async () => ({ notifications: [], unreadCount: 0 }))

  await withServer(async (baseUrl) => {
    const csrf = await getCsrfSession(baseUrl)

    // Standard user blocked from /admin/users with 403.
    const userOnAdmin = await fetch(`${baseUrl}/api/v1/admin/users`, {
      headers: { Cookie: `edutrack_access=${userToken}` },
    })
    assert.equal(userOnAdmin.status, 403)

    // Admin allowed on /admin/stats/overview -> 200.
    currentRole = 'admin'
    const adminStats = await fetch(`${baseUrl}/api/v1/admin/stats/overview?preset=30days`, {
      headers: { Cookie: `edutrack_access=${adminToken}` },
    })
    assert.equal(adminStats.status, 200)

    // Invalid event payload -> 400 EVENT_VALIDATION_ERROR with fieldErrors.
    currentRole = 'user'
    const invalidEvent = await fetch(`${baseUrl}/api/v1/calendar/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `edutrack_access=${userToken}; ${csrf.cookieHeader}`,
        'x-csrf-token': csrf.csrfToken,
      },
      body: JSON.stringify({ title: '', entryType: 'event' }),
    })
    assert.equal(invalidEvent.status, 400)
    const errBody = (await invalidEvent.json()) as {
      success: boolean
      code: string
      fieldErrors?: Record<string, string>
    }
    assert.equal(errBody.success, false)
    assert.equal(errBody.code, 'EVENT_VALIDATION_ERROR')
    assert.ok(errBody.fieldErrors && Object.keys(errBody.fieldErrors).length > 0)

    // Notifications route + health route return 200.
    const notifRes = await fetch(`${baseUrl}/api/v1/notifications`, {
      headers: { Cookie: `edutrack_access=${userToken}` },
    })
    assert.equal(notifRes.status, 200)

    const healthRes = await fetch(`${baseUrl}/api/v1/health`)
    assert.equal(healthRes.status, 200)
    const healthBody = (await healthRes.json()) as { data: { service: string; status: string } }
    assert.equal(healthBody.data.service, 'edutrack-backend')
    assert.equal(healthBody.data.status, 'ok')
  })
})
