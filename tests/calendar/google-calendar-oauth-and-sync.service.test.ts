import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { env } from '@/config/env.js'
import { googleCalendarRepository } from '@/modules/calendar/repositories/google-calendar.repository.js'
import {
  GoogleCalendarApiError,
  httpGoogleCalendarAdapter,
  type GoogleCalendarAdapter,
  type GoogleCalendarEventResource,
} from '@/modules/calendar/services/google-calendar.adapter.js'
import {
  decodeCalendarOAuthState,
  encodeCalendarOAuthState,
  googleCalendarOAuthService,
  resolveGoogleCalendarOAuthConfig,
} from '@/modules/calendar/services/google-calendar-oauth.service.js'
import { GoogleOutboundSyncProcessor } from '@/modules/calendar/services/google-outbound-sync.processor.js'
import type { ClaimedSyncJob } from '@/modules/calendar/services/google-sync-errors.js'
import type { GoogleTokenManager } from '@/modules/calendar/services/google-token.manager.js'
import { AppError } from '@/shared/errors/app-error.js'

type IntegrationDoc = NonNullable<Awaited<ReturnType<typeof googleCalendarRepository.findIntegrationById>>>
type CalendarConnDoc = NonNullable<Awaited<ReturnType<typeof googleCalendarRepository.findCalendarById>>>
type MappingDoc = NonNullable<Awaited<ReturnType<typeof googleCalendarRepository.findMappingById>>>
type EventDoc = NonNullable<Awaited<ReturnType<typeof googleCalendarRepository.findEventById>>>
type ConflictDoc = NonNullable<Awaited<ReturnType<typeof googleCalendarRepository.findConflictById>>>

test('googleCalendarOAuth state encode/decode and authorization session enforce PKCE and signatures', () => {
  const mutableEnv = env as {
    googleCalendarClientId?: string
    googleCalendarClientSecret?: string
    googleCalendarCallbackUrl?: string
    googleClientId?: string
    jwtAccessSecret?: string
  }
  const savedEnv = { ...mutableEnv }

  try {
    mutableEnv.jwtAccessSecret = 'oauth-state-test-secret'
    mutableEnv.googleCalendarClientId = ''
    mutableEnv.googleCalendarClientSecret = ''
    mutableEnv.googleCalendarCallbackUrl = ''
    assert.equal(resolveGoogleCalendarOAuthConfig(), null)
    assert.throws(
      () => googleCalendarOAuthService.createAuthorizationSession({ userId: 'u-1' }),
      (err: unknown) => err instanceof AppError && err.statusCode === 503 && err.code === 'GOOGLE_OAUTH_NOT_CONFIGURED',
    )

    mutableEnv.googleCalendarClientId = '111222333-cal.apps.googleusercontent.com'
    mutableEnv.googleCalendarClientSecret = 'cal-secret'
    mutableEnv.googleCalendarCallbackUrl = 'https://api.edutrack.test/api/v1/calendar/google/callback'
    mutableEnv.googleClientId = '999888777-login.apps.googleusercontent.com'

    const session = googleCalendarOAuthService.createAuthorizationSession({
      userId: 'user-42',
      mode: 'reconnect',
      integrationId: 'int-99',
    })
    assert.ok(session.authorizationUrl.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'))
    assert.ok(session.authorizationUrl.includes('code_challenge_method=S256'))

    const parsedUrl = new URL(session.authorizationUrl)
    const rawState = parsedUrl.searchParams.get('state') ?? ''
    const decoded = decodeCalendarOAuthState(rawState)
    assert.equal(decoded?.userId, 'user-42')
    assert.equal(decoded?.mode, 'reconnect')
    assert.equal(decoded?.integrationId, 'int-99')

    assert.equal(decodeCalendarOAuthState(''), null)
    assert.equal(decodeCalendarOAuthState('no-dot-separator'), null)
    assert.equal(decodeCalendarOAuthState(`${rawState}tamper`), null)

    const expiredState = encodeCalendarOAuthState({
      purpose: 'calendar_sync',
      mode: 'add',
      nonce: 'n-expired',
      userId: 'u-1',
      iat: Date.now() - 15 * 60 * 1000,
    })
    assert.equal(decodeCalendarOAuthState(expiredState), null)
  } finally {
    Object.assign(mutableEnv, savedEnv)
  }
})

test('googleCalendarOAuthService.completeOAuthCallback handles guards, add flow, and reconnect flow', async (t) => {
  const mutableEnv = env as {
    googleCalendarClientId?: string
    googleCalendarClientSecret?: string
    googleCalendarCallbackUrl?: string
    googleClientId?: string
    jwtAccessSecret?: string
    googleCalendarTokenEncryptionKey?: string
  }
  const savedEnv = { ...mutableEnv }
  mutableEnv.jwtAccessSecret = 'oauth-state-test-secret'
  mutableEnv.googleCalendarTokenEncryptionKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  mutableEnv.googleCalendarClientId = '111222333-cal.apps.googleusercontent.com'
  mutableEnv.googleCalendarClientSecret = 'cal-secret'
  mutableEnv.googleCalendarCallbackUrl = 'https://api.edutrack.test/api/v1/calendar/google/callback'
  mutableEnv.googleClientId = '999888777-login.apps.googleusercontent.com'

  try {
    await assert.rejects(
      googleCalendarOAuthService.completeOAuthCallback({ errorParam: 'access_denied', rawState: '' }),
      (err: unknown) => err instanceof AppError && err.statusCode === 401 && err.code === 'GOOGLE_CALENDAR_PERMISSION_DENIED',
    )

    const addState = encodeCalendarOAuthState({
      purpose: 'calendar_sync',
      mode: 'add',
      nonce: 'nonce-12345',
      userId: 'u-1',
      iat: Date.now(),
    })

    await assert.rejects(
      googleCalendarOAuthService.completeOAuthCallback({
        rawState: addState,
        storedNonce: 'wrong-nonc',
        codeVerifier: 'ver',
        code: 'c-1',
      }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'GOOGLE_STATE_INVALID',
    )

    await assert.rejects(
      googleCalendarOAuthService.completeOAuthCallback({
        rawState: addState,
        storedNonce: 'nonce-12345',
        codeVerifier: 'ver',
      }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'GOOGLE_CODE_MISSING',
    )

    t.mock.method(googleCalendarRepository, 'consumeOAuthNonce', async () => false)
    await assert.rejects(
      googleCalendarOAuthService.completeOAuthCallback({
        rawState: addState,
        storedNonce: 'nonce-12345',
        codeVerifier: 'ver',
        code: 'c-1',
      }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'GOOGLE_STATE_REPLAYED',
    )

    t.mock.method(googleCalendarRepository, 'consumeOAuthNonce', async () => true)
    t.mock.method(googleCalendarRepository, 'isActiveUser', async () => false)
    await assert.rejects(
      googleCalendarOAuthService.completeOAuthCallback({
        rawState: addState,
        storedNonce: 'nonce-12345',
        codeVerifier: 'ver',
        code: 'c-1',
      }),
      (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'USER_NOT_FOUND',
    )

    t.mock.method(googleCalendarRepository, 'isActiveUser', async () => true)
    t.mock.method(globalThis, 'fetch', async () =>
      new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 }),
    )
    await assert.rejects(
      googleCalendarOAuthService.completeOAuthCallback({
        rawState: addState,
        storedNonce: 'nonce-12345',
        codeVerifier: 'ver',
        code: 'c-1',
      }),
      (err: unknown) => err instanceof AppError && err.statusCode === 503 && err.code === 'GOOGLE_OAUTH_NOT_CONFIGURED',
    )

    // Happy add flow with calendar read scope fallback on insufficientPermissions.
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'access-tok',
            refresh_token: 'refresh-tok',
            expires_in: 3600,
            scope: 'openid email https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events',
          }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({
          sub: 'sub-google-1',
          email: 'Minh@gmail.com',
          email_verified: true,
          name: 'Minh',
          picture: 'https://lh3.googleusercontent.com/p.png',
        }),
        { status: 200 },
      )
    })
    t.mock.method(googleCalendarRepository, 'findIntegrationBySub', async () => null)
    t.mock.method(googleCalendarRepository, 'countIntegrationsByUserId', async () => 0)
    t.mock.method(googleCalendarRepository, 'createOrUpdateIntegrationBySub', async () =>
      ({ _id: new Types.ObjectId('6b2b5ccfe6302887710d6501') }) as unknown as IntegrationDoc,
    )
    t.mock.method(httpGoogleCalendarAdapter, 'listCalendars', async () => {
      throw new GoogleCalendarApiError(403, 'insufficientPermissions', 'Missing scope')
    })
    let upsertedCalendarsCount = 0
    t.mock.method(googleCalendarRepository, 'upsertCalendarsFromGoogle', async (_u: string, _i: string, cals: unknown[]) => {
      upsertedCalendarsCount = cals.length
    })

    const added = await googleCalendarOAuthService.completeOAuthCallback({
      rawState: addState,
      storedNonce: 'nonce-12345',
      codeVerifier: 'ver',
      code: 'c-1',
    })
    assert.equal(added.isNewConnection, true)
    assert.equal(upsertedCalendarsCount, 1)

    // Reconnect mismatch triggers 409 GOOGLE_ACCOUNT_MISMATCH, matching sub updates cleanly.
    const reconnectState = encodeCalendarOAuthState({
      purpose: 'calendar_sync',
      mode: 'reconnect',
      integrationId: 'int-99',
      nonce: 'nonce-rec-1',
      userId: 'u-1',
      iat: Date.now(),
    })
    t.mock.method(googleCalendarRepository, 'findIntegrationById', async () =>
      ({ _id: 'int-99', googleSub: 'different-sub', encryptedRefreshToken: 'enc' }) as unknown as IntegrationDoc,
    )
    await assert.rejects(
      googleCalendarOAuthService.completeOAuthCallback({
        rawState: reconnectState,
        storedNonce: 'nonce-rec-1',
        codeVerifier: 'ver',
        code: 'c-1',
      }),
      (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'GOOGLE_ACCOUNT_MISMATCH',
    )

    t.mock.method(googleCalendarRepository, 'findIntegrationById', async () =>
      ({ _id: 'int-99', googleSub: 'sub-google-1', encryptedRefreshToken: 'enc' }) as unknown as IntegrationDoc,
    )
    t.mock.method(googleCalendarRepository, 'updateIntegrationById', async () => null)
    const reconnected = await googleCalendarOAuthService.completeOAuthCallback({
      rawState: reconnectState,
      storedNonce: 'nonce-rec-1',
      codeVerifier: 'ver',
      code: 'c-1',
    })
    assert.equal(reconnected.isNewConnection, false)
    assert.equal(reconnected.integrationId, 'int-99')
  } finally {
    Object.assign(mutableEnv, savedEnv)
  }
})

test('GoogleOutboundSyncProcessor enqueues pushes/deletes, handles 404 recreate and 403 demotion, and pushes conflict resolution', async (t) => {
  const userId = new Types.ObjectId().toString()
  const eventId = new Types.ObjectId()
  const integrationId = new Types.ObjectId()
  const calConnId = new Types.ObjectId()
  const mappingId = new Types.ObjectId()
  const conflictId = new Types.ObjectId().toString()

  let insertedCount = 0
  let deletedRemoteId = ''
  const fakeAdapter: GoogleCalendarAdapter = {
    refreshAccessToken: async () => ({ accessToken: 'tok', expiresIn: 3600 }),
    revokeToken: async () => undefined,
    listCalendars: async () => [],
    listEvents: async () => ({ items: [] }),
    listEventInstances: async () => [],
    insertEvent: async () => {
      insertedCount += 1
      return { id: 'g-created-1', etag: '"e1"', updated: '2026-12-23T05:00:00.000Z' }
    },
    updateEvent: async ({ googleEventId }) => {
      if (googleEventId === 'missing-on-google') {
        throw new GoogleCalendarApiError(404, 'notFound', 'Gone')
      }
      if (googleEventId === 'forbidden-on-google') {
        throw new GoogleCalendarApiError(403, 'forbidden', 'Writer access revoked')
      }
      return { id: googleEventId, etag: '"e2"', updated: '2026-12-23T06:00:00.000Z' } as GoogleCalendarEventResource
    },
    deleteEvent: async ({ googleEventId }) => {
      deletedRemoteId = googleEventId
    },
  }
  const fakeTokenManager = {
    withValidToken: async <T>(_u: string, _i: string, fn: (tok: string) => Promise<T>) => fn('valid-tok'),
    fetchEventColorPaletteSafe: async () => ({ '1': '#7986CB' }),
  } as unknown as GoogleTokenManager

  const processor = new GoogleOutboundSyncProcessor(fakeAdapter, fakeTokenManager)

  // Enqueue local push routes by syncOrigin and delete handles pending placeholder, local_only, and both.
  const enqueuedJobs: Array<Record<string, unknown>> = []
  t.mock.method(googleCalendarRepository, 'findEventById', async () =>
    ({
      _id: eventId,
      entryType: 'event',
      syncOrigin: 'local',
      title: 'Họp tuần',
      startDate: new Date('2026-12-23T02:00:00.000Z'),
      endDate: new Date('2026-12-23T03:00:00.000Z'),
      updatedAt: new Date('2026-12-23T01:00:00.000Z'),
    }) as unknown as EventDoc,
  )
  t.mock.method(googleCalendarRepository, 'findPushTargetIntegrations', async () =>
    [{ _id: integrationId }] as unknown as IntegrationDoc[],
  )
  t.mock.method(googleCalendarRepository, 'findPrimaryCalendarForIntegration', async () =>
    ({ _id: calConnId, googleCalendarId: 'primary', accessRole: 'owner' }) as unknown as CalendarConnDoc,
  )
  t.mock.method(googleCalendarRepository, 'findMappingByEventAndCalendar', async () => null)
  t.mock.method(googleCalendarRepository, 'createMapping', async () =>
    ({ _id: mappingId, idempotencyKey: 'idem-1' }) as unknown as MappingDoc,
  )
  t.mock.method(googleCalendarRepository, 'enqueueJob', async (job: Record<string, unknown>) => {
    enqueuedJobs.push(job)
    return {} as never
  })

  await processor.enqueueLocalEventPush(userId, eventId.toString())
  assert.equal(enqueuedJobs.length, 1)
  assert.equal(enqueuedJobs[0]?.jobType, 'event_push')

  let deletedMappingIds = 0
  let suppressedMapping = false
  t.mock.method(googleCalendarRepository, 'findMappingsByEventId', async () =>
    [
      { _id: new Types.ObjectId(), integrationId, calendarConnectionId: calConnId, googleEventId: 'pending:1', canEdit: true },
      { _id: mappingId, integrationId, calendarConnectionId: calConnId, googleEventId: 'g-live-1', canEdit: true },
    ] as unknown as MappingDoc[],
  )
  t.mock.method(googleCalendarRepository, 'findIntegrationById', async () =>
    ({ _id: integrationId, status: 'connected', syncToGoogleEnabled: true }) as unknown as IntegrationDoc,
  )
  t.mock.method(googleCalendarRepository, 'deleteMappingById', async () => {
    deletedMappingIds += 1
  })
  t.mock.method(googleCalendarRepository, 'updateMappingById', async (_id: unknown, patch: Record<string, unknown>) => {
    if (patch.status === 'suppressed_local_delete') suppressedMapping = true
    return null
  })
  await processor.enqueueLocalEventDelete(userId, eventId.toString(), 'local_only')
  assert.equal(deletedMappingIds, 1)
  assert.equal(suppressedMapping, true)

  // executeEventPushJob recreates remotely deleted event (404 -> insert) and demotes 403 forbidden.
  let updatedEventSyncFields: Record<string, unknown> | undefined
  t.mock.method(googleCalendarRepository, 'findCalendarById', async () =>
    ({ _id: calConnId, googleCalendarId: 'primary', backgroundColor: '#2563EB' }) as unknown as CalendarConnDoc,
  )
  t.mock.method(googleCalendarRepository, 'findMappingById', async () =>
    ({
      _id: mappingId,
      integrationId,
      calendarConnectionId: calConnId,
      eduTrackEventId: eventId,
      googleEventId: 'missing-on-google',
      canEdit: true,
      status: 'pending_push',
    }) as unknown as MappingDoc,
  )
  t.mock.method(googleCalendarRepository, 'updateSyncedEvent', async (_u: string, _e: unknown, patch: Record<string, unknown>) => {
    updatedEventSyncFields = patch
  })

  const claimPush = { _id: new Types.ObjectId(), userId, integrationId, mappingId, jobType: 'event_push' } as unknown as ClaimedSyncJob
  await processor.executeEventPushJob(claimPush)
  assert.equal(insertedCount, 1)
  assert.equal(updatedEventSyncFields?.googleEventId, 'g-created-1')

  // 403 forbidden demotes mapping and marks event read-only when 0 editable mappings remain.
  let demotedReadOnly = false
  t.mock.method(googleCalendarRepository, 'findMappingById', async () =>
    ({
      _id: mappingId,
      integrationId,
      calendarConnectionId: calConnId,
      eduTrackEventId: eventId,
      googleEventId: 'forbidden-on-google',
      canEdit: true,
      status: 'pending_push',
    }) as unknown as MappingDoc,
  )
  t.mock.method(googleCalendarRepository, 'countEditableMappingsForEvent', async () => 0)
  t.mock.method(googleCalendarRepository, 'updateSyncedEvent', async (_u: string, _e: unknown, patch: Record<string, unknown>) => {
    if (patch.isGoogleReadOnly) demotedReadOnly = true
  })
  await assert.rejects(() => processor.executeEventPushJob(claimPush))
  assert.equal(demotedReadOnly, true)

  // executeEventDeleteJob & pushResolvedConflictToGoogle succeed cleanly.
  t.mock.method(googleCalendarRepository, 'findMappingById', async () =>
    ({
      _id: mappingId,
      integrationId,
      calendarConnectionId: calConnId,
      googleEventId: 'g-del-1',
      status: 'pending_delete',
    }) as unknown as MappingDoc,
  )
  await processor.executeEventDeleteJob({ _id: new Types.ObjectId(), userId, integrationId, mappingId } as unknown as ClaimedSyncJob)
  assert.equal(deletedRemoteId, 'g-del-1')

  let conflictResolved = false
  t.mock.method(googleCalendarRepository, 'findConflictById', async () =>
    ({
      _id: conflictId,
      integrationId,
      calendarConnectionId: calConnId,
      mappingId,
      eventId,
      googleEventId: 'g-live-2',
    }) as unknown as ConflictDoc,
  )
  t.mock.method(googleCalendarRepository, 'updateConflictById', async () => {
    conflictResolved = true
    return null
  })
  await processor.pushResolvedConflictToGoogle(userId, conflictId)
  assert.equal(conflictResolved, true)
})
