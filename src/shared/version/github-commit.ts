import { STORAGE_KEYS } from '@/config/constants'
import { loadJSON, saveJSON } from '@/shared/cache/local-storage-io'

const repo = 'meliauk/real-time-valuation'
const ttl = 15 * 60_000
export interface CommitNotice {
  sha: string
  date: string
  title: string
  points: string[]
  url: string
}

export function parseCommit(value: unknown): CommitNotice | null {
  const row = value as { sha?: string, commit?: { message?: string, committer?: { date?: string } } }
  const sha = row?.sha
  const message = row?.commit?.message
  const time = row?.commit?.committer?.date
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/i.test(sha) || typeof message !== 'string' ||
      !message.trim() || !time || !Number.isFinite(Date.parse(time))) return null
  const [title, ...body] = message.trim().split(/\r?\n/)
  const points = body.map(line => line.trim().replace(/^(?:[-*•]|\d+[.)、])\s*/, ''))
    .filter(line => line && !/^(co-authored-by|signed-off-by):/i.test(line))
    .slice(0, 6).map(line => line.slice(0, 180))
  return { sha, date: new Date(time).toLocaleDateString('zh-CN'), title: title.slice(0, 160),
    points, url: 'https://github.com/' + repo + '/commit/' + sha }
}

export async function latestCommit(): Promise<CommitNotice | null> {
  const key = STORAGE_KEYS.LATEST_COMMIT
  const cached = loadJSON<{ at: number, row: unknown } | null>(key, null)
  if (cached && Date.now() >= cached.at && Date.now() - cached.at < ttl) return parseCommit(cached.row)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4500)
  try {
    const response = await fetch('https://api.github.com/repos/' + repo + '/commits?sha=master&per_page=1',
      { signal: controller.signal, credentials: 'omit' })
    if (!response.ok) return null
    const [row] = await response.json()
    const notice = parseCommit(row)
    if (notice) {
      const commit = { message: row.commit.message, committer: { date: row.commit.committer.date } }
      saveJSON(key, { at: Date.now(), row: { sha: notice.sha, commit } })
    }
    return notice
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
