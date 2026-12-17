import Decimal from 'decimal.js'
import dayjs from 'dayjs'
import type { Holding } from '@/modules/fund/fund-types'
import type { LsjzRow } from '@/modules/fund/valuation/lsjz-parser'
import { fundRules, getNextTradingDay } from '@/modules/fund/valuation/cn-trading-day'
import { applyDailyRate } from '@/modules/fund/valuation/accumulated-amount'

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
