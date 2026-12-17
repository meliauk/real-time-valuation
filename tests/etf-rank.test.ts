import { afterEach, expect, it, vi } from 'vitest'
import { canKeepRank, createRankClient, getRank, parseRank, rankInterval, type RankSource, type MetricKey } from '@/modules/fund/services/etf-rank'

const quote = {
  symbol: 'sz159981', code: '159981', name: '样本', trade: '1.874', settlement: '1.785',
  changepercent: 4.986, amount: 1049905966, ticktime: '15:08:45',
}
const east = { f12: '159981', f14: '样本', f3: 4.99, f62: -12400 }
const load = async (source: RankSource, metric: MetricKey, page: number) =>
  parseRank(source === '新浪财经' ? [quote] : [east], source, metric, page)

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('按百分数读取，成交额不作为资金流，报价时间与请求时间分开', async () => {
  const request = vi.fn(async () => Response.json([quote]))
  vi.stubGlobal('fetch', request)
  const result = await getRank('gainers')
  expect(result.rows[0]).toMatchObject({ rate: 4.986, inflow: null, quoteTime: '15:08:45' })
  expect(request).toHaveBeenCalledWith(expect.stringContaining('sort=changepercent&asc=0'), expect.anything())
  expect(result.fetchedAt).toBeGreaterThan(0)
})

it.each([{ changepercent: null }, { trade: '2' }, { settlement: 0 }, { code:'1' }, { changepercent: '-' }])(
  '拒绝异常行情 %j', patch => {
    expect(() => parseRank([{ ...quote, ...patch }], '新浪财经', 'gainers', 1)).toThrow()
  })

it('保留真实的零，资金流缺失时不能替换为成交额', () => {
  expect(parseRank([{ ...east, f3: '-', f62: '0' }], '东方财富', 'outflow', 1).rows[0])
    .toMatchObject({ rate: null, inflow: 0 })
  expect(() => parseRank([{ ...east, f62: null, f6: 5 }], '东方财富', 'inflow', 1)).toThrow()
  expect(() => parseRank([quote], '新浪财经', 'inflow', 1)).toThrow()
})

it('拒绝重复、乱序和首屏空数据，后续空页正常结束', () => {
  expect(() => parseRank([east, east], '东方财富', 'gainers', 1)).toThrow()
  expect(() => parseRank([east, { ...east, f12: '000002', f3: 5 }], '东方财富', 'gainers', 1)).toThrow()
  expect(() => parseRank([], '东方财富', 'gainers', 1)).toThrow()
  expect(parseRank([], '东方财富', 'gainers', 2).more).toBe(false)
})

it('并发请求合并，5 秒后重新请求，手动刷新跳过缓存', async () => {
  vi.useFakeTimers()
  const provider = vi.fn(load)
  const query = createRankClient(provider)
  await Promise.all(Array.from({ length: 50 }, () => query('gainers')))
  await query('gainers')
  expect(provider).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(5000)
  await query('gainers')
  await query('gainers', 1, undefined, true)
  expect(provider).toHaveBeenCalledTimes(3)
})

it('主源失败切换、冷却后恢复，翻页不混源', async () => {
  vi.useFakeTimers()
  const provider = vi.fn(load).mockRejectedValueOnce(Error())
  const query = createRankClient(provider)
  expect((await query('gainers')).source).toBe('东方财富')
  expect((await query('losers')).source).toBe('东方财富')
  expect(provider).toHaveBeenCalledTimes(3)
  vi.advanceTimersByTime(15000)
  expect((await query('gainers')).source).toBe('新浪财经')
  provider.mockRejectedValueOnce(Error())
  await expect(query('gainers', 2, '新浪财经')).rejects.toThrow()
  expect(provider).toHaveBeenCalledTimes(5)
  await expect(query('gainers', 26, '新浪财经')).rejects.toThrow()
})

it('资金流榜仅请求提供该字段的来源', async () => {
  const provider = vi.fn(load)
  const query = createRankClient(provider)
  expect((await query('outflow')).rows[0].inflow).toBe(-12400)
  expect(provider).toHaveBeenCalledWith('东方财富','outflow',1)
  expect(provider).toHaveBeenCalledTimes(1)
})

it('交易时段按设置刷新，午休、周末降频', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-17T02:00:00Z'))
  expect(rankInterval(5)).toBe(5)
  vi.setSystemTime(new Date('2026-12-17T04:00:00Z'))
  expect(rankInterval(5)).toBe(300)
  vi.setSystemTime(new Date('2026-12-19T02:00:00Z'))
  expect(rankInterval(60)).toBe(300)
})

it('行情缓存不能跨上海日期、超过半小时或来自未来', () => {
  const now = Date.parse('2026-12-17T16:00:02Z')
  expect(canKeepRank(now - 3000, now)).toBe(false)
  expect(canKeepRank(now - 1000, now)).toBe(true)
  expect(canKeepRank(now + 1000, now)).toBe(false)
  expect(canKeepRank(now, now + 1800000)).toBe(false)
})

it('午休降频不会跨过下午的活跃窗口', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-17T04:54:40Z'))
  expect(rankInterval(60)).toBe(20)
})
