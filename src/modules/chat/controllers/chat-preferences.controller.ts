import type { RequestHandler } from 'express'

import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'
import {
  CHAT_SOCKET_SERVER_KEY,
  publishUserPresenceVisibility,
  type ChatSocketServer,
} from '@/modules/chat/realtime/chat.realtime.js'
import { chatPreferencesService } from '@/modules/chat/services/chat-preferences.service.js'

const userIdFrom = (locals: Record<string, unknown>): string =>
  (locals.auth as AuthenticatedRequestLocals).userId

export const getChatPreferences: RequestHandler = async (_request, response) => {
  const data = await chatPreferencesService.getOwnSettings(userIdFrom(response.locals))
  response.json({ success: true, data })
}

export const markChatComposerGuideSeen: RequestHandler = async (_request, response) => {
  await chatPreferencesService.markComposerGuideSeen(userIdFrom(response.locals))
  response.json({ success: true, data: { composerGuideSeen: true } })
}

export const updateChatPreferences: RequestHandler = async (request, response) => {
  const userId = userIdFrom(response.locals)
  const preferences = await chatPreferencesService.updatePreferences(userId, request.body)
  const io = response.app.get(CHAT_SOCKET_SERVER_KEY) as ChatSocketServer | undefined
  publishUserPresenceVisibility(io, userId, preferences.showActivityStatus)
  response.json({
    success: true,
    data: { preferences },
    message: 'Đã cập nhật cài đặt trò chuyện.',
  })
}
