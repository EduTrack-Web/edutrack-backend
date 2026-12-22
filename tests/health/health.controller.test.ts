import assert from 'node:assert/strict'
import test from 'node:test'
import type { Request, Response } from 'express'

import { getHealth } from '@/modules/health/controllers/health.controller.js'

const captureHealthResponse = (): { statusCode: number; body: Record<string, unknown> } => {
  const result = { statusCode: 0, body: {} as Record<string, unknown> }
  const response = {
    status(code: number) {
      result.statusCode = code
      return response
    },
    json(payload: Record<string, unknown>) {
      result.body = payload
      return response
    },
  } as unknown as Response

  getHealth({} as Request, response, () => undefined)
  return result
}

test('getHealth returns commitSha from RENDER_GIT_COMMIT or null when unset', () => {
  const previousCommit = process.env.RENDER_GIT_COMMIT
  try {
    delete process.env.RENDER_GIT_COMMIT
    const unsetResult = captureHealthResponse()
    assert.equal(unsetResult.statusCode, 200)
    assert.equal((unsetResult.body.data as { commitSha: string | null }).commitSha, null)

    process.env.RENDER_GIT_COMMIT = 'abc1234def5678'
    const setResult = captureHealthResponse()
    assert.equal(setResult.statusCode, 200)
    assert.equal((setResult.body.data as { commitSha: string | null }).commitSha, 'abc1234def5678')
  } finally {
    if (previousCommit === undefined) delete process.env.RENDER_GIT_COMMIT
    else process.env.RENDER_GIT_COMMIT = previousCommit
  }
})
