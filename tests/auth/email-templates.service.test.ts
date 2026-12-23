import assert from 'node:assert/strict'
import test from 'node:test'

process.env.RESEND_API_KEY ??= 're_test_email_key'
process.env.RESEND_FROM_EMAIL ??= 'noreply@test.edutrack.local'

const sentBodies: Array<Record<string, unknown>> = []
let failNextSend = false

globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
  if (failNextSend) {
    return new Response('rate limit', { status: 429 })
  }
  if (typeof init?.body === 'string') {
    sentBodies.push(JSON.parse(init.body) as Record<string, unknown>)
  }
  return new Response(JSON.stringify({ id: 'ok' }), { status: 200 })
}) as typeof fetch

const { sendCategorySharedEmail, sendEventInvitationEmail, sendEventReminderEmail } = await import(
  '@/modules/auth/services/email.service.js'
)

test('event invitation, category share, and reminder email templates format VN details and swallow transport errors', async (t) => {
  sentBodies.length = 0
  failNextSend = false

  await sendEventInvitationEmail('guest@edu.vn', {
    title: 'Họp đồ án',
    creatorName: 'Minh',
    startDate: new Date('2026-12-25T02:00:00.000Z'),
    endDate: new Date('2026-12-25T03:30:00.000Z'),
    location: 'Phòng A2',
    onlineMeetingUrl: 'https://meet.example.com/room',
    description: 'Kiểm thử cuối kỳ',
  })

  await sendCategorySharedEmail('member@edu.vn', {
    categoryName: 'Lịch nhóm',
    sharerName: 'An',
    roleLabel: 'Chỉnh sửa sự kiện',
    description: 'Lịch chung',
  })

  await sendEventReminderEmail('owner@edu.vn', {
    title: 'Nộp tiểu luận',
    minutesBefore: 120,
    startDate: new Date('2026-12-25T07:00:00.000Z'),
    location: 'Online',
  })

  assert.equal(sentBodies.length, 3)
  assert.ok(String(sentBodies[0]?.subject).includes('Họp đồ án'))
  assert.ok(String(sentBodies[1]?.subject).includes('Lịch nhóm'))
  assert.ok(String(sentBodies[2]?.text).includes('2 giờ'))

  // Errors are caught and logged cleanly without breaking calling services.
  t.mock.method(console, 'warn', () => undefined)
  failNextSend = true
  await assert.doesNotReject(() =>
    sendEventReminderEmail('owner@edu.vn', {
      title: 'Test fail safe',
      minutesBefore: 15,
      startDate: new Date(),
    }),
  )
})
