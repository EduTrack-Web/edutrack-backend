import '../support/isolated-env.js'

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { createAccessToken } from '@/modules/auth/services/token.service.js'

import { type BrowserApp, type Page, skipWithoutBrowser, startBrowserApp } from '../support/browser.js'
import { connectTestDatabase, dropTestDatabase, seedUser, startTestServer } from '../support/test-context.js'

const WIDTHS = [360, 390, 768, 1024, 1440, 1920, 3840]
const GUEST_PATHS = ['/login', '/register', '/forgot-password']
const MEMBER_PATHS = ['/dashboard', '/calendar', '/notes', '/chat', '/account']

describe('Phi chức năng – tương thích bề rộng 360–3840 px, sáng/tối, Việt/Anh', { skip: skipWithoutBrowser, concurrency: 4 }, () => {
  let server: Awaited<ReturnType<typeof startTestServer>>
  let app: BrowserApp
  let accessToken = ''

  before(async () => {
    await connectTestDatabase()
    server = await startTestServer(5196, true)
    app = await startBrowserApp(5197, 5196)
    const user = await seedUser({ fullName: 'Nguyễn Hoàng Phương Uyên Trâm Anh Thư' })
    accessToken = createAccessToken(user.id, user.role)
  })
  after(async () => { await app?.stop(); await server?.stop(); await dropTestDatabase() })

  const overflowing = async (page: Page, path: string): Promise<string[]> => {
    await page.goto(path)
    await page.waitFor(`location.pathname.startsWith('${path}')`)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const found: string[] = []
    for (const width of WIDTHS) {
      await page.setViewport(width)
      // Khi đổi bề rộng, thanh bên mất khoảng 0,2 giây để thu lại. Cho tối đa 3 giây để hết tràn và phải giữ
      // nguyên như vậy 6 lần đọc liên tiếp; tràn thật kéo dài vẫn bị phát hiện.
      const { scroll, widest } = await page.evaluate<{ scroll: number; widest: string }>(`(async () => {
        const read = () => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
        for (let fits = 0, tries = 0; fits < 6 && tries < 60; tries += 1) {
          await new Promise((done) => setTimeout(done, 50))
          fits = read() <= innerWidth ? fits + 1 : 0
        }
        const wide = [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).at(-1)
        return { scroll: read(), widest: wide ? wide.tagName + '.' + String(wide.className).slice(0, 80) : '' }
      })()`)
      if (scroll > width) found.push(`${path} ở ${width}px tràn ${scroll - width}px (${widest})`)
    }
    return found
  }

  for (const language of ['VI', 'EN']) {
    for (const theme of ['light', 'dark']) {
      it(`[NFR-09] không tràn ngang ở ${WIDTHS.length} bề rộng × ${GUEST_PATHS.length + MEMBER_PATHS.length} trang (${language}, ${theme})`, async () => {
        const [guest, member] = [await app.newPage(), await app.newPage()]
        await member.setCookie('edutrack_access', accessToken)
        for (const page of [guest, member]) {
          await page.goto('/login')
          await page.evaluate(`localStorage.setItem('edutrack-language', '${language}'); localStorage.setItem('edutrack-theme', '${theme}')`)
        }
        const [first, second] = await Promise.all([
          (async () => { const all: string[] = []; for (const path of GUEST_PATHS) all.push(...await overflowing(guest, path)); return all })(),
          (async () => { const all: string[] = []; for (const path of MEMBER_PATHS) all.push(...await overflowing(member, path)); return all })(),
        ])
        assert.equal(await member.evaluate(`document.documentElement.classList.contains('dark')`), theme === 'dark')
        assert.deepEqual([...first, ...second], [])
      })
    }
  }
})
