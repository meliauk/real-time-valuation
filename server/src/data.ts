import { Redis } from 'ioredis'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Config } from './config.js'
import { validNav, InvalidData, type Nav, type Provider } from './provider.js'

const FRESH = 60_000
const KEEP = 24 * 3600_000
type Entry = { data: Nav; at: number }
type Result = { status: 'ok' | 'stale'; data: Nav; fetchedAt: string }
  | { status: 'missing' | 'unavailable'; code: string }

export function connectRedis(cfg: Config) {
  if (!cfg.redis) return
  const client = new Redis({
    host: cfg.redisHost, port: cfg.redisPort, password: cfg.password || undefined,
    enableAutoPipelining: true, enableOfflineQueue: false, maxRetriesPerRequest: 0, connectTimeout: 1000, commandTimeout: 400,
    retryStrategy: n => Math.min(1000 * n, 30000),
  })
  client.on('error', () => { /* health reports connection state */ })
  return client
}

export class FundData {
  private memory = new Map<string, Entry>()
  private pending = new Map<string, Promise<Result>>()
  private queue: Array<() => void> = []
  private active = 0
  private warming = false
  readonly stats = { hits: 0, shared: 0, errors: 0, invalid: 0, stale: 0, redisErrors: 0, lastSuccess: 0 }

  constructor(private provider: Provider, private prefix: string,
    private redis?: Redis, private clock = Date.now) {}

  query(code: string, force = false): Promise<Result> {
    const existing = this.pending.get(code)
    if (existing) {
      this.stats.shared++
      return existing
    }
    if (this.pending.size >= 200) return Promise.resolve({ status: 'unavailable', code })
    const job = this.read(code, force).finally(() => this.pending.delete(code))
    this.pending.set(code, job)
    return job
  }

  async warm(codes: string[]) {
    if (this.warming) return
    this.warming = true
    try {
      await Promise.all(codes.map(code => this.query(code, true)))
    } finally { this.warming = false }
  }

  private remember(code: string, entry: Entry) {
    this.memory.delete(code)
    if (this.memory.size >= 1000) this.memory.delete(this.memory.keys().next().value!)
    this.memory.set(code, entry)
  }

  private async read(code: string, force: boolean): Promise<Result> {
    const key = this.prefix + ':' + code
    let entry = this.memory.get(code)
    const fresh = () => entry && this.clock() - entry.at < FRESH && this.clock() >= entry.at
    if (!fresh() && this.redis?.status === 'ready') {
      try {
        const raw = await this.redis.get(key)
        if (raw) {
          const hit: Entry = JSON.parse(raw)
          if (Number.isSafeInteger(hit.at) && hit.at <= this.clock() && hit.at > (entry?.at ?? 0)
              && validNav(hit.data, code, hit.at) && (!entry || hit.data.navDate > entry.data.navDate ||
                (hit.data.navDate === entry.data.navDate && Date.parse(hit.data.publishedAt) >= Date.parse(entry.data.publishedAt)))) {
            entry = hit
            this.remember(code, hit)
          }
        }
      } catch { this.stats.redisErrors++ }
    }
    if (!force && entry && fresh()) {
      this.stats.hits++
      return { status: 'ok', data: entry.data, fetchedAt: new Date(entry.at).toISOString() }
    }

    // Limit total upstream concurrency across all users, including scheduler jobs.
    if (this.active >= (this.provider.handlesConcurrency ? 200 : 3)) await new Promise<void>(resolve => this.queue.push(resolve))
    else this.active++
    try {
      let data: Nav | null
      try { data = await this.provider.latest(code) }
      catch (e) {
        if (e instanceof InvalidData) throw e
        await sleep(150 + Math.random() * 150)
        data = await this.provider.latest(code)
      }
      if (!data) {
        this.memory.delete(code)
        if (this.redis?.status === 'ready' && entry) {
          try { await this.redis.del(key) } catch { this.stats.redisErrors++ }
        }
        return { status: 'missing', code }
      }
      const at = this.clock()
      if (!validNav(data, code, at) || (entry && (data.navDate < entry.data.navDate ||
          (data.navDate === entry.data.navDate && Date.parse(data.publishedAt) < Date.parse(entry.data.publishedAt))))) {
        throw new InvalidData()
      }
      this.remember(code, { data, at })
      this.stats.lastSuccess = at
      if (this.redis?.status === 'ready') {
        try { await this.redis.set(key, JSON.stringify({ data, at }), 'PX', KEEP) }
        catch { this.stats.redisErrors++ }
      }
      return { status: 'ok', data, fetchedAt: new Date(at).toISOString() }
    } catch (e) {
      this.stats.errors++
      if (e instanceof InvalidData) this.stats.invalid++
      if (entry && this.clock() >= entry.at && this.clock() - entry.at < KEEP) {
        this.stats.stale++
        return { status: 'stale', data: entry.data, fetchedAt: new Date(entry.at).toISOString() }
      }
      return { status: 'unavailable', code }
    } finally {
      const next = this.queue.shift()
      if (next) next()
      else this.active--
    }
  }
}
