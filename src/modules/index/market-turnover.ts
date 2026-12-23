import dayjs from 'dayjs'
import { TENCENT_URLS } from '@/config/constants'
import { beijingNow } from '@/shared/utils/date-format'
import { getPreviousTradingDay, getPreviousNTradingDay, isCnTradingDay } from '@/modules/fund/valuation/cn-trading-day'
import { genCallbackName, jsonpRequest } from '@/shared/net/jsonp-main'

type Feed = Map<string, number[]>
type Vendor = '腾讯' | '东财'
export type Pair = { source: Vendor; sh: Feed; sz: Feed }
const symbols = ['sh000002', 'sz399107'] as const
type SymbolCode = typeof symbols[number]

// 09:30 集合竞价累计额占第 0 格。下午从 13:01 开始，午休不占交易分钟。
export const minutes = Array.from({length:241}, (_, i) => {
  const n = i + (i <= 120 ? 570 : 660)
  return String(Math.floor(n/60)).padStart(2,'0') + ':' + String(n%60).padStart(2,'0')
})

export function tradingWindow(now = beijingNow()) {
  const time = now.format('HH:mm')
  const today = isCnTradingDay(now) && time >= '09:30'
  const date = today ? now.format('YYYY-MM-DD') : getPreviousTradingDay(now)
  const cutoff = !today || time >= '15:00' ? 240 : time >= '11:30' && time <= '13:00' ? 120 : minutes.indexOf(time)
  const live = today && (time < '11:30' || time >= '13:00' && time < '15:00')
  return {date, cutoff, live}
}

function addPoint(day: number[], time: string, field: string, incremental: boolean) {
  if (time === '13:00' && day.length===121) {
    if (incremental && Number(field)!==0) throw Error('午休数据异常')
    return
  }
  const value = Number(field)
  if (minutes[day.length] !== time || !/^\d+(?:\.\d+)?$/.test(field) || !Number.isFinite(value)) throw Error('分时缺失')
  const last = day[day.length-1] ?? 0
  const amount = incremental ? last + value : value
  if (amount < last || amount <= 0 || amount > Number.MAX_SAFE_INTEGER) throw Error('成交额异常')
  day.push(amount)
}

type TencentPayload = {code:number; data:Record<string,{data:{date:string; data:string[]}[]}>}
export function parseTencent(payload:TencentPayload, symbol:SymbolCode):Feed {
  const feed:Feed = new Map()
  if (payload.code !== 0) return feed
  for (const row of payload.data[symbol]?.data ?? []) {
    if (!/^\d{8}$/.test(row.date)) continue
    const date = row.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
    const day:number[] = []
    try {
      for (const line of row.data) {
        const [clock,,,amount] = line.split(/\s+/)
        addPoint(day, clock.slice(0,2)+':'+clock.slice(2), amount, false)
      }
      if (day.length) feed.set(date,day)
    } catch {
      // 一个坏交易日不能污染其他日期。
    }
  }
  return feed
}

type EastPayload = {data:{code:string; market:number; trends:string[]}}
export function parseEast(payload:EastPayload, symbol:SymbolCode):Feed {
  const feed:Feed = new Map()
  const data = payload.data
  if (data?.code !== symbol.slice(2) || data.market !== (symbol==='sh000002'?1:0)) return feed
  const invalid = new Set<string>()
  for (const line of data.trends) {
    const [stamp,,,,,,amount] = line.split(',')
    const [date,time] = stamp.split(' ')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    if (invalid.has(date)) continue
    const day = feed.get(date) ?? []
    try {
      addPoint(day,time,amount,true)
      if (day.length) feed.set(date,day)
    } catch {
      invalid.add(date)
      feed.delete(date)
    }
  }
  return feed
}

async function tencent(symbol:SymbolCode, date:string) {
  for (const host of ['web.ifzq.gtimg.cn','ifzq.gtimg.cn']) {
    try {
      const res = await fetch('https://'+host+'/appstock/app/day/query?code='+symbol, {
        signal:AbortSignal.timeout(3500), cache:'no-store',
      })
      if (!res.ok) continue
      const feed = parseTencent(await res.json(),symbol)
      if (feed.has(date)) return feed
    } catch {
      // 两个入口属于同一提供方，只算一路。
    }
  }
  throw Error('腾讯分时不可用')
}

async function east(symbol:SymbolCode) {
  const cb = genCallbackName('turnover')
  const params = new URLSearchParams({
    secid:(symbol==='sh000002'?'1.':'0.')+symbol.slice(2), ndays:'5', iscr:'0', iscca:'0', cb,
    fields1:'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13',
    fields2:'f51,f52,f53,f54,f55,f56,f57,f58',
  })
  const data = await jsonpRequest<EastPayload>('https://push2his.eastmoney.com/api/qt/stock/trends2/get?'+params,cb,4000)
  return parseEast(data,symbol)
}

function sum(pair:Pair,date:string,limit=240) {
  const sh = pair.sh.get(date) ?? []
  const sz = pair.sz.get(date) ?? []
  return sh.slice(0,Math.min(sz.length,limit+1)).map((x,i)=>x+sz[i])
}

function median(values:number[]) {
  const a = [...values].sort((a,b)=>a-b)
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)])/2
}

function differs(a:number,b:number) {
  return Math.abs(a-b) / Math.max(a,b) > 0.005
}

export function summarize(pairs:Pair[],now=beijingNow()) {
  const {date,cutoff} = tradingWindow(now)
  const days = [1,2,3,4].map(n=>getPreviousNTradingDay(n,dayjs(date)))
  const previousDate = days[0]
  const candidates = pairs.map(pair=>({
    pair,values:sum(pair,date,cutoff),previous:sum(pair,previousDate),
    history:days.map(d=>sum(pair,d)).filter(day=>day.length===241),
  }))
    .filter(s=>s.values.length)
    .sort((a,b)=>b.values.length-a.values.length
      || Number(b.previous.length>=b.values.length)-Number(a.previous.length>=a.values.length)
      || b.history.length-a.history.length)
  if (!candidates.length) return null
  const [{pair,values,previous,history}, other] = candidates
  const index = values.length-1
  const current = values[index]
  const peer = other?.pair
  const aligned = peer && other.values.length === values.length
  function mismatch(day:string,minute:number) {
    return (['sh','sz'] as const).some(market=>{
      const a = pair[market].get(day)?.[minute]
      const b = peer?.[market].get(day)?.[minute]
      return a != null && b != null && differs(a,b)
    })
  }
  const currentConflict = !!aligned && mismatch(date,index)
  const referenceConflict = !!peer && mismatch(previousDate,index)
  const conflict = currentConflict || referenceConflict
  const check = conflict ? '来源冲突' : aligned ? '双源一致' : peer ? '时间未齐' : pair.source+'单源'
  const delayed = cutoff-index > 2 || (cutoff===240 && index!==240)
  const closed = index===240
  const baseline = previous.length>index ? previous[index] : undefined
  const delta = baseline && !conflict ? current-baseline : null
  const estimate = !closed && !conflict && !delayed && index>=5 && history.length>=2
    ? current/median(history.map(day=>day[index]/day[240])) : null
  const projection = estimate == null ? [] : minutes.map((_,i)=>{
    if (i<index) return null
    if (i===index) return current
    const fraction = median(history.map(day=>day[i]/day[240]))
    return Math.max(current,estimate*fraction)
  })
  return {snapshot:false,date,previousDate,index,values,previous,current,delta,baseline,estimate,projection,
    closed,delayed,check,conflict,source:pair.source,other:aligned ? other.values[index] : null,
    referenceConflict,samples:history.length}
}

// 只有两路分时均不可用时才查快照。快照没有逐分钟历史，不能推算同期或全天。
export function quoteFallback(text:string,now=beijingNow()):ReturnType<typeof summarize> {
  const {date,cutoff} = tradingWindow(now)
  const quotes = new Map<string,{time:string;amount:number}>()
  for (const match of text.matchAll(/v_(sh000002|sz399107)="([^"]*)"/g)) {
    const fields = match[2].split('~')
    const stamp = fields[30]
    if (fields[2]!==match[1].slice(2) || !/^\d{14}$/.test(stamp) || stamp.slice(0,8)!==date.replace(/-/g,'')) continue
    const amount = Number(fields[35]?.split('/')[2])
    const rounded = Number(fields[37])*10000
    if (!Number.isFinite(amount) || amount<=0 || !Number.isFinite(rounded) || Math.abs(amount-rounded)>10000) continue
    quotes.set(match[1], {time:stamp.slice(8,10)+':'+stamp.slice(10,12),amount})
  }
  const sh=quotes.get(symbols[0]), sz=quotes.get(symbols[1])
  if (!sh || !sz || sh.time!==sz.time) return null
  const index=minutes.indexOf(sh.time)
  if (index<0 || index>cutoff) return null
  return {
    snapshot:true,date,previousDate:getPreviousTradingDay(dayjs(date)),index,values:[],previous:[],
    current:sh.amount+sz.amount,delta:null,baseline:undefined,estimate:null,projection:[],
    closed:index===240,delayed:cutoff-index>2 || (cutoff===240 && index!==240),
    check:'腾讯快照',conflict:false,source:'腾讯',other:null,referenceConflict:false,samples:0,
  }
}

export async function loadTurnover() {
  const {date} = tradingWindow()
  async function pair(source:Vendor,load:(s:SymbolCode)=>Promise<Feed>):Promise<Pair> {
    const [sh,sz] = await Promise.all(symbols.map(load))
    return {source,sh,sz}
  }
  const feeds = await Promise.allSettled([pair('腾讯',s=>tencent(s,date)),pair('东财',east)])
  const result = summarize(feeds.flatMap(r=>r.status==='fulfilled'?[r.value]:[]))
  if (result) return result
  try {
    const res = await fetch(TENCENT_URLS.QUOTE+symbols.join(','), {signal:AbortSignal.timeout(3500),cache:'no-store'})
    return res.ok ? quoteFallback(await res.text()) : null
  } catch {
    return null
  }
}
