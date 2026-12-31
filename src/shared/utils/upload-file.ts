import path from 'node:path'

const decodeMulterFileName = (rawName: string): string => {
  if (!rawName) return ''
  let hasHighLatin1 = false
  for (let i = 0; i < rawName.length; i += 1) {
    const code = rawName.charCodeAt(i)
    if (code > 0xff) return rawName.normalize('NFC')
    if (code >= 0x80) hasHighLatin1 = true
  }
  if (!hasHighLatin1) return rawName
  const decoded = Buffer.from(rawName, 'latin1').toString('utf8')
  return decoded.includes('\uFFFD') ? rawName : decoded.normalize('NFC')
}

export const sanitizeFileName = (rawName: string): string => {
  const decoded = decodeMulterFileName(rawName)
  const base = path.basename(decoded || 'tep-dinh-kem').replace(/[\r\n\0]/g, '').trim()
  return (base || 'tep-dinh-kem').slice(0, 255)
}

export const isPdfBuffer = (buf: Buffer): boolean =>
  buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-'

export const isZipContainer = (buf: Buffer): boolean =>
  buf.length >= 4 &&
  buf[0] === 0x50 &&
  buf[1] === 0x4b &&
  (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)
