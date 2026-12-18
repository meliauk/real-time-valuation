type Daily = {
  rc: 0
  data: { market: number; code: string; klines: string[] }
}

async function readDaily(code: string): Promise<Daily> {
  const market = code.startsWith('5') ? 1 : 0
  const url = 'https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?secid=' + market + '.' + code
    + '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&lmt=2&klt=101'
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) })
  if (!res.ok) throw Error('Flow unavailable')
  const raw = await res.json() as Daily
  const data = raw?.data
  if (raw?.rc !== 0 || data?.code !== code || data.market !== market || !Array.isArray(data.klines)) {
    throw Error('Invalid flow response')
  }
  const line = data.klines.at(-1)
  if (typeof line !== 'string' || line.length > 200 || !/^\d{4}-\d\d-\d\d(,-?\d+(?:\.\d+)?){5}$/.test(line)) {
    throw Error('Missing flow')
  }
  const [day, net, , , large, extra] = line.split(',')
  const today = new Date(Date.now() + 28800000).toISOString().slice(0, 10)
  if (!day || day > today || new Date(day).toISOString().slice(0, 10) !== day
      || Math.abs(Number(net) - Number(large) - Number(extra)) >
        Math.max(1, (Math.abs(Number(large)) + Math.abs(Number(extra))) * 1e-6)) {
    throw Error('Invalid flow')
  }
  return { rc: 0, data: { code, market, klines: [line] } }
}

export function createEtfFlow() {
  const pending = new Map<string, Promise<Daily>>()
  const cache = new Map<string, { until: number; value: Daily }>()
  return async (code: string) => {
    if (!/^[15]\d{5}$/.test(code)) throw Error('Invalid ETF code')
    const hit = cache.get(code)
    if (hit && hit.until > Date.now()) return hit.value
    const active = pending.get(code)
    if (active) return active
    if (pending.size >= 8) throw Error('Busy')
    const task = readDaily(code).then(value => {
      cache.delete(code)
      if (cache.size >= 500) cache.delete(cache.keys().next().value!)
      cache.set(code, { until: Date.now() + 30000, value })
      return value
    }).finally(() => pending.delete(code))
    pending.set(code, task)
    return task
  }
}
