import { readRadar, saveRadar } from './radar-cache'
import { sampleStocks, type Board } from './radar-catalog'
import { StockSDK } from 'stock-sdk'
import { genCallbackName, jsonpRequest } from '@/shared/net/jsonp-main'
import { confirmed, displayBars, eligible, type Bar, type Stock } from './radar-rules'
import { beijingNow } from '@/shared/utils/date-format'
import { TENCENT_URLS } from '@/config/constants'
import { tencentKlineCode } from '@/shared/net/tencent-codec'

// 浏览器直连仅允许东财行情域名，避免跨域 fetch 丢失整页数据。
function client(page?: { total: number; flows: Map<string, number | null> }) {
  return new StockSDK({
  timeout: 5500, retry: { maxRetries: 0 },
  fetchImpl: async input => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.eastmoney.com')) throw Error('行情源不可用')
    const cb = genCallbackName('radar')
    url.searchParams.set('cb', cb)
    const payload = await jsonpRequest<{data:{total:number;diff:{f12:string;f62:unknown}[]}}>(url.href, cb, 5000)
    if (page) {
      const {total,diff} = payload.data
      if (!Number.isSafeInteger(total) || total <= 0 || total > 6000 || (page.total && page.total !== total)) throw Error('行情分页异常')
      page.total = total
      for (const row of diff) page.flows.set(row.f12, typeof row.f62 === 'number' && Number.isFinite(row.f62) ? row.f62 : null)
    }
    return Response.json(payload)
  },
})
}

const sdk = client()

let recent: { at: number; data: Awaited<ReturnType<typeof loadDirectory>> } | undefined
async function loadDirectory() {
  const page = { total: 0, flows: new Map<string, number | null>() }
  const list = await client(page).board.industry.list()
  if (!list.length || list.length !== page.total || page.flows.size !== page.total) throw Error('行情分页不完整')
  return { list, money: page.flows }
}

export async function directory() {
  if (recent && Date.now() - recent.at < 60000) return recent.data
  const data = await loadDirectory()
  recent = { at: Date.now(), data }
  return data
}

// 分页请求可能迟到。只允许按时完成且通过完整性校验的响应进入缓存。
export async function retryRadar<T>(load: () => Promise<T>, timeout = 8000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([load(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('行情超时')), timeout)
      })])
    } catch (error) {
      if (attempt) throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

type Members = { day: string; items: Stock[] }
const members = new Map<string, Members>()

export async function boardMembers(board: Board, day: string, force = false) {
  const key = 'industry:' + board.name
  const saved = members.get(key) ?? await readRadar<Members>(key)
  const valid = saved && saved.day <= day && Array.isArray(saved.items) && saved.items.length
  if (valid && saved.day === day && !force) return { ...saved, source: '当日缓存' }
  const remote = board.remote
  if (remote) {
    try {
      const list = await retryRadar(() => constituents(remote))
      const items = list.map(({code,name}) => ({code,name}))
      if (items.length) {
        const data = {day, items}
        members.set(key, data)
        const persisted = await saveRadar(key, data)
        return { ...data, source: '完整', persisted }
      }
    } catch {
      // 请求失败或分页不完整时，保留上次成功名单。
    }
  }
  if (valid) return { ...saved, source: saved.day === day ? '当日缓存' : '历史缓存' }
  const items = sampleStocks(board.name)
  return { items, day: '', source: items.length ? '代表股' : '不可用' }
}

export async function constituents(code: string) {
  const page = { total: 0, flows: new Map<string, number | null>() }
  const stocks = await client(page).board.industry.constituents(code)
  if (stocks.length !== page.total || page.flows.size !== page.total) throw Error('行情分页不完整')
  return stocks
}

async function eastHistory(code: string, start: string, end: string) {
  const rows = await sdk.kline.cn(code, {
    period: 'daily', adjust: 'qfq', startDate: start.replace(/-/g, ''), endDate: end.replace(/-/g, ''),
  }, { source: 'eastmoney' })
  if (!rows.length || rows.some(b => b.code !== code)) throw Error('行情缺失或代码不符')
  return rows as Bar[]
}

type Calendar = Parameters<typeof confirmed>[1]
type DailyData = { bars: Bar[]; adjusted: boolean; name?: string }
type Series = DailyData & { source:string; at:number; price:number; reason?:string; time?:string }

function symbolFor(code:string) {
  if (!eligible({code})) throw Error('行情代码不支持')
  return code.startsWith('92') ? 'bj'+code : tencentKlineCode(code,'A')
}

export async function tencentHistory(code: string, backup = false): Promise<DailyData> {
  const symbol = symbolFor(code)
  const url = backup ? 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get' : TENCENT_URLS.FQKLINE
  const response = await fetch(url+'?param='+symbol+',day,,,510,qfq', {signal:AbortSignal.timeout(3500)})
  if (!response.ok) throw Error('行情请求失败')
  const block = (await response.json())?.data?.[symbol]
  const adjusted = Array.isArray(block?.qfqday) && block.qfqday.length > 0
  const rows = adjusted ? block.qfqday : block?.day
  const quote = block?.qt?.[symbol]
  if (quote && quote[2] !== code) throw Error('行情代码不符')
  if (!Array.isArray(rows) || !rows.length) throw Error('行情缺少日线')
  const bars = rows.map(([date,open,close,high,low,volume]) => ({
    date, open:Number(open), close:Number(close), high:Number(high), low:Number(low), volume:Number(volume),
  }))
  return {bars,adjusted,name:typeof quote?.[1]==='string' ? quote[1] : undefined}
}

async function sinaHistory(code:string): Promise<DailyData> {
  const id = genCallbackName('radarSina')
  const url = 'https://money.finance.sina.com.cn/quotes_service/api/jsonp.php/'+id+'/CN_MarketData.getKLineData?symbol='+symbolFor(code)+'&scale=240&ma=no&datalen=510'
  const rows = await jsonpRequest<Array<Record<string,string>>>(url,id,4000)
  if (!Array.isArray(rows) || !rows.length) throw Error('行情缺少新浪日线')
  return {adjusted:false,bars:rows.map(r=>({
    date:r.day,open:Number(r.open),close:Number(r.close),high:Number(r.high),low:Number(r.low),volume:Number(r.volume),
  }))}
}

export function parseQuote(raw:string, code:string, end:string, now=beijingNow()): Series {
  const parts = raw.split('~')
  const stamp = parts[30] || ''
  const price = Number(parts[3])
  const date = stamp.slice(0,4)+'-'+stamp.slice(4,6)+'-'+stamp.slice(6,8)
  if (!raw.startsWith('v_'+symbolFor(code)+'="') || parts[2]!==code || !/^\d{14}$/.test(stamp)
      || !Number.isFinite(price) || price<=0 || date<end || stamp>now.format('YYYYMMDDHHmmss')) {
    throw Error('行情报价过期或代码不符')
  }
  return {source:'腾讯报价',name:parts[1],price,time:date+' '+stamp.slice(8,10)+':'+stamp.slice(10,12),
    adjusted:false,at:Date.now(),bars:[],reason:'仅取得报价，日线未通过校验，暂停评分与交叉提醒'}
}

async function latestQuote(code:string,end:string) {
  const response = await fetch(TENCENT_URLS.QUOTE+symbolFor(code),{signal:AbortSignal.timeout(3000)})
  if (!response.ok) throw Error('行情报价请求失败')
  return parseQuote(new TextDecoder('gbk').decode(await response.arrayBuffer()),code,end)
}

function validate(data:DailyData, source:string, cal:Calendar):Series {
  const bars = displayBars(data.bars,cal)
  const value = {...data,bars,source,at:Date.now(),price:bars[bars.length-1].close}
  try {
    confirmed(bars,cal)
    if (data.adjusted) return value
    return {...value,reason:'仅取得普通日线，不用于前复权评分或交叉提醒'}
  } catch (err) {
    const reason = err instanceof Error ? err.message : '日线不完整'
    return {...value,reason:reason+'，暂停评分与交叉提醒'}
  }
}

const histories = new Map<string, Series>()
export async function history(code:string,cal:Calendar,shared?:Bar[]):Promise<Series> {
  const end = cal.days[cal.days.length-1]
  const key = code+'@'+end
  const hit = histories.get(key)
  if (hit && Date.now()-hit.at < (hit.reason ? 30000 : 300000)) return hit
  const sources: [string,()=>Promise<DailyData>][] = [
    ['腾讯',()=>tencentHistory(code)],
    ['腾讯备用',()=>tencentHistory(code,true)],
    ['东财',async()=>({bars:await eastHistory(code,cal.days[0],end),adjusted:true})],
    ['新浪',()=>sinaHistory(code)],
  ]
  if (shared) sources.unshift(['公共池',async()=>({bars:shared,adjusted:true})])
  let best: Series | undefined
  for (const [source,load] of sources) {
    if (best && source==='新浪') break
    if (best && source==='腾讯备用') continue
    try {
      const value = validate(await load(),source,cal)
      if (!best || !value.reason || value.bars.length>best.bars.length) best=value
      if (!value.reason) break
    } catch {
      // 一个来源失败不能清掉其他来源已验证的价格。
    }
  }
  if (!best) {
    try { return await latestQuote(code,end) }
    catch { throw Error('行情获取失败，腾讯、东财、新浪均无可验证的当期数据') }
  }
  if (histories.size>=150) histories.delete(histories.keys().next().value!)
  histories.set(key,best)
  return best
}

export async function benchmark(days: string[]) {
  const cb = genCallbackName('hs300')
  const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000300&klt=101&fqt=0&lmt=12&end=20500101&fields1=f1,f2&fields2=f51,f52,f53&cb=' + cb
  const { data } = await jsonpRequest<{data: { klines: string[] }}>(url, cb)
  const prices = new Map(data.klines.map(row => {
    const [date,,close] = row.split(',')
    return [date, Number(close)]
  }))
  const [a,,,,,b] = days.slice(-6).map(d => prices.get(d))
  return a && b && a > 0 && b > 0 ? b/a : undefined
}

export const api = String(import.meta.env.VITE_STOCK_RADAR_URL || '').replace(/\/$/, '')
export type Snapshot = Record<string, { bars: Bar[]; fetched: number; move?: { at: number; pct: number } }>
export async function snapshot(): Promise<Snapshot> {
  if (!api) return {}
  const res = await fetch(api + '/api/v1/stock-radar', { signal: AbortSignal.timeout(6000) })
  if (!res.ok) throw Error()
  return res.json()
}

export async function minute(code: string) {
  const rows = await sdk.kline.cnMinute(code, { period: '1' }, { source: 'eastmoney' })
  const a = rows[rows.length - 6], b = rows[rows.length - 1]
  if (a?.timestamp && b?.timestamp && b.timestamp - a.timestamp === 300000 && a.close && b.close) {
    return { at: b.timestamp, pct: (b.close/a.close - 1)*100 }
  }
}

export async function pool<T>(items: T[], active: () => boolean, run: (item: T) => Promise<void>) {
  let index = 0
  async function worker() {
    while (active() && index < items.length) await run(items[index++])
  }
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker))
}
