import { markChanged } from '@/modules/sync/sync-outbox'
// 普通交易日按披露涨幅推进。事件日单独核算现金、费用与份额，详见 settlement.ts。
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import dayjs from 'dayjs'
import type { Holding, FundValuation } from '@/modules/fund/fund-types'
import type { HoldingAction, PendingAction, DashboardStats } from './holding-types'
import { fetchPingzhongTrend } from '@/modules/fund/valuation/pingzhongdata-fetch'
import { settleRows, replayVerified } from './settlement'
import { requiresCheck, verifiedWindow } from '@/modules/fund/valuation/nav-api'
import Decimal from 'decimal.js'
import { HoldingActionType, PendingActionStatus } from './holding-types'
import { ProfitStatus } from '@/config/enums'
import { STORAGE_KEYS } from '@/config/constants'
import { safeParseFloat, roundMoney, displayRate } from '@/shared/utils/safe-math'
import { generateId } from '@/shared/utils/validation'
import { loadJSON, saveJSON, loadString, saveString } from '@/shared/cache/local-storage-io'
import { getTodayStr, getNowStr, isFundDay, fundRules, getTradingDayFromToday } from '@/modules/fund/valuation/cn-trading-day'

/** 持仓数据版本号 - 结构变更时递增，触发自动迁移 */
const HOLDINGS_DATA_VERSION = 4

/** 待确认操作的最大**实际尝试**次数（按不同日期计，同日多次刷新只算一次）。
 *  超过仍取不到确认净值即置 Failed，避免因基金停牌/长期延迟披露/交易日历偏差
 *  导致计划永久悬挂在 Pending。
 *  ⚠️ 按"尝试次数"而非"自然日历"计：纯前端应用关掉页面即无代码运行，
 *  用户长期不开 app 时日历会空转，按日历判会误杀本可正常成交的计划。 */
const MAX_PENDING_ATTEMPTS = 10

export const useHoldingStore = defineStore('holding', () => {
  // ===== 基础状态 =====
  /** 所有持仓列表 */
  const holdings = ref<Holding[]>([])
  /** 持仓操作日志 */
  const actions = ref<HoldingAction[]>([])
  /** T+1 待确认操作列表 */
  const pendingActions = ref<PendingAction[]>([])
  /** 是否已从 localStorage 恢复完成。
   *  ⚠️ 落盘兜底（flushAllPersist / persistHoldings）的覆盖守卫：版本检查器强制刷新可能在
   *  restoreHoldings() 完成前触发 beforeunload，此时内存 holdings 还是初始空数组，若直接落盘会
   *  把空数组写入 HOLDINGS 覆盖盘上真实持仓——用户录入的基金持仓就此丢失。restore 完成前置此标记
   *  为 false，所有写盘入口见之即跳过；宁可丢这一轮兜底，也不让空内存覆盖好数据。 */
  let restored = false

  // ===== 计算属性 =====
  /** 活跃持仓（未结算） */
  const activeHoldings = computed(() => holdings.value.filter(h => !h.settled))
  /** 已结算持仓 */
  const settledHoldings = computed(() => holdings.value.filter(h => h.settled))
  /** 待执行的 pending 操作 */
  const pendingOnly = computed(() =>
    pendingActions.value.filter(a => a.status === PendingActionStatus.Pending),
  )
  /** 待执行 + 已失效（超期未成交）——UI 计划列表用：Failed 必须可见，
   *  否则用户不知道计划没入账；用户手动取消后才消失。 */
  const pendingOrFailed = computed(() =>
    pendingActions.value.filter(a =>
      a.status === PendingActionStatus.Pending || a.status === PendingActionStatus.Failed,
    ),
  )
  /** 活跃持仓按 fundCode 分组索引——派生自 activeHoldings（依赖 holdings ref），
   *  holdings 增删/结算翻转时 computed 自动失效重算，无需手动同步写入点。
   *  各按基金查询方法改读此索引，消除「每只基金一次 activeHoldings.filter 全表扫描」的 O(n×m)：
   *  列表渲染时 N 只基金 × M 笔持仓，旧实现每只基金多次 filter 全表，刷新一次为 O(n²) 级。 */
  const holdingsByFund = computed(() => {
    const m = new Map<string, Holding[]>()
    for (const h of activeHoldings.value) {
      const arr = m.get(h.fundCode)
      if (arr) arr.push(h)
      else m.set(h.fundCode, [h])
    }
    return m
  })

  // ===== 查询 =====
  function getPendingByFund(fundCode: string): PendingAction[] {
    return pendingOrFailed.value.filter(a => a.fundCode === fundCode)
  }
  function getHoldingsByFund(fundCode: string): Holding[] {
    return holdingsByFund.value.get(fundCode) ?? []
  }
  function getTotalShares(fundCode: string): number {
    const list = holdingsByFund.value.get(fundCode)
    if (!list) return 0
    let sum = 0
    for (const h of list) sum += h.shares
    return sum
  }
  function getAvgCostPrice(fundCode: string): number {
    const list = holdingsByFund.value.get(fundCode)
    if (!list || list.length === 0) return 0
    let totalCost = 0, totalShares = 0
    for (const h of list) { totalCost += h.shares * h.costPrice; totalShares += h.shares }
    return totalShares > 0 ? totalCost / totalShares : 0
  }
  function getPrincipal(fundCode: string): number {
    const list = holdingsByFund.value.get(fundCode)
    if (!list) return 0
    let sum = 0
    for (const h of list) sum += h.initialAmount ?? h.shares * h.costPrice
    return sum
  }

  // ===== 涨跌幅驱动计算 =====
  /** 取显示精度涨跌幅（截 2 位）—— 方案甲唯一数据源 */
  function displayRateSafe(gszzl?: number | null): number {
    if (gszzl == null || !Number.isFinite(gszzl)) return 0
    return displayRate(gszzl)
  }

  /** 昨日持有金额 = 各持仓笔 yesterdayAmount 之和 */
  function getYesterdayHoldingAmount(fundCode: string): number {
    const list = holdingsByFund.value.get(fundCode)
    if (!list) return 0
    let sum = 0
    for (const h of list) sum += h.yesterdayAmount ?? h.initialAmount ?? h.shares * h.costPrice
    return sum
  }

  /** 持有金额 = 昨日持有金额（仅含已确认数据），估算时不含当日涨跌 */
  function getFundHoldingAmount(fundCode: string, _dwjz?: number, _gszzl?: number, _isEstimated?: boolean): number {
    const base = getYesterdayHoldingAmount(fundCode)
    if (getHoldingsByFund(fundCode).some(h => h.entryNavDate && h.entryNavDate === h.lastConfirmedDate)) return base
    // syncYesterdayAmounts 尚未运行（新持仓 confirmedBaseAmount 全 0），用涨跌幅直接算
    if (_isEstimated === false && _gszzl && _gszzl !== 0) {
      const list = holdingsByFund.value.get(fundCode) ?? []
      let totalConfirmedBase = 0
      for (const h of list) totalConfirmedBase += h.confirmedBaseAmount ?? 0
      if (totalConfirmedBase === 0) {
        return roundMoney(base * (1 + displayRateSafe(_gszzl) / 100))
      }
    }
    return base
  }

  function getCashFlows(code: string) {
    const list = getHoldingsByFund(code)
    const cash = list.reduce((sum, h) => sum + (h.cashDividends ?? 0), 0)
    const fees = list.reduce((sum, h) => sum + (h.feesPaid ?? 0), 0)
    return { cash, fees }
  }

  function getFundAccumulatedProfit(code: string, nav?: number, rate?: number, estimated?: boolean): number {
    const { cash, fees } = getCashFlows(code)
    return roundMoney(getFundHoldingAmount(code, nav, rate, estimated) + cash - fees - getPrincipal(code))
  }

  function editedPrincipal(code: string, amount: number, profit: number) {
    const { cash, fees } = getCashFlows(code)
    return roundMoney(amount + cash - fees - profit)
  }

  // 原样保存保留每笔成交。主动改写总额时合并为新基准，沿用累计现金和费用。
  function replaceHolding(code: string, amount: number, profit: number, v?: FundValuation | null) {
    const principal = editedPrincipal(code, amount, profit)
    if (!Number.isFinite(principal) || principal <= 0 || amount <= 0) return false
    const oldAmount = roundMoney(getFundHoldingAmount(code, v?.dwjz, v?.gszzl, v?.isEstimated))
    const sameAmount = oldAmount === amount && getTotalShares(code) > 0
    if (sameAmount && profit === getFundAccumulatedProfit(code, v?.dwjz, v?.gszzl, v?.isEstimated)) return true
    const shares = sameAmount ? getTotalShares(code) : amount / (v?.dwjz && v.dwjz > 0 ? v.dwjz : 1)
    const { cash, fees } = getCashFlows(code)
    settleAllByFund(code)
    const h = addHoldingDirect(code, shares, principal / shares, amount, amount - principal, v ?? undefined)
    h.initialAmount = principal
    h.cashDividends = cash
    h.feesPaid = fees
    immediatePersistHoldings()
    return true
  }

  /** 当前展示的 gszzl（今日涨跌幅）属于哪一个交易日。
   *  用于把「按该日净值刚成交的份额」排除出今日收益基数（见 calcFundTodayProfit）。
   *    - 已确认（isEstimated=false）：gszzl 就是 jzrq 那天的真实涨跌 → 取 jzrq
   *    - 未确认（盘中估算）：gszzl 是今天的预估涨跌 → 取今天
   *  各调用点统一走此函数，避免口径分裂。 */
  function resolveGszzlDate(v?: { isEstimated?: boolean; jzrq?: string }): string {
    if (v?.isEstimated === false && v.jzrq) return v.jzrq
    return getTodayStr()
  }

  /** 今日收益基数：参与「今日涨跌」的持有金额合计。
   *  排除 entryNavDate >= gszzlDate 的持仓——按该日净值刚成交的份额，其买入价已是该日收盘价，
   *  该日涨跌与它无关。今日收益（分子）与今日收益率分母共用此函数，保证口径不分裂。 */
  function getTodayProfitBase(fundCode: string, gszzlDate?: string): number {
    const list = holdingsByFund.value.get(fundCode) ?? []
    let base = new Decimal(0)
    for (const h of list) {
      if (gszzlDate && h.entryNavDate && h.entryNavDate >= gszzlDate) continue
      const current = h.yesterdayAmount ?? h.initialAmount ?? h.shares * h.costPrice
      const useSnapshot = !gszzlDate || h.lastConfirmedDate === gszzlDate
      base = base.plus(useSnapshot && h.confirmedBaseAmount ? h.confirmedBaseAmount : current)
    }
    return base.toNumber()
  }

  /** 今日收益 = 基数金额 × 涨跌幅/100。
   *  基数用 confirmedBaseAmount（基金更新前的持有金额快照），不受 syncYesterdayAmounts 推进
   *  yesterdayAmount 的影响——持有数据基金更新后会变，今日收益始终基于更新前的基数计算。
   *  confirmedBaseAmount 为 0（新持仓尚未 sync）时兜底 yesterdayAmount。
   *
   *  ⚠️ 今日收益只由「涨跌」产生，不由「加减仓」产生：
   *  按 D 日确认净值成交的份额，已经以 D 日收盘价入账——D 日当天那段涨幅发生在买入之前，
   *  与这笔钱无关。若不排除，加仓当天会凭空多出一笔今日收益（¥100 按当日 +2% 的收盘净值买入，
   *  却显示今日赚了 2 元），且金额越大越离谱。故 entryNavDate >= 当前涨跌所属日的持仓不计入基数。
   *  gszzlDate 缺省时（调用方未传）退化为原行为，不影响历史调用点。 */
  function calcFundTodayProfit(fundCode: string, _changeRate: number, _dwjz?: number, gszzl?: number, _isEstimated?: boolean, gszzlDate?: string): number {
    const base = getTodayProfitBase(fundCode, gszzlDate)
    if (base <= 0) return 0
    const rate = new Decimal(Number.isFinite(gszzl) ? gszzl! : 0).div(100)
    let profit = rate.mul(base)
    for (const h of getHoldingsByFund(fundCode)) {
      if (h.eventProfit != null && h.lastConfirmedDate === gszzlDate) {
        profit = profit.minus(rate.mul(h.confirmedBaseAmount ?? 0)).plus(h.eventProfit)
      }
    }
    return profit.toDecimalPlaces(2).toNumber()
  }

  /** 计算累计收益 */
  function calcFundTotalProfit(fundCode: string, _todayProfit: number = 0, _dwjz?: number, gszzl?: number, isEstimated?: boolean): number {
    return getFundAccumulatedProfit(fundCode, _dwjz, gszzl, isEstimated)
  }

  /** 盈亏状态 */
  function getProfitStatus(fundCode: string): ProfitStatus {
    const profit = getFundAccumulatedProfit(fundCode)
    if (profit > 0) return ProfitStatus.Profit
    if (profit < 0) return ProfitStatus.Loss
    return ProfitStatus.BreakEven
  }

  /** 仪表盘统计 */
  function getDashboardStats(
    valuationMap: ReadonlyMap<string, FundValuation>,
  ): DashboardStats {
    let missingRateCount = 0
    let totalHoldingAmount = 0, totalProfit = 0, totalCost = 0, todayProfitSum = 0, totalYesterdayAmount = 0
    const fundCodes = new Set(activeHoldings.value.map(h => h.fundCode))
    for (const code of fundCodes) {
      const v = valuationMap.get(code)
      if (!v || v.rateMissing || !Number.isFinite(v.gszzl)) missingRateCount++
      // getPrincipal 复用：旧实现此循环内调了两次 getPrincipal（加 totalCost、算 totalProfit），
      // 各扫一遍持仓。提为局部变量调一次，口径不变。
      const principal = getPrincipal(code)
      totalCost += principal
      const baseAmount = getFundHoldingAmount(code, v?.dwjz, v?.gszzl, v?.isEstimated)
      const gszzlDate = resolveGszzlDate(v)
      const todayProfit = calcFundTodayProfit(code, 0, v?.dwjz, v?.gszzl, v?.isEstimated, gszzlDate)
      totalHoldingAmount += baseAmount
      totalProfit += getFundAccumulatedProfit(code, v?.dwjz, v?.gszzl, v?.isEstimated)
      todayProfitSum += todayProfit
      // 今日收益率的分母必须与分子基数同口径：当日刚成交的份额不产生今日收益，
      // 也不该计入分母，否则新加仓当天会把收益率稀释（分子不含、分母含）。
      totalYesterdayAmount += getTodayProfitBase(code, gszzlDate)
    }
    const overallChangeRate = totalCost > 0 ? (totalProfit / totalCost) * 100 : 0
    const todayReturnRate = totalYesterdayAmount > 0 ? (todayProfitSum / totalYesterdayAmount) * 100 : 0
    return {
      totalHoldingAmount: roundMoney(totalHoldingAmount),
      missingRateCount,
      todayProfit: roundMoney(todayProfitSum),
      totalProfit: roundMoney(totalProfit),
      overallChangeRate: safeParseFloat(displayRate(overallChangeRate)),
      totalCost: roundMoney(totalCost),
      todayReturnRate: safeParseFloat(displayRate(todayReturnRate)),
    }
  }

  // ===== 持仓操作 =====
  /** 加仓 - 输入金额，自动算份额和成本价。
   *  @param navDate 成交净值所属日期（结算路径传 executedNavDate）。传入后该笔份额
   *    在「涨跌所属日 <= navDate」期间不计入今日收益基数——按 D 日收盘净值买入的钱，
   *    不该享受 D 日当天的涨幅（那段涨跌发生在买入之前）。 */
  function addHoldingByAmount(fundCode: string, amount: number, netValue: number, note?: string, navDate?: string): Holding {
    const shares = netValue > 0 ? amount / netValue : 0
    const holding: Holding = {
      id: generateId(), fundCode, shares, costPrice: netValue,
      // 持仓日期取成交净值日期（有则用），而非落库时刻：结算可能延迟发生
      // （用户几天没开 app，08-04 的计划到 08-06 才补执行），此时 getNowStr() 是 08-06，
      // 而钱实际按 08-04 净值买入、从 08-04 起就在涨跌。recalibrateHoldingsFromNav 以
      // holdingDate 为累乘起点，用落库时刻会白丢 08-05/08-06 两天收益。
      holdingDate: navDate || getNowStr(), createdAt: Date.now(), settled: false,
      initialAmount: amount, yesterdayAmount: amount,
      entryNavDate: navDate,
      // 成交日即为最后确认日：按该日净值买入，该日涨跌不计入；后续单日推进从下一交易日开始
      lastConfirmedDate: navDate,
    }
    holdings.value.push(holding)
    logAction({ id: generateId(), fundCode, type: HoldingActionType.Add, sharesBefore: 0, sharesAfter: shares, costBefore: 0, costAfter: netValue, timestamp: Date.now(), note })
    persistHoldings()
    return holding
  }

  /** 直接创建持仓 - 指定份额和成本价（持有金额/累计盈亏由涨跌幅驱动，录入即冻结为基准） */
  function addHoldingDirect(
    fundCode: string, shares: number, costPrice: number,
    _holdingAmtFromUser?: number, _profitFromUser?: number,
    valuation?: { gszzl?: number; isEstimated?: boolean; jzrq?: string },
  ): Holding {
    const holdingAmt = _holdingAmtFromUser ?? (shares * costPrice)
    const profit = _profitFromUser ?? 0
    const initialAmount = holdingAmt - profit
    // 录入即冻结：用户输入的持有金额直接作为昨收基准，不按当日 gszzl 反推
    const yesterdayAmount = holdingAmt
    const holding: Holding = {
      id: generateId(), fundCode, shares, costPrice,
      holdingDate: getNowStr(), createdAt: Date.now(), settled: false,
      initialAmount, yesterdayAmount,
      // 未传 jzrq 时留空：syncYesterdayAmounts 迁移分支会用真实 v.jzrq 正确填，
      // 并基于 principal 算 yesterdayAmount。绝不用 getNowStr()（带时分秒）——
      // 它会让守卫2/3 的字符串比较（jzrq 纯日期 vs 带时分秒）永远判定跳过，导致今日收益永不累计。
      lastConfirmedDate: valuation?.jzrq || undefined,
      confirmedBaseAmount: yesterdayAmount,
    }
    holdings.value.push(holding)
    logAction({ id: generateId(), fundCode, type: HoldingActionType.Edit, sharesBefore: 0, sharesAfter: shares, costBefore: 0, costAfter: costPrice, timestamp: Date.now() })
    persistHoldings()
    return holding
  }

  /** 减仓 - 减少份额，按比例缩放 yesterdayAmount */
  function reduceHolding(holdingId: string, reduceShares: number, note?: string): boolean {
    const idx = holdings.value.findIndex(h => h.id === holdingId)
    if (idx === -1) return false
    const holding = holdings.value[idx]
    if (holding.settled || !Number.isFinite(reduceShares) || reduceShares <= 0) return false
    if (reduceShares >= holding.shares) return settleHolding(holdingId, note)
    const sharesBefore = holding.shares, costBefore = holding.costPrice
    const remaining = new Decimal(holding.shares).minus(reduceShares)
    const scale = (value: number) => remaining.mul(value).div(sharesBefore).toNumber()
    holding.shares = remaining.toNumber()
    holding.verifiedBase = undefined
    if (holding.cashDividends != null) holding.cashDividends = scale(holding.cashDividends)
    if (holding.feesPaid != null) holding.feesPaid = scale(holding.feesPaid)
    if (holding.eventProfit != null) holding.eventProfit = scale(holding.eventProfit)
    if (holding.initialAmount != null) holding.initialAmount = scale(holding.initialAmount)
    if (holding.yesterdayAmount != null) holding.yesterdayAmount = scale(holding.yesterdayAmount)
    if (holding.confirmedBaseAmount != null) holding.confirmedBaseAmount = scale(holding.confirmedBaseAmount)
    logAction({ id: generateId(), fundCode: holding.fundCode, type: HoldingActionType.Reduce, sharesBefore, sharesAfter: holding.shares, costBefore, costAfter: holding.costPrice, timestamp: Date.now(), note })
    persistHoldings()
    return true
  }

  /** 编辑持仓 - 修改份额和成本价，更新 yesterdayAmount */
  function editHolding(holdingId: string, newShares: number, newCostPrice: number, _newHoldingAmount?: number, _newAccumulatedProfit?: number, _newYesterdayHoldingAmount?: number, _yesterdayAmount?: number): boolean {
    const holding = holdings.value.find(h => h.id === holdingId)
    if (!holding) return false
    const sharesBefore = holding.shares, costBefore = holding.costPrice
    holding.cashDividends = holding.feesPaid = 0
    holding.eventProfit = undefined
    holding.shares = newShares
    holding.verifiedBase = undefined
    holding.costPrice = newCostPrice
    const holdingAmt = _yesterdayAmount ?? (newShares * newCostPrice)
    const profit = _newAccumulatedProfit ?? 0
    holding.yesterdayAmount = holdingAmt
    holding.initialAmount = _yesterdayAmount != null ? holdingAmt - profit : (newShares * newCostPrice)
    logAction({ id: generateId(), fundCode: holding.fundCode, type: HoldingActionType.Edit, sharesBefore, sharesAfter: newShares, costBefore, costAfter: newCostPrice, timestamp: Date.now() })
    persistHoldings()
    return true
  }

  /** 结算持仓 - 清仓标记已结算 */
  function settleHolding(holdingId: string, note?: string): boolean {
    const holding = holdings.value.find(h => h.id === holdingId)
    if (!holding) return false
    const sharesBefore = holding.shares, costBefore = holding.costPrice
    holding.settled = true
    holding.shares = 0
    logAction({ id: generateId(), fundCode: holding.fundCode, type: HoldingActionType.Settle, sharesBefore, sharesAfter: 0, costBefore, costAfter: 0, timestamp: Date.now(), note })
    immediatePersistHoldings()
    return true
  }

  /** 批量结算指定基金的所有持仓 */
  function settleAllByFund(fundCode: string): void {
    for (const h of holdings.value) {
      if (h.fundCode === fundCode && !h.settled) settleHolding(h.id)
    }
  }

  /** 移除指定基金的所有持仓数据 */
  function removeHoldingsByFund(fundCode: string): void {
    holdings.value = holdings.value.filter(h => h.fundCode !== fundCode)
    actions.value = actions.value.filter(a => a.fundCode !== fundCode)
    pendingActions.value = pendingActions.value.filter(a => a.fundCode !== fundCode)
    immediatePersistHoldings(); persistActions(); persistPendingActions()
  }

  /** 清空所有持仓和日志 */
  function clearAllHoldings(): void {
    holdings.value = []; actions.value = []; pendingActions.value = []
    immediatePersistHoldings(); persistActions(); persistPendingActions()
  }

  // ===== T+1 待确认操作 =====
  /** 计划确认日 = 从今天起第 (delayDays - 1) 个交易日。
   *  口径：T+1 当天提交 → 按**当天**净值确认（当晚净值一公布即入账）；
   *        T+2 当天提交 → 按**下一交易日**净值确认。
   *  ⚠️ 不用 getNextNTradingDay(delayDays)：那会整整多推一天（T+1 变成次日确认），
   *     导致钱比预期晚一个交易日入账。当日提交不区分 15:00 前后，一律按当日处理。 */
  function resolveScheduledDate(delayDays: number, code: string): string {
    return getTradingDayFromToday(Math.max(0, delayDays - 1), undefined, code)
  }

  function createPendingAdd(fundCode: string, amount: number, referenceNav: number, delayDays: number = 1, note?: string): PendingAction {
    const action: PendingAction = {
      id: generateId(), fundCode, type: 'add', amount, referenceNav,
      scheduledDate: resolveScheduledDate(delayDays, fundCode), operateTime: Date.now(),
      status: PendingActionStatus.Pending, note, createdAt: Date.now(),
    }
    pendingActions.value.push(action)
    persistPendingActions()
    return action
  }
  function createPendingReduce(fundCode: string, reduceShares: number, referenceNav: number, delayDays: number = 1, note?: string): PendingAction {
    const action: PendingAction = {
      id: generateId(), fundCode, type: 'reduce', amount: reduceShares, referenceNav,
      scheduledDate: resolveScheduledDate(delayDays, fundCode), operateTime: Date.now(),
      status: PendingActionStatus.Pending, note, createdAt: Date.now(),
    }
    pendingActions.value.push(action)
    persistPendingActions()
    return action
  }
  /** 取消计划。Pending（尚未成交）与 Failed（超期未能自动入账）均可取消——
   *  Failed 已不会再自动执行，允许用户清理掉，否则会永远挂在列表里。 */
  function cancelPendingAction(actionId: string): boolean {
    const action = pendingActions.value.find(a => a.id === actionId)
    if (!action) return false
    if (action.status !== PendingActionStatus.Pending && action.status !== PendingActionStatus.Failed) return false
    action.status = PendingActionStatus.Cancelled
    persistPendingActions()
    return true
  }
  /** 执行到期的待确认操作（确认净值后自动应用）。
   *  判定基准：v.jzrq >= action.scheduledDate（计划日的确认净值已出），与 T+1/T+2 无关。
   *  ⚠️ 不看 v.isEstimated：那是「今天」是否确认，与「计划日确认数据是否已出」是不同日期维度。
   *    T+1 基金盘中今天永远 isEstimated=true，若卡此守卫会导致 scheduledDate 在今天之前的计划
   *    盘中永远执行不了，得等到次日净值确认后才能补执行。
   *  执行净值：取 [scheduledDate, today] 区间内「首个 date >= scheduledDate」的确认净值。
   *    ⚠️ 不用严格等于 scheduledDate：scheduledDate 由 A股交易日历（getNextNTradingDay）推算，
   *    而 QDII/T+2 的披露日跟随海外市场、基金可能停牌或延迟披露、A股节假日表还是硬编码（2027+ 为空），
   *    严格相等取不到时旧实现会 continue 到天荒地老——计划永久悬挂，钱既不入账也无任何提示。
   *    顺延取首个可用净值符合实际申购确认规则（按下一个可确认交易日成交）。
   *  超期保护：距 scheduledDate 超过 MAX_PENDING_WAIT_TRADING_DAYS 个交易日仍取不到净值，
   *    置 Failed 并记录原因，交 UI 提示用户手动处理，不再无限重试。 */
  async function executePendingActions(valuationMap: Map<string, FundValuation>): Promise<void> {
    const today = getTodayStr()
    let changed = false
    const { fetchFundNetValueRange } = await import('@/modules/fund/valuation/net-value-range')
    for (const action of pendingActions.value) {
      if (action.status !== PendingActionStatus.Pending) continue
      if (action.scheduledDate > today) continue
      const v = valuationMap.get(action.fundCode)
      // 计划日确认净值尚未出 → 等下次（未超期时）
      const navNotReady = !v || !v.jzrq || v.jzrq < action.scheduledDate
      if (navNotReady) {
        if (markFailedIfExpired(action, '计划日确认净值长时间未公布')) changed = true
        continue
      }
      // 取 scheduledDate 起首个已公布的确认净值执行（停牌/延迟披露时顺延）
      let confirmedNav = 0
      let navDate = ''
      try {
        const checked=requiresCheck(action.fundCode)
        const window=checked ? await verifiedWindow(action.fundCode,action.scheduledDate,today) : null
        if (window && (!window.latest || window.version!==v.navVersion || v.verification!=='已核验'
          || valuationMap.get(action.fundCode)!==v)) continue
        const rows = window ? window.rows : await fetchFundNetValueRange(action.fundCode, action.scheduledDate, today)
        // rows 升序，首个 date >= scheduledDate 即为该计划应成交的净值
        const row = rows.find(r => r.date >= action.scheduledDate && r.nav > 0 && isFundDay(action.fundCode, dayjs(r.date)))
        if (window && row) {
          let expected=dayjs(action.scheduledDate)
          while (expected.isBefore(dayjs(row.date)) && !isFundDay(action.fundCode,expected)) expected=expected.add(1,'day')
          if (expected.format('YYYY-MM-DD')!==row.date) continue
        }
        confirmedNav = row?.nav ?? 0
        navDate = row?.date ?? ''
      } catch {
        confirmedNav = 0
      }
      // 净值取不到（停牌/网络失败）→ 等下次；超过最大等待窗口则置 Failed
      // 取数期间可能已被取消或由另一轮刷新完成。
      if (action.status !== PendingActionStatus.Pending || !pendingActions.value.includes(action)) continue
      if (confirmedNav <= 0) {
        if (markFailedIfExpired(action, '确认净值取数失败或基金长期停牌')) changed = true
        continue
      }
      if (action.type === 'add') {
        // 传 navDate：本笔按该日确认净值成交，该日当天的涨跌不计入今日收益
        addHoldingByAmount(action.fundCode, action.amount, confirmedNav, action.note, navDate || action.scheduledDate)
        changed = true
      } else {
        // 跨笔扣减：同一基金多次加仓会产生多笔 Holding，旧实现只对 list[0] 减仓，
        // 且 reduceHolding 在 reduceShares >= 该笔份额时会整笔 settle，剩余待减份额被静默吞掉。
        if (action.amount > getTotalShares(action.fundCode)) {
          action.status = PendingActionStatus.Failed
          action.failedReason = '可用份额不足'
          changed = true
          continue
        }
        const reduced = reduceSharesAcrossHoldings(action.fundCode, action.amount, action.note)
        if (reduced > 0) changed = true
      }
      action.status = PendingActionStatus.Executed
      action.executedNav = confirmedNav
      action.executedNavDate = navDate
      action.executedAt = Date.now()
      // 成交后清掉重试计数（该计划已终态，留着无意义且会干扰调试）
      action.attemptCount = undefined
      action.lastAttemptDate = undefined
    }
    if (changed) persistPendingActions()
  }

  /** 超期判定：**实际尝试**过 MAX_PENDING_ATTEMPTS 个不同日期仍未成交 → 置 Failed。
   *
   *  ⚠️ 不能只按自然日历判（旧实现 `today > scheduledDate + N 个交易日`）：
   *  本项目是纯前端应用，无 Service Worker/后台同步，关掉页面就没有任何代码在跑。
   *  用户出差两周没开 app，回来第一次打开时日历早已越过窗口——`executePendingActions`
   *  第一轮就把一个**本来能正常成交**的计划直接判 Failed，该入账的钱变成一条红色「未成交」。
   *  改为累计「确实尝试过取数并失败」的天数：同日多次刷新只计一次，没打开 app 的日子不计。
   *
   *  ⚠️ 计划日当天不计入尝试：T+1 的 scheduledDate 就是提交当天，当天净值本来就要等到晚上才公布，
   *  这属于**正常等待**而非「重试失败」。若计入，用户刚提交就会看到「已重试 1 次」，非常困惑。
   *  只有等到计划日之后仍取不到净值，才是真的异常，才开始累计。
   *
   *  @returns 是否发生了状态变更（调用方据此决定落盘） */
  function markFailedIfExpired(action: PendingAction, reason: string): boolean {
    const today = getTodayStr()
    // 计划日当天（及之前）取不到净值属正常等待，不计尝试、不提示
    if (today <= action.scheduledDate || !isFundDay(action.fundCode)) return false
    // 同一天内重复刷新只累计一次尝试
    if (action.lastAttemptDate === today) return false
    action.lastAttemptDate = today
    action.attemptCount = (action.attemptCount ?? 0) + 1
    if (action.attemptCount < MAX_PENDING_ATTEMPTS) return true  // 记录了尝试，需落盘
    action.status = PendingActionStatus.Failed
    action.failedReason = reason
    return true
  }

  /** 按持仓创建顺序跨笔扣减份额，返回实际扣减的份额总数。
   *  逐笔扣至耗尽：单笔不足时整笔结算再继续扣下一笔，避免旧实现「只减第一笔、超出部分丢失」。 */
  function reduceSharesAcrossHoldings(fundCode: string, reduceShares: number, note?: string): number {
    let remaining = reduceShares
    let reduced = 0
    // 复制一份：reduceHolding/settleHolding 会改动 holdings，遍历中不可直接用响应式数组
    const list = [...getHoldingsByFund(fundCode)].sort((a, b) => a.createdAt - b.createdAt)
    for (const h of list) {
      if (remaining <= 0) break
      const take = Math.min(remaining, h.shares)
      if (take <= 0) continue
      if (take >= h.shares) {
        settleHolding(h.id, note)
      } else {
        reduceHolding(h.id, take, note)
      }
      remaining = safeParseFloat(remaining - take)
      reduced += take
    }
    return reduced
  }

  // ===== 昨日金额同步（净值确认后推进） =====
  /** 同步昨日持有金额 - 净值确认后按官方公布涨跌幅（2位）推进 yesterdayAmount */
  function syncYesterdayAmounts(valuationMap: Map<string, FundValuation>): void {
    let changed = false
    for (const h of activeHoldings.value) {
      const v = valuationMap.get(h.fundCode)
      if (!v || !Number.isFinite(v.dwjz) || v.dwjz <= 0 || !v.jzrq || (v.rateMissing && !fundRules[h.fundCode]?.events?.[v.jzrq]) || v.jzrq > getTodayStr()) continue
      if (v.isEstimated !== false || !isFundDay(h.fundCode, dayjs(v.jzrq))) continue
      if (requiresCheck(h.fundCode) && (h.lastConfirmedDate || !v.navVersion || v.verification!=='已核验')) continue
      // 旧快照缺少日期时，以当前确认日为基准保留原金额，避免重复计入未知区间。
      if (!h.lastConfirmedDate) {
        const principal = h.initialAmount ?? roundMoney(h.shares * h.costPrice)
        const existingAmount = (h.yesterdayAmount != null && h.yesterdayAmount > 0) ? h.yesterdayAmount : null
        const base = existingAmount ?? principal
        h.confirmedBaseAmount = base
        if (existingAmount == null) h.yesterdayAmount = base
        h.lastConfirmedDate = v.jzrq
        changed = true
        continue
      }
      if (v.jzrq <= h.lastConfirmedDate) continue
      const next = settleRows(h, [{ date: v.jzrq, nav: v.dwjz, growth: v.gszzl }], v.jzrq)
      if (!next) continue
      Object.assign(h, next)
      changed = true
    }
    if (changed) immediatePersistHoldings()
  }

  /** 刷新与启动共用一条回放路径，保留用户录入金额和已确认的历史快照。 */
  async function replayGappedHoldings(valuationMap?: Map<string, FundValuation>): Promise<void> {
    let changed = false
    await Promise.all(activeHoldings.value.map(async h => {
      const start = h.lastConfirmedDate
      const amount = h.yesterdayAmount
      if (!start || amount == null) return
      const v = valuationMap?.get(h.fundCode)
      if (requiresCheck(h.fundCode)) {
        if (!v || v.verification!=='已核验' || !v.navVersion || !v.jzrq || v.jzrq<start
          || h.verifiedBase?.version===v.navVersion && start===v.jzrq) return
        const before=[h.shares,h.costPrice,h.verifiedBase?.version]
        const range=await verifiedWindow(h.fundCode,h.verifiedBase?.day ?? start,v.jzrq)
        if (h.shares!==before[0] || h.costPrice!==before[1] || h.verifiedBase?.version!==before[2]) return
        if (h.settled || h.lastConfirmedDate!==start || h.yesterdayAmount!==amount
          || !activeHoldings.value.includes(h) || valuationMap?.get(h.fundCode)!==v) return
        if (!range.latest || range.version!==v.navVersion) {
          v.verification='补日待核验'
          return
        }
        if (start===v.jzrq && !h.verifiedBase && !range.corrections.length) return
        const result=replayVerified(h,range.rows,v.jzrq,range.version,range.corrections)
        if (!result) {
          v.verification='历史待复核'
          return
        }
        Object.assign(h,result)
        changed=true
        return
      }
      if (valuationMap && (!v || v.isEstimated !== false || !v.jzrq || (v.rateMissing && !fundRules[h.fundCode]?.events?.[v.jzrq]) || v.jzrq <= start)) return
      try {
        const history = await fetchPingzhongTrend(h.fundCode)
        if (!history?.length) return
        const end = v?.jzrq ?? history[history.length - 1].date
        if (end <= start || end > getTodayStr()) return
        const rows = history.filter(row => row.date >= start && row.date <= end)
        if (rows[0]?.date !== start) return
        const sequence = rows.slice(1)
        if (v && v.jzrq === end && sequence[sequence.length - 1]?.date === end && fundRules[h.fundCode]?.events?.[end]) {
          sequence[sequence.length - 1] = { date: end, nav: v.dwjz, growth: v.rateMissing ? null : v.gszzl }
        }
        const result = settleRows(h, sequence, end)
        // 网络等待期间可能发生了减仓、清仓、同步或另一轮结算。
        if (!result || h.settled || h.lastConfirmedDate !== start || h.yesterdayAmount !== amount) return
        Object.assign(h, result)
        changed = true
      } catch { /* 保留确认日期，下轮重试 */ }
    }))
    if (changed) immediatePersistHoldings()
  }

  async function recalibrateHoldingsFromNav(): Promise<void> {
    await replayGappedHoldings()
  }

  // ===== 操作日志 =====
  function logAction(action: HoldingAction): void {
    actions.value.push(action)
    persistActions()
  }
  function getActionsByFund(fundCode: string): HoldingAction[] {
    return actions.value.filter(a => a.fundCode === fundCode)
  }

  // ===== 持久化（本地立即保存，云端合并提交） =====
  function persistHoldings(): void {
    // 恢复未完成时跳过：避免空持仓覆盖本地记录
    if (!restored) return
    immediatePersistHoldings()
  }
  function immediatePersistHoldings(): void {
    saveJSON(STORAGE_KEYS.HOLDINGS, holdings.value)
    if (restored) markChanged()
  }
  function persistActions(): void {
    if (actions.value.length > 100) actions.value = actions.value.slice(-100)
    saveJSON(STORAGE_KEYS.HOLDING_ACTIONS, actions.value)
  }
  function persistPendingActions(): void {
    saveJSON(STORAGE_KEYS.PENDING_ACTIONS, pendingActions.value)
    if (restored) markChanged()
  }

  // ===== 恢复 =====
  function restoreHoldings(): void {
    const storedVersion = loadString(STORAGE_KEYS.HOLDINGS_VERSION)
    const needsMigration = !storedVersion || parseInt(storedVersion) < HOLDINGS_DATA_VERSION
    const list = loadJSON<Holding[] | null>(STORAGE_KEYS.HOLDINGS, null)
    if (!Array.isArray(list)) return
    for (const h of list) {
      if (!h.settled) {
        if (needsMigration) {
          const date = h.lastConfirmedDate?.slice(0, 10)
          h.lastConfirmedDate = date && dayjs(date).format('YYYY-MM-DD') === date ? date : undefined
          h.confirmedBaseAmount = undefined
        }
        if (h.yesterdayAmount == null || h.yesterdayAmount <= 0) {
          h.yesterdayAmount = h.initialAmount ?? roundMoney(h.shares * h.costPrice)
        }
        if (h.initialAmount == null || h.initialAmount <= 0) {
          h.initialAmount = roundMoney(h.shares * h.costPrice)
        }
      }
    }
    holdings.value = list
    if (needsMigration) immediatePersistHoldings()
    saveString(STORAGE_KEYS.HOLDINGS_VERSION, String(HOLDINGS_DATA_VERSION))
  }
  function restoreActions(): void {
    actions.value = loadJSON<HoldingAction[]>(STORAGE_KEYS.HOLDING_ACTIONS, [])
  }
  function restorePendingActions(): void {
    const all = loadJSON<PendingAction[]>(STORAGE_KEYS.PENDING_ACTIONS, [])
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
    pendingActions.value = all.filter(a =>
      a.status === PendingActionStatus.Pending ||
      // Failed 需保留：这是「计划未能自动入账」的唯一线索，丢掉用户就永远不知道钱去哪了，
      // 由用户在计划列表里手动处理（重新提交/取消）后才消失。
      a.status === PendingActionStatus.Failed ||
      (a.executedAt != null && a.executedAt > cutoff),
    )
    // 三项恢复（holdings/actions/pendingActions）在 fund-bootstrap 内同步连续调用，
    // 本函数总是最后一个完成——此处置 restored=true，确保兜底/防抖落盘守卫在此之后才放行，
    // 避免刷新风暴在恢复中途用空内存覆盖盘上真实数据。
    restored = true
  }

  /** 页面关闭前兜底写入 */
  function flushAllPersist(): void {
    // 恢复未完成时跳过兜底：版本检查刷新风暴可能在此刻打断，空内存一旦落盘即覆盖真实持仓。
    // 宁可丢这一轮兜底（盘上数据仍在），也不让空数组覆盖好数据。
    if (!restored) return
    saveJSON(STORAGE_KEYS.HOLDINGS, holdings.value)
    saveJSON(STORAGE_KEYS.HOLDING_ACTIONS, actions.value)
    saveJSON(STORAGE_KEYS.PENDING_ACTIONS, pendingActions.value)
  }

  return {
    holdings, actions, pendingActions, activeHoldings, settledHoldings, pendingOnly, pendingOrFailed,
    getPendingByFund, getHoldingsByFund, getTotalShares, getAvgCostPrice, getPrincipal,
    getYesterdayHoldingAmount, getFundHoldingAmount, getFundAccumulatedProfit,
    calcFundTodayProfit, calcFundTotalProfit, getProfitStatus, getDashboardStats, resolveGszzlDate,
    addHoldingByAmount, addHoldingDirect, reduceHolding, editHolding, settleHolding,
    editedPrincipal, replaceHolding,
    settleAllByFund, removeHoldingsByFund, clearAllHoldings,
    createPendingAdd, createPendingReduce, cancelPendingAction, executePendingActions,
    syncYesterdayAmounts, replayGappedHoldings, recalibrateHoldingsFromNav,
    logAction, getActionsByFund,
    restoreHoldings, restoreActions, restorePendingActions, persistHoldings, persistPendingActions, flushAllPersist,
  }
})
