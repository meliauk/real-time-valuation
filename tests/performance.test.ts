import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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
  await loadFundSnapshot('000901')
  expect(append).toHaveBeenCalledTimes(3)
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
  const task = batchGetValuation(['000921','000922','000923','000924','000921'], async code => {
    seen.push(code)
    if (code === '000921') await gate
    if (code === '000923') throw Error()
    return { fundType: '混合型', fundName: code }
  })
  await vi.advanceTimersByTimeAsync(1)
  expect(seen).toEqual(['000921','000922','000923','000924'])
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
