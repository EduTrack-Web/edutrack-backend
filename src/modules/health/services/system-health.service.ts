import type { Application } from 'express'
import mongoose from 'mongoose'

import { env } from '@/config/env.js'
import {
  CHAT_SOCKET_SERVER_KEY,
  getOnlineChatUsersCount,
  type ChatSocketServer,
} from '@/modules/chat/realtime/chat.realtime.js'

export type ServiceHealthStatus = 'healthy' | 'degraded' | 'unconfigured' | 'down'

export interface ServiceHealthItem {
  key: 'mongodb' | 'email' | 'googleOAuth' | 'socketIo'
  name: string
  status: ServiceHealthStatus
  summary: string
  latencyMs?: number
  details: Readonly<Record<string, string | number | boolean>>
}

export interface SystemHealthReport {
  overallStatus: 'healthy' | 'degraded' | 'down'
  checkedAt: string
  uptimeSeconds: number
  environment: string
  services: ServiceHealthItem[]
}

const databaseStates: Readonly<Record<number, string>> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
}

const maskEmailAddress = (email: string): string => {
  const trimmed = email.trim()
  const atIndex = trimmed.indexOf('@')
  if (atIndex <= 1) return trimmed
  const localPart = trimmed.slice(0, atIndex)
  const domainPart = trimmed.slice(atIndex)
  return `${localPart[0]}***${localPart[localPart.length - 1]}${domainPart}`
}

const checkMongoHealth = async (): Promise<ServiceHealthItem> => {
  const stateCode = mongoose.connection.readyState
  const stateLabel = databaseStates[stateCode] ?? 'unknown'

  if (stateCode !== 1 || !mongoose.connection.db) {
    return {
      key: 'mongodb',
      name: 'MongoDB Database',
      status: stateCode === 2 ? 'degraded' : 'down',
      summary: `Trạng thái kết nối: ${stateLabel}`,
      details: {
        readyState: stateLabel,
        connected: false,
      },
    }
  }

  const startedAt = performance.now()
  try {
    await mongoose.connection.db.admin().ping()
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt))
    return {
      key: 'mongodb',
      name: 'MongoDB Database',
      status: 'healthy',
      summary: 'Kết nối ổn định và phản hồi ping bình thường.',
      latencyMs,
      details: {
        readyState: stateLabel,
        connected: true,
        databaseName: mongoose.connection.name || 'default',
      },
    }
  } catch {
    return {
      key: 'mongodb',
      name: 'MongoDB Database',
      status: 'down',
      summary: 'Kết nối đang mở nhưng không phản hồi lệnh ping.',
      details: {
        readyState: stateLabel,
        connected: false,
      },
    }
  }
}

const PROBE_TIMEOUT_MS = 3_000

type ProbeResult = { reachable: boolean; status?: number; body?: string; latencyMs: number; error?: string }

/** Gọi thử dịch vụ ngoài có giới hạn thời gian; dùng `globalThis.fetch` để kiểm thử thay thế được. */
const probe = async (url: string, headers?: Record<string, string>): Promise<ProbeResult> => {
  const startedAt = Date.now()
  try {
    const response = await globalThis.fetch(url, { headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    const body = response.status >= 400 ? (await response.text()).slice(0, 300) : ''
    return { reachable: true, status: response.status, body, latencyMs: Date.now() - startedAt }
  } catch (error) {
    return { reachable: false, latencyMs: Date.now() - startedAt, error: error instanceof Error ? error.name : 'Error' }
  }
}

/** US-78.AC2, NFR-10: có cấu hình chưa đủ, phải xác nhận dịch vụ thực sự phản hồi mới báo bình thường. */
const classifyProbe = (
  base: Omit<ServiceHealthItem, 'status' | 'summary'>,
  result: ProbeResult,
  okSummary: string,
  isAuthOk: (status: number, body: string) => boolean,
): ServiceHealthItem => {
  const details = { ...base.details, probeLatencyMs: result.latencyMs, ...(result.status ? { probeStatus: result.status } : {}) }
  if (!result.reachable) {
    return { ...base, status: 'down', summary: `Đã cấu hình nhưng dịch vụ không phản hồi (${result.error}).`, details }
  }
  const status = result.status ?? 0
  if (status >= 500 || status === 429) {
    return { ...base, status: 'degraded', summary: `Dịch vụ phản hồi lỗi HTTP ${status}.`, details }
  }
  if (status >= 400 && !isAuthOk(status, result.body ?? '')) {
    return { ...base, status: 'down', summary: `Dịch vụ từ chối thông tin xác thực (HTTP ${status}).`, details }
  }
  return { ...base, status: 'healthy', summary: okSummary, details }
}

const checkEmailHealth = async (): Promise<ServiceHealthItem> => {
  const configured = checkEmailConfig()
  if (configured.status !== 'healthy') return configured
  const result = await probe('https://api.resend.com/domains', { Authorization: `Bearer ${env.resendApiKey!.trim()}` })
  // Khóa Resend chỉ có quyền gửi trả 401 restricted_api_key ở endpoint này: vẫn chứng tỏ dịch vụ và khóa hoạt động.
  return classifyProbe(configured, result, configured.summary, (_status, body) => body.includes('restricted_api_key'))
}

const checkGoogleOAuthHealth = async (): Promise<ServiceHealthItem> => {
  const configured = checkGoogleOAuthConfig()
  if (configured.status !== 'healthy') return configured
  const result = await probe('https://accounts.google.com/.well-known/openid-configuration')
  return classifyProbe(configured, result, configured.summary, () => false)
}

const checkEmailConfig = (): ServiceHealthItem => {
  const hasApiKey = Boolean(env.resendApiKey?.trim())
  const hasFromEmail = Boolean(env.resendFromEmail?.trim())

  if (hasApiKey && hasFromEmail) {
    return {
      key: 'email',
      name: 'Dịch vụ Email (OTP & Thông báo)',
      status: 'healthy',
      summary: 'Đã cấu hình sẵn sàng gửi OTP và email thông báo.',
      details: {
        provider: 'Resend API',
        configured: true,
        sender: maskEmailAddress(env.resendFromEmail!),
      },
    }
  }

  if (hasApiKey || hasFromEmail) {
    return {
      key: 'email',
      name: 'Dịch vụ Email (OTP & Thông báo)',
      status: 'degraded',
      summary: 'Thiếu một phần cấu hình email (API key hoặc địa chỉ gửi).',
      details: {
        provider: 'Resend API',
        configured: false,
        hasApiKey,
        hasFromEmail,
      },
    }
  }

  return {
    key: 'email',
    name: 'Dịch vụ Email (OTP & Thông báo)',
    status: 'unconfigured',
    summary: 'Chưa cấu hình dịch vụ gửi email trên môi trường hiện tại.',
    details: {
      provider: 'Resend API',
      configured: false,
    },
  }
}

const checkGoogleOAuthConfig = (): ServiceHealthItem => {
  const hasClientId = Boolean(env.googleClientId?.trim())
  const hasClientSecret = Boolean(env.googleClientSecret?.trim())
  const hasCallbackUrl = Boolean(env.googleCallbackUrl?.trim())

  if (hasClientId && hasClientSecret && hasCallbackUrl) {
    return {
      key: 'googleOAuth',
      name: 'Google OAuth 2.0',
      status: 'healthy',
      summary: 'Đã cấu hình đầy đủ thông số đăng nhập Google.',
      details: {
        configured: true,
        hasClientId,
        hasClientSecret,
        hasCallbackUrl,
      },
    }
  }

  if (hasClientId || hasClientSecret || hasCallbackUrl) {
    return {
      key: 'googleOAuth',
      name: 'Google OAuth 2.0',
      status: 'degraded',
      summary: 'Cấu hình Google OAuth chưa đầy đủ các biến môi trường bắt buộc.',
      details: {
        configured: false,
        hasClientId,
        hasClientSecret,
        hasCallbackUrl,
      },
    }
  }

  return {
    key: 'googleOAuth',
    name: 'Google OAuth 2.0',
    status: 'unconfigured',
    summary: 'Chưa bật tích hợp đăng nhập Google OAuth.',
    details: {
      configured: false,
    },
  }
}

const checkSocketIoHealth = (app: Application): ServiceHealthItem => {
  const socketServer = app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  if (!socketServer) {
    return {
      key: 'socketIo',
      name: 'Socket.io Realtime',
      status: 'down',
      summary: 'Máy chủ Socket.io chưa được khởi tạo trên ứng dụng.',
      details: {
        running: false,
        connectedSockets: 0,
        onlineUsers: 0,
      },
    }
  }

  const connectedSockets = socketServer.engine?.clientsCount ?? 0
  const onlineUsers = getOnlineChatUsersCount()

  return {
    key: 'socketIo',
    name: 'Socket.io Realtime',
    status: 'healthy',
    summary: 'Máy chủ realtime đang hoạt động bình thường.',
    details: {
      running: true,
      connectedSockets,
      onlineUsers,
    },
  }
}

export const getSystemHealthReport = async (app: Application): Promise<SystemHealthReport> => {
  const [mongoHealth, emailHealth, googleHealth, socketHealth] = await Promise.all([
    checkMongoHealth(),
    checkEmailHealth(),
    checkGoogleOAuthHealth(),
    Promise.resolve(checkSocketIoHealth(app)),
  ])

  const services: ServiceHealthItem[] = [mongoHealth, emailHealth, googleHealth, socketHealth]
  const hasCoreDown = mongoHealth.status === 'down' || socketHealth.status === 'down'
  const hasAnyIssue = services.some((item) => item.status !== 'healthy')

  return {
    overallStatus: hasCoreDown ? 'down' : hasAnyIssue ? 'degraded' : 'healthy',
    checkedAt: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    environment: env.nodeEnv,
    services,
  }
}
