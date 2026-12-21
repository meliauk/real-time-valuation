import { afterEach, expect, it, vi } from 'vitest'
import { confirmedNav, navWindow, decodeWindow } from '@/modules/fund/valuation/nav-api'

const code = '000001'
const cfg = { mode:'prefer', url:'/test', codes:[code] }
const original = { dwjz:1,gz:1,jzrq:'2025-01-02',gszzl:1,recentNavs:[] }
const data = { code, navDate:original.jzrq, unitNav:'1.1', dailyReturn:'0', publishedAt:'2025-01-02T20:00:00+08:00' }
function mock(overrides = {}) {
  vi.stubGlobal('fetch',vi.fn(async () => Response.json({ mode:'supabase', status:'ok', data, ...overrides })))
}
it('核验窗口按日阻断冲突、重复和错码，保留零涨幅',()=>{
  const row={day:data.navDate,state:'verified',nav:data}
  const read=(...rows:unknown[])=>decodeWindow(code,{version:1,rows})
  expect(read(row).latest?.gszzl).toBe(0)
  expect(read(row,{day:'2025-01-03',state:'conflict'}).rows).toEqual([])
  expect(()=>read(row,row)).toThrow()
  expect(()=>read({...row,nav:{...data,code:'000002'}})).toThrow()
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
it('并行比对不影响原结果，白名单才切换，零涨幅有效', async () => {
  mock()
  vi.spyOn(console,'warn').mockImplementation(()=>{})
  const source = Promise.resolve(original)
  expect(await confirmedNav(code,source,{...cfg,mode:'compare'})).toBe(original)
  expect(await confirmedNav(code,source,{...cfg,codes:[]})).toBe(original)
  expect(await confirmedNav(code,source,cfg)).toMatchObject({dwjz:1.1,gszzl:0})
  expect(console.warn).toHaveBeenCalled()
})
it.each([{mode:'mock'},{status:'stale'},{data:{...data,dailyReturn:null}},{data:{...data,navDate:'2025-01-01'}}])('不可用或落后时回退 %j',async bad=>{
  mock(bad)
  expect(await confirmedNav(code,Promise.resolve(original),cfg)).toBe(original)
})

it('独立 API 采用真实来源字段，回退时保留原来源', async () => {
  const legacy = Promise.resolve({ ...original, rateSource: '天天基金' })
  mock({data:{...data,source:'授权源'}})
  expect((await confirmedNav(code,legacy,cfg))?.rateSource).toBe('授权源')
  mock({status:'stale'})
  expect((await confirmedNav(code,legacy,cfg))?.rateSource).toBe('天天基金')
})

it('批量请求按代码匹配乱序响应，同一代码只请求一次',async()=>{
  const other = '000002'
  const request = vi.fn(async()=>Response.json({mode:'supabase',items:[
    {status:'ok',data:{...data,code:other,unitNav:'2.5'}},{status:'ok',data},
  ]}))
  vi.stubGlobal('fetch',request)
  const values = await Promise.all([code,other,code].map(c=>confirmedNav(c,Promise.resolve(original),{...cfg,codes:['*']})))
  expect(request).toHaveBeenCalledTimes(1)
  expect(values.map(v=>v?.dwjz)).toEqual([1.1,2.5,1.1])
})

it('已披露今日且旧源阻塞时限时返回，不虚构昨日净值',async()=>{
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2025-01-02T21:00:00+08:00'))
    mock()
    const result = confirmedNav(code,new Promise(()=>{}),cfg)
    await vi.advanceTimersByTimeAsync(165)
    expect(await result).toMatchObject({jzrq:data.navDate,gszzl:0,recentNavs:[{date:data.navDate,nav:1.1,growth:0}]})
  } finally { vi.useRealTimers() }
})

it('按 100 个代码预取，第二个窗口按需启动，重复行不参与确认',async()=>{
  const codes=Array.from({length:101},(_,i)=>String(i+1).padStart(6,'0'))
  const item={status:'ok',data}
  const request=vi.fn(async()=>Response.json({mode:'supabase',items:[item,item]}))
  vi.stubGlobal('fetch',request)
  const lookup=navWindow(codes,cfg)
  expect(await lookup(codes[0])).toBeNull()
  await lookup(codes[99])
  expect(request).toHaveBeenCalledTimes(1)
  await lookup(codes[100])
  expect(request).toHaveBeenCalledTimes(2)
})
