import type { RequestHandler } from 'express'

import { chatReportsService } from '@/modules/chat/services/chat-reports.service.js'
import {
  parseCreateMessageReportBody,
  parseCreateSubjectReportBody,
} from '@/modules/chat/validations/chat-reports.validation.js'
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

export const reportChatSubject: RequestHandler = async (request, response) => {
  const auth = response.locals.auth as AuthenticatedRequestLocals
  const result = await chatReportsService.reportSubject(auth.userId, parseCreateSubjectReportBody(request.body))
  response.status(201).json({
    success: true,
    message: 'Đã gửi báo cáo vi phạm tới quản trị viên.',
    data: result,
  })
}
