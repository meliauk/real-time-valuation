import { loadScriptVar } from '@/shared/net/jsonp-main'
import { getTodayStr } from '../valuation/cn-trading-day'
import type { RankPage } from './etf-rank'

export interface TencentNav {
  code: string
  navDate: string
  nav: number
}

const numeric = (v: unknown) => typeof v === 'number' ? Number.isFinite(v)
  : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && Number.isFinite(Number(v))

// SDK 对缺失金额会补零，行业接口还可能只返回部分分页。
async function createClient(snapshot?: { total: number }) {
  const { StockSDK } = await import('stock-sdk')
  const checkedFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, init)
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (!response.ok) throw Error('行情请求失败')
    if (url.pathname === '/api/qt/stock/get') {
      const { data } = await response.clone().json()
      if (!numeric(data?.f137) || !numeric(data?.f86)) throw Error('资金流字段缺失')
    }
    if (snapshot && url.pathname === '/api/qt/clist/get') {
      const { data } = await response.clone().json()
      if (!Number.isSafeInteger(data?.total) || data.total <= 0 || data.total > 2000
          || !Array.isArray(data.diff) || !data.diff.every((row: { f3?: unknown }) => numeric(row?.f3))) {
        throw Error('行业行情异常')
      }
      if (snapshot.total && snapshot.total !== data.total) throw Error('行业数量变化')
      snapshot.total = data.total
    }
    return response
  }
  return new StockSDK({ fetchImpl: checkedFetch, timeout: 4000, retry: { maxRetries: 0 } })
}

let client: ReturnType<typeof createClient> | undefined
function sdk() {
  return client ??= createClient().catch(error => {
    client = undefined
    throw error
  })
}

function cached<T>(ttl: number, load: (key: string) => Promise<T>) {
  const values = new Map<string, { until: number; value: T }>()
  const pending = new Map<string, Promise<T>>()
  return (key: string, force = false) => {
    const running = pending.get(key)
    if (running) return running
    const hit = values.get(key)
    if (!force && hit && Date.now() < hit.until) return Promise.resolve(hit.value)
    values.delete(key)
    const task = load(key).then(value => {
      if (values.size >= 100) values.delete(values.keys().next().value!)
      values.set(key, { until: Date.now() + ttl, value })
      return value
    }).finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }
}

const waiting = new Map<string, (quote?: TencentNav) => void>()
async function flushNav() {
  const batch = new Map(waiting)
  waiting.clear()
  try {
    const quotes = await (await sdk()).quotes.fund([...batch.keys()])
    for (const [code, finish] of batch) {
      const matched = quotes.filter(q => q.code === code && q.source === 'tencent')
      const q = matched[0]
      if (matched.length !== 1 || !q || !Number.isFinite(q.nav) || q.nav <= 0
          || !/^\d{4}-\d\d-\d\d$/.test(q.navDate) || q.navDate > getTodayStr()
          || !Number.isFinite(Date.parse(q.navDate)) || new Date(q.navDate).toISOString().slice(0, 10) !== q.navDate) continue
      finish({ code, navDate: q.navDate, nav: q.nav })
      batch.delete(code)
    }
  } catch {
    // 仅影响辅助核对。
  } finally {
    batch.forEach(finish => finish())
  }
}

export const getTencentNav = cached<TencentNav>(60000, code => new Promise((resolve, reject) => {
  if (!/^\d{6}$/.test(code)) return reject(Error('基金代码异常'))
  if (!waiting.size) queueMicrotask(flushNav)
  waiting.set(code, quote => quote ? resolve(quote) : reject(Error('腾讯净值不可用')))
}))

export function compareNav(q: TencentNav, history: { date: string; value: number }[]) {
  const matches = history.filter(h => h.date === q.navDate)
  const value = matches[0]?.value
  if (matches.length !== 1 || !Number.isFinite(value) || value <= 0) return matches.length > 1 ? '同日记录重复' : '暂无同日记录'
  return value === q.nav ? '同日一致' : '同日有差异 · 历史净值 ' + value
}

let inFlight = 0
export const getEtfFlow = cached(15000, async code => {
  if (!/^[15]\d{5}$/.test(code) || inFlight >= 3) throw Error('暂无法查询')
  inFlight++
  try {
    const symbol = (code.startsWith('5') ? 'sh' : 'sz') + code
    const [item] = await (await sdk()).quotes.fundFlow([symbol])
    const time = item?.timestamp
    if (!time || time < Date.UTC(1990, 0) || time > Date.now() + 60000
        || item.code !== code || !Number.isFinite(item.mainNet)) throw Error('资金流行情异常')
    const stamp = new Date(time + 8 * 3600000).toISOString()
    if (stamp.slice(0, 10).replace(/-/g, '') !== item.date) throw Error('资金流日期异常')
    return { yuan: item.mainNet * 10000, time: stamp.slice(0, 19).replace('T', ' ') }
  } finally {
    inFlight--
  }
})

async function eastIndustry(): Promise<RankPage> {
  const snapshot = { total: 0 }
  const list = await (await createClient(snapshot)).board.industry.list()
  const seen = new Set<string>()
  const rows = list.map(({ code, name, changePercent: rate }) => {
    if (!/^BK\d+$/.test(code) || seen.has(code) || !name?.trim() || !Number.isFinite(rate)) throw Error('行业数据异常')
    seen.add(code)
    return { code, name, rate, inflow: null }
  })
  if (!rows.length || rows.length !== snapshot.total) throw Error('行业分页不完整')
  return { rows, source: '东方财富', fetchedAt: Date.now(), more: false }
}

async function sinaIndustry(): Promise<RankPage> {
  const raw = await loadScriptVar<Record<string, string>>(
    'https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php',
    'S_Finance_bankuai_sinaindustry', 4000, 'gbk')
  const rows = Object.entries(raw ?? {}).map(([key, line]) => {
    const [code, name, , , , rate] = line.split(',')
    if (code !== key || !/^new_\w+$/.test(code) || !name?.trim() || !numeric(rate)) throw Error('新浪行业数据异常')
    return { code, name, rate: Number(rate), inflow: null }
  })
  if (!rows.length) throw Error('暂无行业数据')
  return { rows, source: '新浪财经', fetchedAt: Date.now(), more: false }
}

const industry = cached(15000, () => eastIndustry().catch(sinaIndustry))
export async function getIndustryRank(ascending: boolean, force = false): Promise<RankPage> {
  const page = await industry('industry', force)
  const rows = [...page.rows].sort((a, b) => (ascending ? 1 : -1) * (a.rate! - b.rate!))
  return { ...page, rows }
}
