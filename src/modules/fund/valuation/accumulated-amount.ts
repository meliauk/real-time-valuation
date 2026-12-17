import Decimal from 'decimal.js'
// 与单日结算相同，每个交易日只在写入金额时舍入一次。
export function applyDailyRate(amount: number, rate: number): number | null {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(rate) || rate <= -100) return null
  const value = new Decimal(amount).mul(new Decimal(rate).plus(100)).div(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
  return Number.isFinite(value) && value > 0 ? value : null
}

