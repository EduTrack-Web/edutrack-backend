import assert from 'node:assert/strict'
import test from 'node:test'

import { AppError } from '@/shared/errors/app-error.js'
import {
  extractNoteImagePublicIds,
  extractNoteFileIds,
  extractPlainText,
  isBlankNoteContent,
  replaceNoteFileIds,
  usesExtendedFormat,
  validateNoteContent,
} from '@/modules/notes/validation/note-content.validation.js'

test('accepts the supported Tiptap nodes and extracts searchable plain text', () => {
  const content = validateNoteContent({
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Tiêu đề', marks: [{ type: 'underline' }] }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Kiến thức ', marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#052659' } }] },
          { type: 'text', text: 'quan trọng', marks: [{ type: 'italic' }] },
        ],
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ôn bài' }] }],
          },
        ],
      },
    ],
  })

  assert.equal(extractPlainText(content), 'Tiêu đề Kiến thức quan trọng Ôn bài')
})

test('extracts unique Cloudinary public ids for note cleanup', () => {
  const content = validateNoteContent({
    type: 'doc',
    content: [
      { type: 'image', attrs: { src: 'https://example.test/1', publicId: 'notes/image-1' } },
      { type: 'image', attrs: { src: 'https://example.test/2', publicId: 'notes/image-1' } },
      { type: 'image', attrs: { src: 'https://example.test/3', publicId: 'notes/image-2' } },
    ],
  })

  assert.deepEqual(extractNoteImagePublicIds(content), ['notes/image-1', 'notes/image-2'])
})

test('rejects nodes, marks and attributes outside the allowed editor schema', () => {
  const invalidDocuments = [
    { type: 'doc', content: [{ type: 'heading', attrs: { level: 4 } }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link' }] }] }] },
    { type: 'doc', content: [{ type: 'iframe', attrs: { src: 'https://example.com' } }] },
    { type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false, admin: true }, content: [{ type: 'paragraph' }] }] }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'textStyle', attrs: { color: 'url(javascript:alert(1))' } }] }] }] },
  ]

  for (const document of invalidDocuments) {
    assert.throws(
      () => validateNoteContent(document),
      (error: unknown) => error instanceof AppError && error.code === 'INVALID_NOTE_CONTENT',
    )
  }
})

test('keeps marks on line breaks and lists starting at zero, still rejects unsafe values', () => {
  const lineBreak = (marks: unknown) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'hardBreak', marks }] }] })
  const list = (start: number) => ({
    type: 'doc',
    content: [{ type: 'orderedList', attrs: { start, type: null }, content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }],
  })
  assert.deepEqual(validateNoteContent(lineBreak([{ type: 'bold' }])), lineBreak([{ type: 'bold' }]))
  assert.deepEqual(validateNoteContent(list(0)), list(0))
  for (const invalid of [lineBreak([{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]), list(-1), list(1.5)]) {
    assert.throws(() => validateNoteContent(invalid), (error: unknown) => error instanceof AppError && error.statusCode === 422)
  }
})

const doc = (...content: unknown[]) => ({ type: 'doc', content })
const text = (value: string, marks?: unknown[]) => ({ type: 'paragraph', content: [{ type: 'text', text: value, ...(marks ? { marks } : {}) }] })
const cell = (value: string, attrs: Record<string, unknown> = {}) => ({ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, ...attrs }, content: [text(value)] })
const row = (...cells: unknown[]) => ({ type: 'tableRow', content: cells })
const file = (attrs: Record<string, unknown> = {}) => ({
  type: 'noteFile', attrs: { fileId: 'a'.repeat(24), name: 'Đề cương.pdf', size: 1200, mimeType: 'application/pdf', ...attrs },
})

test('nhận nội dung mở rộng, bỏ thuộc tính mặc định và tìm kiếm được', () => {
  const rich = doc(
    { type: 'paragraph', attrs: { textAlign: 'center', indent: 2 }, content: [{ type: 'text', text: 'Giữa', marks: [{ type: 'strike' }, { type: 'highlight', attrs: { color: '#ffee88' } }, { type: 'link', attrs: { href: 'https://example.com/a?b=1' } }] }] },
    { type: 'heading', attrs: { level: 1, textAlign: 'right' }, content: [{ type: 'text', text: 'Mục' }] },
    { type: 'blockquote', content: [text('Trích')] },
    { type: 'codeBlock', content: [{ type: 'text', text: 'if (a) {\n  b()\n}' }] },
    { type: 'horizontalRule' },
    { type: 'table', content: [row({ ...cell('Mã'), type: 'tableHeader' }, cell('Đạt', { colwidth: [120], background: '#1f3864' }))] },
    { type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: 'x^2' } }] },
    { type: 'mathBlock', attrs: { latex: '\\frac{a}{b}' } },
    { type: 'image', attrs: { src: 'https://example.test/1', publicId: 'a', width: 20, height: 10, align: 'left' } },
    file(),
  )
  const content = validateNoteContent(rich)
  assert.deepEqual(content, rich)
  assert.equal(usesExtendedFormat(content), true)
  for (const word of ['Mã Đạt', 'x^2', '\\frac{a}{b}', 'Đề cương.pdf']) assert.ok(extractPlainText(content).includes(word), word)

  const plain = validateNoteContent(doc({ type: 'paragraph', attrs: { textAlign: 'left', indent: 0 }, content: [{ type: 'text', text: 'Thường' }] }, { type: 'image', attrs: { src: 'x', publicId: 'a', align: null } }))
  assert.deepEqual(plain, doc(text('Thường'), { type: 'image', attrs: { src: 'x', publicId: 'a' } }))
  assert.equal(usesExtendedFormat(plain), false)
})

test('từ chối liên kết nguy hiểm, bảng quá lớn, công thức và tệp không hợp lệ', () => {
  const link = (href: unknown, extra: Record<string, unknown> = {}) => doc(text('x', [{ type: 'link', attrs: { href, ...extra } }]))
  const invalid = [
    link('javascript:alert(1)'), link('data:text/html,x'), link('/notes'), link(null), link('https://a.vn', { onclick: 'x' }), link(`https://a.vn/${'x'.repeat(2_100)}`),
    doc(text('x', [{ type: 'highlight', attrs: { color: 'red;background:url(x)' } }])),
    doc({ type: 'paragraph', attrs: { textAlign: 'start' } }), doc({ type: 'paragraph', attrs: { indent: 7 } }), doc({ type: 'paragraph', attrs: { style: 'x' } }),
    doc({ type: 'codeBlock', content: [{ type: 'text', text: 'x', marks: [{ type: 'bold' }] }] }),
    doc({ type: 'table', content: [] }),
    doc({ type: 'table', content: Array.from({ length: 101 }, () => row(cell('x'))) }),
    doc({ type: 'table', content: [row(...Array.from({ length: 21 }, () => cell('x')))] }),
    doc({ type: 'table', content: [row(cell('x', { colwidth: [1, 2] }))] }),
    doc({ type: 'table', content: [row(cell('x', { background: 'url(https://example.com)' }))] }),
    doc({ type: 'table', content: [row({ ...cell('x'), content: [{ type: 'table', content: [row(cell('x'))] }] })] }),
    doc({ type: 'mathBlock', attrs: { latex: '  ' } }), doc({ type: 'mathBlock', attrs: { latex: 'x'.repeat(2_001) } }),
    doc(file({ fileId: 'x' })), doc(file({ mimeType: 'text/html' })), doc(file({ size: 11 * 1024 * 1024 })), doc(file({ url: 'https://a.vn' })),
    doc({ type: 'image', attrs: { src: 'x', publicId: 'a', align: 'justify' } }),
  ]
  for (const document of invalid) {
    assert.throws(() => validateNoteContent(document), (error: unknown) => error instanceof AppError && error.statusCode === 422, JSON.stringify(document).slice(0, 160))
  }
})

test('ghi chú chỉ có bảng, công thức hoặc tệp không bị coi là trống; đổi được mã tệp khi nhân bản', () => {
  for (const node of [{ type: 'table', content: [row(cell(''))] }, { type: 'mathBlock', attrs: { latex: 'x' } }, file()]) {
    const document = node.type === 'table' ? doc({ type: 'table', content: [row({ ...cell('x'), content: [{ type: 'paragraph' }] })] }) : doc(node)
    assert.equal(isBlankNoteContent(validateNoteContent(document)), false)
  }
  assert.equal(isBlankNoteContent(validateNoteContent(doc({ type: 'horizontalRule' }, { type: 'paragraph' }))), true)
  const copied = replaceNoteFileIds(validateNoteContent(doc(file())), new Map([['a'.repeat(24), 'b'.repeat(24)]]))
  assert.deepEqual(extractNoteFileIds(copied), ['b'.repeat(24)])
})
