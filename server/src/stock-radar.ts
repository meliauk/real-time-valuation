import type { FastifyInstance } from 'fastify'
import { StockSDK } from 'stock-sdk'
import type { Config } from './config.js'

type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number }
type Minute = { time: string; timestamp: number | null; close: number | null }
type Entry = { bars: Bar[]; fetched: number; move?: ReturnType<typeof movement> }
const local = (ms: number) => new Date(ms + 8 * 3600000).toISOString()
const compact = (date: string) => date.slice(0,10).replaceAll('-', '')

export function movement(rows: Minute[], now: number) {
  const last = rows.at(-1)
  const previous = rows.at(-6)
  if (!last?.timestamp || !previous?.timestamp || !last.close || !previous.close || last.close <= 0 || previous.close <= 0
    || last.timestamp - previous.timestamp !== 300000 || last.timestamp > now
    || now - last.timestamp > 180000 || !Number.isFinite(last.close / previous.close)) return
  return { at: last.timestamp, pct: (last.close / previous.close - 1) * 100 }
}

export function scanner(codes: string[], kline = new StockSDK({ timeout: 4500, retry: { maxRetries: 0 } }).kline) {
  let running = false
  let stopped = false
  const cache = new Map<string, Entry>()
  const route = { source: 'eastmoney' } as const
  async function update(code: string, now: number, live: boolean) {
    const old = cache.get(code)
    const today = local(now)
    const session = (ms: number) => local(ms - 15 * 3600000).slice(0,10)
    let bars = old?.bars ?? []
    let fetched = old?.fetched ?? 0
    if (!old || session(fetched) !== session(now) || (today.slice(11,16) >= '15:00'
      && bars.at(-1)?.date !== today.slice(0,10) && now - fetched >= 1800000)) {
      const load = async (start: string) => {
        const result = await kline.cn(code, { adjust: 'qfq', startDate: compact(start), endDate: compact(today) }, route)
        if (!result.length || result.some((r,i) => r.code !== code || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)
          || (i > 0 && r.date <= result[i-1]!.date)
          || ![r.open,r.close,r.high,r.low,r.volume].every(n => n !== null && Number.isFinite(n) && n > 0))) {
          throw Error('Incomplete daily data')
        }
        return result.map(({date,open,close,high,low,volume}) => ({date,open,close,high,low,volume})) as Bar[]
      }
      const start = local(now - 800 * 86400000)
      const anchor = bars.at(-6)
      let next = await load(anchor?.date ?? start)
      if (anchor) {
        // 复权基准或历史数据改变时，整段重取。
        if (JSON.stringify(next[0]) !== JSON.stringify(anchor)) next = await load(start)
        else next = [...bars.slice(0,-6), ...next]
      }
      bars = next.slice(-510)
      fetched = now
      cache.set(code, { bars, fetched })
    }
    if (live && !stopped) {
      const minutes = await kline.cnMinute(code, { period: '1' }, route)
      cache.set(code, { bars, fetched, move: movement(minutes, now) })
    }
  }
  async function tick(now = Date.now()) {
    if (running || stopped) return
    running = true
    const time = local(now).slice(11,16)
    const day = new Date(local(now)).getUTCDay()
    const live = day > 0 && day < 6 && ((time >= '09:30' && time <= '11:30') || (time >= '13:00' && time <= '15:00'))
    let i = 0
    async function worker() {
      while (!stopped && i < codes.length) {
        const code = codes[i++]!
        try { await update(code, now, live) }
        catch {
          const old = cache.get(code)
          if (old) delete old.move
        }
      }
    }
    try { await Promise.all([worker(), worker()]) }
    finally { running = false }
  }
  return { tick, stop: () => { stopped = true }, snapshot: () => Object.fromEntries(cache) }
}

export function registerRadar(app: FastifyInstance, cfg: Config) {
  const task = scanner(cfg.radarCodes)
  let timer: NodeJS.Timeout
  app.addHook('onListen', async () => {
    void task.tick()
    timer = setInterval(() => void task.tick(), cfg.radarMs)
    timer.unref()
  })
  app.addHook('onClose', async () => {
    clearInterval(timer)
    task.stop()
  })
  app.get('/api/v1/stock-radar', { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    return task.snapshot()
  })
}
