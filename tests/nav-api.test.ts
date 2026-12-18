import { afterEach, expect, it, vi } from 'vitest'
import { confirmedNav } from '@/modules/fund/valuation/nav-api'

const code = '000001'
const cfg = { mode:'prefer', url:'/test', codes:[code] }
const original = { dwjz:1,gz:1,jzrq:'2025-01-02',gszzl:1,recentNavs:[] }
const data = { code, navDate:original.jzrq, unitNav:'1.1', dailyReturn:'0', publishedAt:'2025-01-02T20:00:00+08:00' }
function mock(overrides = {}) {
  vi.stubGlobal('fetch',vi.fn(async () => Response.json({ mode:'supabase', status:'ok', data, ...overrides })))
}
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
