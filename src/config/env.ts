const DEFAULT_PORT = 8888
const DEFAULT_CLIENT_ORIGIN = 'http://localhost:5173'

const parsePort = (value: string | undefined): number => {
  if (value === undefined) {
    return DEFAULT_PORT
  }

  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535')
  }

  return port
}

const parseOrigins = (value: string | undefined): string[] => {
  const origins = value?.split(',').map((origin) => origin.trim()).filter(Boolean)
  return origins?.length ? origins : [DEFAULT_CLIENT_ORIGIN]
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parsePort(process.env.PORT),
  // Số yêu cầu tối đa mỗi phút từ một IP; 0 là tắt.
  apiRateLimitPerMinute: Number(process.env.API_RATE_LIMIT_PER_MINUTE ?? (process.env.NODE_ENV === 'production' ? 1200 : 0)),
  mongoUri: process.env.MONGODB_URI,
  clientOrigins: parseOrigins(process.env.CLIENT_ORIGINS),
  frontendUrl: process.env.FRONTEND_URL ?? DEFAULT_CLIENT_ORIGIN,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  resendApiKey: process.env.RESEND_API_KEY,
  resendFromEmail: process.env.RESEND_FROM_EMAIL,
  resendFromName: process.env.RESEND_FROM_NAME?.trim() || 'EduTrack',
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
  googleCallbackUrl: process.env.GOOGLE_CALLBACK_URL,
  googleCalendarCallbackUrl: process.env.GOOGLE_CALENDAR_CALLBACK_URL?.trim() || undefined,
  googleCalendarClientId: process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim() || undefined,
  googleCalendarClientSecret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim() || undefined,
  googleCalendarWebhookUrl: process.env.GOOGLE_CALENDAR_WEBHOOK_URL?.trim() || undefined,
  googleTokenEncryptionKey: process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim() || undefined,
  runEmbeddedWorker: process.env.RUN_EMBEDDED_WORKER !== 'false',
  holidayDataBaseUrl:
    process.env.HOLIDAY_DATA_BASE_URL ??
    (process.env.NODE_ENV === 'test'
      ? ''
      : 'https://raw.githubusercontent.com/EduTrack-Web/edutrack-backend/main/src/modules/calendar/data/official-holidays'),
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME,
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY,
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
  geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
  geminiFallbackModels: (
    process.env.GEMINI_FALLBACK_MODELS !== undefined
      ? process.env.GEMINI_FALLBACK_MODELS.split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : ['gemini-2.5-flash', 'gemini-2.5-flash-lite']
  ) as readonly string[],
} as const
