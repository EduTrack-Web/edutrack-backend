import assert from 'node:assert/strict'
import { test } from 'node:test'

import { env } from '@/config/env.js'
import { noteAiSuggestionsService } from '@/modules/notes/services/note-ai-suggestions.service.js'
import { AppError } from '@/shared/errors/app-error.js'

const rejectsWith = (input: unknown, status: number, code: string) => assert.rejects(
  noteAiSuggestionsService.suggest(input),
  (error: unknown) => error instanceof AppError && error.statusCode === status && error.code === code,
)

test('gợi ý ghi chú bằng AI: kiểm tra đầu vào, làm sạch kết quả và báo lỗi rõ khi AI trả sai', async (t) => {
  const mutableEnv = env as { geminiApiKey?: string }
  const previousKey = mutableEnv.geminiApiKey
  t.after(() => { mutableEnv.geminiApiKey = previousKey })
  const sent: Array<Record<string, unknown>> = []
  const answer = (text: string) => t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>)
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 })
  })

  mutableEnv.geminiApiKey = ''
  await rejectsWith({ text: 'Mai nộp bài' }, 503, 'AI_NOT_CONFIGURED')
  mutableEnv.geminiApiKey = 'gemini-test-key'
  answer('{}')
  for (const input of [undefined, null, {}, { text: 3 }, { text: ' ab ' }, { text: 'x'.repeat(5_001) }]) await rejectsWith(input, 422, 'INVALID_NOTE_AI_TEXT')
  assert.equal(sent.length, 0)

  answer(JSON.stringify({ title: `  Nộp   bài\n${'a'.repeat(200)}`, points: ['Hạn 12/01', 'Hạn 12/01', '', 7, ...Array.from({ length: 12 }, (_, index) => `Ý ${index}`)] }))
  const suggestion = await noteAiSuggestionsService.suggest({ text: ' Mai nộp bài ' })
  assert.equal(suggestion.title.length, 80)
  assert.match(suggestion.title, /^Nộp bài a/)
  assert.equal(suggestion.points.length, 8)
  assert.deepEqual(suggestion.points.slice(0, 2), ['Hạn 12/01', 'Ý 0'])
  assert.deepEqual(sent.at(-1)?.contents, [{ role: 'user', parts: [{ text: 'Mai nộp bài' }] }])

  for (const text of ['{sai json', 'null', '{"title":"","points":[]}']) {
    answer(text)
    await rejectsWith({ text: 'Mai nộp bài' }, 502, 'AI_NOTE_FAILED')
  }
})
