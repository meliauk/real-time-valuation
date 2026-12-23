import { afterEach, expect, it, vi } from 'vitest'
import dayjs from 'dayjs'
import { jsonpRequest } from '@/shared/net/jsonp-main'
import { loadTurnover, quoteFallback, minutes, parseEast, parseTencent, summarize, tradingWindow, type Pair } from '@/modules/index/market-turnover'

vi.mock('@/shared/net/jsonp-main',()=>({jsonpRequest:vi.fn(),genCallbackName:()=> 'callback'}))
afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})
const date = '2026-12-23'
const yesterday = '2026-12-22'
const at = (clock:string)=>dayjs(date+' '+clock)
const series = (scale:number)=>minutes.map((_,i)=>(i+1)*scale)
function pair(source:Pair['source']='腾讯'):Pair {
  const market = ()=>new Map([[date,series(2)],[yesterday,series(1)],['2026-12-21',series(3)]])
  return {source,sh:market(),sz:market()}
}

it('盘前、长假、周末使用最近收盘，午间不增加进度',()=>{
  expect(tradingWindow(at('09:29'))).toEqual({date:yesterday,cutoff:240,live:false})
  expect(tradingWindow(dayjs('2026-10-06 10:30')).date).toBe('2026-09-30')
  expect(tradingWindow(dayjs('2026-12-20 10:30')).date).toBe('2026-12-18')
  expect(tradingWindow(at('12:50'))).toEqual({date,cutoff:120,live:false})
  expect(tradingWindow(at('13:01')).cutoff).toBe(121)
  expect(minutes[240]).toBe('15:00')
})

it('腾讯读取累计额，拒绝非目标代码、缺分钟、空值和累计额倒退',()=>{
  function parse(data:string[]) {
    return parseTencent({code:0,data:{sh000002:{data:[{date:'20261223',data}]}}},'sh000002').get(date)
  }
  expect(parse(['0930 1 9 100','0931 1 9 110'])).toEqual([100,110])
  expect(parse(['0930 1 9 100','0932 1 9 110'])).toBeUndefined()
  expect(parse(['0930 1 9 100','0931 1 9 90'])).toBeUndefined()
  expect(parse(['0930 1 9'])).toBeUndefined()
  expect(parseTencent({code:0,data:{}},'sz399107').size).toBe(0)
})

it('东财按日期累计分钟成交额，零增量有效，缺口不能补零',()=>{
  const data = {market:1,code:'000002',trends:[
    '2026-12-22 09:30,0,0,0,0,1,20,0',
    '2026-12-23 09:30,0,0,0,0,1,100,0',
    '2026-12-23 09:31,0,0,0,0,1,15,0',
    '2026-12-23 09:32,0,0,0,0,1,0,0',
  ]}
  expect(parseEast({data},'sh000002').get(date)).toEqual([100,115,115])
  expect(parseEast({data},'sz399107').size).toBe(0)
  data.trends.splice(2,1)
  expect(parseEast({data},'sh000002').has(date)).toBe(false)
})

it('两市对齐较早的分钟，放量按上个交易日同分钟计算，非盘中未来值不进入结果',()=>{
  const a = pair()
  a.sh.set(date,series(2).slice(0,61))
  const d = summarize([a],at('10:31'))!
  expect(d.index).toBe(60)
  expect(d.current).toBe(244)
  expect(d.delta).toBe(122)
  expect(d.estimate).toBeCloseTo(964)
  expect(d.projection[60]).toBe(244)
  expect(d.projection[240]).toBeCloseTo(964)
  expect(summarize([a],at('09:33'))?.estimate).toBeNull()
  expect(summarize([a],at('11:30'))?.delayed).toBe(true)
  expect(summarize([a],at('11:30'))?.estimate).toBeNull()
})

it('按历史同期占比中位数预估，收盘停止预测，缺同期时仅取消比较',()=>{
  const a = pair()
  for(const market of [a.sh,a.sz]){
    market.set(yesterday,series(1).map((_,i)=>i<=60?50:100))
    market.set('2026-12-21',series(1).map((_,i)=>i<=60?30:100))
    market.set('2026-12-18',series(1).map((_,i)=>i<=60?40:100))
    market.set('2026-12-17',series(1).map((_,i)=>i<=60?90:100))
  }
  expect(summarize([a],at('10:30'))?.estimate).toBeCloseTo(244/0.45)
  expect(summarize([a],at('15:00'))).toMatchObject({closed:true,current:964,estimate:null})
  a.sh.delete(yesterday)
  expect(summarize([a],at('10:30'))).toMatchObject({delta:null,samples:3})
  a.sz.delete(date)
  expect(summarize([a],at('10:30'))).toBeNull()
})

it('同分钟逐市场核验，反向误差不抵消，参考日冲突也暂停比较',()=>{
  const a = pair(), b = pair('东财')
  expect(summarize([a,b],at('10:30'))?.check).toBe('双源一致')
  b.sh.set(date,series(2.2))
  b.sz.set(date,series(1.8))
  expect(summarize([a,b],at('10:30'))).toMatchObject({conflict:true,delta:null,estimate:null})
  b.sh.set(date,series(2))
  b.sz.set(date,series(2))
  b.sz.set(yesterday,series(2))
  expect(summarize([a,b],at('10:30'))?.referenceConflict).toBe(true)
})

it('优先同刻历史完整的源，异步到达不冒充双源一致，历史不足暂停预测',()=>{
  const a = pair(), b = pair('东财')
  a.sh.delete(yesterday)
  expect(summarize([a,b],at('10:30'))?.source).toBe('东财')
  b.sz.set(date,series(2).slice(0,50))
  expect(summarize([a,b],at('10:30'))).toMatchObject({check:'时间未齐',source:'腾讯',estimate:null})
})

it('腾讯双入口均失败时东财单独兜底，缺一个市场不跨源拼接',async()=>{
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date('2026-12-23T09:31:00+08:00'))
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(Error('离线')))
  vi.mocked(jsonpRequest).mockImplementation(async url=>{
    const [market,code] = new URL(url).searchParams.get('secid')!.split('.')
    return {data:{code,market:Number(market),trends:['2026-12-23 09:30,0,0,0,0,1,10,0','2026-12-23 09:31,0,0,0,0,1,30,0']}}
  })
  expect(await loadTurnover()).toMatchObject({check:'东财单源',current:80})
  vi.mocked(jsonpRequest).mockRejectedValueOnce(Error('缺失'))
  expect(await loadTurnover()).toBeNull()
})

it('快照仅接受同日同分钟两市，元与万元互相校验，不能生成预估',()=>{
  function quote(symbol:string,stamp:string,amount:number) {
    const fields = Array(38).fill('')
    fields[2] = symbol.slice(2)
    fields[30] = stamp
    fields[35] = '3900/12345/'+amount
    fields[37] = Math.round(amount/10000)
    return 'v_'+symbol+'="'+fields.join('~')+'";'
  }
  const sh = quote('sh000002','20261223103021',330000030)
  const sz = quote('sz399107','20261223103018',420000020)
  expect(quoteFallback(sh+sz,at('10:30'))).toMatchObject({current:750000050,snapshot:true,delta:null,estimate:null})
  expect(quoteFallback(sh,at('10:30'))).toBeNull()
  expect(quoteFallback(sh+sz.replace('103018','102918'),at('10:30'))).toBeNull()
  expect(quoteFallback(sh+sz.replace('420000020','430000020'),at('10:30'))).toBeNull()
  expect(quoteFallback(sh+sz,at('10:29'))).toBeNull()
})
