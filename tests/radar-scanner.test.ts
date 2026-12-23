import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { useRadarScanner } from '../src/modules/stock/radar-scanner'
import { useRadar } from '../src/modules/stock/radar-state'
import { useStockStore } from '../src/modules/stock/stock-store'
import { boardMembers, directory, history, minute, retryRadar } from '../src/modules/stock/radar-data'
import { calendar } from '../src/modules/stock/radar-rules'

const db = vi.hoisted(() => new Map())
vi.mock('../src/modules/stock/radar-cache', () => ({
  readRadar: async (key:string) => structuredClone(db.get(key)),
  saveRadar: async (key:string, value:unknown) => {
    db.set(key,structuredClone(value))
    return true
  },
}))
vi.mock('../src/modules/stock/radar-data', async original => ({
  ...await original<typeof import('../src/modules/stock/radar-data')>(),
  directory: vi.fn(async () => ({ list:[], money:new Map() })),
  benchmark: async () => undefined,
  snapshot: async () => ({}),
  history: vi.fn(),
  minute: vi.fn(async () => undefined),
}))

beforeEach(() => {
  db.clear()
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-23T10:00:00+08:00'))
  setActivePinia(createPinia())
  const bars = calendar().days.map(date=>({date,open:10,close:10,high:11,low:9,volume:100}))
  vi.mocked(history).mockResolvedValue({bars,adjusted:true,source:'测试',price:10,at:Date.now()})
  useRadar().industries = ['半导体']
})
afterEach(() => {
  useRadarScanner().$dispose()
  vi.useRealTimers()
})

it('同一任务只启动一次，完成后重开及同范围刷新网页都不发新请求', async () => {
  const scanner = useRadarScanner()
  await Promise.all([scanner.open(), scanner.open()])
  await scanner.open()
  expect(scanner.total).toBe(5)
  expect(scanner.rows).toHaveLength(5)
  expect(scanner.cacheFailed).toBe(false)
  scanner.$dispose()
  setActivePinia(createPinia())
  useRadar().industries = ['半导体']
  await useRadarScanner().open()
  expect(useRadarScanner().reused).toBe(true)
  expect(useRadarScanner().rows).toHaveLength(5)
  expect(directory).toHaveBeenCalledTimes(1)
  expect(history).toHaveBeenCalledTimes(5)
})

it('完整名单优先于样本，跨日保留上次成功日期，不覆盖完整名单',async()=>{
  const board = {name:'半导体',code:'半导体',changePercent:null}
  db.set('industry:半导体',{day:'2026-12-22',items:[{code:'600000',name:'测试'}]})
  expect((await boardMembers(board,'2026-12-22')).source).toBe('当日缓存')
  const scanner = useRadarScanner()
  await scanner.open()
  expect(scanner.coverage.半导体).toEqual({count:1,source:'历史缓存',day:'2026-12-22'})
  expect(scanner.rows[0].code).toBe('600000')
  expect(db.get('industry:半导体').day).toBe('2026-12-22')
})

it('盘中五分钟增量更新分钟行情，同收盘日不重拉完整日线，午休停止定时刷新',async()=>{
  const scanner = useRadarScanner()
  await scanner.open()
  await vi.advanceTimersByTimeAsync(300000)
  expect(minute).toHaveBeenCalledTimes(10)
  expect(history).toHaveBeenCalledTimes(5)
  vi.setSystemTime(new Date('2026-12-23T11:31:00+08:00'))
  await vi.advanceTimersByTimeAsync(600000)
  expect(directory).toHaveBeenCalledTimes(3)
  expect(minute).toHaveBeenCalledTimes(10)
})

it('手动刷新保留旧结果，全部失败时标为历史且不覆盖本机快照',async()=>{
  const scanner = useRadarScanner()
  await scanner.open()
  const saved = db.get('last')
  vi.mocked(history).mockRejectedValue(Error('行情失败'))
  const pending = scanner.scan(true)
  expect(scanner.rows.length).toBe(5)
  await pending
  expect(scanner.stale).toBe(true)
  expect(scanner.rows.length).toBe(5)
  expect(db.get('last')).toBe(saved)
})

it('自选、持仓或行业变化后按新范围计算，清空行业仍保留持仓',async()=>{
  const scanner = useRadarScanner()
  await scanner.open()
  useStockStore().watchlist = [{code:'600000'}]
  useRadar().toggle({code:'600001',name:'测试持仓'})
  scanner.setIndustries([])
  await nextTick()
  await vi.advanceTimersByTimeAsync(1)
  expect(scanner.rows.map(r=>r.code)).toEqual(['600001','600000'])
  expect(scanner.total).toBe(2)
})

it('行业接口超时只再试一次',async()=>{
  const load = vi.fn().mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValueOnce('成功')
  const pending = retryRadar(load,100)
  await vi.advanceTimersByTimeAsync(101)
  expect(await pending).toBe('成功')
  expect(load).toHaveBeenCalledTimes(2)
})

it('范围变化后的旧响应不会覆盖新扫描',async()=>{
  const scanner = useRadarScanner()
  let release!:()=>void
  const gate = new Promise<void>(resolve=>{ release=resolve })
  vi.mocked(directory).mockImplementationOnce(async()=>{
    await gate
    return {list:[],money:new Map()}
  })
  const pending = scanner.open()
  await vi.advanceTimersByTimeAsync(1)
  scanner.setIndustries(['通信设备'])
  await vi.advanceTimersByTimeAsync(1)
  release()
  await pending
  expect(scanner.total).toBe(4)
  expect(Object.keys(scanner.coverage)).toEqual(['通信设备'])
  expect(db.get('last').total).toBe(4)
})

it('开盘后不会把前一交易日的盘后结果当作本轮新信号',async()=>{
  const scanner = useRadarScanner()
  await scanner.open()
  scanner.$dispose()
  vi.setSystemTime(new Date('2026-12-24T09:31:00+08:00'))
  setActivePinia(createPinia())
  useRadar().industries=['半导体']
  vi.mocked(history).mockRejectedValue(Error('行情不可用'))
  const restored = useRadarScanner()
  await restored.open()
  expect(restored.stale).toBe(true)
  expect(restored.rows.length).toBe(5)
  expect(restored.errors[0]).toContain('更新失败')
})
