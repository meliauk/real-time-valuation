import { setTimeout as wait } from 'node:timers/promises'
import { dateOK, reconcile } from './reconcile.js'

export async function retry<T>(run: () => Promise<T>, delay = 500) {
  for (let n = 0; ; n++) {
    try { return await run() }
    catch (err) {
      if (n >= 2 || err instanceof PermanentError) throw err
      await wait(delay * 2 ** n)
    }
  }
}

class PermanentError extends Error {}

export async function request(url: URL, init: RequestInit) {
  return retry(async () => {
    const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (res.status === 429 || res.status >= 500) throw Error('Temporary upstream failure')
    if (!res.ok) throw new PermanentError('HTTP ' + res.status)
    return res.status===204 ? null : res.json()
  })
}

export function* windows(from: string, to: string) {
  if (!dateOK(from) || !dateOK(to) || from > to) throw Error('Invalid date range')
  for (let t = Date.parse(from); t <= Date.parse(to); t += 31 * 86400000) {
    yield [new Date(t).toISOString().slice(0,10), new Date(Math.min(t + 30 * 86400000, Date.parse(to))).toISOString().slice(0,10)] as const
  }
}

export async function collect(source: string, token: string, db: string, key: string, code: string, from: string, to: string) {
  const url = new URL(source)
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Expected HTTPS')
  for (const [k,v] of Object.entries({ code, from, to })) url.searchParams.set(k, v)
  const data = await request(url, { headers: token ? { authorization: 'Bearer ' + token } : {} })
  const { rows, issues } = reconcile(data, code, from, to)
  const results = rows.length ? await request(new URL('/rest/v1/rpc/import_nav', db), {
    method: 'POST', headers: { apikey: key, 'content-type': 'application/json' },
    body: JSON.stringify({ items: rows }),
  }) : []
  return { code, from, to, issues, results }
}
