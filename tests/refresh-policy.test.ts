import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { marketPhase, nextDelay, quoteState } from '@/modules/fund/valuation/refresh-policy'
import type { FundValuation } from '@/modules/fund/fund-types'

const quote = { gztime: '2026-12-16 11:30', gszzl: 0, isEstimated: true, delayDays: 1 } as FundValuation
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-16T13:05:00+08:00'))
})
afterEach(() => { vi.useRealTimers() })

it('按北京时间切换时段，午休不累计延迟，零涨幅有效', () => {
  expect([569, 570, 690, 780, 900].map(marketPhase)).toEqual(['closed', 'trading', 'lunch', 'trading', 'post'])
  expect(quoteState('000001', quote, false)).toBe('live')
  vi.advanceTimersByTime(300_000)
  expect(quoteState('000001', quote, false)).toBe('stale')
  expect(quoteState('000001', { ...quote, gztime: '2026-12-16' }, false)).toBe('unknown')
  expect(quoteState('000001', { ...quote, gztime: '2026-12-15 15:00' }, false)).toBe('missing')
  expect(quoteState('000001', { ...quote, gztime: '2026-12-16 13:20' }, false)).toBe('missing')
})

it('区分 T+2 持仓推算、已确认和跨日过期', () => {
  const v = { ...quote, delayDays: 2 as const, jzrq: '2026-12-15' }
  expect(quoteState('000001', v, true)).toBe('local')
  expect(quoteState('000001', { ...v, isEstimated: false }, false)).toBe('confirmed')
  expect(quoteState('000001', { ...v, delayDays: 1, isEstimated: false }, false)).toBe('missing')
})

it('单只至少 60 秒，失败退避，午休仅补缺，收盘只查待确认', () => {
  const first = { at: 1000, failures: 1 }
  expect(nextDelay('trading', 'missing', first, 5, 2000)).toBe(59000)
  expect(nextDelay('trading', 'live', first, 120, 2000)).toBe(119000)
  expect(nextDelay('trading', 'missing', { ...first, failures: 2 }, 60, 1000)).toBe(120000)
  expect(nextDelay('post', 'missing', { ...first, failures: 10 }, 60, 1000)).toBe(900000)
  expect(nextDelay('lunch', 'live', first, 60, 1000)).toBe(Infinity)
  expect(nextDelay('lunch', 'missing', first, 60, 1000)).toBe(300000)
  expect(nextDelay('post', 'live', first, 60, 1000)).toBe(300000)
  expect(nextDelay('post', 'confirmed', first, 60, 1000)).toBe(Infinity)
  expect(nextDelay('closed', 'missing', first, 60, 1000)).toBe(Infinity)
})
