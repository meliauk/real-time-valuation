import type { Config } from './config.js'

export interface Nav {
  code: string
  name: string
  navDate: string
  unitNav: string
  dailyReturn: string | null
  source: string
  publishedAt: string
}
export interface Provider {
  handlesConcurrency?: boolean
  name: string
  latest(code: string): Promise<Nav | null>
}

export function validNav(data: unknown, code: string, now: number): data is Nav {
  if (!data || typeof data !== 'object') return false
  const row = data as Nav
  const date = Date.parse(row.navDate)
  const published = Date.parse(row.publishedAt)
  return row.code === code && typeof row.name === 'string' && !!row.name.trim()
    && typeof row.source === 'string' && !!row.source.trim()
    && typeof row.unitNav === 'string' && /^\d{1,12}(\.\d{1,12})?$/.test(row.unitNav) && Number(row.unitNav) > 0
    && (row.dailyReturn === null || (typeof row.dailyReturn === 'string'
      && /^-?\d{1,10}(\.\d{1,10})?$/.test(row.dailyReturn) && Number(row.dailyReturn) >= -100))
    && /^\d{4}-\d\d-\d\d$/.test(row.navDate) && Number.isFinite(date)
    && new Date(date).toISOString().slice(0,10) === row.navDate
    && typeof row.publishedAt === 'string' && /(Z|[+-]\d\d:\d\d)$/.test(row.publishedAt)
    && published <= now && date <= published + 8 * 3600_000
}

export function createProvider(cfg: Config): Provider {
  if (cfg.mode === 'mock') return {
    name: 'mock',
    async latest(code) {
      if (!['000001','000002'].includes(code)) return null
      return { code, name: '模拟基金' + code, navDate: '2026-01-05', unitNav: '1.2345',
        dailyReturn: code === '000001' ? '0.00' : null, source: 'mock', publishedAt: '2026-01-05T20:30:00+08:00' }
    },
  }
  if (cfg.mode !== 'supabase') return { name: 'disabled', async latest() { return null } }
  return new SupabaseProvider(cfg)
}
export class InvalidData extends Error {}

// 同轮的多个缓存未命中合成一次 PostgREST 查询，最多同时发出两批。
class SupabaseProvider implements Provider {
  readonly name = 'supabase'
  readonly handlesConcurrency = true
  private active = 0
  private waiting: Array<{
    code: string
    resolve: (data: Nav | null) => void
    reject: (error: unknown) => void
  }> = []
  private timer?: NodeJS.Timeout
  constructor(private cfg: Config) {}

  latest(code: string): Promise<Nav | null> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ code, resolve, reject })
      this.schedule()
    })
  }

  private schedule() {
    if (this.timer || this.active >= 2 || !this.waiting.length) return
    this.timer = setTimeout(async () => {
      this.timer = undefined
      const batch = this.waiting.splice(0, 100)
      this.active++
      this.schedule()
      try {
        const rows = await this.fetchBatch(batch.map(item => item.code))
        for (const item of batch) item.resolve(rows.get(item.code) ?? null)
      } catch (error) {
        for (const item of batch) item.reject(error)
      } finally {
        this.active--
        this.schedule()
      }
    }, 5)
  }

  private async fetchBatch(codes: string[]) {
    const url = new URL('/rest/v1/fund_nav_latest', this.cfg.url)
    url.search = new URLSearchParams({
      select: 'code,name,navDate:nav_date,unitNav:unit_nav::text,dailyReturn:daily_return::text,source,publishedAt:published_at',
      code: 'in.(' + codes.join(',') + ')',
    }).toString()
    const res = await fetch(url, { headers: { apikey: this.cfg.key }, redirect: 'error', signal: AbortSignal.timeout(3000) })
    if (!res.ok) {
      if (res.status < 500 && res.status !== 429) throw new InvalidData()
      throw Error('Provider unavailable')
    }
    const rows = await res.json()
    if (!Array.isArray(rows)) throw new InvalidData()
    const result = new Map<string, Nav>()
    for (const row of rows) {
      if (!codes.includes(row?.code) || result.has(row.code)) throw new InvalidData()
      result.set(row.code, row)
    }
    return result
  }
}
