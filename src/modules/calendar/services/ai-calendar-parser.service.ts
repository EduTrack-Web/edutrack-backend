import { env } from '@/config/env.js'
import { calendarRepository } from '@/modules/calendar/repositories/calendar.repository.js'
import type {
  EntryType,
  EventPriority,
  RecurrenceConfig,
  RecurrenceFrequency,
  ReminderItem,
} from '@/modules/calendar/types/calendar.types.js'
import { AppError } from '@/shared/errors/app-error.js'

const GEMINI_TIMEOUT_MS = 15_000
const GEMINI_RETRY_DELAY_MS = 500
const MIN_PROMPT_LENGTH = 3
const MAX_PROMPT_LENGTH = 500
const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh'
const TRANSIENT_HTTP_STATUSES = new Set([500, 502, 503, 504])
const FALLBACK_HTTP_STATUSES = new Set([404, 429, 500, 502, 503, 504])

export const buildGeminiModelQueue = (
  primaryModel: string,
  fallbackModels: readonly string[],
): string[] => {
  const seen = new Set<string>()
  const queue: string[] = []
  for (const raw of [primaryModel, ...fallbackModels]) {
    const model = raw.trim()
    if (!model || seen.has(model)) continue
    seen.add(model)
    queue.push(model)
  }
  return queue
}

const waitMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
 * Call Gemini generateContent with one short retry on transient 5xx errors
 * and automatic fallback across configured models when 503/429 occurs.
 */
export const requestGeminiGenerateContent = async (
  body: Record<string, unknown>,
  options: { retryDelayMs?: number } = {},
): Promise<Response> => {
  const models = buildGeminiModelQueue(env.geminiModel, env.geminiFallbackModels)
  const retryDelayMs = options.retryDelayMs ?? GEMINI_RETRY_DELAY_MS
  let lastStatus: number | null = null
  let hadNetworkFailure = false

  for (const model of models) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.geminiApiKey ?? '')}`
    const maxAttempts = 2

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let response: Response
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
        })
      } catch {
        hadNetworkFailure = true
        if (attempt < maxAttempts) {
          await waitMs(retryDelayMs)
          continue
        }
        break
      }

      if (response.ok) {
        return response
      }

      lastStatus = response.status
      console.warn('[AiCalendarParser] Gemini API non-OK status:', response.status, 'model:', model)

      if (TRANSIENT_HTTP_STATUSES.has(response.status) && attempt < maxAttempts) {
        await waitMs(retryDelayMs)
        continue
      }

      if (FALLBACK_HTTP_STATUSES.has(response.status)) {
        break
      }

      throw new AppError(
        502,
        'AI_REQUEST_FAILED',
        'Dịch vụ AI không phản hồi hợp lệ. Vui lòng thử lại sau.',
      )
    }
  }

  if (lastStatus === 429) {
    throw new AppError(
      429,
      'AI_RATE_LIMITED',
      'Dịch vụ AI đang quá tải hoặc hết hạn mức. Vui lòng thử lại sau.',
    )
  }

  if (lastStatus === 503) {
    throw new AppError(
      503,
      'AI_UNAVAILABLE',
      'Dịch vụ AI đang quá tải tạm thời. Vui lòng thử lại sau vài giây hoặc nhập trực tiếp.',
    )
  }

  if (hadNetworkFailure && lastStatus === null) {
    throw new AppError(
      502,
      'AI_REQUEST_FAILED',
      'Không thể kết nối dịch vụ AI lúc này. Vui lòng thử lại hoặc nhập thủ công.',
    )
  }

  throw new AppError(
    502,
    'AI_REQUEST_FAILED',
    'Dịch vụ AI không phản hồi hợp lệ. Vui lòng thử lại sau.',
  )
}

const VALID_FREQUENCIES: ReadonlySet<RecurrenceFrequency> = new Set([
  'none',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'weekdays',
  'custom',
])
const VALID_PRIORITIES: ReadonlySet<EventPriority> = new Set(['low', 'medium', 'high', 'urgent'])

export interface NaturalLanguageEventDraft {
  entryType: EntryType
  title: string
  description: string
  startDate: string
  endDate: string
  deadline: string | null
  isAllDay: boolean
  location: string
  onlineMeetingUrl: string
  priority: EventPriority
  calendarId?: string
  recurrence: RecurrenceConfig
  reminders: ReminderItem[]
  checklist: Array<{ title: string; isCompleted: boolean }>
}

const isValidTimeZone = (tz: string): boolean => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const getTimeZoneOffsetLabel = (date: Date, timeZone: string): string => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'longOffset',
    }).formatToParts(date)
    const offsetPart = parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
    const match = offsetPart.match(/GMT([+-]\d{2}:\d{2})/)
    return match?.[1] ?? '+07:00'
  } catch {
    return '+07:00'
  }
}

const buildUpcomingDaysReference = (now: Date, timeZone: string): string => {
  const formatter = new Intl.DateTimeFormat('vi-VN', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const lines: string[] = []
  for (let i = 0; i < 14; i += 1) {
    const d = new Date(now.getTime() + i * 86_400_000)
    const label = i === 0 ? 'Hôm nay' : i === 1 ? 'Ngày mai' : i === 2 ? 'Ngày kia' : `+${i} ngày`
    lines.push(`- ${label}: ${formatter.format(d)}`)
  }
  return lines.join('\n')
}

const formatLocalNow = (now: Date, timeZone: string): string => {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .format(now)
      .replace(' ', 'T')
  } catch {
    return now.toISOString()
  }
}

const isSafeHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const parsed = new URL(value.trim())
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

const parseValidDate = (value: unknown): Date | null => {
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = new Date(value.trim())
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

const sanitizeDraft = (
  raw: unknown,
  options: {
    now: Date
    defaultDurationMinutes: number
    editableCategories: Array<{ id: string; name: string }>
    fallbackTitle: string
  },
): NaturalLanguageEventDraft => {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}

  const entryType: EntryType = obj.entryType === 'task' ? 'task' : 'event'
  const rawTitle = typeof obj.title === 'string' ? obj.title.trim() : ''
  const title = (rawTitle || options.fallbackTitle).slice(0, 150)
  const description = typeof obj.description === 'string' ? obj.description.trim().slice(0, 2000) : ''
  const location = typeof obj.location === 'string' ? obj.location.trim().slice(0, 200) : ''
  const onlineMeetingUrl = isSafeHttpUrl(obj.onlineMeetingUrl) ? obj.onlineMeetingUrl.trim() : ''
  const priority: EventPriority =
    typeof obj.priority === 'string' && VALID_PRIORITIES.has(obj.priority as EventPriority)
      ? (obj.priority as EventPriority)
      : 'medium'
  const isAllDay = obj.isAllDay === true

  let start = parseValidDate(obj.startDate)
  if (!start) {
    start = new Date(options.now)
    start.setMinutes(0, 0, 0)
    start.setHours(start.getHours() + 1)
  }

  let end = parseValidDate(obj.endDate)
  if (!end || end.getTime() <= start.getTime()) {
    end = new Date(start.getTime() + options.defaultDurationMinutes * 60_000)
  }

  let deadline: string | null = null
  if (entryType === 'task') {
    const parsedDeadline = parseValidDate(obj.deadline) ?? end
    deadline = parsedDeadline.toISOString()
  }

  const rawRec =
    obj.recurrence && typeof obj.recurrence === 'object'
      ? (obj.recurrence as Record<string, unknown>)
      : {}
  const frequency: RecurrenceFrequency =
    typeof rawRec.frequency === 'string' && VALID_FREQUENCIES.has(rawRec.frequency as RecurrenceFrequency)
      ? (rawRec.frequency as RecurrenceFrequency)
      : 'none'
  const intervalRaw = Number(rawRec.interval)
  const interval =
    Number.isInteger(intervalRaw) && intervalRaw >= 1 && intervalRaw <= 99 ? intervalRaw : 1
  const daysOfWeek = Array.isArray(rawRec.daysOfWeek)
    ? Array.from(
        new Set(
          rawRec.daysOfWeek.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6),
        ),
      )
    : []
  const countRaw = rawRec.count !== null && rawRec.count !== undefined ? Number(rawRec.count) : null
  const count =
    countRaw !== null && Number.isInteger(countRaw) && countRaw >= 1 && countRaw <= 365
      ? countRaw
      : null
  const untilParsed = parseValidDate(rawRec.until)
  const until = untilParsed ? untilParsed.toISOString() : null

  const recurrence: RecurrenceConfig =
    frequency === 'none'
      ? { frequency: 'none', interval: 1, daysOfWeek: [], until: null, count: null }
      : {
          frequency,
          interval,
          daysOfWeek: frequency === 'custom' ? daysOfWeek : [],
          until: count ? null : until,
          count,
        }

  const reminders: ReminderItem[] = []
  if (Array.isArray(obj.reminders)) {
    for (const item of obj.reminders.slice(0, 10)) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const method = rec.method === 'email' ? 'email' : 'in-app'
      const mins = Number(rec.minutesBefore)
      if (Number.isInteger(mins) && mins >= 0 && mins <= 40320) {
        reminders.push({ method, minutesBefore: mins })
      }
    }
  }

  const checklist: Array<{ title: string; isCompleted: boolean }> = []
  if (entryType === 'task' && Array.isArray(obj.checklist)) {
    const seen = new Set<string>()
    for (const rawItem of obj.checklist.slice(0, 50)) {
      if (typeof rawItem !== 'string') continue
      const clean = rawItem.trim().slice(0, 150)
      if (!clean || seen.has(clean.toLowerCase())) continue
      seen.add(clean.toLowerCase())
      checklist.push({ title: clean, isCompleted: false })
    }
  }

  let calendarId: string | undefined
  if (typeof obj.suggestedCategoryName === 'string' && obj.suggestedCategoryName.trim()) {
    const targetName = obj.suggestedCategoryName.trim().toLowerCase()
    const matched = options.editableCategories.find(
      (cat) => cat.name.trim().toLowerCase() === targetName,
    )
    if (matched) calendarId = matched.id
  }

  return {
    entryType,
    title,
    description,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    deadline,
    isAllDay,
    location,
    onlineMeetingUrl,
    priority,
    calendarId,
    recurrence,
    reminders,
    checklist,
  }
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    entryType: { type: 'STRING', enum: ['event', 'task'] },
    title: { type: 'STRING' },
    description: { type: 'STRING' },
    startDate: { type: 'STRING' },
    endDate: { type: 'STRING' },
    deadline: { type: 'STRING', nullable: true },
    isAllDay: { type: 'BOOLEAN' },
    location: { type: 'STRING' },
    onlineMeetingUrl: { type: 'STRING' },
    priority: { type: 'STRING', enum: ['low', 'medium', 'high', 'urgent'] },
    suggestedCategoryName: { type: 'STRING' },
    recurrence: {
      type: 'OBJECT',
      properties: {
        frequency: {
          type: 'STRING',
          enum: ['none', 'daily', 'weekly', 'monthly', 'yearly', 'weekdays', 'custom'],
        },
        interval: { type: 'INTEGER' },
        daysOfWeek: { type: 'ARRAY', items: { type: 'INTEGER' } },
        until: { type: 'STRING', nullable: true },
        count: { type: 'INTEGER', nullable: true },
      },
      required: ['frequency', 'interval'],
    },
    reminders: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          method: { type: 'STRING', enum: ['in-app', 'email'] },
          minutesBefore: { type: 'INTEGER' },
        },
        required: ['method', 'minutesBefore'],
      },
    },
    checklist: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['entryType', 'title', 'startDate', 'endDate', 'isAllDay', 'priority', 'recurrence'],
} as const

export const aiCalendarParserService = {
  async parseNaturalLanguage(
    userId: string,
    userEmail: string | undefined,
    input: unknown,
  ): Promise<NaturalLanguageEventDraft> {
    if (!env.geminiApiKey) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'Tính năng AI chưa được cấu hình API key trên máy chủ.',
      )
    }

    const body = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (text.length < MIN_PROMPT_LENGTH || text.length > MAX_PROMPT_LENGTH) {
      throw new AppError(
        422,
        'INVALID_AI_PROMPT',
        `Mô tả lịch trình phải dài từ ${MIN_PROMPT_LENGTH} đến ${MAX_PROMPT_LENGTH} ký tự.`,
        {
          text: `Vui lòng nhập mô tả từ ${MIN_PROMPT_LENGTH} đến ${MAX_PROMPT_LENGTH} ký tự.`,
        },
      )
    }

    const rawTimeZone = typeof body.timeZone === 'string' ? body.timeZone.trim() : ''
    const timeZone = rawTimeZone && isValidTimeZone(rawTimeZone) ? rawTimeZone : DEFAULT_TIME_ZONE
    const rawDuration = Number(body.defaultDurationMinutes)
    const defaultDurationMinutes =
      Number.isInteger(rawDuration) && rawDuration >= 15 && rawDuration <= 480 ? rawDuration : 60
    const preferredHint =
      body.preferredEntryType === 'task'
        ? 'Người dùng đang mở tab Nhiệm vụ & Deadline (ưu tiên task nếu ngữ cảnh phù hợp).'
        : body.preferredEntryType === 'event'
          ? 'Người dùng đang mở tab Sự kiện.'
          : ''

    const categories = await calendarRepository.findCategoriesByUserId(userId, userEmail)
    const editableCategories = categories
      .filter((c) => {
        const ownerId =
          c.userId && typeof c.userId === 'object' && '_id' in c.userId
            ? String((c.userId as { _id: unknown })._id)
            : String(c.userId)
        if (ownerId === userId) return true
        const cleanEmail = userEmail?.trim().toLowerCase()
        const shared = c.sharedWith ?? c.settings?.sharedWith ?? []
        return Boolean(
          cleanEmail &&
            shared.some(
              (m) =>
                m.email?.trim().toLowerCase() === cleanEmail &&
                (m.role === 'editor' || m.role === 'admin'),
            ),
        )
      })
      .map((c) => ({ id: String(c._id), name: c.name }))

    const now = new Date()
    const offsetLabel = getTimeZoneOffsetLabel(now, timeZone)
    const localNow = `${formatLocalNow(now, timeZone)}${offsetLabel}`
    const upcomingRef = buildUpcomingDaysReference(now, timeZone)
    const categoryNames = editableCategories.map((c) => c.name).join(', ')

    const systemPrompt = [
      'Bạn là trợ lý trích xuất lịch trình tiếng Việt/Anh cho ứng dụng EduTrack.',
      `Thời gian hiện tại: ${localNow} (múi giờ ${timeZone}, offset ${offsetLabel}).`,
      'Bảng tham chiếu các ngày sắp tới:',
      upcomingRef,
      categoryNames ? `Danh sách lịch hiện có của người dùng: ${categoryNames}.` : '',
      preferredHint,
      'Quy tắc bắt buộc:',
      `- Trả về ISO 8601 kèm offset ${offsetLabel} cho startDate, endDate, deadline, until.`,
      '- Nếu nhắc tới nộp bài, deadline, làm bài tập, công việc cần hoàn thành -> entryType = "task", đặt deadline và tách các bước (nếu có) vào checklist.',
      '- Nếu nhắc tới họp, học, lịch hẹn, sự kiện -> entryType = "event".',
      `- Nếu không nêu giờ kết thúc, lấy startDate + ${defaultDurationMinutes} phút.`,
      '- Nếu chỉ nêu ngày mà không nêu giờ cụ thể -> isAllDay = true (startDate 00:00:00, endDate 23:59:59).',
      '- Lặp lại: "hằng ngày" -> daily; "hằng tuần" -> weekly; "T2-T6" -> weekdays; "hằng tháng" -> monthly; "hằng năm" -> yearly; lặp vào các thứ cụ thể trong tuần -> custom với daysOfWeek (0=CN, 1=T2, 2=T3, 3=T4, 4=T5, 5=T6, 6=T7). Không lặp -> frequency="none", interval=1.',
      '- Nếu có link họp (Google Meet, Zoom, Teams...) thì đưa vào onlineMeetingUrl.',
      '- Nếu không nhắc tới nhắc nhở, trả reminders = [].',
    ]
      .filter(Boolean)
      .join('\n')

    const response = await requestGeminiGenerateContent({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
      },
    })

    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const rawJsonText = payload.candidates?.[0]?.content?.parts?.[0]?.text
    if (!rawJsonText) {
      throw new AppError(
        502,
        'AI_PARSE_FAILED',
        'AI chưa trích xuất được thông tin lịch trình. Vui lòng mô tả rõ hơn.',
      )
    }

    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(rawJsonText)
    } catch {
      throw new AppError(
        502,
        'AI_PARSE_FAILED',
        'Dữ liệu AI trả về chưa hợp lệ. Vui lòng thử lại.',
      )
    }

    return sanitizeDraft(parsedJson, {
      now,
      defaultDurationMinutes,
      editableCategories,
      fallbackTitle: text.slice(0, 80),
    })
  },
}
