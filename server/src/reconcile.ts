import { validNav, type Nav } from './provider.js'

export function dateOK(s: string) {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
    && new Date(s).toISOString().slice(0, 10) === s
}

export function reconcile(input: unknown, code: string, from: string, to: string, now = Date.now()) {
  const feed = input as { expected: string[]; rows: Nav[] }
  if (!Array.isArray(feed?.expected) || !Array.isArray(feed.rows)
    || feed.expected.some(d => !dateOK(d) || d < from || d > to)) throw Error('Invalid calendar')
  const expected = new Set(feed.expected)
  const rows = new Map<string, Nav>()
  const issues: string[] = []
  const blocked = new Set<string>()
  for (const row of feed.rows) {
    if (!validNav(row, code, now) || !expected.has(row.navDate)
      || !dateOK(row.publishedAt.slice(0, 10)) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(row.publishedAt) || Math.abs(Number(row.dailyReturn)) > 50) {
      issues.push('invalid:' + (dateOK(row?.navDate) ? row.navDate : '?'))
      continue
    }
    const d = row.navDate
    const prev = rows.get(d)
    if (prev) {
      issues.push('duplicate:' + d)
      const diff = Date.parse(row.publishedAt) - Date.parse(prev.publishedAt)
      if (diff === 0 && (row.unitNav !== prev.unitNav || row.dailyReturn !== prev.dailyReturn || row.source !== prev.source || row.name !== prev.name)) {
        blocked.add(d)
        issues.push('conflict:' + d)
      }
      if (diff <= 0) continue
      blocked.delete(d)
    }
    rows.set(d, row)
  }
  for (const d of blocked) rows.delete(d)
  for (const d of expected) if (!rows.has(d)) issues.push('missing:' + d)
  return { rows: [...rows.values()], issues }
}
