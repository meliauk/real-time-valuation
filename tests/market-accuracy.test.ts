import { NAV_API } from '@/config/constants'
import { afterEach, expect, it, vi } from 'vitest'
import { parseDailyFlow, dailyFlow, getTradeWindow } from '@/modules/fund/services/etf-flow'
import { parseRank } from '@/modules/fund/services/etf-rank'
import { parseHoldingsHtml } from '@/modules/fund/holdings/holdings-parser'
import { computeEstimatedGszzlFromPrevDay } from '@/modules/fund/calc/gszzl-weight'
import { parseEastmoneyTime, formatTimestamp, formatTime, parseNewsTime } from '@/modules/news/format/news-time'
import { jsonpRequest, loadScriptVar } from '@/shared/net/jsonp-main'

vi.mock('@/shared/net/jsonp-main', () => ({ genCallbackName: () => 'cb', jsonpRequest: vi.fn(), loadScriptVar: vi.fn() }))
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

const daily = { rc: 0, data: { code: '510300', market: 1, klines: [
  '2025-12-17,-142217856.0,32689342.0,109528528.0,-21425280.0,-120792576.0',
  '2025-12-18,-129198928.0,94921961.0,34277040.0,-526280016.0,397081088.0',
] } }

it('日线取最近交易日净额，分项核对，保留元和正负号', async () => {
  vi.mocked(jsonpRequest).mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(daily)
  expect(await dailyFlow('510300')).toEqual({ time: '2025-12-18', yuan: -129198928, kind: 'daily' })
  expect(jsonpRequest).toHaveBeenCalledTimes(2)
  expect(jsonpRequest).toHaveBeenLastCalledWith(expect.stringContaining('secid=1.510300'), 'cb', 3000)
  expect(parseDailyFlow({ rc: 0, data: { code: '159915', market: 0, klines: ['2025-12-18,0,0,0,-2,2'] } }, '159915').yuan).toBe(0)
})

it.each(['2025-12-18,-,0,0,0,0','2025-12-18,8,0,0,1,2','2025-02-30,0,0,0,0,0','2099-01-01,0,0,0,0,0'])(
  '拒绝错误日期、缺失或分项不符 %s', line => {
    expect(() => parseDailyFlow({ rc: 0, data: { ...daily.data, klines: [line] } }, '510300')).toThrow()
  })

it('拒绝错误市场和串码', () => {
  expect(() => parseDailyFlow(daily, '510050')).toThrow()
  expect(() => parseDailyFlow({ ...daily, data: { ...daily.data, market: 0 } }, '510300')).toThrow()
  expect(() => parseRank([{ f12: '159915', f13: 1, f14: 'ETF', f62: 1 }], '东方财富', 'inflow', 1)).toThrow()
})

it('占比字段不能误用涨跌幅，非法占比和重复行不进入持仓', () => {
  const html = '<thead><tr><th>股票代码</th><th>股票名称</th><th>涨幅</th><th>占净值比例</th></tr></thead>'
    + ['10.2%', '10.2%', '-3%', '101%', '', '5x'].map((ratio, i) =>
      '<tr><td>00000' + Math.max(i, 1) + '</td><td>样本</td><td>5%</td><td>' + ratio + '</td></tr>').join('')
  expect(parseHoldingsHtml(html)).toMatchObject([{ stockCode: '000001', ratio: 10.2 }])
})

it('部分持仓按原占比计算，真实零与缺失分开', () => {
  const holding = { stockCode: 'A', stockName: '样本', ratio: 20 }
  const quotes = (changeRate: number | null) => new Map([['A', { changeRate, market: 'US' as const, date: null, source: null }]])
  const calculate = computeEstimatedGszzlFromPrevDay
  expect(calculate([holding, holding], quotes(2))).toBeCloseTo(0.4)
  expect(calculate([holding, { ...holding, ratio: 10 }], quotes(2))).toBeNull()
  expect(calculate([holding], quotes(0))).toBe(0)
  for (const rate of [null, NaN, -101, Infinity]) expect(calculate([holding], quotes(rate))).toBeNull()
})

it('同一条资讯的上海时间、UTC 和毫秒时间戳一致，拒绝无效日期', () => {
  const time = parseEastmoneyTime('2025-12-18 00:10:00')!
  expect(time).toBe(parseNewsTime('2025-12-17 16:10:00', 'Z'))
  expect(time).toBe(parseEastmoneyTime(String(time * 1000)))
  expect(formatTimestamp(time)).toBe('2025-12-18')
  expect(formatTime(time)).toBe('00:10')
  expect(parseEastmoneyTime('2025-02-30 10:30:00')).toBeNull()
  expect(parseEastmoneyTime('1765782000error')).toBeNull()
})

it('浏览器行情节点不可达时验证后台日线，拒绝错误代码', async () => {
  const original = NAV_API.url
  NAV_API.url = 'https://example.test'
  vi.mocked(jsonpRequest).mockRejectedValue(Error('offline'))
  const request = vi.fn(async () => Response.json(daily))
  vi.stubGlobal('fetch', request)
  try {
    expect((await dailyFlow('510300')).yuan).toBe(-129198928)
    expect(request).toHaveBeenCalledWith('https://example.test/api/v1/etf-flow/510300', expect.objectContaining({ credentials: 'omit' }))
    await expect(dailyFlow('159915')).rejects.toThrow('不匹配')
  } finally {
    NAV_API.url = original
    vi.unstubAllGlobals()
  }
})

it('榜单净额与报价时间来自同一条记录，缺时间不补当前时间', () => {
  const row = { f12: '510300', f13: 1, f14: '样本', f3: 1, f62: -28 }
  expect(parseRank([row], '东方财富', 'gainers', 1).rows[0].quoteTime).toBeUndefined()
  const f124 = Date.parse('2025-12-18T07:00:00Z') / 1000
  expect(parseRank([{ ...row, f124 }], '东方财富', 'gainers', 1).rows[0])
    .toMatchObject({ inflow: -28, quoteTime: '2025-12-18 15:00:00' })
})

it('腾讯区间净额只累计 B 和 S，排除中性、集合竞价和窗口外记录', async () => {
  const load = vi.mocked(loadScriptVar)
  load.mockResolvedValueOnce([20251218, '14:51:30~14:53:00|14:54:00~15:20:00'])
    .mockResolvedValueOnce([0, '0/14:51:30/1/0/4/400/S|1/14:53:00/1/0/3/300/B'])
    .mockResolvedValueOnce([1, '2/14:54:00/1/0/1/100/S|3/14:56:00/1/0/9/900/M|4/15:00:00/1/0/8/800/B'])
  const [result] = await Promise.all([getTradeWindow('159915'), getTradeWindow('159915')])
  expect(result).toEqual({ date: '2025-12-18', start: '14:52:00', end: '14:57:00', buy: 300, sell: 100 })
  expect(load).toHaveBeenCalledTimes(3)
  expect(load).toHaveBeenCalledWith(expect.stringContaining('sz159915&p=1'), 'v_detail_data_sz159915', 2500)
})

it('腾讯缺页或序号断档不输出金额', async () => {
  for (const page of [null, [0, '1/10:00:00/1/0/9/900/B|3/10:01:00/1/0/8/800/B']]) {
    vi.mocked(loadScriptVar).mockResolvedValueOnce([20251218, '10:00:00~10:01:00']).mockResolvedValueOnce(page)
    await expect(getTradeWindow('510300')).rejects.toThrow()
  }
})
