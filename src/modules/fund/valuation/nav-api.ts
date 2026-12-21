import { getTodayStr } from './cn-trading-day'
import { NAV_API, NAV_CHECK_CODES } from '@/config/constants'
import type { LsjzRealData } from './lsjz-fetch'

type Item = { status: string; data?: Record<string, string> }
type Resolve = (value: LsjzRealData | null) => void
const waiting = new Map<string, Map<string, Resolve>>()
const pending = new Map<string, Promise<LsjzRealData | null>>()

function apiNav(code: string, url: string) {
  const key = url + '/' + code
  const active = pending.get(key)
  if (active) return active
  const task = new Promise<LsjzRealData | null>(resolve => {
    let batch = waiting.get(url)
    if (!batch) {
      batch = new Map()
      waiting.set(url, batch)
      setTimeout(() => {
        waiting.delete(url)
        const entries = [...batch!]
        while (entries.length) void requestBatch(url, entries.splice(0, 100))
      }, 8)
    }
    batch.set(code, resolve)
  }).finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}

async function requestBatch(url: string, entries: [string, Resolve][]) {
  const codes = entries.map(([code]) => code)
  const single = codes.length === 1
  const rows = new Map<string, Item>()
  try {
    const response = await fetch(url + '/api/v1/funds/' + (single ? codes[0] : 'batch'), {
      signal: AbortSignal.timeout(2500),
      ...(!single && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codes }) }),
    })
    if (!response.ok) return
    const body = await response.json()
    if (body.mode !== 'supabase') return
    for (const item of single ? [body] : body.items) {
      const id = item?.data?.code
      if (id && codes.includes(id)) rows.set(id, rows.has(id) ? { status:'duplicate' } : item)
    }
  } catch {
    rows.clear()
  } finally {
    for (const [code, resolve] of entries) resolve(parseNav(code, rows.get(code)))
  }
}

function parseNav(code: string, item?: Item): LsjzRealData | null {
  try {
    if (!item) return null
    const { status, data } = item
    if (status !== 'ok' || data?.code !== code) return null
    const { navDate, unitNav, dailyReturn, publishedAt } = data
    const published = Date.parse(publishedAt)
    if (typeof publishedAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(publishedAt)
      || typeof dailyReturn !== 'string' || typeof unitNav !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(navDate) || new Date(navDate).toISOString().slice(0,10) !== navDate
      || !(published <= Date.now()) || Date.parse(navDate) > published + 28800000
      || !/^\d{1,12}(\.\d{1,12})?$/.test(unitNav) || !(Number(unitNav) > 0)
      || !/^-?\d{1,10}(\.\d{1,10})?$/.test(dailyReturn) || Number(dailyReturn) < -100) return null
    const rateSource = typeof data.source === 'string' && data.source.trim() ? data.source.trim() : '独立 API'
    return { rateSource, dwjz: +unitNav, gz: +unitNav, gszzl: +dailyReturn, jzrq: navDate, recentNavs: [] }
  } catch {
    return null
  }
}

// 以每轮刷新为边界，复用按 100 只分组的 API 结果，避免受逐只取数并发限制。
export function navWindow(codes: string[], cfg = NAV_API) {
  const prefetched = new Map<string, Promise<LsjzRealData | null>>()
  let cursor = 0
  return (code: string) => {
    if (!cfg.url || !['compare','prefer'].includes(cfg.mode)) return
    if (!prefetched.has(code)) {
      const chunk = codes.slice(cursor, cursor + 100)
      cursor += chunk.length
      for (const id of chunk) {
        if (/^\d{6}$/.test(id) && !requiresCheck(id)) prefetched.set(id, apiNav(id,cfg.url))
      }
    }
    return prefetched.get(code)
  }
}

export async function confirmedNav(code: string, original: Promise<LsjzRealData | null>, cfg = NAV_API,
  prefetched?: Promise<LsjzRealData | null>) {
  const legacy = original.catch(() => null)
  if (requiresCheck(code)) return (await verifiedWindow(code)).latest
  if (!cfg.url || !['compare','prefer'].includes(cfg.mode)) return legacy
  const candidate = prefetched ?? apiNav(code, cfg.url)
  const enabled = cfg.mode === 'prefer' && (cfg.codes.includes(code) || cfg.codes.includes('*'))
  if (enabled) {
    // 只有已到北京时间今日的合法记录才不可能被另一来源按日期超越。
    const first = await Promise.race([candidate.then(next => ({ next })), legacy.then(() => null)])
    if (first?.next?.jzrq === getTodayStr()) {
      const next = first.next
      const prior = await Promise.race([legacy, new Promise<null>(resolve => setTimeout(() => resolve(null), 150))])
      if (!prior) return { ...next, recentNavs: [{ date: next.jzrq, nav: next.dwjz, growth: next.gszzl }] }
    }
  }
  const current = await legacy
  if (!enabled) {
    void candidate.then(next => {
      const match = next && current && next.jzrq === current.jzrq && next.dwjz === current.dwjz && next.gszzl === current.gszzl
      if (!match) console.warn('净值比对差异', code, current && [current.jzrq,current.dwjz,current.gszzl],
        next && [next.jzrq,next.dwjz,next.gszzl])
    })
    return current
  }
  const next = await candidate
  if (!next || (current && next.jzrq < current.jzrq)) return current
  const recentNavs = (current?.recentNavs ?? []).filter(row => row.date < next.jzrq)
  recentNavs.push({ date: next.jzrq, nav: next.dwjz, growth: next.gszzl })
  return { ...next, recentNavs }
}

export const requiresCheck = (code:string) => NAV_CHECK_CODES?.includes(code) ?? false
const versions = new Map<string,number>()
export function decodeWindow(code:string, payload:any) {
  const {version,rows} = payload
  if (!Number.isSafeInteger(version) || version<=0 || !Array.isArray(rows)) throw Error('未取得核验版本')
  const recentNavs: LsjzRealData['recentNavs'] = []
  let latest: LsjzRealData | null = null
  let prior=''
  let reason=''
  const corrections:string[]=[]
  for (const row of rows) {
    if (typeof row.day!=='string' || row.day<=prior || !/^\d{4}-\d\d-\d\d$/.test(row.day)
      || new Date(row.day).toISOString().slice(0,10)!==row.day) throw Error('核验日期无效')
    prior=row.day
    if (row.state==='waiting') continue
    if (row.state!=='verified') {
      reason = row.day + (row.state==='conflict' ? ' 来源冲突' : ' 待核验')
      continue
    }
    const nav=parseNav(code,{status:'ok',data:row.nav})
    if (!nav || nav.jzrq!==row.day) throw Error('核验净值无效')
    if (row.corrected) corrections.push(row.day)
    recentNavs.push({date:row.day,nav:nav.dwjz,growth:nav.gszzl})
    latest={...nav,recentNavs}
  }
  if (reason) latest=null
  return {version,latest,rows:reason ? [] : recentNavs,reason:reason || (latest?'':'等待披露'),corrections}
}
export async function verifiedWindow(code:string,from?:string,to?:string) {
  try {
    if (!NAV_API.url) throw Error()
    let version:number|undefined
    const rows:unknown[]=[]
    let cursor=from
    do {
      const end=cursor && to ? new Date(Math.min(Date.parse(to),Date.parse(cursor)+365*86400000)).toISOString().slice(0,10) : undefined
      const range=cursor && end ? '?' + new URLSearchParams({from:cursor,to:end}) : ''
      const res=await fetch(NAV_API.url+'/api/v1/verified/'+code+range,{cache:'no-store',signal:AbortSignal.timeout(5000)})
      if (!res.ok) throw Error()
      const page=await res.json()
      if (version!==undefined && version!==page.version) throw Error()
      version=page.version
      rows.push(...page.rows)
      cursor=end && end!==to ? new Date(Date.parse(end)+86400000).toISOString().slice(0,10) : undefined
    } while (cursor)
    const result=decodeWindow(code,{version,rows})
    if (result.version<(versions.get(code) ?? 0)) throw Error()
    versions.set(code,result.version)
    return result
  } catch {
    return {version:0,latest:null,rows:[],reason:'核验暂不可用',corrections:[]}
  }
}
