import { NAV_API } from '@/config/constants'
import type { LsjzRealData } from './lsjz-fetch'

async function apiNav(code: string, url: string): Promise<LsjzRealData | null> {
  try {
    const response = await fetch(url + '/api/v1/funds/' + code, { signal: AbortSignal.timeout(2500) })
    if (!response.ok) return null
    const { mode, status, data } = await response.json()
    if (mode !== 'supabase' || status !== 'ok' || data?.code !== code) return null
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
  next.recentNavs = (current?.recentNavs ?? []).filter(row => row.date < next.jzrq)
  next.recentNavs.push({ date: next.jzrq, nav: next.dwjz, growth: next.gszzl })
  return next
}
