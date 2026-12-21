import { loadJSON, loadString } from '@/shared/cache/local-storage-io'
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import dayjs from 'dayjs'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { replayVerified } from '@/modules/holding/settlement'
import { getPreviousTradingDay, fundRules } from '@/modules/fund/valuation/cn-trading-day'
import { fetchPingzhongTrend } from '@/modules/fund/valuation/pingzhongdata-fetch'

vi.mock('@/modules/fund/valuation/pingzhongdata-fetch', () => ({ fetchPingzhongTrend: vi.fn() }))
vi.mock('@/modules/sync/sync-outbox', () => ({ markChanged: vi.fn() }))
vi.mock('@/shared/cache/local-storage-io', () => ({
  loadJSON: vi.fn(), saveJSON: vi.fn(), loadString: vi.fn(), saveString: vi.fn(),
}))
const code = '000001'
it('更正从原始金额重放，旧版本和被手工更改的持仓不覆盖',()=>{
  const h={id:'test',fundCode:code,holdingDate:days[0],createdAt:1,settled:false,shares:100,
    costPrice:1,lastConfirmedDate:days[0],yesterdayAmount:100}
  const first=replayVerified(h,rows,days[2],1,[])!
  expect(first.yesterdayAmount).toBe(110)
  const edited=[rows[0],{...rows[1],growth:5},rows[2]]
  const next=replayVerified(first,edited,days[2],2,[days[1]])!
  expect(next.yesterdayAmount).toBe(105)
  expect(replayVerified(next,rows,days[2],1,[])).toBeNull()
  expect(replayVerified({...next,shares:50},rows,days[2],3,[])).toBeNull()
})
const days = ['2026-12-14', '2026-12-15', '2026-12-16']
const rows = days.map((date, i) => ({ date, nav: [1, 1.1, 0.9][i], growth: [0, 10, 0][i] }))
const values = (index = 2, gszzl = 0) => new Map([[code, {
  fundcode: code, name: '样本', gztime: '', gz: 1, dwjz: rows[index].nav,
  jzrq: days[index], gszzl, isEstimated: false,
}]])
beforeEach(() => {
  delete fundRules[code]
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-17T02:00:00Z"))
  setActivePinia(createPinia())
  vi.mocked(fetchPingzhongTrend).mockResolvedValue(rows)
})
function setup(amount = 100) {
  const store = useHoldingStore()
  store.addHoldingByAmount(code, amount, 1, undefined, days[0])
  return { store, h: store.holdings[0] }
}

it.each([['2026-01-05','2025-12-31'], ['2026-02-24','2026-02-13'],
  ['2026-09-28','2026-09-24'], ['2026-10-08','2026-09-30']])('休市后首日 %s', (d, prev) => {
  expect(getPreviousTradingDay(dayjs(d))).toBe(prev)
})
it('单日按十进制舍入且重复刷新不重复入账', () => {
  const { store, h } = setup(1)
  store.syncYesterdayAmounts(values(1, 0.5))
  store.syncYesterdayAmounts(values(1, 0.5))
  expect(h.yesterdayAmount).toBe(1.01)
})
it('分红日净值下降仍保留披露的零涨幅', async () => {
  const { store, h } = setup()
  await store.replayGappedHoldings(values())
  expect(h).toMatchObject({ yesterdayAmount: 110, confirmedBaseAmount: 110, lastConfirmedDate: days[2] })
})
it.each(['异常','缺首','缺尾','缺中','缺涨幅','重复日期'])('历史%s时保留原快照', async kind => {
  const { store, h } = setup()
  const mock = vi.mocked(fetchPingzhongTrend)
  if (kind === '异常') mock.mockRejectedValueOnce(Error())
  else if (kind === '缺涨幅') mock.mockResolvedValueOnce([rows[0], { ...rows[1], growth: null }, rows[2]])
  else if (kind === '重复日期') mock.mockResolvedValueOnce([...rows, rows[2]])
  else mock.mockResolvedValueOnce(rows.filter((_, i) => i !== ['缺首','缺中','缺尾'].indexOf(kind)))
  await store.replayGappedHoldings(values())
  expect(h).toMatchObject({ yesterdayAmount: 100, lastConfirmedDate: days[0] })
})
it('手工持仓按录入金额向前补算，重复启动保持一致', async () => {
  const store = useHoldingStore()
  store.addHoldingDirect(code, 80, 1, 100, 20, { jzrq: days[0] })
  await store.recalibrateHoldingsFromNav()
  await store.recalibrateHoldingsFromNav()
  expect(store.holdings[0]).toMatchObject({ yesterdayAmount: 110, initialAmount: 80, lastConfirmedDate: days[2] })
})
it('减仓同步缩放收益基数，清仓后停止结算', () => {
  const { store, h } = setup()
  store.syncYesterdayAmounts(values(1, 10))
  expect(store.reduceHolding(h.id, -1)).toBe(false)
  store.reduceHolding(h.id, 50)
  expect(h).toMatchObject({ confirmedBaseAmount: 50, yesterdayAmount: 55, initialAmount: 50 })
  store.settleHolding(h.id)
  expect(store.activeHoldings).toHaveLength(0)
})

it('按成交日排除新份额，次日计入所有持仓', () => {
  const { store } = setup()
  store.syncYesterdayAmounts(values(1, 10))
  store.addHoldingByAmount(code, 50, 1.1, undefined, days[1])
  const profit = (d: string) => store.calcFundTodayProfit(code, 10, 1, 10, false, d)
  expect(profit(days[1])).toBe(10)
  expect(profit(days[2])).toBe(16)
  store.syncYesterdayAmounts(values(2, 10))
  expect(profit(days[2])).toBe(16)
})

it('估算或缺失涨幅不推进确认日期', () => {
  const { store, h } = setup()
  for (const flags of [{ rateMissing: true }, { isEstimated: true }]) {
    const data = values(1)
    Object.assign(data.get(code)!, flags)
    store.syncYesterdayAmounts(data)
    expect(h.lastConfirmedDate).toBe(days[0])
  }
})

it('回放期间减仓不被晚到的旧结果覆盖', async () => {
  const { store, h } = setup()
  vi.mocked(fetchPingzhongTrend).mockImplementationOnce(async () => {
    store.reduceHolding(h.id, 50)
    return rows
  })
  await store.replayGappedHoldings(values())
  expect(h.yesterdayAmount).toBe(50)
})

it('旧版持仓保留金额，时间戳截取净值日期，重复刷新不重复入账', () => {
  const { store, h } = setup()
  vi.mocked(loadString).mockReturnValueOnce('3')
  vi.mocked(loadJSON).mockReturnValueOnce([{ ...h, yesterdayAmount: 120, lastConfirmedDate: days[1] + ' 11:30:00' }])
  store.restoreHoldings()
  store.syncYesterdayAmounts(values(1, 10))
  expect(store.holdings[0]).toMatchObject({ yesterdayAmount: 120, lastConfirmedDate: days[1] })
})
it('汇总区分缺少涨幅与真实零值', () => {
  const { store } = setup()
  expect(store.getDashboardStats(new Map()).missingRateCount).toBe(1)
  expect(store.getDashboardStats(values()).missingRateCount).toBe(0)
})

it('同一个待确认计划并发刷新只能买入一次', async () => {
  const store = useHoldingStore()
  store.createPendingAdd(code, 100, 1)
  store.pendingActions[0].scheduledDate = days[1]
  await Promise.all([store.executePendingActions(values()), store.executePendingActions(values())])
  expect(store.holdings).toHaveLength(1)
  expect(store.holdings[0].entryNavDate).toBe(days[1])
})
it('缺少旧确认日期时保留金额，后续确认只计一次', () => {
  const { store, h } = setup()
  h.lastConfirmedDate = undefined
  store.syncYesterdayAmounts(values(1, 10))
  expect(h.yesterdayAmount).toBe(100)
  store.syncYesterdayAmounts(values(2, 10))
  expect(h.yesterdayAmount).toBe(110)
})

it('现金分红与外扣费用独立入账，不重复计算含分红涨幅', () => {
  fundRules[code] = { events: { [days[1]]: { dividend: 0.1, feePerShare: 0.01 } } }
  const { store, h } = setup()
  const data = values(1, 20)
  store.syncYesterdayAmounts(data)
  store.syncYesterdayAmounts(data)
  expect(h).toMatchObject({ shares:100, cashDividends:10, feesPaid:1, yesterdayAmount:110 })
  expect(store.getDashboardStats(data)).toMatchObject({ totalProfit:19, todayProfit:19 })
  store.reduceHolding(h.id, 50)
  expect(store.getFundAccumulatedProfit(code)).toBe(9.5)
})
it('跨日回放红利再投及折算，保持本金', async () => {
  fundRules[code] = { events: {
    [days[1]]: { dividend:0.11, reinvestNav:1.1 },
    [days[2]]: { split:2 },
  } }
  const { store,h } = setup()
  await store.replayGappedHoldings(values())
  await store.replayGappedHoldings(values())
  expect(h).toMatchObject({ shares:220, cashDividends:0, initialAmount:100, yesterdayAmount:198 })
  expect(store.getFundAccumulatedProfit(code)).toBe(98)
})
it('基金休市跳过普通交易日，计划顺延至额外开放日', () => {
  fundRules[code] = { closed:[days[1],'2026-12-17','2026-12-18'], open:['2026-12-19'] }
  const { store,h } = setup()
  store.syncYesterdayAmounts(values(2, 5))
  expect(h.yesterdayAmount).toBe(105)
  store.createPendingAdd(code, 100, 1)
  expect(store.pendingActions[0].scheduledDate).toBe('2026-12-19')
})
it('错误事件阻止整段回放',async () => {
  fundRules[code] = { events:{ [days[2]]:{ split:0 } } }
  const { store,h } = setup()
  await store.replayGappedHoldings(values())
  expect(h).toMatchObject({ lastConfirmedDate:days[0], yesterdayAmount:100 })
})

it('含分红费用的编辑保存保留本金、份额和收益，不追加持仓', () => {
  fundRules[code] = { events:{ [days[1]]:{ dividend:0.1, feePerShare:0.01 } } }
  const {store,h} = setup()
  const data = values(1,20)
  store.syncYesterdayAmounts(data)
  expect(store.editedPrincipal(code,110,19)).toBe(100)
  expect(store.replaceHolding(code,110,19,data.get(code))).toBe(true)
  expect(store.holdings).toHaveLength(1)
  expect(h).toMatchObject({shares:100,initialAmount:100,eventProfit:19})
  expect(store.replaceHolding(code,110,18,data.get(code))).toBe(true)
  expect(store.activeHoldings).toHaveLength(1)
  expect(store.activeHoldings[0]).toMatchObject({shares:100,initialAmount:101,cashDividends:10,feesPaid:1})
  expect(store.getFundAccumulatedProfit(code)).toBe(18)
})
