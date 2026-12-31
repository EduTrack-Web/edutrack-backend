import { AppError } from '@/shared/errors/app-error.js'
import { env } from '@/config/env.js'
import {
  NOTE_CONTENT_MAX_BYTES,
  NOTE_CONTENT_MAX_DEPTH,
  NOTE_CONTENT_MAX_NODES,
  NOTE_FILE_MAX_SIZE_BYTES,
  NOTE_FILE_MIME_TYPES,
  NOTE_FORMULA_MAX_LENGTH,
  NOTE_INDENT_MAX,
  NOTE_LINK_MAX_LENGTH,
  NOTE_TABLE_MAX_COLUMNS,
  NOTE_TABLE_MAX_ROWS,
} from '@/modules/notes/config/notes.config.js'
import type { NoteContentMark, NoteContentNode } from '@/modules/notes/types/notes.types.js'

const quoteTypes = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList'])
const cellTypes = new Set([...quoteTypes, 'blockquote', 'codeBlock', 'image', 'mathBlock'])
const blockTypes = new Set([...cellTypes, 'horizontalRule', 'table', 'noteFile'])
const inlineTypes = new Set(['text', 'hardBreak', 'mathInline'])
const allowedMarks = new Set(['bold', 'italic', 'underline', 'strike', 'textStyle', 'highlight', 'link'])
const extendedTypes = new Set(['blockquote', 'codeBlock', 'horizontalRule', 'table', 'noteFile', 'mathInline', 'mathBlock'])
const extendedMarks = new Set(['strike', 'highlight', 'link'])
const textAlignments = new Set(['center', 'right', 'justify'])
const imageAlignments = new Set(['left', 'center', 'right'])
const linkProtocols = new Set(['http:', 'https:', 'mailto:'])
const fileMimeTypes = new Set(Object.values(NOTE_FILE_MIME_TYPES))
const fileIdPattern = /^[0-9a-f]{24}$/
const textColorPattern = /^#[0-9a-f]{6}$/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasOnlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key))

const contentError = (): AppError =>
  new AppError(422, 'INVALID_NOTE_CONTENT', 'Nội dung ghi chú không hợp lệ.', {
    content: 'Nội dung ghi chú không đúng định dạng được hỗ trợ.',
  })

const isIntegerBetween = (value: unknown, min: number, max: number): boolean =>
  Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max

const validateLinkHref = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > NOTE_LINK_MAX_LENGTH) throw contentError()
  if (!URL.canParse(value) || !linkProtocols.has(new URL(value).protocol)) throw contentError()
  return value
}

const validateTextAttrs = (value: Record<string, unknown>): Record<string, unknown> => {
  const { textAlign = null, indent = 0 } = value
  if (textAlign !== null && textAlign !== 'left' && !textAlignments.has(String(textAlign))) throw contentError()
  if (!isIntegerBetween(indent, 0, NOTE_INDENT_MAX)) throw contentError()
  return {
    ...(textAlignments.has(String(textAlign)) ? { textAlign } : {}),
    ...(indent ? { indent } : {}),
  }
}

const validateFormula = (value: unknown): Readonly<Record<string, unknown>> => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['latex']) || typeof value.latex !== 'string') throw contentError()
  if (!value.latex.trim() || value.latex.length > NOTE_FORMULA_MAX_LENGTH) throw contentError()
  return { latex: value.latex }
}

const validateFileAttrs = (value: unknown): Readonly<Record<string, unknown>> => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['fileId', 'name', 'size', 'mimeType'])) throw contentError()
  const { fileId, name, size, mimeType } = value
  if (typeof fileId !== 'string' || !fileIdPattern.test(fileId)) throw contentError()
  if (typeof name !== 'string' || !name || name.length > 255 || !fileMimeTypes.has(String(mimeType))) throw contentError()
  if (!isIntegerBetween(size, 1, NOTE_FILE_MAX_SIZE_BYTES)) throw contentError()
  return { fileId, name, size, mimeType }
}

const validateCellAttrs = (value: unknown): Readonly<Record<string, unknown>> => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['colspan', 'rowspan', 'colwidth', 'background'])) throw contentError()
  const { colspan = 1, rowspan = 1, colwidth = null, background = null } = value
  if (!isIntegerBetween(colspan, 1, NOTE_TABLE_MAX_COLUMNS) || !isIntegerBetween(rowspan, 1, NOTE_TABLE_MAX_ROWS)) {
    throw contentError()
  }
  if (colwidth !== null && (
    !Array.isArray(colwidth) || colwidth.length !== colspan || !colwidth.every((width) => isIntegerBetween(width, 0, 5_000))
  )) throw contentError()
  if (background !== null && (typeof background !== 'string' || !textColorPattern.test(background))) throw contentError()
  return { colspan, rowspan, colwidth, ...(background === null ? {} : { background: background.toLowerCase() }) }
}

const validateMarks = (value: unknown): readonly NoteContentMark[] => {
  if (!Array.isArray(value)) throw contentError()
  const seen = new Set<string>()
  return value.map((mark) => {
    if (!isRecord(mark) || typeof mark.type !== 'string') throw contentError()
    if (!allowedMarks.has(mark.type) || seen.has(mark.type)) throw contentError()
    seen.add(mark.type)
    if (mark.type === 'textStyle') {
      if (!hasOnlyKeys(mark, ['type', 'attrs']) || !isRecord(mark.attrs) || !hasOnlyKeys(mark.attrs, ['color'])) {
        throw contentError()
      }
      if (typeof mark.attrs.color !== 'string' || !textColorPattern.test(mark.attrs.color)) throw contentError()
      return { type: 'textStyle', attrs: { color: mark.attrs.color.toLowerCase() } }
    }
    if (mark.type === 'highlight' || mark.type === 'link') {
      const key = mark.type === 'link' ? 'href' : 'color'
      if (!hasOnlyKeys(mark, ['type', 'attrs']) || !isRecord(mark.attrs) || !hasOnlyKeys(mark.attrs, [key])) throw contentError()
      if (mark.type === 'link') return { type: 'link', attrs: { href: validateLinkHref(mark.attrs.href) } }
      if (typeof mark.attrs.color !== 'string' || !textColorPattern.test(mark.attrs.color)) throw contentError()
      return { type: 'highlight', attrs: { color: mark.attrs.color.toLowerCase() } }
    }
    if (!hasOnlyKeys(mark, ['type'])) throw contentError()
    return { type: mark.type as 'bold' | 'italic' | 'underline' | 'strike' }
  })
}

const validateImageAttrs = (value: unknown): Readonly<Record<string, unknown>> => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['src', 'alt', 'title', 'publicId', 'width', 'height', 'align'])) {
    throw contentError()
  }
  if (typeof value.src !== 'string' || typeof value.publicId !== 'string') throw contentError()
  if (value.alt !== null && value.alt !== undefined && typeof value.alt !== 'string') throw contentError()
  if (value.title !== null && value.title !== undefined && typeof value.title !== 'string') throw contentError()
  for (const dimension of ['width', 'height'] as const) {
    const size = value[dimension]
    if (size !== null && size !== undefined && (!Number.isSafeInteger(size) || Number(size) < 1)) {
      throw contentError()
    }
  }
  const { align, ...attrs } = value
  if (align === undefined || align === null) return attrs
  if (!imageAlignments.has(String(align))) throw contentError()
  return value
}

const textAttrsOf = (value: unknown): { attrs?: Readonly<Record<string, unknown>> } => {
  if (value === undefined) return {}
  if (!isRecord(value) || !hasOnlyKeys(value, ['textAlign', 'indent'])) throw contentError()
  const attrs = validateTextAttrs(value)
  return Object.keys(attrs).length > 0 ? { attrs } : {}
}

const validateChildren = (
  value: unknown,
  allowedTypes: ReadonlySet<string>,
  depth: number,
  counter: { count: number },
): readonly NoteContentNode[] => {
  if (!Array.isArray(value)) throw contentError()
  return value.map((child) => validateNode(child, allowedTypes, depth + 1, counter))
}

const validateNode = (
  value: unknown,
  allowedTypes: ReadonlySet<string>,
  depth: number,
  counter: { count: number },
): NoteContentNode => {
  counter.count += 1
  if (counter.count > NOTE_CONTENT_MAX_NODES || depth > NOTE_CONTENT_MAX_DEPTH || !isRecord(value)) throw contentError()
  if (typeof value.type !== 'string' || !allowedTypes.has(value.type)) throw contentError()

  switch (value.type) {
    case 'text': {
      if (!hasOnlyKeys(value, ['type', 'text', 'marks']) || typeof value.text !== 'string') throw contentError()
      return {
        type: 'text',
        text: value.text,
        ...(value.marks === undefined ? {} : { marks: validateMarks(value.marks) }),
      }
    }
    case 'hardBreak':
      if (!hasOnlyKeys(value, ['type', 'marks'])) throw contentError()
      return { type: 'hardBreak', ...(value.marks === undefined ? {} : { marks: validateMarks(value.marks) }) }
    case 'paragraph':
      if (!hasOnlyKeys(value, ['type', 'attrs', 'content'])) throw contentError()
      return {
        type: 'paragraph',
        ...textAttrsOf(value.attrs),
        ...(value.content === undefined ? {} : { content: validateChildren(value.content, inlineTypes, depth, counter) }),
      }
    case 'heading': {
      if (!hasOnlyKeys(value, ['type', 'attrs', 'content']) || !isRecord(value.attrs)) throw contentError()
      if (!hasOnlyKeys(value.attrs, ['level', 'textAlign', 'indent']) || ![1, 2, 3].includes(Number(value.attrs.level))) {
        throw contentError()
      }
      return {
        type: 'heading',
        attrs: { level: Number(value.attrs.level), ...validateTextAttrs(value.attrs) },
        ...(value.content === undefined ? {} : { content: validateChildren(value.content, inlineTypes, depth, counter) }),
      }
    }
    case 'image':
      if (!hasOnlyKeys(value, ['type', 'attrs'])) throw contentError()
      return { type: 'image', attrs: validateImageAttrs(value.attrs) }
    case 'bulletList':
      if (!hasOnlyKeys(value, ['type', 'content'])) throw contentError()
      return {
        type: value.type,
        content: validateChildren(value.content, new Set(['listItem']), depth, counter),
      }
    case 'orderedList': {
      if (!hasOnlyKeys(value, ['type', 'attrs', 'content']) || !isRecord(value.attrs)) throw contentError()
      if (!hasOnlyKeys(value.attrs, ['start', 'type'])) throw contentError()
      const start = value.attrs.start
      const listType = value.attrs.type
      if (!Number.isSafeInteger(start) || Number(start) < 0 || listType !== null) throw contentError()
      return {
        type: 'orderedList',
        attrs: { start, type: null },
        content: validateChildren(value.content, new Set(['listItem']), depth, counter),
      }
    }
    case 'listItem':
      if (!hasOnlyKeys(value, ['type', 'content'])) throw contentError()
      return {
        type: 'listItem',
        content: validateChildren(value.content, new Set(['paragraph', 'bulletList', 'orderedList']), depth, counter),
      }
    case 'taskList':
      if (!hasOnlyKeys(value, ['type', 'content'])) throw contentError()
      return { type: 'taskList', content: validateChildren(value.content, new Set(['taskItem']), depth, counter) }
    case 'taskItem': {
      if (!hasOnlyKeys(value, ['type', 'attrs', 'content']) || !isRecord(value.attrs)) throw contentError()
      if (!hasOnlyKeys(value.attrs, ['checked']) || typeof value.attrs.checked !== 'boolean') throw contentError()
      return {
        type: 'taskItem',
        attrs: { checked: value.attrs.checked },
        content: validateChildren(value.content, new Set(['paragraph', 'taskList']), depth, counter),
      }
    }
    case 'blockquote':
      if (!hasOnlyKeys(value, ['type', 'content'])) throw contentError()
      return { type: 'blockquote', content: validateChildren(value.content, quoteTypes, depth, counter) }
    case 'codeBlock': {
      if (!hasOnlyKeys(value, ['type', 'attrs', 'content'])) throw contentError()
      if (value.attrs !== undefined && (!isRecord(value.attrs) || !hasOnlyKeys(value.attrs, []))) throw contentError()
      const content = value.content === undefined ? [] : validateChildren(value.content, new Set(['text']), depth, counter)
      if (content.some((child) => child.marks?.length)) throw contentError()
      return { type: 'codeBlock', ...(content.length > 0 ? { content } : {}) }
    }
    case 'horizontalRule':
      if (!hasOnlyKeys(value, ['type'])) throw contentError()
      return { type: 'horizontalRule' }
    case 'mathInline':
    case 'mathBlock':
      if (!hasOnlyKeys(value, ['type', 'attrs', 'marks'])) throw contentError()
      return {
        type: value.type,
        attrs: validateFormula(value.attrs),
        ...(value.marks === undefined ? {} : { marks: validateMarks(value.marks) }),
      }
    case 'noteFile':
      if (!hasOnlyKeys(value, ['type', 'attrs'])) throw contentError()
      return { type: 'noteFile', attrs: validateFileAttrs(value.attrs) }
    case 'table': {
      if (!hasOnlyKeys(value, ['type', 'content'])) throw contentError()
      const rows = validateChildren(value.content, new Set(['tableRow']), depth, counter)
      if (rows.length < 1 || rows.length > NOTE_TABLE_MAX_ROWS) throw contentError()
      return { type: 'table', content: rows }
    }
    case 'tableRow': {
      if (!hasOnlyKeys(value, ['type', 'content'])) throw contentError()
      const cells = value.content === undefined
        ? []
        : validateChildren(value.content, new Set(['tableCell', 'tableHeader']), depth, counter)
      const columns = cells.reduce((total, cell) => total + Number(cell.attrs?.colspan), 0)
      if (columns > NOTE_TABLE_MAX_COLUMNS) throw contentError()
      return { type: 'tableRow', content: cells }
    }
    case 'tableCell':
    case 'tableHeader':
      if (!hasOnlyKeys(value, ['type', 'attrs', 'content'])) throw contentError()
      return {
        type: value.type,
        attrs: validateCellAttrs(value.attrs ?? {}),
        content: validateChildren(value.content, cellTypes, depth, counter),
      }
    default:
      throw contentError()
  }
}

// Nội dung mà giao diện bản cũ không đọc được, lưu lại từ đó sẽ làm mất dữ liệu
export const usesExtendedFormat = (node: NoteContentNode): boolean =>
  extendedTypes.has(node.type)
  || Boolean(node.marks?.some((mark) => extendedMarks.has(mark.type)))
  || ['textAlign', 'indent', 'align'].some((key) => node.attrs?.[key] !== undefined)
  || (node.content ?? []).some(usesExtendedFormat)

export const validateNoteContent = (value: unknown): NoteContentNode => {
  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    throw contentError()
  }
  if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > NOTE_CONTENT_MAX_BYTES) throw contentError()
  if (!isRecord(value) || value.type !== 'doc' || !hasOnlyKeys(value, ['type', 'content'])) throw contentError()
  const counter = { count: 1 }
  return {
    type: 'doc',
    content: validateChildren(value.content, blockTypes, 0, counter),
  }
}

export const extractPlainText = (node: NoteContentNode): string => {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'mathInline' || node.type === 'mathBlock') return String(node.attrs?.latex ?? '')
  if (node.type === 'noteFile') return String(node.attrs?.name ?? '')
  const separator = ['paragraph', 'listItem', 'taskItem'].includes(node.type) ? '\n' : ' '
  return (node.content ?? []).map(extractPlainText).join(separator).replace(/\s+/g, ' ').trim()
}

export const isBlankNoteContent = (node: NoteContentNode): boolean => {
  const hasObject = (current: NoteContentNode): boolean =>
    current.type === 'image' || current.type === 'table' || (current.content ?? []).some(hasObject)
  return !extractPlainText(node) && !hasObject(node)
}

export const createNoteContentPreview = (document: NoteContentNode): NoteContentNode => {
  const limits = { nodes: 0, characters: 0 }
  const cloneNode = (node: NoteContentNode): NoteContentNode | undefined => {
    if (limits.nodes >= 80 || limits.characters >= 800) return undefined
    limits.nodes += 1
    if (node.type === 'text') {
      const remaining = 800 - limits.characters
      const text = (node.text ?? '').slice(0, remaining)
      limits.characters += text.length
      return { ...node, text }
    }
    const content = node.content?.map(cloneNode).filter((child): child is NoteContentNode => child !== undefined)
    return { ...node, ...(content ? { content } : {}) }
  }
  return cloneNode(document) ?? { type: 'doc', content: [{ type: 'paragraph' }] }
}

const SAFE_CLOUDINARY_PUBLIC_ID_PATTERN = /^[a-zA-Z0-9/_-]+$/

const hasSafePublicId = (publicId: string): boolean =>
  SAFE_CLOUDINARY_PUBLIC_ID_PATTERN.test(publicId)
  && !publicId.includes('..')
  && !publicId.startsWith('/')
  && !publicId.endsWith('/')

const matchesCloudinaryAssetPath = (pathname: string, cloudName: string, publicId: string): boolean => {
  const prefix = `/${cloudName}/image/upload/`
  if (!pathname.startsWith(prefix)) return false
  const remainder = pathname.slice(prefix.length)
  const withoutVersion = remainder.replace(/^v\d+\//, '')
  const withoutExtension = withoutVersion.replace(/\.(jpg|jpeg|png|webp)$/i, '')
  return withoutExtension === publicId
}

export const validateNoteImageReferences = (
  node: NoteContentNode,
  userId: string,
  trustedPublicIds: ReadonlySet<string> = new Set(),
): void => {
  if (node.type === 'image') {
    const src = node.attrs?.src
    const publicId = node.attrs?.publicId
    if (!env.cloudinaryCloudName || typeof src !== 'string' || typeof publicId !== 'string') throw contentError()
    if (!hasSafePublicId(publicId)) throw contentError()
    let imageUrl: URL
    try {
      imageUrl = new URL(src)
    } catch {
      throw contentError()
    }
    const isCurrentUserAsset = publicId.startsWith(`edutrack/notes/${userId}/`)
    const isTrustedExistingAsset = trustedPublicIds.has(publicId)
    if (
      imageUrl.protocol !== 'https:'
      || imageUrl.hostname !== 'res.cloudinary.com'
      || !matchesCloudinaryAssetPath(imageUrl.pathname, env.cloudinaryCloudName, publicId)
      || (!isCurrentUserAsset && !isTrustedExistingAsset)
    ) {
      throw contentError()
    }
  }
  for (const child of node.content ?? []) validateNoteImageReferences(child, userId, trustedPublicIds)
}

export const extractNoteImagePublicIds = (node: NoteContentNode): string[] => {
  const publicIds = new Set<string>()
  const visit = (current: NoteContentNode): void => {
    if (current.type === 'image' && typeof current.attrs?.publicId === 'string') {
      publicIds.add(current.attrs.publicId)
    }
    for (const child of current.content ?? []) visit(child)
  }
  visit(node)
  return [...publicIds]
}

export const extractNoteFileIds = (node: NoteContentNode): string[] => [...new Set([
  ...(node.type === 'noteFile' ? [String(node.attrs?.fileId)] : []),
  ...(node.content ?? []).flatMap(extractNoteFileIds),
])]

export const replaceNoteFileIds = (node: NoteContentNode, ids: ReadonlyMap<string, string>): NoteContentNode => ({
  ...node,
  ...(node.type === 'noteFile' ? { attrs: { ...node.attrs, fileId: ids.get(String(node.attrs?.fileId)) } } : {}),
  ...(node.content ? { content: node.content.map((child) => replaceNoteFileIds(child, ids)) } : {}),
})
