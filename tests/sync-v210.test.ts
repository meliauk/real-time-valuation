import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const email = 'sync@example.invalid'
const id = '00000000-0000-4000-8000-000000000001'
const api = vi.fn()
function storage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', api.mockReset())
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('sessionStorage', storage())
  vi.stubEnv('VITE_SYNC_API_URL', 'https://sync.invalid')
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_fixture')
  sessionStorage.setItem('fund:auth:v2', JSON.stringify({ id, email, access:'fixture', expires:Date.now()+3600000, refresh:'fixture' }))
  sessionStorage.setItem('fund:asked', email)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function setup() {
  const box = await import('@/modules/sync/sync-outbox')
  const { saveJSON } = await import('@/shared/cache/local-storage-io')
  function change(codes: string[]) {
    saveJSON('jgb_fund_codes', codes)
    box.markChanged()
  }
  return { ...box, change, saveJSON }
}

it('连续改动合并，清空自选也要发送，行情缓存不上传', async () => {
  const box = await setup()
  box.saveJSON('jgb_fund_cache', { large:true })
  api.mockResolvedValueOnce(Response.json({version:1}))
  box.change(['000001'])
  box.change([])
  await vi.advanceTimersByTimeAsync(649)
  expect(api).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(api).toHaveBeenCalledTimes(1)
  const body = JSON.parse(api.mock.calls[0][1].body)
  expect(body.payload.jgb_fund_codes).toEqual([])
  expect(body.payload.jgb_fund_cache).toBeUndefined()
  expect(box.syncState.value).toBe('已同步')
})

it('离线后重载页面，联网恢复待同步记录', async () => {
  vi.stubGlobal('navigator', { onLine:false })
  const first = await setup()
  first.change(['000001'])
  await vi.advanceTimersByTimeAsync(700)
  expect(api).not.toHaveBeenCalled()
  vi.resetModules()
  vi.stubGlobal('navigator', { onLine:true })
  const next = await setup()
  api.mockResolvedValueOnce(Response.json({version:1}))
  next.resumeSync()
  await vi.advanceTimersByTimeAsync(150)
  expect(next.syncState.value).toBe('已同步')
  expect(api).toHaveBeenCalledTimes(1)
})

it('202 只表示入队，重试沿用原请求，后续修改使用新版本', async () => {
  const box = await setup()
  api.mockResolvedValueOnce(Response.json({pending:true},{status:202}))
  box.change(['000001'])
  await box.drain()
  expect(box.syncState.value).toBe('等待云端确认')
  box.change(['000002'])
  api.mockResolvedValueOnce(Response.json({version:1}))
  await box.drain()
  expect(api.mock.calls[0][1].body).toBe(api.mock.calls[1][1].body)
  api.mockResolvedValueOnce(Response.json({version:2}))
  await box.drain()
  expect(JSON.parse(api.mock.calls[2][1].body)).toMatchObject({ expected:1, payload:{ jgb_fund_codes:['000002'] } })
  expect(box.syncState.value).toBe('已同步')
})

it('其他设备更新后暂停，不自动覆盖对方快照', async () => {
  const box = await setup()
  api.mockResolvedValueOnce(Response.json({version:0}))
  api.mockResolvedValueOnce(Response.json([{owner_id:id, version:2, data:{jgb_fund_codes:['000003']}}]))
  box.change(['000001'])
  await box.drain()
  await vi.advanceTimersByTimeAsync(120000)
  expect(box.syncState.value).toBe('版本冲突')
  expect(api.mock.calls.filter(([url]) => url.endsWith('/api/v1/sync'))).toHaveLength(1)
})

it('合并同一时间的净值查询，按代码处理乱序结果', async () => {
  const { confirmedNav } = await import('@/modules/fund/valuation/nav-api')
  const cfg = {mode:'prefer',url:'/test',codes:['*']}
  const codes = ['000001','000002','000001']
  const items = ['000002','000001'].map((code,i) => ({status:'ok',data:{
    code, navDate:'2025-01-02', unitNav:String(2-i), dailyReturn:'0', publishedAt:'2025-01-02T20:00:00+08:00',
  }}))
  api.mockResolvedValueOnce(Response.json({mode:'supabase',items}))
  const result = Promise.all(codes.map(code => confirmedNav(code,Promise.resolve(null),cfg)))
  await vi.advanceTimersByTimeAsync(20)
  expect((await result).map(row => row?.dwjz)).toEqual([1,2,1])
  expect(api).toHaveBeenCalledTimes(1)
})

it('自选落盘失败时不能把旧数据作为修改结果上传', async () => {
  const box = await setup()
  box.change(['000001'])
  const write = localStorage.setItem
  vi.spyOn(localStorage,'setItem').mockImplementation((key, value) => {
    if (key.endsWith('jgb_fund_codes')) throw Error('quota')
    write(key, value)
  })
  box.change(['000002'])
  await vi.advanceTimersByTimeAsync(700)
  expect(api).not.toHaveBeenCalled()
  expect(box.syncState.value).toContain('本地保存失败')
})

it('批量导入支持字符串、对象并按代码去重', async () => {
  vi.doMock('@/modules/fund/services/fund-period-returns', () => ({
    fetchFundPeriodReturnsBatch: async () => new Map(),
  }))
  const { createPinia, setActivePinia } = await import('pinia')
  setActivePinia(createPinia())
  const { useFundStore } = await import('@/modules/fund/fund-store')
  const funds = useFundStore()
  expect(funds.batchAddFunds(['000001','000001',{code:'000002',name:'样本'},'bad'])).toBe(2)
  expect(funds.fundCodes).toEqual(['000001','000002'])
  expect(funds.getFundName('000002')).toBe('样本')
  api.mockResolvedValueOnce(Response.json({version:1}))
  await vi.advanceTimersByTimeAsync(700)
  expect(JSON.parse(api.mock.calls[0][1].body).payload.jgb_fund_codes).toEqual(['000001','000002'])
  funds.removeFund('000002')
  expect(funds.fundCodes).toEqual(['000001'])
  api.mockResolvedValueOnce(Response.json({version:2}))
  await vi.advanceTimersByTimeAsync(700)
  expect(JSON.parse(api.mock.calls[1][1].body)).toMatchObject({expected:1,payload:{jgb_fund_codes:['000001']}})
  vi.doUnmock('@/modules/fund/services/fund-period-returns')
})

it('持仓新增、编辑和清除均在写入后自动同步', async () => {
  const { createPinia, setActivePinia } = await import('pinia')
  setActivePinia(createPinia())
  const { useHoldingStore } = await import('@/modules/holding/holding-store')
  const holdings = useHoldingStore()
  holdings.restoreHoldings()
  holdings.restoreActions()
  holdings.restorePendingActions()
  async function sent(version: number) {
    api.mockResolvedValueOnce(Response.json({version}))
    await vi.advanceTimersByTimeAsync(700)
    expect(api).toHaveBeenCalledTimes(version)
    const body = JSON.parse(api.mock.lastCall![1].body)
    expect(body.expected).toBe(version - 1)
    return body.payload.jgb_holdings
  }
  const item = holdings.addHoldingByAmount('000001',100,2)
  expect(await sent(1)).toMatchObject([{fundCode:'000001',shares:50}])
  expect(holdings.editHolding(item.id,60,3)).toBe(true)
  expect(await sent(2)).toMatchObject([{fundCode:'000001',shares:60,costPrice:3}])
  holdings.removeHoldingsByFund('000001')
  expect(await sent(3)).toEqual([])
})

it('多只置顶独立于普通排序，快照保留顺序，移除基金后不恢复旧置顶', async () => {
  const {createPinia, setActivePinia} = await import('pinia')
  setActivePinia(createPinia())
  const {useFundData} = await import('@/composables/use-fund-data')
  const {saveJSON} = await import('@/shared/cache/local-storage-io')
  const {restoreFundData} = await import('@/modules/sync/collect-fund-data')
  const {fundStore: funds, sortedFundRows} = useFundData()
  const order = () => sortedFundRows.value.map(row => row.fundCode)
  const codes = ['000001','000002','000003','000004']
  saveJSON('jgb_fund_codes',codes)
  funds.restoreFundCodes()
  funds.setSort('fundCode','asc')
  expect(order()).toEqual(codes)
  funds.setPinned(['000003','000002','000002','000099'],true)
  funds.setPinned(['000004'],true)
  expect(order()).toEqual(['000004','000003','000002','000001'])
  funds.setPinned(['000004'],false)
  funds.setSort('fundCode','desc')
  expect(order()).toEqual(['000003','000002','000004','000001'])
  api.mockResolvedValueOnce(Response.json({version:1}))
  await vi.advanceTimersByTimeAsync(700)
  expect(api).toHaveBeenCalledTimes(1)
  const snapshot = JSON.parse(api.mock.lastCall![1].body).payload
  expect(snapshot.jgb_pinned_funds).toEqual(['000003','000002'])
  expect(snapshot.jgb_fund_codes).toEqual(codes)
  funds.setPinned(codes,false)
  expect(order()).toEqual([...codes].reverse())
  restoreFundData(snapshot)
  funds.restoreFundCodes()
  expect(funds.pinnedCodes).toEqual(['000003','000002'])
  funds.removeFund('000003')
  funds.restoreFundCodes()
  expect(funds.pinnedCodes).toEqual(['000002'])
  restoreFundData({jgb_fund_codes:codes})
  funds.restoreFundCodes()
  expect(funds.pinnedCodes).toEqual([])
})

it('拿到回执后仅 GET 查询状态，未知任务重新发送冻结版本', async () => {
  const box = await setup()
  const ticket = 'a'.repeat(64)
  api.mockResolvedValueOnce(Response.json({pending:true,ticket},{status:202}))
    .mockResolvedValueOnce(Response.json({pending:true},{status:202}))
    .mockResolvedValueOnce(Response.json({},{status:404}))
    .mockResolvedValueOnce(Response.json({version:1}))
  box.change(['000001'])
  await box.drain()
  await box.drain()
  expect(box.syncState.value).toBe('等待云端确认')
  expect(api.mock.calls[1][0]).toBe('https://sync.invalid/api/v1/sync/' + ticket)
  expect(api.mock.calls[1][1].body).toBeUndefined()
  await box.drain()
  expect(api.mock.calls[3][1].body).toBe(api.mock.calls[0][1].body)
  expect(box.syncState.value).toBe('已同步')
})
