// 数据源未注明时区时，东财按北京时间，rss2json 按 UTC。
export function parseNewsTime(value: string, zone: '+08:00' | 'Z'): number | null {
  const raw = value.trim()
  let ms: number
  if (/^\d{10}(?:\d{3})?$/.test(raw)) {
    ms = Number(raw) * (raw.length === 10 ? 1000 : 1)
  } else {
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/)
    if (!match || !Number.isFinite(Date.parse(match[1])) || new Date(match[1]).toISOString().slice(0, 10) !== match[1]) return null
    ms = Date.parse(match[1] + 'T' + match[2] + ':' + match[3] + ':' + (match[4] ?? '00') + (match[5] ?? zone))
  }
  return Number.isFinite(ms) && ms <= Date.now() + 60000 ? Math.floor(ms / 1000) : null
}

export function parseEastmoneyTime(value: string) {
  return parseNewsTime(value, '+08:00')
}

function beijingStamp(ctime: number) {
  const date = new Date(ctime * 1000 + 28800000)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}

export function formatTimestamp(ctime: number) {
  return beijingStamp(ctime).slice(0, 10)
}

export function formatTime(ctime: number) {
  return beijingStamp(ctime).slice(11, 16)
}
