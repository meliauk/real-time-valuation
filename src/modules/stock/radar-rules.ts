import { calcMACD } from 'stock-sdk/indicators'
import { isCnTradingDay } from '@/modules/fund/valuation/cn-trading-day'
import { beijingNow } from '@/shared/utils/date-format'

export type Bar = { date: string; open: number; close: number; high: number; low: number; volume: number }
export type Stock = { code: string; name: string; emMarketCode?: string }
export function eligible(s: Pick<Stock, 'code' | 'emMarketCode'>) {
  return /^(60[0135]|68[89]|00[0123]|30[01]|92\d|[48]\d\d)\d{3}$/.test(s.code)
    && (!s.emMarketCode || s.emMarketCode === (s.code.startsWith('6') ? '1' : '0'))
}

export function calendar(now = beijingNow()) {
  if (now.year() < 2024 || now.year() > 2026) throw Error('交易日历待更新，暂停确认信号')
  let day = now.hour() >= 15 ? now : now.subtract(1, 'day')
  const days: string[] = []
  const weeks = new Set<string>()
  let nextWeek = ''
  while (days.length < 500 && day.year() >= 2024) {
    if (isCnTradingDay(day)) {
      const date = day.format('YYYY-MM-DD')
      const week = day.startOf('week').format('YYYY-MM-DD')
      if (!days.length) {
        let next = day.add(1, 'day')
        while (!isCnTradingDay(next)) next = next.add(1, 'day')
        nextWeek = next.startOf('week').format('YYYY-MM-DD')
      }
      if (nextWeek !== week) weeks.add(date)
      nextWeek = week
      days.push(date)
    }
    day = day.subtract(1, 'day')
  }
  return { days: days.reverse(), weeks }
}

export function crossings(values: { dif: number | null; dea: number | null }[]) {
  const gap = values.map(v => v.dif == null || v.dea == null ? NaN : v.dif - v.dea)
  return gap.map((x, i) => ({
    up: gap[i - 1] <= 0 && x > 0,
    down: gap[i - 1] >= 0 && x < 0,
    bull: x > 0,
    near: x < 0 && x > gap[i - 1] && gap[i - 1] > gap[i - 2] && gap[i - 2] > gap[i - 3],
  }))
}

export function displayBars(rows: Bar[], cal: ReturnType<typeof calendar>) {
  const end = cal.days[cal.days.length - 1]
  const data = new Map<string, Bar>()
  for (const bar of rows) {
    if (bar.date > end) continue
    if (data.has(bar.date)) throw Error('行情日期重复')
    data.set(bar.date, bar)
  }
  const bars: Bar[] = []
  for (const date of cal.days) {
    const b = data.get(date)
    if (!b) continue
    if (![b.open,b.close,b.low,b.high,b.volume].every(x => Number.isFinite(x) && x > 0)
        || b.high < Math.max(b.open,b.close) || b.low > Math.min(b.open,b.close)) throw Error('行情无效 ' + date)
    bars.push(b)
  }
  if (bars[bars.length-1]?.date !== end) throw Error('停牌或缺少 ' + end + ' 行情')
  return bars
}

// 以交易日历的周末收盘日为边界，节假日短周也只生成一根 K 线。
export function weeklyBars(bars: Bar[], cal: ReturnType<typeof calendar>) {
  const data = new Map(bars.map(b => [b.date,b]))
  const result: Bar[] = []
  let candle: Bar | undefined
  let gap = false
  for (const date of cal.days) {
    const b = data.get(date)
    if (b) {
      if (!candle) candle = {...b}
      else {
        candle.high = Math.max(candle.high,b.high)
        candle.low = Math.min(candle.low,b.low)
        candle.close = b.close
        candle.date = b.date
        candle.volume += b.volume
      }
    } else if (bars.length && date >= bars[0].date) gap = true
    if (cal.weeks.has(date)) {
      if (candle && !gap) result.push(candle)
      candle = undefined
      gap = false
    }
  }
  return result
}

export function averageAt(bars: Bar[], n: number, end = bars.length) {
  if (end < n) return null
  return bars.slice(end-n,end).reduce((sum,b)=>sum+b.close,0)/n
}

export function confirmed(rows: Bar[], cal: ReturnType<typeof calendar>) {
  const bars = displayBars(rows,cal)
  const offset = cal.days.indexOf(bars[0].date)
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].date !== cal.days[offset+i]) throw Error('停牌或缺少 ' + cal.days[offset+i] + ' 行情')
  }
  const weekly = weeklyBars(bars,cal)
  if (weekly.length < 40) throw Error('完整周线不足 40 周')
  return { bars, weekly }
}

export function previewOnly(bars: Bar[], price: number, reason: string, cal?: ReturnType<typeof calendar>) {
  return {
    group:'', alerts:[] as string[], reasons:[] as string[], score:null, detail:reason,
    bars, weekly:cal ? weeklyBars(bars,cal) : [], week:'', last:{ close:price },
    daily:[] as ReturnType<typeof crossings>, weeks:[] as ReturnType<typeof crossings>,
    dayMacd:[] as ReturnType<typeof calcMACD>, weekMacd:[] as ReturnType<typeof calcMACD>,
  }
}

export function analyze(rows: Bar[], cal: ReturnType<typeof calendar>, held: boolean,
  context: {
    sector?: { name:string; rank:number; count:number; change:number; time:string }
    missingSector?:string
    benchmark?: number
    move?: { at: number; pct: number }
  } = {}) {
  const { bars, weekly } = confirmed(rows, cal)
  const dayMacd = calcMACD(bars.map(b=>b.close))
  const weekMacd = calcMACD(weekly.map(b=>b.close))
  const daily = crossings(dayMacd)
  const weeks = crossings(weekMacd)
  const d = daily[daily.length - 1]
  const w = weeks[weeks.length - 1]
  const last = bars[bars.length - 1]
  const week = weekly[weekly.length - 1].date
  const recent = d.bull && daily.slice(-3).some(x => x.up)
  const pair = w.bull && weeks.slice(-2).some(x => x.up)
  const peak = Math.max(...bars.slice(-21,-1).map(b => b.high))
  const breakout = last.close > peak
  const avgVolume = bars.slice(-6,-1).reduce((n,b) => n+b.volume,0) / 5
  const volume = last.volume / avgVolume
  const alerts: string[] = []
  if (held && d.down) alerts.push('日线死叉 ' + last.date)
  if (held && w.down) alerts.push('周线死叉 ' + week)
  const focus = recent && w.bull
  const move = context.move
  const rapid = move && Math.abs(move.pct) >= 3
  const surge = (breakout && volume >= 1.5) || rapid
  const reasons = [...alerts]
  if (recent) reasons.push('近三日金叉', w.bull ? '周线多头' : '周线未转强')
  if (focus && pair) reasons.push('双周期共振')
  if (d.near) reasons.push('日线差距连续三日收窄')
  if (breakout && volume >= 1.5) reasons.push('突破前20日高点 · 放量 ' + volume.toFixed(2) + ' 倍')
  if (rapid) reasons.push(new Date(move.at + 28800000).toISOString().slice(11,16) + ' 五分钟 ' + move.pct.toFixed(2) + '%')
const [ma5,ma10,ma20] = [5,10,20].map(n=>averageAt(bars,n)!)
  const previous = averageAt(bars,20,bars.length-1)!
  const start = bars[bars.length-6]
  const relative = last.close / start.close
  const { sector, benchmark } = context
  const cutoff = sector ? Math.ceil(sector.count*.2) : 0
  const pct = (ratio:number) => ((ratio-1)*100).toFixed(2)+'%'
  const macdText = (values:ReturnType<typeof calcMACD>, i:number) =>
    'DIF '+values[i].dif?.toFixed(3)+' / DEA '+values[i].dea?.toFixed(3)
  function crossText(list:Bar[], signals:typeof daily, values:typeof dayMacd, n:number) {
    const i = signals.map(x=>x.up).lastIndexOf(true)
    const event = i >= list.length-n ? list[i].date+' 金叉' : '窗口内无金叉'
    return event+' · '+list[list.length-1].date+' '+macdText(values,list.length-1)
  }
  const checks: [string,number,boolean|undefined,string,string][] = [
    ['日线金叉',15,recent,'近 3 个交易日上穿且当前 DIF > DEA',crossText(bars,daily,dayMacd,3)],
    ['周线多头',15,w.bull,'最近已收盘周 DIF > DEA',week+' '+macdText(weekMacd,weeks.length-1)],
    ['周线金叉',10,pair,'近 2 个已收盘周上穿且仍多头',crossText(weekly,weeks,weekMacd,2)],
    ['日均线多头',10,ma5>ma10 && ma10>ma20,'日线 MA5 > MA10 > MA20',
      'MA5 '+ma5.toFixed(4)+' · MA10 '+ma10.toFixed(4)+' · MA20 '+ma20.toFixed(4)],
    ['20 日线上行',10,last.close>bars[bars.length-21].close,'今日 MA20 > 前一交易日 MA20',
      bars[bars.length-2].date+' '+previous.toFixed(4)+' → '+last.date+' '+ma20.toFixed(4)],
    ['放量',10,volume>=1.5,'当日成交量 ≥ 前 5 日均量的 1.5 倍',
      last.volume.toLocaleString('zh-CN')+' ÷ '+avgVolume.toLocaleString('zh-CN')+' = '+volume.toFixed(3)+' 倍'],
    ['突破',10,breakout,'收盘价 > 此前 20 日最高价',
      '收盘 '+last.close+' · 前高 '+peak+'（'+bars[bars.length-21].date+' 至 '+bars[bars.length-2].date+'）'],
    ['行业前 20%',10,sector ? sector.rank<=cutoff : undefined,'已匹配行业按涨幅进入前 20%',
      sector ? sector.name+' '+sector.change.toFixed(2)+'% · 第 '+sector.rank+' / '+sector.count+' 名，前 '+cutoff+' 名达标 · '+sector.time
        : context.missingSector || '未匹配到有排名的行业'],
    ['五日相对强度',10,benchmark==null ? undefined : relative>benchmark,'近 5 个交易日涨幅 > 沪深 300',
      start.date+' 至 '+last.date+' · 个股 '+pct(relative)+' · '+(benchmark==null?'未取得同期沪深 300 收盘价':'沪深 300 '+pct(benchmark))],
  ]
  const evidence = checks.map(([name,weight,ok,rule,actual])=>({name,weight,ok,rule,actual}))
  const score = evidence.reduce((sum,item)=>sum+(item.ok ? item.weight : 0),0)
  const group = alerts.length ? '风险预警' : focus ? '重点关注' : surge ? '异动' : recent || d.near ? '潜力观察' : ''
  return { group, reasons, alerts, bars, daily, weekly, weeks, last, week, score, evidence, dayMacd, weekMacd }
}
