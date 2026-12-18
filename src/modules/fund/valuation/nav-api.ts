import { NAV_API } from '@/config/constants'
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
      if (item?.data?.code) rows.set(item.data.code, item)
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
    if (!/^\d{4}-\d\d-\d\d$/.test(navDate) || new Date(navDate).toISOString().slice(0,10) !== navDate
      || !(published <= Date.now()) || Date.parse(navDate) > published + 28800000
      || !/^\d{1,12}(\.\d{1,12})?$/.test(unitNav) || !(Number(unitNav) > 0)
      || !/^-?\d{1,10}(\.\d{1,10})?$/.test(dailyReturn) || Number(dailyReturn) < -100) return null
    const rateSource = typeof data.source === 'string' && data.source.trim() ? data.source.trim() : '独立 API'
    return { rateSource, dwjz: +unitNav, gz: +unitNav, gszzl: +dailyReturn, jzrq: navDate, recentNavs: [] }
  } catch {
    return null
  }
}

export async function confirmedNav(code: string, original: Promise<LsjzRealData | null>, cfg = NAV_API) {
  const legacy = original.catch(() => null)
  if (!cfg.url || !['compare','prefer'].includes(cfg.mode)) return legacy
  const candidate = apiNav(code, cfg.url)
  const current = await legacy
  const enabled = cfg.mode === 'prefer' && (cfg.codes.includes(code) || cfg.codes.includes('*'))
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
