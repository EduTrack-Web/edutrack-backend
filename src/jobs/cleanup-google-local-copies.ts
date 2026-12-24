import 'dotenv/config'

import { connectDatabase, disconnectDatabase } from '@/config/database.js'
import { env } from '@/config/env.js'
import { cleanupGoogleLocalCopies } from '@/modules/calendar/services/google-local-copy-cleanup.service.js'

// Mặc định chỉ đếm. `--apply` xếp hàng xoá (worker đồng bộ thực hiện); `--include-deleted` gồm cả bản sao của sự kiện đã xoá.
const run = async (): Promise<void> => {
  if (!env.mongoUri) throw new Error('MONGODB_URI is required')
  const apply = process.argv.includes('--apply')
  await connectDatabase(env.mongoUri)
  try {
    const report = await cleanupGoogleLocalCopies({ apply, includeDeleted: process.argv.includes('--include-deleted') })
    console.info(apply ? 'Đã xếp hàng xoá bản sao trên Google Lịch:' : 'Chạy thử, chưa thay đổi gì (thêm --apply để xoá):', report)
  } finally {
    await disconnectDatabase()
  }
}

void run().catch((error: unknown) => {
  console.error('Google copy cleanup failed:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
