import { computed } from 'vue'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { useFundStore } from '@/modules/fund/fund-store'
import { formatProfitWithColor } from '@/shared/utils/money-format'

export function useHoldingCalc(fundCode: () => string) {
  const holdingStore = useHoldingStore()
  const fundStore = useFundStore()

  /** 总份额 */
  const totalShares = computed(() => holdingStore.getTotalShares(fundCode()))

  /** 加权平均成本价 */
  const avgCostPrice = computed(() => holdingStore.getAvgCostPrice(fundCode()))

  /** 今日盈亏 = 基数金额 × 涨跌幅/100 */
  const todayProfit = computed(() => {
    if (totalShares.value <= 0) return 0
    const v = fundStore.getValuation(fundCode())
    const gszzl = v?.gszzl ?? 0
    const isEstimated = v?.isEstimated ?? true
    return holdingStore.calcFundTodayProfit(fundCode(), gszzl, v?.dwjz, gszzl, isEstimated, holdingStore.resolveGszzlDate(v))
  })

  const totalProfit = computed(() => {
    const v = fundStore.getValuation(fundCode())
    return holdingStore.getFundAccumulatedProfit(fundCode(), v?.dwjz, v?.gszzl, v?.isEstimated)
  })

  /** 今日盈亏格式化 */
  const todayProfitFormatted = computed(() => formatProfitWithColor(todayProfit.value))

  /** 累计盈亏格式化 */
  const totalProfitFormatted = computed(() => formatProfitWithColor(totalProfit.value))

  /** 是否有持仓 */
  const hasHolding = computed(() => totalShares.value > 0)

  return {
    totalShares,
    avgCostPrice,
    todayProfit,
    totalProfit,
    todayProfitFormatted,
    totalProfitFormatted,
    hasHolding,
  }
}
