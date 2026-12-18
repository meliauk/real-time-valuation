import { afterEach, expect, it, vi } from 'vitest'
import { loadScriptVar, jsonpRequest } from '@/shared/net/jsonp-main'
import { compareNav, getEtfFlow, getIndustryRank, getTencentNav } from '@/modules/fund/services/stock-sdk'

vi.mock('@/shared/net/jsonp-main', () => ({ loadScriptVar: vi.fn(), genCallbackName: () => 'cb', jsonpRequest: vi.fn().mockRejectedValue(Error('offline')) }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function quote(code: string, date: string) {
  return 'v_jj' + code + '="' + code + '~sample~~~~1.23~2~-5~' + date + '";'
}

it('合并腾讯请求，同日仅比较单位净值，忽略涨跌字段及无效日期', async () => {
  const request = vi.fn(async () => new Response([
    quote('161725', '2025-12-15'), quote('110011', '2025-02-30'),
  ].join('\n')))
  vi.stubGlobal('fetch', request)
  const [q] = await Promise.all([
    getTencentNav('161725'), getTencentNav('161725'), expect(getTencentNav('110011')).rejects.toThrow(),
  ])
  expect(q).toEqual({ code: '161725', nav: 1.23, navDate: '2025-12-15' })
  expect(compareNav(q, [{ date: q.navDate, value: 1.23 }])).toBe('同日一致')
  expect(compareNav(q, [{ date: q.navDate, value: 1.24 }])).toContain('差异')
  expect(compareNav(q, [{ date: '2025-12-16', value: 1.23 }])).toContain('暂无')
  await getTencentNav('161725')
  expect(request).toHaveBeenCalledTimes(1)
})

it('东财延时资金流按元展示，缓存同一代码，空值不能补零', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2025-12-15T08:00:00Z'))
  const request = vi.fn(async () => Response.json({
    data: { f57: '510300', f86: Date.parse('2025-12-15T07:00:00Z') / 1000, f137: -12500 },
  }))
  vi.stubGlobal('fetch', request)
  expect(await getEtfFlow('510300')).toEqual({ kind: 'snapshot', yuan: -12500, time: '2025-12-15 15:00:00' })
  await getEtfFlow('510300')
  expect(request).toHaveBeenCalledTimes(1)
  request.mockImplementation(async () => Response.json({ data: { f57: '159981', f86: 1765782000, f137: null } }))
  await expect(getEtfFlow('159981')).rejects.toThrow()
  request.mockImplementation(async () => Response.json({ data: { f57: '159981', f86: 1765782000, f137: 0 } }))
  expect((await getEtfFlow('159981')).yuan).toBe(0)
})

it('行业快照双向排序复用，缺页后整榜切源，空榜报错', async () => {
  const diff = [{ f12: 'BK1234', f14: 'A', f3: 3.5 }, { f12: 'BK1235', f14: 'B', f3: -2 }]
  const request = vi.fn(async () => Response.json({ data: { total: 2, diff } }))
  vi.stubGlobal('fetch', request)
  const up = await getIndustryRank(false, true)
  const down = await getIndustryRank(true)
  expect(up.source).toBe('东方财富')
  expect(up.rows[0].rate).toBe(3.5)
  expect(down.rows[0].rate).toBe(-2)
  expect(request).toHaveBeenCalledTimes(1)
  request.mockImplementation(async () => Response.json({ data: { total: 3, diff } }))
  vi.mocked(loadScriptVar).mockResolvedValueOnce({ new_ab: 'new_ab,C,1,2,3,1.5' })
  const backup = await getIndustryRank(false, true)
  expect(backup.source).toBe('新浪财经')
  expect(backup.rows).toHaveLength(1)
  await expect(getIndustryRank(false, true)).rejects.toThrow()
})

it('快照失败回落日线，刷新失败标记上次记录，过期不继续展示', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2025-12-18T08:00:00Z'))
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')))
  vi.mocked(jsonpRequest).mockResolvedValueOnce({
    rc: 0, data: { code: '510050', market: 1, klines: ['2025-12-18,-23311216,-5663510,28974726,-187360944,164049728'] },
  })
  const flow = await getEtfFlow('510050')
  expect(flow).toEqual({ kind: 'daily', yuan: -23311216, time: '2025-12-18' })
  expect(await getEtfFlow('510050', true)).toEqual({ ...flow, stale: true })
  vi.setSystemTime(new Date('2025-12-18T08:31:00Z'))
  await expect(getEtfFlow('510050', true)).rejects.toThrow()
})
