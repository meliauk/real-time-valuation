import { etfMarket } from './etf-flow'
import { API_URLS } from '@/config/constants'
import { genCallbackName, jsonpRequest } from '@/shared/net/jsonp-main'
import { beijingNow } from '@/shared/utils/date-format'
import { isCnTradingDay } from '../valuation/cn-trading-day'

export type MetricKey = 'gainers' | 'losers' | 'inflow' | 'outflow'
export type RankSource = '新浪财经' | '东方财富'
export interface EtfRow {
  code: string
  name: string
  rate: number | null
  inflow: number | null
  quoteTime?: string
}
export interface RankPage {
  rows: EtfRow[]
  source: RankSource
  fetchedAt: number
  more: boolean
}
export const PAGE_SIZE = 20
export const MAX_ROWS = 500

const cash = (metric: MetricKey) => metric === 'inflow' || metric === 'outflow'
const ascending = (metric: MetricKey) => metric === 'losers' || metric === 'outflow'
function number(value: unknown): number | null {
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) value = Number(value)
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function parseRank(raw: unknown, source: RankSource, metric: MetricKey, page: number): RankPage {
  if (!Array.isArray(raw) || raw.length > PAGE_SIZE || (!raw.length && page === 1)) throw Error('无有效榜单')
  const sina = source === '新浪财经'
  const rows: EtfRow[] = []
  const seen = new Set<string>()
  let previous: number | undefined
  for (const d of raw) {
    const code = sina ? d?.code : d?.f12
    const name = sina ? d?.name : d?.f14
    if (typeof code !== 'string' || !/^\d{6}$/.test(code) || typeof name !== 'string' || !name.trim()
        || seen.has(code) || (sina && d.symbol !== (etfMarket(code) ? 'sh' : 'sz') + code)
        || (!sina && d.f13 != null && d.f13 !== etfMarket(code))) throw Error('代码或名称异常')
    seen.add(code)
    const rate = number(sina ? d.changepercent : d.f3)
    const inflow = sina ? null : number(d.f62)
    const value = cash(metric) ? inflow : rate
    if (value == null || (rate != null && rate < -100)) throw Error('缺少排行指标')
    if (previous != null && (ascending(metric) ? value < previous : value > previous)) throw Error('排序异常')
    previous = value
    let quoteTime: string | undefined
    if (sina) {
      const price = number(d.trade)
      const close = number(d.settlement)
      if (!price || price < 0 || !close || close < 0 || rate == null
        || Math.abs((price / close - 1) * 100 - rate) > 0.01) throw Error('价格与涨跌不符')
      if (/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(d.ticktime)) quoteTime = d.ticktime
    }
    if (!sina && d.f13 === etfMarket(code)) {
      const seconds = number(d.f124)
      if (seconds && Number.isSafeInteger(seconds) && seconds >= 946684800 && seconds * 1000 <= Date.now() + 60000) {
        quoteTime = new Date(seconds * 1000 + 28800000).toISOString().slice(0, 19).replace('T', ' ')
      }
    }
    rows.push({ code, name: name.trim(), rate, inflow, quoteTime })
  }
  return { rows, source, fetchedAt: Date.now(), more: rows.length === PAGE_SIZE && page * PAGE_SIZE < MAX_ROWS }
}

async function fetchPage(source: RankSource, metric: MetricKey, page: number) {
  const asc = ascending(metric)
  if (source === '新浪财经') {
    const params = new URLSearchParams({ node: 'etf_hq_fund', page: String(page), num: String(PAGE_SIZE),
      sort: 'changepercent', asc: asc ? '1' : '0' })
    const response = await fetch(API_URLS.SINA_ETF_RANK + '?' + params, {
      signal: AbortSignal.timeout(3500), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw Error('行情服务异常')
    return parseRank(await response.json(), source, metric, page)
  }
  const cb = genCallbackName('sector')
  const params = new URLSearchParams({
    pn: String(page), pz: String(PAGE_SIZE), po: asc ? '0' : '1', np: '1', fltt: '2', invt: '2',
    fs: 'b:MK0021,b:MK0022,b:MK0023,b:MK0024,b:MK0827', fields: 'f3,f12,f13,f14,f62,f124',
    fid: cash(metric) ? 'f62' : 'f3', cb, ut: 'bd1d9ddb04089700cf9c27f6f7426281',
  })
  const result = await jsonpRequest<{ data?: { diff?: unknown } }>(API_URLS.SECTOR_RANK + '?' + params, cb, 3500)
  return parseRank(result?.data?.diff, source, metric, page)
}

export function rankInterval(seconds: number) {
  const now = beijingNow()
  const minutes = now.hour() * 60 + now.minute()
  const slow = Math.max(300, seconds)
  if (!isCnTradingDay(now)) return slow
  // 开盘前和午休末尾在下一个活跃窗口立即恢复，避免再等五分钟。
  for (const [start, end] of [[9 * 60 + 15, 11 * 60 + 35], [12 * 60 + 55, 15 * 60 + 15]]) {
    if (minutes < start) return Math.min(slow, (start - minutes) * 60 - now.second())
    if (minutes < end) return Math.max(5, seconds)
  }
  return slow
}

export function canKeepRank(fetchedAt: number, now = Date.now()) {
  const day = (t: number) => Math.floor((t + 28800000) / 86400000)
  return fetchedAt <= now && now - fetchedAt < 30 * 60000 && day(fetchedAt) === day(now)
}

// 两个视图共享同一行情请求。首屏才允许切源，后续页必须沿用同一口径。
export function createRankClient(load = fetchPage) {
  const pending = new Map<string, Promise<RankPage>>()
  const cache = new Map<string, RankPage>()
  const cooldown = new Map<RankSource, number>()
  async function query(metric: MetricKey, page = 1, pinned?: RankSource, force = false) {
    if (!Number.isInteger(page) || page < 1 || page > MAX_ROWS / PAGE_SIZE || (page > 1 && !pinned)) throw Error('无效页码')
    const sources: RankSource[] = cash(metric) ? ['东方财富'] : ['新浪财经', '东方财富']
    for (const source of sources) {
      if (pinned && pinned !== source) continue
      const key = [source, metric, page].join(':')
      const cached = cache.get(key)
      if (!force && cached && canKeepRank(cached.fetchedAt) && Date.now() - cached.fetchedAt < 5000) return cached
      if (!force && (cooldown.get(source) ?? 0) > Date.now()) continue
      let request = pending.get(key)
      if (!request) {
        request = load(source, metric, page).then(result => {
          cache.set(key, result)
          cooldown.delete(source)
          return result
        }).catch(error => {
          cooldown.set(source, Date.now() + 15000)
          throw error
        }).finally(() => pending.delete(key))
        pending.set(key, request)
      }
      try { return await request } catch { continue }
    }
    throw Error('当前指标暂无可用来源')
  }
  return query
}

export const getRank = createRankClient()
