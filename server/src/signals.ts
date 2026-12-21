import type { Config } from './config.js'
import { setTimeout as sleep } from 'node:timers/promises'

export interface Signal {
  code: string
  model: string
  rate: number
  asOf: string
  source: string
}

const models = new Set(['index','etf','bond','gold','overseas','equity','external'])

// 上游用百分数表达收益，汇率为一单位外币对应人民币的变动。
export function parseSignals(input: unknown, codes: string[], now: number): Signal[] {
  if (!Array.isArray(input) || input.length > codes.length * 7) throw Error('Invalid feed')
  const byKey = new Map<string, Signal | null>()
  for (const row of input) {
    if (!row || !codes.includes(row.code) || !models.has(row.model)
      || typeof row.source !== 'string' || !row.source.trim() || row.source.length > 48
      || typeof row.asOf !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(row.asOf)
      || !Number.isFinite(row.rate) || row.rate < -100 || row.rate > 100) continue
    const age = now - Date.parse(row.asOf)
    if (!(age >= 0 && age <= 300000)) continue
    const fx = row.fxRate ?? 0
    const exposure = row.exposure ?? 100
    if (!Number.isFinite(fx) || Math.abs(fx) > 30 || !Number.isFinite(exposure) || exposure <= 0 || exposure > 100) continue
    if (row.model === 'overseas' && row.fxRate == null) continue
    if (!['gold','overseas'].includes(row.model) && fx !== 0) continue
    const rate = ((1 + row.rate / 100) * (1 + fx / 100) - 1) * exposure
    const key = row.code + ':' + row.model
    byKey.set(key, byKey.has(key) ? null : {
      code: row.code, model: row.model, rate: Number(rate.toFixed(6)), asOf: row.asOf, source: row.source.trim(),
    })
  }
  return [...byKey.values()].filter((item): item is Signal => !!item)
}

export function signalFeed(cfg: Config) {
  let latest: Signal[] = []
  let next = 0
  let failures = 0
  let inflight: Promise<void> | undefined
  async function load() {
    const url = new URL(cfg.signalUrl)
    url.searchParams.set('codes', cfg.hot.join(','))
    const res = await fetch(url, {
      headers: cfg.signalToken ? { authorization: 'Bearer ' + cfg.signalToken } : {},
      redirect: 'error', signal: AbortSignal.timeout(2500),
    })
    if (!res.ok) throw Error('Estimate source unavailable')
    const rows = parseSignals((await res.json()).items, cfg.hot, Date.now())
    if (!rows.length) throw Error('No current estimates')
    latest = rows.map(row => {
      const previous = latest.find(old => old.code === row.code && old.model === row.model)
      return previous && Date.parse(previous.asOf) > Date.parse(row.asOf) ? previous : row
    })
    failures = 0
  }
  async function read() {
    if (!inflight && Date.now() >= next) {
      inflight = load().catch(() => { failures++ }).finally(() => {
        next = Date.now() + Math.min(300000, cfg.signalMs * 2 ** Math.min(5, failures))
        inflight = undefined
      })
    }
    await inflight
    return latest.filter(row => Date.now() - Date.parse(row.asOf) <= 300000)
  }
  async function* stream(closed: () => boolean) {
    let prior = new Map<string, string>()
    yield 'retry: 5000\n\n'
    while (!closed()) {
      const items = await read()
      const current = new Map(items.map(row => [row.code + ':' + row.model, JSON.stringify(row)]))
      const delta = items.filter(row => {
        const key = row.code + ':' + row.model
        return current.get(key) !== prior.get(key)
      })
      const removed = [...prior.keys()].filter(key => !current.has(key))
      yield delta.length || removed.length || !prior.size
        ? 'data: ' + JSON.stringify({ items: delta, removed }) + '\n\n'
        : ': keepalive\n\n'
      prior = current
      if (!closed()) await sleep(Math.min(10000, cfg.signalMs))
    }
  }
  return { read, stream }
}
