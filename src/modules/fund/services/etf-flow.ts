import { NAV_API } from '@/config/constants'
import { genCallbackName, jsonpRequest, loadScriptVar } from '@/shared/net/jsonp-main'
import { getBeijingTodayStr } from '@/shared/utils/date-format'

export interface EtfFlow {
  yuan: number
  time: string
  kind: 'snapshot' | 'daily'
  stale?: boolean
}

interface DailyResponse {
  rc?: number
  data?: { code?: string; market?: number; klines?: unknown }
}

export function etfMarket(code: string) {
  if (!/^[15]\d{5}$/.test(code)) throw Error('无法识别 ETF 交易所')
  return code.startsWith('5') ? 1 : 0
}

function amount(raw: string) {
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) throw Error('资金流金额缺失')
  const value = Number(raw)
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) throw Error('资金流金额异常')
  return value
}

export function parseDailyFlow(raw: DailyResponse, code: string): EtfFlow {
  const data = raw?.data
  if (raw?.rc !== 0 || !data) throw Error('东方财富未返回资金流')
  if (data.code !== code || data.market !== etfMarket(code)) throw Error('资金流代码或市场不匹配')
  if (!Array.isArray(data.klines) || !data.klines.length) throw Error('该 ETF 暂无日线资金流')
  const today = getBeijingTodayStr()
  let latest = ''
  let yuan = 0
  for (const line of data.klines) {
    if (typeof line !== 'string') throw Error('资金流格式异常')
    const fields = line.split(',')
    const day = fields[0]
    if (fields.length !== 6 || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today || day <= latest
        || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
      throw Error('资金流交易日异常')
    }
    latest = day
    if (line !== data.klines[data.klines.length - 1]) continue
    // f52 是主力净额，按元返回。f55 与 f56 分别是大单和超大单净额。
    yuan = amount(fields[1])
    const large = amount(fields[4])
    const extra = amount(fields[5])
    const tolerance = Math.max(1, (Math.abs(large) + Math.abs(extra)) * 1e-6)
    if (Math.abs(yuan - large - extra) > tolerance) throw Error('资金流分项与主力净额不符')
  }
  return { yuan, time: latest, kind: 'daily' }
}

export async function dailyFlow(code: string) {
  const secid = etfMarket(code) + '.' + code
  const path = '/api/qt/stock/fflow/daykline/get?secid=' + secid
    + '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&lmt=2&klt=101'
  const request = async (host: string) => {
    const cb = genCallbackName('etfFlow')
    return jsonpRequest<DailyResponse>('https://' + host + path + '&cb=' + cb, cb, 3000)
      .catch(() => null)
  }
  const direct = await request('push2his.eastmoney.com')
  let failure = Error('资金流接口连接失败或超时')
  function validate(raw: DailyResponse | null) {
    if (!raw) return null
    try {
      return parseDailyFlow(raw, code)
    } catch (error) {
      if (error instanceof Error) failure = error
      return null
    }
  }
  const first = validate(direct)
  if (first) return first
  // API 只接受基金代码，不转发用户凭据或任意 URL。
  const fallback = NAV_API.url
    ? fetch(NAV_API.url + '/api/v1/etf-flow/' + code, {
        credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3800),
      }).then(async res => res.ok ? await res.json() as DailyResponse : null).catch(() => null)
    : Promise.resolve(null)
  const [other, server] = await Promise.all([request('33.push2his.eastmoney.com'), fallback])
  const candidates = [validate(other), validate(server)].filter((v): v is EtfFlow => v !== null)
  if (!candidates.length) throw failure
  return candidates.sort((a, b) => b.time.localeCompare(a.time))[0]
}

interface TradeWindow {
  date: string
  start: string
  end: string
  buy: number
  sell: number
}

type Page = [number, string]

function seconds(time: string) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) throw Error('成交时间无效')
  const [h, m, s] = time.split(':').map(Number)
  return h * 3600 + m * 60 + s
}

function clock(value: number) {
  return new Date(value * 1000).toISOString().slice(11, 19)
}

// 腾讯按股票代码写入固定变量，同一代码逐页读取，防止并发串页。
async function trades(code: string): Promise<TradeWindow> {
  const symbol = (etfMarket(code) ? 'sh' : 'sz') + code
  const base = 'https://stock.gtimg.cn/data/index.php?appn=detail&action='
  const index = await loadScriptVar<Page>(base + 'latest&c=' + symbol, 'v_detail_time_' + symbol, 2500)
  if (!Array.isArray(index) || !/^\d{8}$/.test(String(index[0])) || !index[1]) throw Error('缺少交易日期')
  const date = String(index[0]).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
  const today = getBeijingTodayStr()
  if (date > today || new Date(date).toISOString().slice(0, 10) !== date) throw Error('交易日期无效')
  const ranges = index[1].split('|').map(range => {
    const [a, b] = range.split('~')
    return { from: seconds(a), to: seconds(b) }
  })
  if (ranges.some((r, i) => r.from > r.to || (i > 0 && r.from < ranges[i - 1].to))) throw Error('成交索引乱序')
  // 截至行情时间的最近五分钟，避开午休和收盘集合竞价。
  const latest = ranges[ranges.length - 1].to
  if (date === today && latest > (Date.now() / 1000 + 28800) % 86400 + 60) throw Error('成交时间超前')
  const afternoon = latest >= seconds('13:00:00')
  const end = Math.min(latest, seconds(afternoon ? '14:57:00' : '11:30:00'))
  const start = Math.max(end - 300, seconds(afternoon ? '13:00:00' : '09:30:00'))
  const pages = ranges.map((r, i) => ({ ...r, i })).filter(r => r.to >= start && r.from < end)
  if (end <= start || !pages.length || pages.length > 4) throw Error('暂无连续竞价明细')
  let buy = 0
  let sell = 0
  let count = 0
  let previous = -1
  let lastTime = -1
  for (const page of pages) {
    const url = base + 'data&c=' + symbol + '&p=' + page.i
    const data = await loadScriptVar<Page>(url, 'v_detail_data_' + symbol, 2500)
    if (!Array.isArray(data) || data[0] !== page.i || !data[1]) throw Error('成交明细缺页')
    const rows = data[1].split('|')
    for (const [i, row] of rows.entries()) {
      const [id, time, , , , raw, side] = row.split('/')
      const t = seconds(time)
      if (!/^\d+$/.test(id) || (previous >= 0 && Number(id) !== previous + 1)
          || (!i && t !== page.from) || t < lastTime) throw Error('成交记录不连续')
      previous = Number(id)
      lastTime = t
      if (t < start || t >= end) continue
      if (!['B', 'S', 'M'].includes(side) || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw Error('成交金额异常')
      if (side === 'M') continue
      count++
      if (side === 'B') buy += Number(raw)
      else sell += Number(raw)
    }
    // 末页索引可能包含盘后记录，只要求覆盖所选区间，跨页仍须精确衔接。
    if (lastTime < Math.min(end, page.to) || (page.i < ranges.length - 1 && lastTime !== page.to)) {
      throw Error('成交时间不符')
    }
  }
  if (!count || !Number.isSafeInteger(buy + sell)) throw Error('缺少买卖方向')
  return { date, start: clock(start), end: clock(end), buy, sell }
}

const tradeQueries = new Map<string, Promise<TradeWindow>>()
export function getTradeWindow(code: string) {
  const pending = tradeQueries.get(code)
  if (pending) return pending
  const query = trades(code).finally(() => tradeQueries.delete(code))
  tradeQueries.set(code, query)
  return query
}
