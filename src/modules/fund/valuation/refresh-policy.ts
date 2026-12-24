import { FUND_VALUATION_CONFIG as config } from '@/config/constants'
import { beijingNow } from '@/shared/utils/date-format'
import type { FundValuation } from '../fund-types'
import { getPreviousTradingDay, isFundDay } from './cn-trading-day'

export interface Attempt {
  at: number
  failures: number
}

export function marketPhase(minutes: number) {
  if (minutes < 570) return 'closed'
  if (minutes < 690) return 'trading'
  if (minutes < 780) return 'lunch'
  return minutes < 900 ? 'trading' : 'post'
}

// 只计算已经过的交易分钟，午休和收盘后的时间不算作行情延迟。
function elapsed(minutes: number) {
  return Math.max(0, Math.min(120, minutes - 570)) + Math.max(0, Math.min(120, minutes - 780))
}

export function quoteState(code: string, v: FundValuation | undefined, local: boolean, now = beijingNow()) {
  const day = now.format('YYYY-MM-DD')
  const open = isFundDay(code, now)
  const minutes = now.hour() * 60 + now.minute()
  const phase = open ? marketPhase(minutes) : 'closed'
  const target = !open || v?.delayDays === 2 ? getPreviousTradingDay(now, code) : day
  const valid = v && !v.rateMissing && Number.isFinite(v.gszzl)
  if (valid && !v.isEstimated && v.jzrq && v.jzrq >= target && v.jzrq <= day) return 'confirmed'
  if (!valid || !v.isEstimated) return 'missing'
  if (v.delayDays === 2 && local) return 'local'
  if (v.gztime?.slice(0, 10) !== (open ? day : target)) return 'missing'
  if (!open) return 'previous'
  const time = v.gztime.slice(11, 16)
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return 'unknown'
  const stamp = Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
  if (stamp > minutes || phase === 'closed') return 'missing'
  return elapsed(minutes) - elapsed(stamp) >= config.STALE_MINUTES ? 'stale' : 'live'
}

export function nextDelay(phase: ReturnType<typeof marketPhase>, state: ReturnType<typeof quoteState>,
  attempt: Attempt | undefined, interval: number, now: number) {
  if (phase === 'closed' || state === 'confirmed') return Infinity
  const needsData = state === 'missing' || state === 'unknown' || state === 'stale'
  if (phase === 'lunch' && !needsData) return Infinity
  if (!attempt || attempt.at > now) return 0
  const base = phase === 'trading' ? Math.max(config.MIN_REFRESH_MS, interval * 1000) : config.QUIET_REFRESH_MS
  const delay = Math.min(config.MAX_BACKOFF_MS, base * 2 ** Math.min(4, Math.max(0, attempt.failures - 1)))
  return Math.max(0, attempt.at + delay - now)
}
