import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const paths = [...readFileSync('src/router/index.ts', 'utf8').matchAll(/path: '([^']+)'/g)]
  .map(match => match[1].replace(':code', '000001'))
const dist = process.env.LAYOUT_DIST || 'dist'
const { version } = JSON.parse(readFileSync(dist + '/version.json', 'utf8'))
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})
const server = await preview({ configFile: false, build: { outDir: dist }, preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
const failures = []
const selectors = {
  '/': '.home-page', '/pc': '.pc-home', '/market': '.hub-page', '/mine': '.mine-page',
  '/settings': '.settings-page', '/manage': '.manage-page', '/news/detail': '.news-page',
  '/login': '.auth-page [autocomplete=current-password]', '/register': '.auth-page [autocomplete=new-password]',
  '/charity': '.charity-page', '/fund/000001': '.fund-detail-shell',
}

async function inspect(width, height, theme) {
  const desktop = width >= 1024
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: !desktop, hasTouch: !desktop,
    ...(!desktop && { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' }),
  })
  const label = [width, height, theme].join('-')
  page.on('pageerror', e => failures.push([label, page.url(), e.message]))
  if (process.env.OFFLINE_DIST) {
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin + '/' !== origin || !/^\/[a-zA-Z0-9_./-]*$/.test(url.pathname) || url.pathname.includes('..')) return route.abort()
      const path = dist + (url.pathname === '/' ? '/index.html' : url.pathname)
      return route.fulfill({ path }).catch(() => route.abort())
    })
  } else   await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort())
  await page.addInitScript(({ version, theme }) => {
    localStorage.jgb_startup_notice_shown = version
    localStorage.jgb_user_settings = JSON.stringify({ theme, reduceMotion: theme === 'dark' })
    localStorage.jgb_fund_codes = JSON.stringify(['000001','000002'])
    localStorage.jgb_fund_names = JSON.stringify({ '000001': '超长名称基金用于检查不同屏幕下的换行和截断效果', '000002': '样本基金' })
  }, { version, theme })
  page.setDefaultTimeout(6000)
  try {
    for (const path of paths) {
      const home = ['/', '/pc'].includes(path)
      const expected = home ? desktop ? '/pc' : '/' : path
      await page.goto(origin + '#' + path, { waitUntil: 'domcontentloaded' })
      const selector = selectors[expected] ?? '.settings-sub-page:not(.auth-page)'
      await page.waitForFunction(({ expected, selector }) => location.hash === '#' + expected && document.querySelector(selector)
        && document.querySelectorAll('.app-main > div').length === 1
        && !document.querySelector('.route-fade-leave-active,.route-fade-enter-active'), { expected, selector })
      await page.waitForTimeout(120)
      const issues = await page.evaluate(({ desktop, expected }) => {
        const errors = []
        const mobileTable = document.querySelector('.home-page .fund-table')
        if (expected === '/' && !mobileTable) errors.push('missing mobile table')
        if (mobileTable) {
          const body = mobileTable.closest('.list-body')
          const headers = mobileTable.tHead.rows[0].cells
          const first = headers[0].getBoundingClientRect()
          const bounds = body.getBoundingClientRect()
          const initial = body.scrollLeft
          if (headers.length !== 4) errors.push('mobile table columns')
          body.scrollLeft = body.scrollWidth
          if (body.clientWidth < 480 && body.scrollLeft === 0) errors.push('mobile table cannot scroll')
          if (Math.abs(headers[0].getBoundingClientRect().left - first.left) > 1) errors.push('fund name moved')
          const last = headers[headers.length - 1].getBoundingClientRect()
          if (last.right > bounds.right + 1 || last.left < first.right - 1) errors.push('last column obscured')
          body.scrollLeft = initial
        }
        const tools = document.querySelector('.home-page .card-toolbar')
        if (tools && tools.scrollWidth > tools.clientWidth + 1) errors.push('mobile tools overflow')
        const main = document.querySelector('.app-main')
        const view = main.lastElementChild
        const full = ['/login','/register','/news/detail'].includes(expected) || expected.startsWith('/fund/')
        if (document.querySelectorAll('.desk-bar').length !== Number(desktop)) errors.push('desktop navigation')
        const nav = document.querySelector('.bottom-nav')
        if (!!nav !== (!desktop && !full)) errors.push('bottom navigation')
        if (desktop && main.clientWidth < innerWidth * 0.9) errors.push('desktop constrained')
        if (view.getBoundingClientRect().bottom > innerHeight + 2 || document.documentElement.scrollWidth > innerWidth) errors.push('viewport')
        if (expected === '/settings') {
          const items = [...view.querySelectorAll('.entry-item')]
          const columns = desktop ? 4 : innerWidth >= 768 ? 2 : 1
          const banner = view.querySelector('.settings-banner')
          if (!banner || getComputedStyle(banner).backgroundImage === 'none') errors.push('settings background')
          if (view.querySelector('.settings-body').firstElementChild !== view.querySelector('.entry-list')) errors.push('settings order')
          if (items.length !== 8 || new Set(items.map(el => el.offsetLeft)).size !== columns) errors.push('settings grid')
        }
        if (expected === '/mine') {
          const entries = [...view.querySelectorAll('.entry-item')]
          const columns = desktop ? 4 : innerWidth >= 768 ? 2 : 1
          if (entries.length !== 4 || new Set(entries.map(el => el.offsetLeft)).size !== columns) errors.push('profile grid')
          const banner = view.querySelector('.account-banner')
          if (!banner || getComputedStyle(banner).backgroundImage === 'none') errors.push('profile background')
          for (const el of view.querySelectorAll('.mine-body,.account-banner,.user-name,.account-action')) {
            if (el.scrollWidth > el.clientWidth + 1) errors.push('overflow ' + el.className)
          }
        }
        for (const el of view.querySelectorAll('.settings-banner,.quality-panel,.settings-body,.manage-body,.entry-item,.setting-item,.about-row,.sync-row,.auth-card,.detail-body,.desk-inner,.charity-body,.news-header,.fund-op-card')) {
          if (el.clientWidth && el.scrollWidth > el.clientWidth + 3) errors.push('overflow ' + el.className)
        }
        const body = view.querySelector('.settings-body,.manage-body,.charity-body,.mine-body')
        const indices = view.querySelector('.index-bar')
        if (indices && nav && innerHeight > 560 && indices.getBoundingClientRect().bottom > nav.getBoundingClientRect().top) errors.push('index bar hidden')
        if (expected === '/' && view.querySelector('.fund-list-scroll').clientHeight < 90) errors.push('fund list too short')
        if (body && nav && body.getBoundingClientRect().bottom > nav.getBoundingClientRect().top + 1) errors.push('covered by bottom navigation')
        return [...new Set(errors)]
      }, { desktop, expected })
      if (issues.length) failures.push([label, path, ...issues])
      if (process.env.LAYOUT_SHOTS && ['/settings','/settings/appearance','/fund/000001','/market','/manage','/charity','/'].includes(path)) {
        await page.screenshot({ path: process.env.LAYOUT_SHOTS + '/' + label + path.replaceAll('/','-') + '.png' })
      }
    }
    await page.goto(origin + '#/settings')
    await page.locator('.settings-page .reset-icon-btn').click()
    await page.locator('.modal-card .btn-cancel').click()
    await page.locator('.settings-page a[href$="/settings/about"]').click()
    await page.locator('.settings-sub-page .about-info').waitFor()
    await page.locator('.settings-sub-page .back-btn').click()
    await page.locator('.settings-page').waitFor()
    await page.locator('.settings-page a[href$="/settings/data"]').click()
    await page.locator('.settings-sub-page .btn-danger').click()
    await page.locator('.modal-card .btn-cancel').click()
    await page.locator('.settings-sub-page .all-settings').click()
    await page.locator('.settings-page a[href$="/settings/appearance"]').click()
    await page.getByRole('button', { name: theme === 'light' ? '暗色' : '亮色', exact: true }).click()
    await page.waitForFunction(old => document.documentElement.classList.contains('light') !== (old === 'light'), theme)
    if (width === 1440) {
      await page.goto(origin + '#/pc')
      await page.waitForSelector('.pc-home')
      await page.setViewportSize({ width: 390, height: 800 })
      await page.waitForSelector('.home-page')
      await page.setViewportSize({ width, height })
      await page.waitForSelector('.pc-home')
    }
    console.log(label, paths.length, 'routes checked')
  } catch (error) {
    failures.push([label, page.url(), error.message.slice(0,300)])
  } finally {
    await page.close()
  }
}

try {
  for (const theme of ['light','dark','pure-white']) {
    const sizes = [[320,568],[360,640],[390,844],[768,1024],[844,390],[1024,768],[1440,900]]
    while (sizes.length) await Promise.all(sizes.splice(0, 3).map(([w,h]) => inspect(w,h,theme)))
  }
  if (failures.length) {
    console.error(failures)
    process.exitCode = 1
  }
} finally {
  await browser.close()
  await server.close()
}
