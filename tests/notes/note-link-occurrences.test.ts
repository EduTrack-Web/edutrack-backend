import assert from 'node:assert/strict'
import test from 'node:test'

import type { CalendarEventResponse } from '@/modules/calendar/types/calendar.types.js'
import {
  addRange,
  coversDay,
  describeLinkedOccurrence,
  mergeRanges,
  readLinkRange,
  readRanges,
  shiftRanges,
  subtractRange,
} from '@/modules/notes/services/note-link-occurrences.js'

const FIRST = '2031-03-03'
const one = (day: string) => ({ from: day, to: day })
const weekly = {
  id: 'e1',
  startDate: '2031-03-03T02:00:00.000Z',
  endDate: '2031-03-03T03:00:00.000Z',
  recurrence: { frequency: 'weekly', interval: 1 },
  timeZone: 'Asia/Ho_Chi_Minh',
} as CalendarEventResponse

test('liên kết cũ không có phạm vi thì áp dụng cho mọi buổi', () => {
  assert.deepEqual(readRanges(undefined), [])
  assert.equal(coversDay([], '2099-01-01'), true)
  assert.equal(coversDay([one('2031-03-10')], '2031-03-10'), true)
  assert.equal(coversDay([one('2031-03-10')], '2031-03-17'), false)
  assert.equal(coversDay([{ from: '2031-03-10', to: null }], '2031-03-03'), false)
})

test('gộp phạm vi: ngày liền nhau nhập làm một, phủ hết chuỗi thì thành tất cả', () => {
  assert.deepEqual(addRange([one('2031-03-10')], one('2031-03-11'), FIRST), [{ from: '2031-03-10', to: '2031-03-11' }])
  assert.deepEqual(addRange([one('2031-03-17')], one('2031-03-10'), FIRST), [one('2031-03-10'), one('2031-03-17')])
  assert.deepEqual(addRange([one('2031-03-10')], null, FIRST), [])
  assert.deepEqual(addRange([], one('2031-03-10'), FIRST), [])
  assert.deepEqual(addRange([one('2031-03-17')], { from: '2031-03-10', to: null }, FIRST), [{ from: '2031-03-10', to: null }])
  assert.deepEqual(mergeRanges([{ from: FIRST, to: null }], FIRST), [])
  assert.deepEqual(addRange([{ from: null, to: '2031-03-09' }, { from: '2031-03-11', to: null }], one('2031-03-10'), FIRST), [])
})

test('gỡ một buổi, các buổi sau hoặc tất cả', () => {
  assert.equal(subtractRange([], null, FIRST), null)
  assert.deepEqual(subtractRange([], one('2031-03-10'), FIRST), [{ from: null, to: '2031-03-09' }, { from: '2031-03-11', to: null }])
  assert.deepEqual(subtractRange([], one(FIRST), FIRST), [{ from: '2031-03-04', to: null }])
  assert.deepEqual(subtractRange([], { from: '2031-03-10', to: null }, FIRST), [{ from: null, to: '2031-03-09' }])
  assert.equal(subtractRange([one('2031-03-10')], one('2031-03-10'), FIRST), null)
  assert.deepEqual(subtractRange([one('2031-03-10')], one('2031-03-17'), FIRST), [one('2031-03-10')])
  assert.deepEqual(shiftRanges([{ from: '2031-02-28', to: null }], 1), [{ from: '2031-03-01', to: null }])
})

test('đọc phạm vi từ yêu cầu: tính theo múi giờ của sự kiện, buổi đầu trở đi là tất cả', () => {
  assert.equal(readLinkRange(weekly, undefined, undefined), null)
  assert.equal(readLinkRange(weekly, 'all', undefined), null)
  assert.deepEqual(readLinkRange(weekly, 'this', '2031-03-09T18:00:00.000Z'), one('2031-03-10'))
  assert.deepEqual(readLinkRange(weekly, 'following', '2031-03-10T02:00:00.000Z'), { from: '2031-03-10', to: null })
  assert.equal(readLinkRange(weekly, 'following', weekly.startDate), null)
  assert.equal(readLinkRange({ ...weekly, recurrence: { frequency: 'none', interval: 1 } }, 'this', weekly.startDate), null)
  for (const [scope, day] of [['tuần này', weekly.startDate], ['this', undefined], ['this', 'x'], ['this', '2031-02-01T00:00:00.000Z']]) {
    assert.throws(() => readLinkRange(weekly, scope, day), { statusCode: 422 })
  }
})

test('tìm buổi đầu tiên có ghi chú để hiện đúng ngày', () => {
  assert.equal(describeLinkedOccurrence(weekly, []).startDate, weekly.startDate)
  assert.equal(describeLinkedOccurrence(weekly, [one('2031-03-17')]).startDate, '2031-03-17T02:00:00.000Z')
  assert.equal(describeLinkedOccurrence(weekly, [{ from: '2031-03-11', to: null }]).startDate, '2031-03-17T02:00:00.000Z')
  assert.equal(describeLinkedOccurrence(weekly, [{ from: '2031-03-11', to: null }]).endDate, '2031-03-17T03:00:00.000Z')
  assert.equal('occurrences' in describeLinkedOccurrence({ ...weekly, recurrence: { frequency: 'none', interval: 1 } }, [one('2031-03-17')]), false)
})
