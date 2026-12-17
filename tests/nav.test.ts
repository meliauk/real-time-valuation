import { beforeEach, expect, it, vi } from 'vitest'
import { getFundValuation } from '@/modules/fund/valuation/fund-valuation-merge'
import { fetchFundgz } from '@/modules/fund/valuation/fundgz-fetch'
import { loadFundSnapshot } from '@/modules/fund/services/fund-snapshot'
import { fetchPingzhongNavData } from '@/modules/fund/valuation/pingzhongdata-fetch'

vi.mock('@/modules/fund/services/fund-snapshot', () => ({ loadFundSnapshot: vi.fn() }))
vi.mock('@/modules/fund/valuation/fundgz-fetch', () => ({ fetchFundgz: vi.fn(async () => null) }))
const point = (day: number, equityReturn?: number) => ({
  x: Date.UTC(2026, 11, day - 1, 16), y: day === 15 ? 1.1 : 1, equityReturn,
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-17T02:00:00Z'))
})
it('跨时区按北京时间取净值日，零增长不按净值差推算', async () => {
  vi.mocked(loadFundSnapshot).mockResolvedValueOnce({ netWorthData: [point(15), point(16, 0)], windowData: {} })
  expect(await fetchPingzhongNavData('000001')).toMatchObject({ jzrq: '2026-12-16', gszzl: 0 })
})
it.each([['000002', 'QDII-普通股票', false], ['000003', '混合型', true]] as const)(
  '截至16日的净值对 %s 使用相应确认周期', async (code, fundType, estimated) => {
    vi.mocked(loadFundSnapshot).mockResolvedValueOnce({ netWorthData: [point(15), point(16, 0)], windowData: {} })
    const v = await getFundValuation(code, async () => ({ fundType, fundName: '样本' }))
    expect(v).toMatchObject({ isEstimated: estimated, rateMissing: estimated })
  })
it('正式净值公布但涨幅缺失', async () => {
  vi.mocked(loadFundSnapshot).mockResolvedValueOnce({ netWorthData: [point(16), point(17)], windowData: {} })
  const v = await getFundValuation('000004', async () => ({ fundType: '混合型', fundName: '样本' }))
  expect(v).toMatchObject({ isEstimated: false, rateMissing: true })
  expect(v?.prevConfirmedGszzl).toBeUndefined()
})
it.each([['000005', 17], ['000006', 18]] as const)('拒绝重复日期及未来数据 %s', async (code, day) => {
  vi.mocked(loadFundSnapshot).mockResolvedValueOnce({ netWorthData: [point(17), point(day)], windowData: {} })
  expect(await fetchPingzhongNavData(code)).toBeNull()
})

it('旧估算不能把昨日净值变成今日确认', async () => {
  vi.mocked(fetchFundgz).mockResolvedValueOnce({
    fundcode: '000007', name: '样本', gztime: '2026-12-16 15:00', gszzl: 2, gz: 1, dwjz: 1,
  })
  vi.mocked(loadFundSnapshot).mockResolvedValueOnce({ netWorthData: [point(16, 2)], windowData: {} })
  expect(await getFundValuation('000007', async () => ({ fundName: '样本', fundType: '混合型' })))
    .toMatchObject({ isEstimated: true, rateMissing: true })
})

it('新浪估算被正式涨幅替换时来源同步切换，真实零值也能确认', async () => {
  const estimate = {
    fundcode: '000009', name: '样本', gztime: '2026-12-17 10:00', gszzl: 2, gz: 1, dwjz: 1,
    isEstimated: true, rateSource: '新浪',
  }
  const resolve = async () => ({ fundName:'样本', fundType:'混合型' })
  vi.mocked(fetchFundgz).mockResolvedValueOnce(estimate).mockResolvedValueOnce(estimate)
  vi.mocked(loadFundSnapshot)
    .mockResolvedValueOnce({ netWorthData:[point(16,1)], windowData:{} })
    .mockResolvedValueOnce({ netWorthData:[point(16,1),point(17,0)], windowData:{} })
  expect(await getFundValuation('000009',resolve)).toMatchObject({ isEstimated:true, rateSource:'新浪',gszzl:2 })
  expect(await getFundValuation('000009',resolve)).toMatchObject({ isEstimated:false, rateSource:'天天基金',gszzl:0 })
})
