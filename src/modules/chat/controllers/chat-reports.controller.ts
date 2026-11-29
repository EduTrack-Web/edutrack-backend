import type { RequestHandler } from 'express'

import { chatReportsService } from '@/modules/chat/services/chat-reports.service.js'
import { parseCreateMessageReportBody } from '@/modules/chat/validations/chat-reports.validation.js'
import type { AuthenticatedRequestLocals } from '@/shared/middleware/authenticate.js'

export const reportChatMessage: RequestHandler = async (request, response, next) => {
  try {
    const auth = response.locals.auth as AuthenticatedRequestLocals
    const input = parseCreateMessageReportBody(request.body)
    const result = await chatReportsService.reportMessage(auth.userId, input)
    response.status(201).json({
      success: true,
      message: 'Đã gửi báo cáo vi phạm tới quản trị viên.',
      data: result,
    })
  } catch (error: unknown) {
    next(error)
  }
}
