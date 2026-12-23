import { afterEach, expect, it, vi } from 'vitest'
import dayjs from 'dayjs'
import { createPinia, setActivePinia } from 'pinia'
import { analyze, calendar, crossings, eligible, displayBars, previewOnly, weeklyBars, averageAt } from '../src/modules/stock/radar-rules'
import { generation } from '../src/modules/stock/radar-state'
import { history, pool, tencentHistory, parseQuote } from '../src/modules/stock/radar-data'
import { catalog, defaults, localStocks, sampleStocks } from '../src/modules/stock/radar-catalog'

const cal = calendar(dayjs('2026-06-18 15:20'))
const bars = cal.days.map(date => ({date,open:10,close:10,high:11,low:9,volume:100}))
afterEach(() => vi.unstubAllGlobals())

it('空目录也能按名称、代码搜索，在线行业覆盖同名样本', () => {
  expect(defaults.every(name=>sampleStocks(name).length>0)).toBe(true)
  expect(localStocks('茅台')[0].code).toBe('600519')
  expect(localStocks('600519')[0].name).toBe('贵州茅台')
  expect(catalog([]).some(b=>b.name==='银行')).toBe(true)
  const merged = catalog([{name:'银行',code:'BK0001',changePercent:1}])
  expect(merged.filter(b=>b.name==='银行').map(b=>b.remote)).toEqual(['BK0001'])
})

it('腾讯区分普通和前复权日线，验证通过后同一交易日复用', async () => {
  const qfqday = bars.map(b=>[b.date,'10','10','11','9','100'])
  const request = vi.fn(async()=>Response.json({data:{sh600000:{qfqday},sh600001:{day:qfqday}}}))
  vi.stubGlobal('fetch',request)
  const first = await history('600000',cal)
  expect(first.source).toBe('腾讯')
  expect(first.bars[0]).toEqual(bars[0])
  expect(await history('600000',cal)).toBe(first)
  expect(request).toHaveBeenCalledTimes(1)
  expect((await tencentHistory('600001')).adjusted).toBe(false)
  await expect(tencentHistory('600002')).rejects.toThrow('缺少日线')
})

it('原地址 501，备用返回 50 根普通日线仍可展示，无评分和预警', async () => {
  const day = bars.slice(-50).map(b=>[b.date,10,10,11,9,100])
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>url.includes('web.ifzq')
    ? Response.json({data:{sz301660:{day}}}) : new Response('',{status:501})))
  const series = await history('301660',cal)
  expect(series.source).toBe('腾讯备用')
  expect(series.bars).toHaveLength(50)
  expect(series.reason).toContain('40 周')
  const view = previewOnly(series.bars,series.price,series.reason!)
  expect(view.score).toBeNull()
  expect(view.alerts).toEqual([])
})

it('历史中间缺日可展示，但不允许过期、重复或无效价格',()=>{
  expect(displayBars(bars.slice(0,-2).concat(bars.slice(-1)),cal)).toHaveLength(bars.length-1)
  expect(()=>displayBars(bars.slice(0,-1),cal)).toThrow('缺少')
  expect(()=>displayBars([...bars,bars[0]],cal)).toThrow('重复')
  expect(()=>displayBars([{...bars[bars.length-1],close:20}],cal)).toThrow('无效')
})

it('独立报价检查代码和时间，不能使用未来或旧报价',()=>{
  const time=dayjs('2026-06-18 16:30')
  const parse=(stamp:string,code='301660')=>parseQuote(['v_sz301660="51','测试',code,'29.17',...Array(26),stamp].join('~'),'301660','2026-06-18',time)
  expect(parse('20260618160000').price).toBe(29.17)
  expect(()=>parse('20260618170000')).toThrow()
  expect(()=>parse('20260617160000')).toThrow()
  expect(()=>parse('20260618160000','600000')).toThrow()
})

it('周四短周收盘后确认，盘中和未完成周不触发', () => {
  expect(cal.weeks.has('2026-06-18')).toBe(true)
  const early = calendar(dayjs('2026-06-18 14:59'))
  expect(early.weeks.has('2026-06-17')).toBe(false)
  expect(analyze(bars,early,false).last.date).toBe('2026-06-17')
  expect(() => calendar(dayjs('2027-01-01'))).toThrow('日历')
})
it('周 K 聚合周一开盘、周四收盘、整周高低和成交量，未收盘或中间缺日不画',()=>{
  const short = bars.slice(-4).map((b,i)=>({...b,open:10+i,close:11+i,high:i===1?17:15,low:i===2?5:8,volume:100+i}))
  expect(weeklyBars(short,cal)).toEqual([{date:'2026-06-18',open:10,close:14,high:17,low:5,volume:406}])
  expect(weeklyBars(short.slice(0,-1),cal)).toEqual([])
  expect(weeklyBars([short[0],short[2],short[3]],cal)).toEqual([])
})
it('周一巨量上涨只影响日 K，评分依据与图表共用 MACD 和均线',()=>{
  const monday=calendar(dayjs('2026-12-21 16:00'))
  const dataset=monday.days.map(date=>({date,open:10,high:11,low:9,close:10,volume:100}))
  const last=dataset[dataset.length-1]
  Object.assign(last,{high:13,close:12,volume:160})
  const r=analyze(dataset,monday,false,{sector:{name:'测试行业',rank:2,count:10,change:1,time:'16:00'},benchmark:1.01})
  expect(r.week).toBe('2026-12-18')
  expect(r.weekly[r.weekly.length-1].close).toBe(10)
  expect(r.weekMacd[r.weekMacd.length-1].dif).toBe(0)
  expect(r.evidence[1].actual).toContain('DIF 0.000 / DEA 0.000')
  expect(r.evidence[0].actual).toContain('2026-12-21 金叉')
  expect(r.evidence[4].actual).toContain(averageAt(dataset,20)!.toFixed(4))
  expect(r.evidence[5].actual).toContain('1.600 倍')
  expect(r.evidence[7].actual).toContain('第 2 / 10 名')
  expect(r.evidence[8].actual).toContain('沪深 300 1.00%')
  expect(r.evidence.reduce((n,x)=>n+x.weight,0)).toBe(100)
  expect(r.score).toBe(75)
  const missing=analyze(dataset,monday,false)
  expect(missing.evidence.filter(x=>x.ok===undefined)).toHaveLength(2)
  expect(missing.score).toBe(55)
})
it('交叉按事件判定，连续多头不重复，空值不算金叉', () => {
  expect(crossings([null,1,0,1,1,-1].map(dif => ({dif,dea:0}))).map(s => [s.up,s.down]))
    .toEqual([[false,false],[false,false],[false,false],[true,false],[false,false],[false,true]])
})
it('双周期共振优先，保留放量理由，死叉仅提醒真实持仓', () => {
  const data = bars.slice()
  const last = data.length-1
  data[last] = {...data[last],close:13,high:14,volume:200}
  const r = analyze(data,cal,false)
  expect(r.group).toBe('重点关注')
  expect(r.reasons.join()).toContain('放量')
  expect(r.score).toBeLessThanOrEqual(100)
  data[last] = {...data[last],close:8,low:7}
  expect(analyze(data,cal,true).alerts).toHaveLength(2)
  expect(analyze(data,cal,false).alerts).toHaveLength(0)
  expect(analyze(data,cal,false,{move:{at:0,pct:-4}}).group).toBe('异动')
})
it('缺日、重复、零成交量均不产生信号', () => {
  expect(() => analyze(bars.slice(0,-1),cal,true)).toThrow('缺少')
  expect(() => analyze([...bars,bars[0]],cal,true)).toThrow('重复')
  expect(() => analyze([{...bars[0],volume:0},...bars.slice(1)],cal,true)).toThrow('无效')
  expect(eligible({code:'600000',emMarketCode:'116'})).toBe(false)
})
it('扫描最多三路，切换后不再调度旧列表', async () => {
  const next = generation()
  const active = next()
  let count=0
  await pool([1,2,3,4,5],active,async () => { if (++count===3) next() })
  expect(count).toBe(3)
  expect(active()).toBe(false)
})
it('访客和账号分区，重载保留持仓、清空行业及已读状态', async () => {
  const db = new Map()
  vi.stubGlobal('localStorage',{getItem:(k:string)=>db.get(k),setItem:(k:string,v:string)=>db.set(k,v)})
  async function reload(id:string) {
    vi.stubGlobal('sessionStorage',{getItem:()=>JSON.stringify({id})})
    vi.resetModules()
    setActivePinia(createPinia())
    const {useRadar} = await import('../src/modules/stock/radar-state')
    return useRadar(createPinia())
  }
  const guest = await reload('')
  guest.industries=['BK0001']
  expect(guest.resolveIndustries(catalog())).toEqual(['BK0001'])
  expect(guest.resolveIndustries(catalog([{name:'银行',code:'BK0001',changePercent:0}]))).toEqual(['银行'])
  guest.industries=[]
  guest.toggle({code:'600000',name:'A'})
  guest.acknowledge(['event','event'])
  expect((await reload('a'.repeat(36))).held).toEqual([])
  const again = await reload('')
  expect(again.owns('600000')).toBe(true)
  expect(again.read).toEqual(['event'])
  expect(again.industries).toEqual([])
})

it('雷达缓存数据库分开使用游客与两个账号的分区，禁用存储时仍可继续', async () => {
  const open = vi.fn(() => { throw Error('禁用存储') })
  vi.stubGlobal('indexedDB',{open})
  for (const id of ['', 'a'.repeat(36), 'b'.repeat(36)]) {
    vi.stubGlobal('sessionStorage',{getItem:()=>JSON.stringify({id})})
    vi.resetModules()
    const {readRadar,saveRadar} = await import('../src/modules/stock/radar-cache')
    expect(await readRadar('last')).toBeUndefined()
    expect(await saveRadar('last',{})).toBe(false)
    expect(open).toHaveBeenLastCalledWith((id ? 'fund:'+id+':' : '')+'stock-radar-cache-v1',1)
  }
})
