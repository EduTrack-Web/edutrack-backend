import assert from 'node:assert/strict'
import test from 'node:test'
import { Types } from 'mongoose'

import { chatMessagesRepository } from '@/modules/chat/repositories/chat-messages.repository.js'
import { chatReportsRepository, type PersistedMessageSnapshot } from '@/modules/chat/repositories/chat-reports.repository.js'
import { directConversationsRepository } from '@/modules/chat/repositories/direct-conversations.repository.js'
import { chatReportsService } from '@/modules/chat/services/chat-reports.service.js'
import { AppError } from '@/shared/errors/app-error.js'

type GroupMembership = Awaited<ReturnType<typeof chatMessagesRepository.findMembership>>
type DirectConv = Awaited<ReturnType<typeof directConversationsRepository.findAcceptedConversationById>>
type PendingReport = NonNullable<Awaited<ReturnType<typeof chatReportsRepository.findPendingReport>>>
type CreatedReport = Awaited<ReturnType<typeof chatReportsRepository.createPendingReport>>

const makeSnapshot = (overrides: Partial<PersistedMessageSnapshot> = {}): PersistedMessageSnapshot => ({
  _id: new Types.ObjectId(),
  groupId: new Types.ObjectId(),
  senderId: new Types.ObjectId(),
  content: 'Tin nhắn vi phạm',
  isRecalled: false,
  isDeletedByAdmin: false,
  createdAt: new Date(),
  ...overrides,
})

test('chatReportsService enforces membership, blocks self-reporting and recalled messages, and prevents duplicate reports', async (t) => {
  const reporterObjId = new Types.ObjectId()
  const reporterId = reporterObjId.toString()
  const senderObjId = new Types.ObjectId()
  const groupId = new Types.ObjectId()
  const messageObjId = new Types.ObjectId()
  const messageId = messageObjId.toString()

  t.mock.method(chatReportsRepository, 'findGroupMessageById', async () => null)
  await assert.rejects(
    chatReportsService.reportMessage(reporterId, { targetType: 'group_message', messageId, reasonCategory: 'spam' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'MESSAGE_NOT_FOUND',
  )

  t.mock.method(chatReportsRepository, 'findGroupMessageById', async () =>
    makeSnapshot({ _id: messageObjId, groupId, senderId: senderObjId }),
  )
  t.mock.method(chatMessagesRepository, 'findMembership', async () => null)
  await assert.rejects(
    chatReportsService.reportMessage(reporterId, { targetType: 'group_message', messageId, reasonCategory: 'spam' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 403 && err.code === 'FORBIDDEN_CHAT_REPORT',
  )

  t.mock.method(chatMessagesRepository, 'findMembership', async () => ({ _id: new Types.ObjectId() } as unknown as GroupMembership))
  t.mock.method(chatReportsRepository, 'findGroupMessageById', async () =>
    makeSnapshot({ _id: messageObjId, groupId, senderId: senderObjId, isRecalled: true }),
  )
  await assert.rejects(
    chatReportsService.reportMessage(reporterId, { targetType: 'group_message', messageId, reasonCategory: 'spam' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'MESSAGE_ALREADY_REMOVED',
  )

  t.mock.method(chatReportsRepository, 'findGroupMessageById', async () =>
    makeSnapshot({ _id: messageObjId, groupId, senderId: reporterObjId }),
  )
  await assert.rejects(
    chatReportsService.reportMessage(reporterId, { targetType: 'group_message', messageId, reasonCategory: 'spam' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'CANNOT_REPORT_OWN_MESSAGE',
  )

  // Appends second reporter to existing pending report; rejects duplicate reporter.
  t.mock.method(chatReportsRepository, 'findGroupMessageById', async () =>
    makeSnapshot({ _id: messageObjId, groupId, senderId: senderObjId }),
  )
  t.mock.method(chatReportsRepository, 'findPendingReport', async () =>
    ({
      _id: 'rep-1',
      reporters: [{ userId: reporterId }],
    }) as unknown as PendingReport,
  )
  await assert.rejects(
    chatReportsService.reportMessage(reporterId, { targetType: 'group_message', messageId, reasonCategory: 'spam' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'ALREADY_REPORTED',
  )

  t.mock.method(chatReportsRepository, 'findPendingReport', async () =>
    ({
      _id: 'rep-1',
      reporters: [{ userId: new Types.ObjectId().toString() }],
    }) as unknown as PendingReport,
  )
  t.mock.method(chatReportsRepository, 'appendReporterToPendingReport', async () => 2)
  const appended = await chatReportsService.reportMessage(reporterId, {
    targetType: 'group_message',
    messageId,
    reasonCategory: 'harassment',
    description: 'Quấy rối',
  })
  assert.deepEqual(appended, { reportId: 'rep-1', reportCount: 2 })
})

test('chatReportsService creates pending report for direct messages when accepted participant reports', async (t) => {
  const reporterId = new Types.ObjectId().toString()
  const senderObjId = new Types.ObjectId()
  const convId = new Types.ObjectId()
  const messageObjId = new Types.ObjectId()
  const messageId = messageObjId.toString()

  t.mock.method(chatReportsRepository, 'findDirectMessageById', async () =>
    makeSnapshot({ _id: messageObjId, groupId: undefined, conversationId: convId, senderId: senderObjId }),
  )
  t.mock.method(directConversationsRepository, 'findAcceptedConversationById', async () => ({ _id: convId } as unknown as DirectConv))
  t.mock.method(chatReportsRepository, 'findPendingReport', async () => null)
  t.mock.method(chatReportsRepository, 'createPendingReport', async () => ({ _id: 'rep-new' } as unknown as CreatedReport))

  const created = await chatReportsService.reportMessage(reporterId, {
    targetType: 'direct_message',
    messageId,
    reasonCategory: 'inappropriate',
  })
  assert.deepEqual(created, { reportId: 'rep-new', reportCount: 1 })
})
