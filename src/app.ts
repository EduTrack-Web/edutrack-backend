import { isIP } from 'node:net'

import cookieParser from 'cookie-parser'
import cors from 'cors'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import helmet from 'helmet'

import { env } from '@/config/env.js'
import { apiRouter } from '@/routes/index.js'
import { errorHandler } from '@/shared/middleware/error-handler.js'
import { notFoundHandler } from '@/shared/middleware/not-found.js'

export const createApp = (): express.Express => {
  const app = express()

  app.disable('x-powered-by')
  if (env.nodeEnv === 'production') {
    app.set('trust proxy', 1)
    // Sau Cloudflare, req.ip mặc định là IP của proxy chứ không phải của người dùng.
    app.use((request, _response, next) => {
      const clientIp = request.header('cf-connecting-ip')
      if (clientIp && isIP(clientIp)) Object.defineProperty(request, 'ip', { value: clientIp })
      next()
    })
  }
  app.use(helmet({ crossOriginResourcePolicy: false }))
  app.use(cors({ origin: env.clientOrigins, credentials: true, maxAge: 7200 }))
  app.use('/api/v1', rateLimit({
    windowMs: 60_000,
    limit: () => env.apiRateLimitPerMinute,
    skip: () => !(env.apiRateLimitPerMinute > 0),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, code: 'TOO_MANY_REQUESTS', message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.' },
  }))
  app.use('/api/v1/calendar/categories/:categoryId/imports', express.json({ limit: '3mb' }))
  app.use(express.json({ limit: '1mb' }))
  app.use(express.urlencoded({ extended: true, limit: '1mb' }))
  app.use(cookieParser())
  app.use(express.static('public'))

  app.use('/api/v1', apiRouter)
  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
