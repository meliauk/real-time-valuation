import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { loadFundSnapshot } from '@/modules/fund/services/fund-snapshot'
import { fetchPingzhongNavData } from '@/modules/fund/valuation/pingzhongdata-fetch'
import { fetchIntradayEstimate } from '@/modules/fund/intraday/intraday-estimate-fetch'
import { fetchFundgz } from '@/modules/fund/valuation/fundgz-fetch'
import { waitForPoll } from '@/modules/fund/services/poll-wait'
import { jsonpRequest } from '@/shared/net/jsonp-main'
import { batchGetValuation } from '@/modules/fund/valuation/fund-valuation-merge'

vi.mock('@/shared/net/jsonp-main', () => ({ jsonpRequest: vi.fn(), genCallbackName: () => 'sample' }))
const append = vi.fn((script: HTMLScriptElement) => {
  const code = script.src.match(/(\d{6})\.js/)![1]
  Object.assign(window, {
    fS_code: code, fS_name: '基金' + code, stockCodesNew: [code],
    Data_netWorthTrend: [{ x: Date.UTC(2026, 11, 14, 16), y: 1, equityReturn: 0 }],
  })
  script.onload!(new Event('load'))
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-16T02:00:00Z'))
  vi.stubGlobal('window', {})
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    hidden: false, head: { appendChild: append }, createElement: () => ({}),
  }))
  vi.mocked(jsonpRequest).mockResolvedValue({ result: { data: { networth: [
    { pre_date: '2026-12-16', min_time: '09:45:00', pre_nav: 1.2, growthrate: 0.2 },
  ] } } })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const entry = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const bootScripts = Array.from(entry.matchAll(/<script>([\s\S]*?)<\/script>/g), m => m[1])

it.each(['light', 'dark', 'pure-white', null])('启动页沿用主题 %s，慢加载时才提供重试', theme => {
  const classes = new Set<string>()
  const tip = { textContent: '' }
  const retry = { hidden: true }
  const elements = { 'vue-fallback': {}, 'boot-tip': tip, 'boot-retry': retry }
  const replace = vi.fn()
  const context = {
    window: { setTimeout, addEventListener: vi.fn(), __jgbBootRetry: undefined as undefined | (() => void) },
    document: {
      documentElement: { classList: classes },
      getElementById: (id: keyof typeof elements) => elements[id],
    },
    localStorage: { getItem: () => theme ? JSON.stringify({ theme }) : null },
    location: { href: 'https://example.test/#/market', replace }, URL, Date,
  }
  for (const script of bootScripts) runInNewContext(script, context)
  expect(classes.has(theme ?? 'light')).toBe(true)
  vi.advanceTimersByTime(7999)
  expect(retry.hidden).toBe(true)
  vi.advanceTimersByTime(1)
  expect(retry.hidden).toBe(false)
  expect(tip.textContent).toContain('重试')
  context.window.__jgbBootRetry!()
  expect(replace).toHaveBeenCalledWith(`https://example.test/?v=${Date.now()}#/market`)
})

it('净值与详情并发只下载一次，其他基金字段独立', async () => {
  const [nav, first, second] = await Promise.all([
    fetchPingzhongNavData('000901'), loadFundSnapshot('000901'), loadFundSnapshot('000902'),
  ])
  expect(nav?.gszzl).toBe(0)
  expect(first?.windowData.stockCodesNew).toEqual(['000901'])
  expect(second?.windowData.fS_name).toBe('基金000902')
  expect(append).toHaveBeenCalledTimes(2)
  await loadFundSnapshot('000901')
  expect(append).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(60_001)
  await fetchPingzhongNavData('000901')
  expect(append).toHaveBeenCalledTimes(2)
  await loadFundSnapshot('000901')
  expect(append).toHaveBeenCalledTimes(3)
})
it('手动刷新跳过完整与精简净值缓存，自动刷新复用新结果', async () => {
  const code = '000933'
  const resolve = async () => ({ fundType: '混合型', fundName: code })
  const before = append.mock.calls.length
  await batchGetValuation([code], resolve)
  for (const interval of [1000, 61000]) {
    vi.advanceTimersByTime(interval)
    const calls = append.mock.calls.length
    await batchGetValuation([code], resolve)
    expect(append.mock.calls.length).toBe(calls)
    await batchGetValuation([code], resolve, undefined, undefined, true)
    expect(append.mock.calls.length).toBe(calls + 1)
  }
  expect(append.mock.calls.length - before).toBe(3)
})

it('手动刷新仅获取到盘中估算时，不把估算写成正式净值', async () => {
  append.mockImplementationOnce(script => script.onerror!(new Event('error')))
  const values = await batchGetValuation(['000935'], async () => ({
    fundType: '混合型', fundName: '样本',
  }), undefined, undefined, true)
  expect(values.get('000935')).toMatchObject({ isEstimated: true, gz: 1.2, dwjz: 0, jzrq: '' })
})

it('自动刷新途中手动点击只追加一轮，前一轮失败也继续执行', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const { createPinia, setActivePinia } = await import('pinia')
  setActivePinia(createPinia())
  const { useFundStore } = await import('@/modules/fund/fund-store')
  const store = useFundStore()
  store.fundCodes = ['000934']
  const merge = await import('@/modules/fund/valuation/fund-valuation-merge')
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const batch = vi.spyOn(merge, 'batchGetValuation')
    .mockImplementationOnce(async () => { await pending; throw Error('offline') })
    .mockResolvedValue(new Map())
  try {
    const auto = store.refreshAllValuations()
    const first = store.refreshAllValuations(true)
    const second = store.refreshAllValuations(true)
    expect(batch).toHaveBeenCalledTimes(1)
    finish()
    await Promise.all([auto, first, second])
    expect(batch.mock.calls.map(call => call[4])).toEqual([false, true])
    await store.refreshAllValuations()
    expect(batch).toHaveBeenCalledTimes(3)
  } finally {
    batch.mockRestore()
  }
})

it('代码不符时丢弃且允许重试', async () => {
  append.mockImplementationOnce(script => {
    Object.assign(window, { fS_code: '000999' })
    script.onload!(new Event('load'))
  })
  expect(await loadFundSnapshot('000903')).toBeNull()
  expect(await loadFundSnapshot('000903')).toBeTruthy()
})
it('估值和分时共用响应，主动刷新重新取值，跨日不复用', async () => {
  const [v, chart] = await Promise.all([fetchFundgz('000911'), fetchIntradayEstimate('000911')])
  expect(v?.gszzl).toBe(20)
  expect(chart).toEqual([{ time: '09:45', value: 1.2 }])
  await fetchIntradayEstimate('000911')
  expect(jsonpRequest).toHaveBeenCalledTimes(1)
  await fetchFundgz('000911')
  expect(jsonpRequest).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(86400000)
  expect(await fetchIntradayEstimate('000911')).toEqual([])
  expect(jsonpRequest).toHaveBeenCalledTimes(3)
})
it('批量查询去重，慢请求不会挡住后续基金', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const seen: string[] = []
  const published: string[] = []
  const task = batchGetValuation(['000921','000922','000923','000924','000921'], async code => {
    seen.push(code)
    if (code === '000921') await gate
    if (code === '000923') throw Error()
    return { fundType: '混合型', fundName: code }
  }, code => published.push(code))
  await vi.advanceTimersByTimeAsync(1)
  expect(seen).toEqual(['000921','000922','000923','000924'])
  expect(published.sort()).toEqual(['000922','000924'])
  release()
  expect((await task).size).toBe(3)
})
it.each(['visible', 'abort'])('隐藏暂停直到 %s', async mode => {
  const controller = new AbortController()
  const done = vi.fn()
  const pending = waitForPoll(controller.signal, 100).then(done)
  Object.assign(document, { hidden: true })
  await vi.advanceTimersByTimeAsync(200)
  expect(done).not.toHaveBeenCalled()
  if (mode === 'abort') controller.abort()
  else {
    Object.assign(document, { hidden: false })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  await pending
  expect(done).toHaveBeenCalledTimes(1)
})

it('新浪无估值、非法数值或未来时间不重试也不参与收益',async()=>{
  const before=vi.mocked(jsonpRequest).mock.calls.length
  for (const value of [null, '1.2junk', 1.2]) {
    vi.mocked(jsonpRequest).mockResolvedValueOnce({result:{data:{networth:value===null ? [] : [
      {pre_date:'2026-12-16',min_time:typeof value==='number'?'14:30':'09:45',pre_nav:value,growthrate:0.02}
    ]}}})
    expect(await fetchFundgz('000987')).toBeNull()
  }
  expect(jsonpRequest).toHaveBeenCalledTimes(before+3)
})

it('盘中 100 只基金的轻量记录不被完整快照的容量限制淘汰',async()=>{
  const codes = Array.from({length:100},(_,i)=>String(100000+i))
  const before = append.mock.calls.length
  for (const code of codes) await fetchPingzhongNavData(code)
  vi.advanceTimersByTime(61000)
  for (const code of codes) await fetchPingzhongNavData(code)
  expect(append.mock.calls.length - before).toBe(100)
  vi.advanceTimersByTime(120000)
  await fetchPingzhongNavData(codes[0])
  expect(append.mock.calls.length - before).toBe(101)
})

it('新浪超时不立刻重打', async () => {
  const request = vi.mocked(jsonpRequest)
  request.mockClear().mockRejectedValueOnce(Error('timeout'))
  expect(await fetchFundgz('000937')).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})

it('部分失败后只补取到期的缺失基金，保留已确认值', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const { createPinia, setActivePinia } = await import('pinia')
  setActivePinia(createPinia())
  const { useFundStore } = await import('@/modules/fund/fund-store')
  const store = useFundStore()
  const ok = '000938'
  const failed = '000939'
  store.fundCodes = [ok, failed]
  const merge = await import('@/modules/fund/valuation/fund-valuation-merge')
  const batch = vi.spyOn(merge, 'batchGetValuation').mockImplementation(async (_, __, publish, ___, ____, done) => {
    publish?.(ok, { fundcode: ok, name: '样本', gszzl: 0, gz: 1, dwjz: 1, gztime: '2026-12-16',
      jzrq: '2026-12-16', isEstimated: false, delayDays: 1 })
    done?.(ok)
    done?.(failed)
    return new Map()
  })
  try {
    expect(await store.refreshAllValuations()).toBe(1)
    expect(store.progress).toMatchObject({ received: 1, total: 2, completed: 2 })
    expect(store.refreshPlan(5).codes).toEqual([])
    vi.advanceTimersByTime(60_000)
    expect(store.refreshPlan(5).codes).toEqual([failed])
  } finally {
    batch.mockRestore()
  }
})
