import Decimal from 'decimal.js'
import dayjs from 'dayjs'
import type { Holding } from '@/modules/fund/fund-types'
import type { LsjzRow } from '@/modules/fund/valuation/lsjz-parser'
import { fundRules, getNextTradingDay } from '@/modules/fund/valuation/cn-trading-day'
import { applyDailyRate } from '@/modules/fund/valuation/accumulated-amount'

// Retain a balance baseline across ordinary days. Never reconstruct a trade or corporate action by guessing.
export function replayVerified(h:Holding, rows:LsjzRow[], end:string, version:number, corrections:string[]) {
  const day=h.lastConfirmedDate
  if (!day || h.yesterdayAmount==null || end<day || !version) return null
  const base=h.verifiedBase ?? {day,amount:h.yesterdayAmount,shares:h.shares,cost:h.costPrice,lastAmount:h.yesterdayAmount,version:0}
  if (base.shares!==h.shares || base.cost!==h.costPrice || base.lastAmount!==h.yesterdayAmount
    || version<base.version || corrections.some(d=>d<=base.day) || rows[0]?.date!==base.day) return null
  if (version===base.version && day===end) return null
  const sequence=rows.slice(1)
  const next=settleRows({...h,lastConfirmedDate:base.day,yesterdayAmount:base.amount},sequence,end)
  if (!next || next.yesterdayAmount==null) return null
  const event=sequence.some(r=>fundRules[h.fundCode]?.events?.[r.date])
  next.verifiedBase=event
    ? {day:end,amount:next.yesterdayAmount,shares:next.shares,cost:next.costPrice,lastAmount:next.yesterdayAmount,version}
    : {...base,lastAmount:next.yesterdayAmount,version}
  return next
}

// 在副本上逐日推进，缺少披露、日历断档或事件无效时整段不落账。
export function settleRows(holding: Holding, rows: LsjzRow[], end: string) {
  const h = { ...holding }
  const code = h.fundCode
  if (!h.lastConfirmedDate || !rows.length || rows[rows.length - 1].date !== end) return null
  for (const row of rows) {
    if (getNextTradingDay(dayjs(h.lastConfirmedDate), code) !== row.date) return null
    const base = h.yesterdayAmount ?? h.initialAmount ?? h.shares * h.costPrice
    const event = fundRules[code]?.events?.[row.date]
    h.confirmedBaseAmount = base
    h.eventProfit = undefined
    if (event) {
      const { split = 1, dividend = 0, feePerShare = 0, reinvestNav } = event
      if (![split, dividend, feePerShare, row.nav, h.shares, base].every(Number.isFinite)
        || split <= 0 || dividend < 0 || feePerShare < 0 || row.nav <= 0 || h.shares <= 0
        || (reinvestNav !== undefined && (!Number.isFinite(reinvestNav) || reinvestNav <= 0 || !dividend))) return null
      const before = new Decimal(h.shares)
      const payout = before.mul(dividend).toDecimalPlaces(2)
      const fee = before.mul(feePerShare).toDecimalPlaces(2)
      const cash = reinvestNav ? new Decimal(0) : payout
      const shares = before.mul(split).plus(reinvestNav ? payout.div(reinvestNav) : 0)
      const principal = h.initialAmount ?? before.mul(h.costPrice).toNumber()
      h.initialAmount = principal
      h.shares = shares.toNumber()
      h.costPrice = new Decimal(principal).div(shares).toNumber()
      h.cashDividends = cash.plus(h.cashDividends ?? 0).toNumber()
      h.feesPaid = fee.plus(h.feesPaid ?? 0).toNumber()
      // 除权日按确认净值计价，避免再叠加含分红的增长率。
      h.yesterdayAmount = shares.mul(row.nav).toDecimalPlaces(2).toNumber()
      h.eventProfit = cash.minus(fee).plus(h.yesterdayAmount).minus(base).toDecimalPlaces(2).toNumber()
      if (![h.shares,h.costPrice,h.yesterdayAmount,h.eventProfit,h.cashDividends,h.feesPaid].every(Number.isFinite)) return null
    } else {
      if (row.growth == null) return null
      const next = applyDailyRate(base, row.growth)
      if (next == null) return null
      h.yesterdayAmount = next
    }
    h.lastConfirmedDate = row.date
  }
  return h
}
