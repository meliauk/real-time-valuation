// npm run build first. Use the installed Chrome with disposable browser contexts.
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('dist/version.json', 'utf8'))
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})
const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } })
const origin = server.resolvedUrls.local[0]
try {
  console.log('Chrome', browser.version())
  for (const [i,count] of (process.env.SIZES || '30,30,30').split(',').map(Number).entries()) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  if (process.env.OFFLINE_DIST) {
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin + '/' !== origin || !/^\/[a-zA-Z0-9_./-]*$/.test(url.pathname) || url.pathname.includes('..')) return route.abort()
      const path = 'dist' + (url.pathname === '/' ? '/index.html' : url.pathname)
      return route.fulfill({ path }).catch(() => route.abort())
    })
  }
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 40, downloadThroughput: 1250000, uploadThroughput: 500000,
    })
    await page.addInitScript(({ version, count }) => {
      const codes = Array.from({ length: count }, (_, i) => String(i + 1).padStart(6, '0'))
      localStorage.jgb_fund_codes = JSON.stringify(codes)
      localStorage.jgb_fund_names = JSON.stringify(Object.fromEntries(codes.map(c => [c, '测试基金' + c])))
      localStorage.jgb_startup_notice_shown = version
      new PerformanceObserver(list => {
        const entry = list.getEntries().at(-1)
        window.lcp = entry.startTime
        window.lcpElement = entry.element?.className
      }).observe({ type: 'largest-contentful-paint', buffered: true })
      new MutationObserver((_, obs) => {
        if (document.querySelectorAll('[data-fund-row]').length >= Math.min(count, 48)) {
          window.listReady = performance.now()
          obs.disconnect()
        }
      }).observe(document, { childList: true, subtree: true })
    }, { version, count })
    for (const mode of ['cold', 'reload']) {
      if (mode === 'cold') await page.goto(origin + '#/pc', { waitUntil: 'domcontentloaded' })
      else await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => window.listReady, null, { timeout: 15000 })
      await page.waitForTimeout(2500)
      const metrics = await page.evaluate(() => {
        const assets = performance.getEntriesByType('resource').filter(r => r.name.startsWith(location.origin + '/assets/'))
        return {
          rowsMs: Math.round(window.listReady), lcpMs: Math.round(window.lcp),
          lcpElement: window.lcpElement, assets: assets.length, transferredKB: Math.round(assets.reduce((sum, r) => sum + r.transferSize, 0) / 1000),
          chart: assets.some(r => r.name.includes('/echarts-')),
        }
      })
      console.log(count, mode, JSON.stringify(metrics))
      if (count > 80) {
        const start = Date.now()
        await page.waitForFunction(count => {
          const list = document.querySelector('.list-body')
          list.scrollTop = list.scrollHeight
          return document.querySelectorAll('[data-fund-row]').length === count
        }, count, { timeout: 10000 })
        const last = page.locator('[data-fund-row]').last()
        await last.scrollIntoViewIfNeeded()
        if (!await last.isVisible()) throw Error('Last row unavailable')
        console.log('All rows reachable', count, Date.now() - start, 'ms')
      }
      if (errors.length) throw Error(errors.join('\n'))
    }
    if (i === 2 && !process.env.SIZES) {
      page.setDefaultTimeout(5000)
      await page.locator('[data-fund-row]').first().click()
      await page.locator('.fund-detail-pane').filter({ hasText: '测试基金000001' }).first().waitFor()
      await page.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.includes('/echarts-')))
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(origin + '#/')
      await page.locator('button[title="排序"]:visible').first().click()
      await page.locator('.sort-popper:visible').first().waitFor()
      await page.addInitScript(() => {
        const today = new Date(Date.now() + 28800000).toISOString().slice(0, 10)
        const entry = (code, date, rate) => ({
          fundCode: code, cachedAt: Date.now(), cachedDate: date,
          valuation: { fundcode: code, name: '测试基金' + code, gszzl: rate, gz: 1,
            dwjz: 1, jzrq: date, gztime: date, isEstimated: false, delayDays: 1 },
        })
        localStorage.jgb_fund_cache = JSON.stringify({
          '000001': entry('000001', today, 3.45),
          '000002': entry('000002', '2020-02-03', 9.87),
        })
      })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('[data-fund-row="000001"]').getByText(/3\.45%/).first().waitFor()
      if ((await page.locator('[data-fund-row="000002"]').innerText()).includes('9.87%')) {
        throw Error('Expired valuation displayed')
      }
      if (errors.length) throw Error(errors.join('\n'))
      console.log('detail, chart download and mobile dropdown and cache freshness OK')
    }
    await page.close()
  }
} finally {
  await browser.close()
  server.httpServer.close()
}
