import assert from 'node:assert/strict'

import { FriendshipModel } from '@/modules/chat/models/friendship.model.js'

import type { SeededUser } from './test-context.js'

export const waitFor = async (check: () => Promise<boolean> | boolean, timeoutMs = 3_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (!await check()) {
    if (Date.now() > deadline) assert.fail(`Quá ${timeoutMs} ms mà điều kiện chưa đúng`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

export const befriend = async (first: SeededUser, second: SeededUser): Promise<string> => {
  const [userAId, userBId] = [first.id, second.id].sort()
  const created = await FriendshipModel.create({ userAId, userBId, requestedById: first.id, status: 'accepted', acceptedAt: new Date() })
  return String(created._id)
}
