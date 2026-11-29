import 'dotenv/config'

import { connectDatabase, disconnectDatabase } from '@/config/database.js'
import { env } from '@/config/env.js'
import { UserModel } from '@/modules/auth/models/user.model.js'

const run = async (): Promise<void> => {
  const identifier = process.argv[2]?.trim().toLowerCase()
  if (!identifier) {
    console.error('Usage: npm run admin:promote -- <email-or-username>')
    process.exitCode = 1
    return
  }

  if (!env.mongoUri) {
    throw new Error('MONGODB_URI is required')
  }

  await connectDatabase(env.mongoUri)
  try {
    const user = await UserModel.findOne({
      $or: [{ email: identifier }, { username: identifier }],
    }).select('fullName username email role status emailVerified')

    if (!user) {
      console.error(`Khong tim thay tai khoan voi email/username: ${identifier}`)
      process.exitCode = 1
      return
    }

    if (user.status !== 'active' || !user.emailVerified) {
      console.error('Chi co the cap quyen admin cho tai khoan da xac minh email va dang active.')
      process.exitCode = 1
      return
    }

    if (user.role === 'admin') {
      console.info(`Tai khoan @${user.username} (${user.email}) da la admin.`)
      return
    }

    user.role = 'admin'
    await user.save()
    console.info(`Da cap quyen admin cho @${user.username} (${user.email}).`)
  } finally {
    await disconnectDatabase()
  }
}

void run().catch((error: unknown) => {
  console.error('Khong the cap quyen admin:', error instanceof Error ? error.message : 'Unknown error')
  process.exitCode = 1
})
