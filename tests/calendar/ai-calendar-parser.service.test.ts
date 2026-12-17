import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import {
  buildGeminiModelQueue,
  requestGeminiGenerateContent,
} from '@/modules/calendar/services/ai-calendar-parser.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('ai-calendar-parser.service Gemini retry & fallback', () => {
  it('builds deduplicated ordered model queue', () => {
    const queue = buildGeminiModelQueue('gemini-3.5-flash-lite', [
      'gemini-2.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash-lite',
      ' ',
    ])
    assert.deepEqual(queue, [
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ])
  })

  it('retries once on transient 503 and succeeds on the primary model', async () => {
    const calledUrls: string[] = []
    globalThis.fetch = (async (input: URL | RequestInfo) => {
      calledUrls.push(String(input))
      if (calledUrls.length === 1) {
        return new Response('overloaded', { status: 503 })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch

    const res = await requestGeminiGenerateContent({ test: true }, { retryDelayMs: 0 })
    assert.equal(res.status, 200)
    assert.equal(calledUrls.length, 2)
  })

  it('falls back to secondary model when primary model keeps returning 503', async () => {
    const calledUrls: string[] = []
    globalThis.fetch = (async (input: URL | RequestInfo) => {
      const url = String(input)
      calledUrls.push(url)
      if (url.includes('gemini-2.5-flash:')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      return new Response('overloaded', { status: 503 })
    }) as typeof fetch

    const res = await requestGeminiGenerateContent({ test: true }, { retryDelayMs: 0 })
    assert.equal(res.status, 200)
    assert.equal(calledUrls.length, 3)
    assert.ok(calledUrls[2]?.includes('gemini-2.5-flash:generateContent'))
  })

  it('throws 503 AI_UNAVAILABLE when all candidate models return 503', async () => {
    globalThis.fetch = (async () => new Response('overloaded', { status: 503 })) as typeof fetch

    await assert.rejects(
      () => requestGeminiGenerateContent({ test: true }, { retryDelayMs: 0 }),
      (err: unknown) => {
        assert.ok(err instanceof AppError)
        assert.equal(err.statusCode, 503)
        assert.equal(err.code, 'AI_UNAVAILABLE')
        return true
      },
    )
  })

  it('fails immediately without fallback on 400 bad request', async () => {
    let calls = 0
    globalThis.fetch = (async () => {
      calls += 1
      return new Response('bad request', { status: 400 })
    }) as typeof fetch

    await assert.rejects(
      () => requestGeminiGenerateContent({ test: true }, { retryDelayMs: 0 }),
      (err: unknown) => {
        assert.ok(err instanceof AppError)
        assert.equal(err.statusCode, 502)
        assert.equal(err.code, 'AI_REQUEST_FAILED')
        return true
      },
    )
    assert.equal(calls, 1)
  })
})
