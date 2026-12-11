import type { Namespace, Server } from 'socket.io'

import { UserModel } from '@/modules/auth/models/user.model.js'
import { verifyAccessToken } from '@/modules/auth/services/token.service.js'

export const DASHBOARD_SOCKET_NAMESPACE = '/dashboard'

export type DashboardRealtimeEventName =
  | 'dashboard:event-changed'
  | 'dashboard:note-changed'
  | 'dashboard:message-changed'

export interface DashboardEventChangedPayload {
  action: 'created' | 'updated' | 'deleted' | 'completed'
  eventId?: string
}

export interface DashboardNoteChangedPayload {
  action: 'created' | 'updated' | 'trashed' | 'restored' | 'deleted'
  noteId: string
  title?: string
  updatedAt?: string
}

export interface DashboardMessageChangedPayload {
  action: 'created' | 'read'
  conversationType: 'direct' | 'group'
  conversationId: string
}

const userRoom = (userId: string): string => `dashboard:user:${userId}`

const readCookie = (header: string | undefined, name: string): string | undefined => {
  if (!header) return undefined
  for (const pair of header.split(';')) {
    const separatorIndex = pair.indexOf('=')
    if (separatorIndex < 0) continue
    if (pair.slice(0, separatorIndex).trim() !== name) continue
    return decodeURIComponent(pair.slice(separatorIndex + 1).trim())
  }
  return undefined
}

class DashboardRealtimeHub {
  private namespace: Namespace | null = null

  register(io: Server): void {
    const dashboardNamespace = io.of(DASHBOARD_SOCKET_NAMESPACE)
    this.namespace = dashboardNamespace

    dashboardNamespace.use(async (socket, next) => {
      try {
        const accessToken = readCookie(socket.handshake.headers.cookie, 'edutrack_access')
        if (!accessToken) {
          next(new Error('UNAUTHORIZED'))
          return
        }
        const payload = verifyAccessToken(accessToken)
        const user = await UserModel.findById(payload.userId).select('status').lean()
        if (!user || user.status !== 'active') {
          next(new Error('UNAUTHORIZED'))
          return
        }
        socket.data.userId = payload.userId
        next()
      } catch {
        next(new Error('UNAUTHORIZED'))
      }
    })

    dashboardNamespace.on('connection', (socket) => {
      const userId = socket.data.userId as string | undefined
      if (userId) {
        void socket.join(userRoom(userId))
      }
    })
  }

  emitToUser(userId: string, event: DashboardRealtimeEventName, payload: unknown): void {
    if (!this.namespace || !userId) return
    this.namespace.to(userRoom(userId)).emit(event, payload)
  }

  emitToUsers(userIds: readonly string[], event: DashboardRealtimeEventName, payload: unknown): void {
    if (!this.namespace) return
    const uniqueIds = new Set(userIds.filter(Boolean))
    for (const userId of uniqueIds) {
      this.namespace.to(userRoom(userId)).emit(event, payload)
    }
  }
}

export const dashboardRealtimeHub = new DashboardRealtimeHub()

export const registerDashboardRealtime = (io: Server): void => {
  dashboardRealtimeHub.register(io)
}
