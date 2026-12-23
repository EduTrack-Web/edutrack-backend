/**
 * Môi trường cô lập cho kiểm thử Integration / API / E2E / Non-functional.
 * PHẢI được import đầu tiên trong file test, trước mọi module `@/…`, vì `src/config/env.ts` đọc `process.env` lúc nạp.
 *
 * - Không nạp `.env`, không dùng khóa thật của dịch vụ ngoài.
 * - Chỉ chạy khi có `EDUTRACK_TEST_MONGO_URI` trỏ tới MongoDB trên máy cục bộ; thiếu biến này test được SKIP, không tính Pass.
 * - Mỗi file test dùng một database riêng `edutrack_test_*` và chỉ xóa đúng database đó khi kết thúc.
 */
import { randomBytes } from 'node:crypto'

const TEST_DB_PREFIX = 'edutrack_test_'
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

const rawUri = process.env.EDUTRACK_TEST_MONGO_URI?.trim()
/** Trên CI đặt EDUTRACK_REQUIRE_FULL_SUITE=1: thiếu MongoDB thì báo lỗi thay vì bỏ qua để không có kết quả xanh giả. */
export const requireFullSuite = process.env.EDUTRACK_REQUIRE_FULL_SUITE === '1'
if (requireFullSuite && !rawUri) throw new Error('EDUTRACK_REQUIRE_FULL_SUITE=1 nhưng thiếu EDUTRACK_TEST_MONGO_URI')

const buildIsolatedUri = (value: string): string => {
  const url = new URL(value)
  if (url.protocol !== 'mongodb:' || !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error('EDUTRACK_TEST_MONGO_URI chỉ được trỏ tới MongoDB cục bộ (localhost/127.0.0.1).')
  }
  // Đo tải nhiều tiến trình API dùng chung một database kiểm thử đã tạo (vẫn bắt buộc tiền tố edutrack_test_).
  const shared = process.env.EDUTRACK_TEST_DB_NAME?.trim()
  url.pathname = shared?.startsWith(TEST_DB_PREFIX) ? `/${shared}` : `/${TEST_DB_PREFIX}${process.pid}_${randomBytes(4).toString('hex')}`
  return url.toString()
}

export const isolatedMongoUri = rawUri ? buildIsolatedUri(rawUri) : undefined
export const isTestDatabaseName = (name: string | undefined): boolean => Boolean(name?.startsWith(TEST_DB_PREFIX))

/** Truyền vào tùy chọn `skip` của node:test. */
export const skipWithoutMongo: string | false = isolatedMongoUri
  ? false
  : 'Thiếu EDUTRACK_TEST_MONGO_URI (MongoDB cục bộ) nên chưa thực thi'

process.env.NODE_ENV = 'test'
process.env.JWT_ACCESS_SECRET = 'isolated-test-secret-not-used-anywhere-else'
process.env.RESEND_API_KEY = 'test-key-captured-locally'
process.env.RESEND_FROM_EMAIL = 'noreply@edutrack.test'
process.env.RUN_EMBEDDED_WORKER = 'false'
process.env.CLIENT_ORIGINS = 'http://localhost:5199,http://localhost:5197'
process.env.FRONTEND_URL = 'http://localhost:5199'
for (const key of [
  'MONGODB_URI', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL', 'GOOGLE_CALENDAR_CLIENT_ID',
  'GOOGLE_CALENDAR_CLIENT_SECRET', 'GOOGLE_CALENDAR_CALLBACK_URL', 'GOOGLE_CALENDAR_WEBHOOK_URL',
  'GOOGLE_TOKEN_ENCRYPTION_KEY', 'GEMINI_API_KEY',
]) delete process.env[key]

export interface CapturedEmail { to: string; subject: string; text: string }
export const sentEmails: CapturedEmail[] = []

/**
 * Chặn mọi lời gọi HTTP ra ngoài máy; riêng Resend được ghi lại để lấy OTP nên không email nào được gửi thật.
 * Phải cài ngay lúc nạp vì `email.service.ts` giữ tham chiếu `fetch` khi khởi tạo.
 */
export const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (LOCAL_HOSTS.has(url.hostname)) return realFetch(input, init)
  if (url.hostname === 'api.resend.com') {
    // Trang trạng thái hệ thống gọi thử GET /domains; trả phản hồi giả để không chạm dịch vụ thật.
    if ((init?.method ?? 'GET').toUpperCase() === 'GET') return Response.json({ data: [] })
    const body = JSON.parse(String(init?.body)) as { to: string[]; subject: string; text: string }
    sentEmails.push({ to: body.to[0] ?? '', subject: body.subject, text: body.text })
    return Response.json({ id: `captured-${sentEmails.length}` })
  }
  throw new Error(`Kiểm thử cô lập không cho phép gọi ra ngoài: ${url.hostname}`)
}
