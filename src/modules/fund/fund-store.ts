import { markChanged } from '@/modules/sync/sync-outbox'
/**
 * 基金板块 Pinia store
 *
 * 持有基金估值全链路状态：估值数据、推算持仓、双全局缓存（收盘/实时）、盘中分时。
 * 核心机制：事件驱动 recompute——每批股票涨跌数据到位即 merge 进缓存并重算持有这些股票的 T+2 基金估值，
 * 不等整轮 loop 结束。
 *
 * 与 service 的分工：store 持状态 + merge/recompute 算法；service（2.9）做调度
 * （收集缺失股→发 Worker→收结果→调 store 的 merge）。store 暴露 collectMissing/onBatch 给 service。
 *
 * 持久化：基金代码/双全局缓存/盘中分时持久化到 localStorage，跨日失效重拉。
 */

import { defineStore } from 'pinia'
import { ref, shallowRef, computed } from 'vue'
import type {
  FundValuation, EstimatedHoldings, EstimatedHoldingItem,
  IntradayPoint, FundAllHoldings, FundCache, ViewMode, SortField, SortDirection, ColumnConfig,
} from '@/modules/fund/fund-types'
import type { StockQuoteInfo, StockMarket } from '@/shared/types/common-types'
import { RefreshStatus } from '@/config/enums'
import { STORAGE_KEYS, DEFAULT_SETTINGS, ESTIMATE_CONFIG, INTRADAY_CONFIG } from '@/config/constants'
import { loadJSON, saveJSON, loadString, saveString, removeKey } from '@/shared/cache/local-storage-io'
import { isValidFundCode } from '@/shared/utils/validation'
import { getTodayStr, getBaseDay, getPreviousTradingDay, isCnTradingDay } from '@/modules/fund/valuation/cn-trading-day'
import { classifyShare } from '@/shared/market/market-classify'
import { stockMarketToTz } from '@/shared/market/market-classify'
import { resolveMarketTradingDays } from '@/shared/market/trading-day'
import { normalizeStockCodeTencent } from '@/shared/net/tencent-codec'
import { portfolioEstimate } from '@/modules/fund/calc/gszzl-weight'
import { isFundDay } from './valuation/cn-trading-day'
import { marketPhase, nextDelay, quoteState, type Attempt } from './valuation/refresh-policy'
import { beijingNow } from '@/shared/utils/date-format'
import { fetchEstimatedHoldings, type FetchStockQuotes } from '@/modules/fund/holdings/estimated-holdings'
import { fetchTop10FromMobileApi } from '@/modules/fund/holdings/f10-mobile-fetch'
import { fetchTop10FromPingzhong } from '@/modules/fund/holdings/pingzhong-holdings-fetch'
import type { PingzhongPreloaded } from '@/modules/fund/holdings/pingzhong-holdings-fetch'
import { generateIntradayPoints } from '@/modules/fund/intraday/intraday-points'
import { fetchIntradayEstimate } from '@/modules/fund/intraday/intraday-estimate-fetch'
import { batchGetValuation, getFundValuation } from '@/modules/fund/valuation/fund-valuation-merge'
import { getFundType } from '@/modules/fund/catalog/fund-code-catalog'
import { useCacheStore } from '@/modules/fund/cache-store'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { useSettingsStore } from '@/modules/settings/settings-store'
import { fetchFundPeriodReturnsBatch, type PeriodReturnItem, type ConsecutiveInfo } from '@/modules/fund/services/fund-period-returns'

/** 推算持仓缓存条目 */
interface EstimatedCacheEntry { data: EstimatedHoldings; cachedDate: string }
/** T+1 持仓缓存条目 */
interface T1CacheEntry { data: FundAllHoldings; cachedDate: string }
/** 收集的缺失股条目（service 调度用） */
export interface StockEntry { stockCode: string; emMarketCode?: string; stockName?: string }

/** 推算持仓缓存 LRU 上限 */
const MAX_ESTIMATED_CACHE = ESTIMATE_CONFIG.MAX_ESTIMATED_CACHE

/** 某基金「今日应有的确认净值日期」：T+1 期望今日确认，T+2 滞后一个交易日。
 *  与 use-fund-data 的 expectedConfirmDate、fund-valuation-merge 的确认判定同口径。 */
function expectedConfirmDate(delayDays?: 1 | 2): string {
  return delayDays === 2 ? getPreviousTradingDay() : getTodayStr()
}

/** 估值携带的「已确认」信息是否仍属当日（未跨日过期）。
 *  ⚠️ 跨日核心守卫：valuationMap 不参与跨日清理，只看 isEstimated=false 会把昨日确认值
 *  当成今日有效——次日 fundgz 出估算时被继承，gszzl/jzrq 被原样搬到今天，之后每轮刷新的
 *  existing 都是这个污染值，今日涨跌幅与 jzrq 永久冻结在昨日（只有清缓存才恢复）。 */
function isConfirmationFresh(v: { jzrq?: string; delayDays?: 1 | 2 } | undefined): boolean {
  if (!v?.jzrq) return false
  return v.jzrq >= expectedConfirmDate(v.delayDays)
}

/** 估值条目是否携带「今日」数据（确认值达期望确认日，或盘中估算时间为今日）。
 *  跨日后判断 existing 能否被继承/写缓存的统一判据。 */
function isValuationFresh(v: { jzrq?: string; delayDays?: 1 | 2; gztime?: string } | undefined): boolean {
  if (!v) return false
  if (isConfirmationFresh(v)) return true
  return (v.gztime?.substring(0, 10) || '') === getTodayStr()
}

export const useFundStore = defineStore('fund', () => {
  // ===== 基础状态 =====
  /** 用户关注的基金代码列表 */
  const fundCodes = ref<string[]>([])
  const pinnedCodes = ref<string[]>([])
  const pinRanks = computed(() => new Map(pinnedCodes.value.map((code, index) => [code, index])))

  function setPinned(codes: string[], pinned: boolean): boolean {
    const selected = new Set(codes)
    const known = new Set(fundCodes.value)
    const next = pinned
      ? [...Array.from(selected).filter(code => known.has(code) && !pinRanks.value.has(code)), ...pinnedCodes.value]
      : pinnedCodes.value.filter(code => !selected.has(code))
    if (next.length === pinnedCodes.value.length) return true
    if (!saveJSON(STORAGE_KEYS.PINNED_FUNDS, next)) return false
    pinnedCodes.value = next
    markChanged()
    return true
  }
  /** 基金代码→名称映射（搜索/目录/估值多源填充）。fundgz 失败时兜底显示名称，避免列表里只剩"基金(code)"。 */
  const fundNameMap = ref<Record<string, string>>({})
  /** 估值数据映射 - key 为基金代码 */
  const valuationMap = ref<Map<string, FundValuation>>(new Map())
  /** T+2 基金推算估值涨跌幅映射 - key 为基金代码 */
  const estimatedGszzlMap = ref<Map<string, number>>(new Map())
  /** 个股昨跌全局缓存 - key 为 stockCode（双 key：归一化+原始），跨基金共享，跨日失效 */
  const stockPrevDayCache = shallowRef<Map<string, StockQuoteInfo>>(new Map())
  /** 个股实时涨跌全局缓存 - 与收盘缓存分离，T+1/T+2 共享，跨日清空 */
  const stockRealtimeCache = shallowRef<Map<string, StockQuoteInfo>>(new Map())
  /** T+1 基金持仓缓存 - 供 loop 全局预加载持仓股票，跨日失效 */
  const t1HoldingsCache = ref<Map<string, T1CacheEntry>>(new Map())
  /** 推算持仓缓存 - LRU 上限 MAX_ESTIMATED_CACHE，跨日失效 */
  const estimatedHoldingsCache = ref<Map<string, EstimatedCacheEntry>>(new Map())
  /** 盘中分时数据 - key 为基金代码 */
  const intradayMap = ref<Record<string, IntradayPoint[]>>({})
  /** 数据刷新状态 */
  const attempts = new Map<string, Attempt>()
  const progress = ref({ received: 0, total: 0, completed: 0 })
  const lastBatch = ref({ received: 0, total: 0, finishedAt: 0 })

  function refreshPlan(interval: number) {
    const now = beijingNow()
    const phase = marketPhase(now.hour() * 60 + now.minute())
    const urgent: string[] = []
    const routine: string[] = []
    let delay = Infinity
    for (const code of fundCodes.value) {
      if (!isFundDay(code, now)) continue
      const state = quoteState(code, valuationMap.value.get(code), estimatedGszzlMap.value.has(code), now)
      const attempt = attempts.get(code)
      const wait = nextDelay(phase, state, attempt, interval, Date.now())
      delay = Math.min(delay, wait)
      if (wait > 0) continue
      if (attempt?.failures || state === 'missing' || state === 'stale' || state === 'unknown') urgent.push(code)
      else routine.push(code)
    }
    return { delay, phase, codes: urgent.concat(routine) }
  }

  const refreshStatus = ref<RefreshStatus>(RefreshStatus.Idle)
  /** 上次刷新时间戳 */
  const lastRefreshTime = ref<number>(0)
  /** 上次刷新日期 - 跨日检测 */
  const lastRefreshDate = ref<string>('')
  /** 视图模式 */
  const viewMode = ref<ViewMode>('table')
  /** 排序字段 */
  const sortField = ref<SortField>('changeRate')
  /** 排序方向 */
  const sortDirection = ref<SortDirection>('desc')
  /** 列配置 */
  const columnConfig = ref<ColumnConfig[]>(initColumnConfig())

  // ===== 飞行中请求去重 =====
  const pendingT1Requests = new Map<string, Promise<FundAllHoldings | null>>()
  const pendingEstimationRequests = new Map<string, Promise<EstimatedHoldings | null>>()

  // ===== 计算属性 =====
  const isLoading = computed(() => refreshStatus.value === RefreshStatus.Loading)
  const fundCount = computed(() => fundCodes.value.length)

  /** T+2 提示标志：首次检测到 T+2 基金时置 true，由页面消费后置 false */
  const t2HintPending = ref(false)

  /** PC 端周期收益缓存 - key 为基金代码 */
  const periodReturnsMap = ref<Map<string, PeriodReturnItem[]>>(new Map())

  /** 获取指定基金的周期收益 */
  function getPeriodReturns(fundCode: string): PeriodReturnItem[] | undefined {
    return periodReturnsMap.value.get(fundCode)
  }

  /** PC 端连续涨跌缓存 - key 为基金代码 */
  const consecutiveDaysMap = ref<Map<string, ConsecutiveInfo>>(new Map())

  /** 获取指定基金的连续涨跌信息 */
  function getConsecutiveDays(fundCode: string): ConsecutiveInfo | null {
    return consecutiveDaysMap.value.get(fundCode) ?? null
  }

  /** 批量获取基金周期收益 + 连续涨跌，结果存入对应 Map */
  async function fetchPeriodReturns(codes: string[]): Promise<void> {
    const map = await fetchFundPeriodReturnsBatch(codes)
    for (const [code, { items, consecutive }] of map) {
      periodReturnsMap.value.set(code, items)
      if (consecutive) consecutiveDaysMap.value.set(code, consecutive)
    }
  }

  /** 获取指定基金的估值数据 */
  function getValuation(fundCode: string): FundValuation | undefined {
    return valuationMap.value.get(fundCode)
  }

  /** 上次刷新是否与本次处于同一基准日（美股 lastClosedDay）。
   *  T+2/QDII 未确认时其 jzrq/gztime 天然落后于今日，无法用内容判"是否跨日"——
   *  改用刷新基准日比对：同基准日=未跨日，推算值可续用防闪烁；跨日则回退重算。 */
  function isSameBaseDayAsLastRefresh(): boolean {
    return !!lastRefreshDate.value && lastRefreshDate.value === getBaseDay()
  }

  // ===== 基金代码增删 =====
  /** 添加基金。name 可选：搜索/识图/目录拿到名称时一并写入 fundNameMap，fundgz 失败也能显示名称。 */
  function addFund(code: string, name?: string): boolean {
    if (!isValidFundCode(code) || fundCodes.value.includes(code)) return false
    fundCodes.value = [...fundCodes.value, code]
    if (name) setFundName(code, name)
    persistFundCodes()
    // 新增即补齐周期收益，避免 PC 列表近1周～近1年整片空白（原先只在 PC 首页挂载时整体拉取）
    void fetchPeriodReturns([code])
    return true
  }

  function removeFund(code: string): void {
    attempts.delete(code)
    removeKey('estimate-study-v1:' + code)
    if (pinRanks.value.has(code)) {
      pinnedCodes.value = pinnedCodes.value.filter(c => c !== code)
      saveJSON(STORAGE_KEYS.PINNED_FUNDS, pinnedCodes.value)
    }
    fundCodes.value = fundCodes.value.filter(c => c !== code)
    persistFundCodes()
  }

  /** 批量添加基金。items 可传 code 字符串或 {code, name} 对象，名称一并写入映射。 */
  function batchAddFunds(items: (string | { code: string; name?: string })[]): number {
    const seen = new Set(fundCodes.value)
    const valid = []
    const names = { ...fundNameMap.value }
    for (const item of items) {
      const code = typeof item === 'string' ? item : item.code
      if (!isValidFundCode(code) || seen.has(code)) continue
      seen.add(code)
      valid.push({ code })
      if (typeof item !== 'string' && item.name) names[code] = item.name
    }
    if (!valid.length) return 0
    fundCodes.value = [...seen]
    fundNameMap.value = names
    saveJSON(STORAGE_KEYS.FUND_NAMES, names)
    persistFundCodes()
    // 批量新增同样立即补齐周期收益
    if (valid.length) void fetchPeriodReturns(valid.map(v => v.code))
    return valid.length
  }

  /** 写入基金名称（非空才写，触发响应式更新）。多源填充：搜索/目录/估值/fundgz 均可调。 */
  function setFundName(code: string, name: string): void {
    if (!name || fundNameMap.value[code] === name) return
    fundNameMap.value = { ...fundNameMap.value, [code]: name }
    saveJSON(STORAGE_KEYS.FUND_NAMES, fundNameMap.value)
    if (fundCodes.value.includes(code)) markChanged()
  }

  /** 取基金名称（兜底，不含估值接口实时 name）。 */
  function getFundName(code: string): string {
    return fundNameMap.value[code] ?? ''
  }

  /** 解析显示用基金名称：优先估值接口实时 name（跳过"基金(code)"占位符），回退 fundNameMap，再回退 code。
   *  所有 UI 显示基金名的位置统一走此方法，保证 fundgz 失败时也能显示真名。 */
  function resolveFundName(code: string): string {
    const raw = getValuation(code)?.name ?? ''
    if (raw && !raw.startsWith('基金(')) return raw
    return getFundName(code) || code
  }

  /** 判定是否为占位名 fundgz 失败时生成的"基金(code)"，占位名不算真名，不写入映射。 */
  function stripPlaceholderName(name: string | undefined, code: string): string {
    if (!name) return ''
    if (name === `基金(${code})`) return ''
    return name
  }

  // ===== 持久化 =====
  function restoreFundCodes(): void {
    const codes = loadJSON<string[]>(STORAGE_KEYS.FUND_CODES, [])
    fundCodes.value = codes.filter(c => isValidFundCode(c))
    const pins = loadJSON<unknown>(STORAGE_KEYS.PINNED_FUNDS, [])
    const known = new Set(fundCodes.value)
    pinnedCodes.value = Array.isArray(pins) ? [...new Set(pins.filter(code => known.has(code)))] : []
  }

  /** 恢复基金名称映射（启动预热，避免列表首屏只剩"基金(code)"） */
  function restoreFundNames(): void {
    fundNameMap.value = loadJSON<Record<string, string>>(STORAGE_KEYS.FUND_NAMES, {})
  }

  function persistFundCodes(): void {
    saveJSON(STORAGE_KEYS.FUND_CODES, fundCodes.value)
    markChanged()
  }

  /** 恢复双全局缓存（跨日校验）；
   *  localStorage 存的是普通对象，需转回 Map。
   *  - prevDay（昨日收盘）：基准日校验（美股 lastClosedDay，baseDay 变化=全球跨日）
   *  - realtime（今日实时）：用 A股当前交易日校验（非 baseDay）。实时数据属于当日市场，
   *    清晨美股基准日未翻篇时 baseDay 不变，会把昨日 A股实时值误当今日恢复→手机端后台冻结
   *    后次日恢复显示异常。改用 A股当前交易日（交易日=今日，非交易日=上一交易日）校验，
   *    过期则丢弃内存恢复并清 localStorage，强制 loop 重拉。 */
  function restoreStockCaches(): void {
    const baseDay = getBaseDay()
    const prevDate = loadString(STORAGE_KEYS.STOCK_PREV_DAY_DATE)
    if (prevDate === baseDay) {
      const raw = loadJSON<Record<string, StockQuoteInfo> | null>(STORAGE_KEYS.STOCK_PREV_DAY_CACHE, null)
      stockPrevDayCache.value = raw ? new Map(Object.entries(raw)) : new Map()
    } else {
      // 过期：清 localStorage 避免下次仍读到旧值（内存本就空，loop 重拉）
      removeKey(STORAGE_KEYS.STOCK_PREV_DAY_CACHE)
      removeKey(STORAGE_KEYS.STOCK_PREV_DAY_DATE)
    }
    const rtDate = loadString(STORAGE_KEYS.STOCK_REALTIME_DATE)
    if (rtDate) {
      const raw = loadJSON<Record<string, StockQuoteInfo> | null>(STORAGE_KEYS.STOCK_REALTIME_CACHE, null)
      if (raw) {
        // 逐条按其所属市场的「当前交易日」校验：realtime 缓存是 A/HK/US/海外混存的扁平 Map，
        // 各市场交易日不同步（美股周五实时在北京周六仍有效），不能用单一 A 股口径全局判。
        // 仅保留 date 仍等于该市场当前交易日的条目；旧交易日数据丢弃，交 loop 重取/写 closed。
        // ⚠️ 必须逐条：旧实现用单个 STOCK_REALTIME_DATE 戳判定，非交易日回退到上一交易日导致
        //    周五实时在周六被误判有效（stored===rtDay）而整体恢复，显示周五涨跌——跨日显示异常根因。
        const days = new Map<string, string>()
        const kept = new Map<string, StockQuoteInfo>()
        let changed = false
        for (const [code, info] of Object.entries(raw)) {
          if (!info || !realtimeEntryStillValid(info, days)) { changed = true; continue }
          kept.set(code, info)
        }
        stockRealtimeCache.value = kept
        // 有过期条目被丢弃：落盘缓存已与实际保留集不一致，立即写回（清空则删 key），避免下次又恢复旧值
        if (changed) persistStockRealtimeCache()
      } else {
        stockRealtimeCache.value = new Map()
        removeKey(STORAGE_KEYS.STOCK_REALTIME_CACHE)
        removeKey(STORAGE_KEYS.STOCK_REALTIME_DATE)
      }
    } else {
      stockRealtimeCache.value = new Map()
    }
  }

  /** 判定单条 realtime 缓存是否仍属于「其市场的当前交易日」（有效则保留，否则丢弃）。
   *  各市场交易日独立计算：美股周五实时在北京周六 currentTradingDay('US')=Friday 仍有效。
   *  closed 占位（休盘 changeRate=null date=null）一律保留——loop 写入的当日休市标记无需过期。
   *  缺 market/date 且非 closed 的（异常数据）视为过期丢弃。 */
  function realtimeEntryStillValid(info: StockQuoteInfo, days: Map<string, string>): boolean {
    if (info.closed) return true
    if (!info.market) return false
    const tz = stockMarketToTz(info.market)
    // 仅在同一轮同步扫描中复用市场日期，下一轮重新判定跨日。
    let curTd = days.get(tz)
    if (!curTd) {
      curTd = resolveMarketTradingDays(tz).currentTradingDay
      days.set(tz, curTd)
    }
    return !!info.date && info.date === curTd
  }

  /** 实时缓存的归属交易日：交易日=今日，非交易日=上一交易日（实时数据属于最近/当前交易日）。 */
  function getRealtimeCacheDay(): string {
    return isCnTradingDay() ? getTodayStr() : getPreviousTradingDay()
  }

  function persistStockPrevDayCache(): void {
    // Map 不能直接 JSON.stringify（会丢 entries 落盘成 '{}'）；先摊成普通对象，
    // restoreStockCaches 再用 Object.entries 读回。否则缓存形同未存，每次刷新都全量重拉。
    const obj: Record<string, StockQuoteInfo> = {}
    for (const [code, info] of stockPrevDayCache.value) obj[code] = info
    saveJSON(STORAGE_KEYS.STOCK_PREV_DAY_CACHE, obj)
    saveString(STORAGE_KEYS.STOCK_PREV_DAY_DATE, getBaseDay())
  }

  function persistStockRealtimeCache(): void {
    // 同上：Map 需摊成普通对象再落盘，避免序列化成 '{}' 丢失实时缓存。
    // 日期戳用 A股当前交易日（非 baseDay）：实时数据属于当日市场，baseDay 在北京清晨
    // 美股未翻篇时不变化，会让昨日 A股实时值被当今日恢复（手机端次日显示异常）。
    const obj: Record<string, StockQuoteInfo> = {}
    for (const [code, info] of stockRealtimeCache.value) obj[code] = info
    saveJSON(STORAGE_KEYS.STOCK_REALTIME_CACHE, obj)
    saveString(STORAGE_KEYS.STOCK_REALTIME_DATE, getRealtimeCacheDay())
  }

  /** 恢复 T+2 推算估值涨跌幅缓存（重启首屏预热）。
   *  日期戳用美股基准日（getBaseDay）：推算值基于持仓股票昨收加权，昨收缓存按 baseDay 校验，
   *  口径必须一致——baseDay 变化（全球跨日）即昨收已失效，推算值也应丢弃重算。
   *  seedFromCache 据此恢复 T+2 未确认基金的 gszzl，避免重启后长时间 --（要等 loop 重算）。 */
  function restoreEstimatedGszzlMap(): void {
    const date = loadString(STORAGE_KEYS.ESTIMATED_GSZZL_DATE)
    if (date !== getBaseDay()) {
      // 过期（跨日）：清盘避免下次仍读旧值，内存留空让 recompute 重算
      removeKey(STORAGE_KEYS.ESTIMATED_GSZZL_CACHE)
      removeKey(STORAGE_KEYS.ESTIMATED_GSZZL_DATE)
      return
    }
    const raw = loadJSON<Record<string, number> | null>(STORAGE_KEYS.ESTIMATED_GSZZL_CACHE, null)
    if (raw && typeof raw === 'object') {
      estimatedGszzlMap.value = new Map(Object.entries(raw))
    }
  }

  /** 持久化 T+2 推算估值涨跌幅（摊成普通对象，带美股基准日戳）。
   *  recompute 算出新推算值后调用，供下次重启 seedFromCache 恢复。 */
  function persistEstimatedGszzlMap(): void {
    const obj: Record<string, number> = {}
    for (const [code, gszzl] of estimatedGszzlMap.value) obj[code] = gszzl
    saveJSON(STORAGE_KEYS.ESTIMATED_GSZZL_CACHE, obj)
    saveString(STORAGE_KEYS.ESTIMATED_GSZZL_DATE, getBaseDay())
  }

  /** 恢复推算持仓缓存（重启首屏预热）。
   *  recompute 依赖持仓算 gszzl/realtimeGszzl，无持仓则算不出 → 首屏 --。恢复后配合已恢复的
   *  股票涨跌缓存即可立即 recompute 出值。日期戳用今日（北京自然日，与 getEstimatedHoldings 缓存校验一致）。
   *  ⚠️ EstimatedHoldings 的 stockQuoteMap(Map)/stockQuotesReady(Promise)/holdingsEnrichedReady(Promise)
   *  不可序列化，落盘时已丢；恢复后这些字段为 undefined——recompute 不需要它们（只用 holdings 的 ratio）。 */
  function restoreEstimatedHoldingsCache(): void {
    const date = loadString(STORAGE_KEYS.ESTIMATED_HOLDINGS_DATE)
    if (date !== getTodayStr()) {
      removeKey(STORAGE_KEYS.ESTIMATED_HOLDINGS_CACHE)
      removeKey(STORAGE_KEYS.ESTIMATED_HOLDINGS_DATE)
      return
    }
    const raw = loadJSON<Record<string, { data: EstimatedHoldings; cachedDate: string }> | null>(STORAGE_KEYS.ESTIMATED_HOLDINGS_CACHE, null)
    if (raw && typeof raw === 'object') {
      const map = new Map<string, EstimatedCacheEntry>()
      for (const [code, entry] of Object.entries(raw)) {
        if (entry?.data?.holdings?.length) {
          // 不可序列化字段恢复为 undefined（落盘时已丢，recompute 不需要）
          entry.data.stockQuoteMap = undefined
          entry.data.stockQuotesReady = undefined
          entry.data.holdingsEnrichedReady = undefined
          map.set(code, { data: entry.data, cachedDate: date })
        }
      }
      estimatedHoldingsCache.value = map
    }
  }

  /** 持久化推算持仓缓存（摊成普通对象，带今日戳）。
   *  getEstimatedHoldings 取到/补全后调用，供下次重启恢复。 */
  function persistEstimatedHoldingsCache(): void {
    const obj: Record<string, { data: EstimatedHoldings; cachedDate: string }> = {}
    for (const [code, entry] of estimatedHoldingsCache.value) {
      // 落盘时丢弃不可序列化字段（stockQuoteMap/Ready/EnrichedReady），JSON.stringify 自动忽略 Promise，
      // 但 Map 会序列化成 {}（空），显式置空更清晰
      const data: EstimatedHoldings = {
        ...entry.data,
        stockQuoteMap: undefined,
        stockQuotesReady: undefined,
        holdingsEnrichedReady: undefined,
      }
      obj[code] = { data, cachedDate: entry.cachedDate }
    }
    saveJSON(STORAGE_KEYS.ESTIMATED_HOLDINGS_CACHE, obj)
    saveString(STORAGE_KEYS.ESTIMATED_HOLDINGS_DATE, getTodayStr())
  }

  /** 恢复盘中分时点缓存（仅当日写入有效，跨日丢弃重生成，避免首屏缩略图空白） */
  function restoreIntradayMap(): void {
    if (loadString(STORAGE_KEYS.INTRADAY_MAP_DATE) !== getTodayStr()) return
    const raw = loadJSON<Record<string, IntradayPoint[]> | null>(STORAGE_KEYS.INTRADAY_MAP, null)
    if (raw && typeof raw === 'object') intradayMap.value = raw
  }

  /** 持久化盘中分时点（带当日戳，供下次启动预热） */
  function persistIntradayMap(): void {
    saveJSON(STORAGE_KEYS.INTRADAY_MAP, intradayMap.value)
    saveString(STORAGE_KEYS.INTRADAY_MAP_DATE, getTodayStr())
  }

  // ===== merge：股票涨跌写入全局缓存 + 触发 recompute =====

  /** 将股票昨日收盘 Map 合并进 stockPrevDayCache（双 key：原始码 + 归一化码），触发 recompute */
  async function mergeStockQuotesToCache(
    quoteMap: Map<string, StockQuoteInfo>,
    holdings: { stockCode: string }[],
  ): Promise<void> {
    if (quoteMap.size === 0) return
    const merged = new Map(stockPrevDayCache.value)
    for (const [code, info] of quoteMap) {
      // 有涨跌 或 休盘(closed) 才写入；取不到(changeRate=null 且非休盘)的不写缓存，
      // 下轮由 collectMissing 重新收集重试（不判 failed 永久跳过——取不到可能是临时网络/代理问题）
      if (info.changeRate != null || info.closed) merged.set(code, info)
    }
    // 双 key：同时用原始代码写入，确保后续按原始码匹配
    for (const h of holdings) {
      const { code: normalizedCode } = normalizeStockCodeTencent(h.stockCode)
      const info = merged.get(normalizedCode) ?? merged.get(h.stockCode)
      if (info) merged.set(h.stockCode, info)
    }
    stockPrevDayCache.value = merged
    persistStockPrevDayCache()
    // 数据变化立即重算持有这些股票的基金涨跌幅（事件驱动）
    await recomputeFundsForStocks(quoteMap.keys())
  }

  /** 将股票实时 Map 合并进 stockRealtimeCache（双 key），触发 recompute */
  async function mergeRealtimeToCache(
    quoteMap: Map<string, StockQuoteInfo>,
    holdings: { stockCode: string }[],
  ): Promise<void> {
    if (quoteMap.size === 0) return
    const merged = new Map(stockRealtimeCache.value)
    for (const [code, info] of quoteMap) {
      // 有涨跌 或 休盘(closed) 都写入；休盘覆盖 stale 周五数据，避免休市日实时列显旧值
      if (info.changeRate != null || info.closed) merged.set(code, info)
    }
    for (const h of holdings) {
      const { code: normalizedCode } = normalizeStockCodeTencent(h.stockCode)
      const info = merged.get(normalizedCode) ?? merged.get(h.stockCode)
      if (info) merged.set(h.stockCode, info)
    }
    stockRealtimeCache.value = merged
    persistStockRealtimeCache()
    await recomputeFundsForStocks(quoteMap.keys())
  }

  // ===== recompute：事件驱动重算受影响基金 =====

  /** 找出持有指定股票的 T+1/T+2 基金（数据变化时定向重算）。
   *  T+1/T+2 均取 estimatedHoldingsCache（推算持仓：季报前十大+全量报告按比例缩放+优化器约束），
   *  使实时胶囊与 T+2 同口径。T+1 的 gszzl 主数值仍由 fundgz 驱动，不在此推算（见 recomputeFundsForStocks 守卫）。
   *  全量持仓（t1HoldingsCache）仅用于持仓透视表展示，不喂胶囊。 */
  function fundsHoldingStocks(stockCodes: Iterable<string>): Map<string, EstimatedHoldingItem[]> {
    const targetCodes = new Set<string>()
    for (const sc of stockCodes) targetCodes.add(sc)
    const result = new Map<string, EstimatedHoldingItem[]>()
    const today = getTodayStr()
    for (const fundCode of fundCodes.value) {
      const v = valuationMap.value.get(fundCode)
      if (!v) continue
      const isT2 = v.delayDays === 2  // T+2 即可（确认后 isEstimated=false 也需重算 realtimeGszzl）
      const isT1 = v.delayDays === 1  // T+1 也参与：持仓股票实时加权 → 实时胶囊
      if (!isT2 && !isT1) continue
      // T+1/T+2 统一取推算持仓，胶囊口径一致
      const cached = estimatedHoldingsCache.value.get(fundCode)
      const holdings: EstimatedHoldingItem[] | null =
        cached && cached.cachedDate === today ? cached.data.holdings : null
      if (!holdings) continue
      const hasTarget = holdings.some(h => {
        const nc = normalizeStockCodeTencent(h.stockCode).code
        return targetCodes.has(nc) || targetCodes.has(h.stockCode)
      })
      if (hasTarget) result.set(fundCode, holdings)
    }
    return result
  }

  /** 持仓涨跌数据变化后，立即重算持有这些股票的基金估值（gszzl 昨日收盘 + realtimeGszzl 实时） */
  async function recomputeFundsForStocks(stockCodes: Iterable<string>): Promise<void> {
    const settingsStore = useSettingsStore()
    const predictionEnabled = settingsStore.enablePrediction
    const days = new Map<string, string>()
    const affectedFunds = fundsHoldingStocks(stockCodes)
    for (const [fundCode, holdings] of affectedFunds) {
      const v = valuationMap.value.get(fundCode)
      if (!v) continue
      // 昨日收盘加权 → gszzl（仅 T+2 未确认 isEstimated 时推算；已确认则保留确认值，不被持仓推算覆盖）。
      // ⚠️ 必须卡 delayDays===2：T+1 盘中 isEstimated=true，若进此块会用持仓昨收加权覆盖 fundgz 给的 gszzl，
      //    并污染 estimatedGszzlMap（喂 T+2 防闪烁）。T+1 的 gszzl（今日涨跌幅）恒由 fundgz 驱动，不受持仓股票影响；
      //    T+1 的「实时」胶囊走下面 realtime 块，持仓底数已与 T+2 同取 estimatedHoldingsCache（推算持仓）。
      if (v.delayDays === 2 && v.isEstimated) {
        const estimate = portfolioEstimate(holdings, stockPrevDayCache.value)
        if (estimate) {
          const gszzl = estimate.rate
          v.estimateCoverage = estimate.coverage
          v.rateMissing = false
          v.gszzl = gszzl
          v.rateSource = '持仓'
          if (v.dwjz > 0) v.gz = v.dwjz * (1 + gszzl / 100)
          estimatedGszzlMap.value.set(fundCode, gszzl)
          persistEstimatedGszzlMap()
        } else if (v.rateSource === '持仓' || estimatedGszzlMap.value.has(fundCode)) {
          estimatedGszzlMap.value.delete(fundCode)
          persistEstimatedGszzlMap()
          v.rateMissing = true
          v.gszzl = 0
          v.gz = 0
          delete v.estimateCoverage
          delete v.rateSource
        }
      }
      // 实时加权 → realtimeGszzl（头部胶囊）。确认后也推算——实时估算是独立展示需求。
      // 胶囊标签统一为「实时」（持仓股票实时加权推算）；后端仍按确认类型区分计算口径：
      //   - 当日确认（原 T+1）：基金有 fundgz 官方盘中估值作主值，胶囊是持仓股票实时加权
      //   - 次日确认（原 T+2）：无盘中估值，胶囊是唯一实时推算（今日市场数据，美股含盘前/盘中/盘后）
      // enablePrediction=false 时不做实时加权推算（持仓股行情照拉，喂 T+2 主估值与持仓表涨跌列；
      //   仅不产 realtimeGszzl 胶囊），用户不关注实时可关闭省计算。
      if (!predictionEnabled) {
        valuationMap.value.set(fundCode, v) // 触发响应式
        continue
      }
      const rtLabel = '实时'
      const realtimeMapForFund = new Map<string, StockQuoteInfo>()
      let allClosed = holdings.length > 0
      for (const h of holdings) {
        const nc = normalizeStockCodeTencent(h.stockCode).code
        const info = stockRealtimeCache.value.get(nc) ?? stockRealtimeCache.value.get(h.stockCode)
        if (info?.closed) continue
        allClosed = false
        if (!info) continue
        // 加权前按其所属市场当前交易日校验 date：丢弃旧交易日数据（防跨日过期清理漏网时旧涨跌被加权显示）。
        // 各市场独立判定（美股周五实时在周六仍有效）。closed 占位（休盘 changeRate=null）本就不进加权。
        if (info.changeRate == null) continue
        if (!realtimeEntryStillValid(info, days)) continue
        realtimeMapForFund.set(h.stockCode, info)
      }
      const live = portfolioEstimate(holdings, realtimeMapForFund)
      v.realtimeCoverage = live?.coverage
      const rtGszzl = live?.rate
      if (rtGszzl != null) {
        v.realtimeGszzl = rtGszzl
        v.realtimeSource = rtLabel
        v.realtimeUpdatedAt = beijingNow().format('HH:mm')
      } else if (allClosed) {
        // 仅在每只持仓都明确休市时显示休盘。
        v.realtimeGszzl = 0
        v.realtimeSource = '休盘'
        v.realtimeUpdatedAt = beijingNow().format('HH:mm')
      } else {
        delete v.realtimeGszzl
        delete v.realtimeSource
        delete v.realtimeUpdatedAt
      }
      valuationMap.value.set(fundCode, v) // 触发响应式
      // 同步落盘本基金最新估值（含 recompute 写入的 realtimeGszzl/推算 gszzl）到 FUND_CACHE，
      // 供下次重启 seedFromCache 恢复实时胶囊 + T+2 今日涨跌。saveCache 自带 2s 防抖，高频 recompute 不疯狂 IO。
      // fundName/info 从已有缓存条目取（无则用 fundNameMap/空），避免 recompute 里重复解析名称。
      // ⚠️ 跨日守卫：v 可能仍带昨日确认数据（valuationMap 不参与跨日清理）。无条件盖今日 cachedDate
      //    会把过期估值「洗白」成今日缓存——seedFromCache 只校验 cachedDate，重启后 stale 值被当今日
      //    数据 seed 回内存，刷新页面也修不好，形成自延续闭环（旧版只有清缓存能打破）。
      //    非当日数据跳过落盘，内存照常展示，等下一轮 refreshAllValuations 拉到新值再写。
      //    T+2/QDII 未确认例外：其 jzrq/gztime 天然落后于今日，但 recompute 刚写入的推算 gszzl/
      //    realtimeGszzl 正是当日值，按日期判会永远存不进缓存 → 重启首屏胶囊长时间空白。
      const isFreshT2Estimate = v.delayDays === 2 && v.isEstimated && isSameBaseDayAsLastRefresh()
      if (!isValuationFresh(v) && !isFreshT2Estimate) continue
      const cs = useCacheStore()
      const existing = cs.getCache(fundCode)
      cs.saveCache({
        fundCode,
        fundName: existing?.fundName || getFundName(fundCode) || '',
        valuation: v,
        info: existing?.info ?? null,
        cachedAt: Date.now(),
        cachedDate: getTodayStr(),
      })
    }
    // ⚠️ ref<Map>.set() 不触发 Vue 响应式。recompute 改了 valuationMap 后必须整体重新赋值，
    // 首页 fundRows（读 valuationMap.value）才会重算显示最新 gszzl/realtimeGszzl。
    // 旧实现只 .set() 不触发，靠定时刷新兜底刷新——重启首屏/loop 实时更新都延迟。
    valuationMap.value = new Map(valuationMap.value)
  }

  /** 启动恢复缓存后，用已恢复的 stockPrevDayCache/stockRealtimeCache + estimatedHoldingsCache
   *  立即重算所有基金的 gszzl/realtimeGszzl——重启首屏即有值，不等 service loop 第一轮取数。
   *  collectMissingStocks 的反面：loop 是"收集缺失股→取数→merge→recompute"，此处缓存已在内存，
   *  直接把所有持仓股 code 喂 recompute 即可（recompute 内部按缓存有无加权，无缓存的股跳过）。 */
  function recomputeAllFromCache(): void {
    const allStockCodes = new Set<string>()
    const today = getTodayStr()
    for (const [, entry] of estimatedHoldingsCache.value) {
      if (entry.cachedDate !== today) continue
      for (const h of entry.data.holdings) {
        allStockCodes.add(h.stockCode)
        allStockCodes.add(normalizeStockCodeTencent(h.stockCode).code)
      }
    }
    if (allStockCodes.size === 0) return
    void recomputeFundsForStocks(allStockCodes)
  }

  // ===== 推算持仓取数（带缓存+LRU+去重）=====

  /** 获取推算持仓（带缓存+LRU淘汰+飞行中请求去重）。fetchStockQuotes 由 service 注入。 */
  function getEstimatedHoldings(
    fundCode: string,
    fetchStockQuotes: FetchStockQuotes,
    preloaded?: PingzhongPreloaded,
  ): Promise<EstimatedHoldings | null> {
    const today = getTodayStr()
    const cached = estimatedHoldingsCache.value.get(fundCode)
    if (cached && cached.cachedDate === today) return Promise.resolve(cached.data)

    const pending = pendingEstimationRequests.get(fundCode)
    if (pending) return pending

    const promise = (async (): Promise<EstimatedHoldings | null> => {
      try {
        const est = await fetchEstimatedHoldings(fundCode, undefined, fetchStockQuotes, preloaded)
        if (est) {
          lruSet(estimatedHoldingsCache.value, fundCode, { data: est, cachedDate: today }, MAX_ESTIMATED_CACHE)
          persistEstimatedHoldingsCache()  // 落盘供下次重启恢复（recompute 依赖持仓算 gszzl/realtimeGszzl）
          // 推算过程已拉取的股票行情写入全局缓存，避免重复请求
          if (est.stockQuoteMap && est.stockQuoteMap.size > 0) {
            void mergeStockQuotesToCache(est.stockQuoteMap, est.holdings)
          }
          // 后台 Yahoo 涨跌完成（持仓已先展示）后，异步填充全局缓存并刷新估值
          if (est.stockQuotesReady) {
            est.stockQuotesReady.then(() => {
              if (est.stockQuoteMap && est.stockQuoteMap.size > 0) {
                void mergeStockQuotesToCache(est.stockQuoteMap, est.holdings)
              }
            }).catch(() => { /* 静默 */ })
          }
          // 后台 pingzhong 市场补全完成（首页 bootstrap 异步路径）：补全改了 holdings 的 emMarketCode，
          // 需写回缓存 + 触发 recompute，让被误判的海外股（如韩股 000660）改走 Yahoo 正确取数。
          if (est.holdingsEnrichedReady) {
            est.holdingsEnrichedReady.then(() => {
              try {
                // 写回补全后的持仓（覆盖首屏占位的错误市场缓存），供下一轮 collectMissingStocks 按新 emCode 分流
                lruSet(estimatedHoldingsCache.value, fundCode, { data: est, cachedDate: getTodayStr() }, MAX_ESTIMATED_CACHE)
                persistEstimatedHoldingsCache()  // 补全后落盘，下次重启恢复的是补全后版本
                // 清掉按错误深市 key 写入的脏涨跌缓存（若有），避免 recompute 仍取到旧误判值
                for (const h of est.holdings) {
                  const nc = normalizeStockCodeTencent(h.stockCode).code
                  if (stockRealtimeCache.value.has(nc)) stockRealtimeCache.value.delete(nc)
                  if (stockPrevDayCache.value.has(nc)) stockPrevDayCache.value.delete(nc)
                }
                // 触发重算：被改市场的股重新进 collect 分流（韩股→overseas→Yahoo），取数后 recompute 回填
                void recomputeFundsForStocks(est.holdings.map(h => h.stockCode))
              } catch { /* 静默 */ }
            }).catch(() => { /* 静默 */ })
          }
        }
        return est
      } finally {
        pendingEstimationRequests.delete(fundCode)
      }
    })()

    pendingEstimationRequests.set(fundCode, promise)
    return promise
  }

  /** 获取 T+1 基金全量持仓（带缓存+去重），供 loop 预加载 */
  function getT1Holdings(fundCode: string): Promise<FundAllHoldings | null> {
    const today = getTodayStr()
    const cached = t1HoldingsCache.value.get(fundCode)
    if (cached && cached.cachedDate === today) return Promise.resolve(cached.data)

    const pending = pendingT1Requests.get(fundCode)
    if (pending) return pending

    const promise = (async (): Promise<FundAllHoldings | null> => {
      try {
        // 占比：优先东财移动端 API（含代码+名称+占比），失败回退 pingzhong（仅代码、占比0）
        let result = await fetchTop10FromMobileApi(fundCode)
        if (!result || result.holdings.length === 0) {
          result = await fetchTop10FromPingzhong(fundCode)
        }
        if (result) {
          lruSet(t1HoldingsCache.value, fundCode, { data: result, cachedDate: today }, MAX_ESTIMATED_CACHE)
        }
        return result
      } finally {
        pendingT1Requests.delete(fundCode)
      }
    })()

    pendingT1Requests.set(fundCode, promise)
    return promise
  }

  /** 将已取到的 T+1 全量持仓写入缓存（供 service loop collectMissingStocks 收集股票代码）。
   *  详情页 fund-detail-pane 自行 fetchFundAllHoldings 后调此写入，保证 loop 能收集到该基金持仓股。 */
  function setT1Holdings(fundCode: string, data: FundAllHoldings): void {
    const today = getTodayStr()
    lruSet(t1HoldingsCache.value, fundCode, { data, cachedDate: today }, MAX_ESTIMATED_CACHE)
  }

  /** 将补全后的推算持仓写回 estimatedHoldingsCache（详情页读缓存命中空 emCode 时主动补全后写回）。
   *  data.holdings 与缓存内为同一份引用，补全就地改后调用此方法覆盖缓存条目，下次命中即补全后版本。 */
  function setEstimatedHoldingsCache(fundCode: string, data: EstimatedHoldings): void {
    const today = getTodayStr()
    lruSet(estimatedHoldingsCache.value, fundCode, { data, cachedDate: today }, MAX_ESTIMATED_CACHE)
    persistEstimatedHoldingsCache()  // 详情页补全后落盘，下次重启恢复补全后版本
  }

  // ===== collectMissing：供 service 收集缺失股（三档分流）=====

  /** 收集所有 T+1/T+2 基金持仓中"收盘缓存缺失"的股票，按三档分流 */
  function collectMissingStocks(): { aStock: StockEntry[]; hkStock: StockEntry[]; usStock: StockEntry[]; overseas: StockEntry[] } {
    const today = getTodayStr()
    const aStockMap = new Map<string, StockEntry>()
    const hkStockMap = new Map<string, StockEntry>()
    const usStockMap = new Map<string, StockEntry>()
    const overseasMap = new Map<string, StockEntry>()

    for (const code of fundCodes.value) {
      const v = valuationMap.value.get(code)
      if (!v) continue
      const isT2 = v.delayDays === 2  // T+2 确认后(isEstimated=false)仍取持仓涨跌——持仓表展示是独立需求，美股盘中海外股实时在变；不再用 isEstimated 过滤（确认后 collect 会跳过导致持仓全空）
      const isT1 = v.delayDays === 1
      if (!isT2 && !isT1) continue
      // T+1/T+2 统一取推算持仓（胶囊口径一致）；全量持仓 t1HoldingsCache 仅用于透视表
      const estCached = estimatedHoldingsCache.value.get(code)
      const holdings = estCached && estCached.cachedDate === today ? estCached.data.holdings : null
      if (!holdings) continue
      for (const h of holdings) {
        const { code: normalizedCode } = normalizeStockCodeTencent(h.stockCode)
        const cached = stockPrevDayCache.value.get(normalizedCode)
        // 已缓存有值 / 休盘(closed) → 跳过不重复拉。
        // ⚠️ 取不到的股不写缓存、不判 failed——每轮重新收集重试。取不到可能是代理波动/网络抖动/
        // 临时无数据，不该"判死刑"永久跳过（旧 failed 机制会导致当天再也拿不到收盘值）。
        // em-close 一轮处理 A→HK→US 全组（非只取第一组），故死股重试不阻塞后序组推进。
        if (cached && (cached.changeRate != null || cached.closed)) continue
        const entry: StockEntry = { stockCode: h.stockCode, emMarketCode: h.emMarketCode, stockName: h.stockName }
        const market: StockMarket = classifyShare(h.emMarketCode, normalizedCode)
        if (market === 'A') aStockMap.set(normalizedCode, entry)
        else if (market === 'HK') hkStockMap.set(normalizedCode, entry)
        else if (market === 'US') usStockMap.set(normalizedCode, entry)
        else overseasMap.set(normalizedCode, entry)
      }
    }
    return {
      aStock: Array.from(aStockMap.values()),
      hkStock: Array.from(hkStockMap.values()),
      usStock: Array.from(usStockMap.values()),
      overseas: Array.from(overseasMap.values()),
    }
  }

  /** 收集所有 T+1/T+2 基金持仓中的"非 A/HK"股全量（realtime 每轮全量刷新用） */
  function collectOverseasAll(): StockEntry[] {
    const today = getTodayStr()
    const map = new Map<string, StockEntry>()
    for (const code of fundCodes.value) {
      const v = valuationMap.value.get(code)
      if (!v) continue
      const isT2 = v.delayDays === 2  // T+2 确认后(isEstimated=false)仍取持仓涨跌——持仓表展示是独立需求，美股盘中海外股实时在变；不再用 isEstimated 过滤（确认后 collect 会跳过导致持仓全空）
      const isT1 = v.delayDays === 1
      if (!isT2 && !isT1) continue
      // T+1/T+2 统一取推算持仓（胶囊口径一致）；全量持仓 t1HoldingsCache 仅用于透视表
      const estCached = estimatedHoldingsCache.value.get(code)
      const holdings = estCached && estCached.cachedDate === today ? estCached.data.holdings : null
      if (!holdings) continue
      for (const h of holdings) {
        const { code: normalizedCode } = normalizeStockCodeTencent(h.stockCode)
        // realtime 东财线只含 A/HK；美股+海外全走 Yahoo
        if (classifyShare(h.emMarketCode, normalizedCode) === 'A') continue
        if (classifyShare(h.emMarketCode, normalizedCode) === 'HK') continue
        map.set(normalizedCode, { stockCode: h.stockCode, emMarketCode: h.emMarketCode, stockName: h.stockName })
      }
    }
    return Array.from(map.values())
  }

  /** 收集所有 T+1/T+2 基金持仓中的 A/HK 股全量（realtime 每轮全量刷新用，不跳过已缓存）。
   *  与 collectOverseasAll 对称：collectMissingStocks 会跳过已缓存的股（用于收盘补缺失），
   *  但实时刷新需全量重拉（实时价在变 / 收盘后取定格值），故单独收集不跳过。 */
  function collectAHkAll(): StockEntry[] {
    const today = getTodayStr()
    const map = new Map<string, StockEntry>()
    for (const code of fundCodes.value) {
      const v = valuationMap.value.get(code)
      if (!v) continue
      const isT2 = v.delayDays === 2  // T+2 确认后(isEstimated=false)仍取持仓涨跌——持仓表展示是独立需求，美股盘中海外股实时在变；不再用 isEstimated 过滤（确认后 collect 会跳过导致持仓全空）
      const isT1 = v.delayDays === 1
      if (!isT2 && !isT1) continue
      // T+1/T+2 统一取推算持仓（胶囊口径一致）；全量持仓 t1HoldingsCache 仅用于透视表
      const estCached = estimatedHoldingsCache.value.get(code)
      const holdings = estCached && estCached.cachedDate === today ? estCached.data.holdings : null
      if (!holdings) continue
      for (const h of holdings) {
        const { code: normalizedCode } = normalizeStockCodeTencent(h.stockCode)
        const m = classifyShare(h.emMarketCode, normalizedCode)
        if (m !== 'A' && m !== 'HK') continue  // 只 A/HK（美股海外走 Yahoo）
        map.set(normalizedCode, { stockCode: h.stockCode, emMarketCode: h.emMarketCode, stockName: h.stockName })
      }
    }
    return Array.from(map.values())
  }

  // ===== 估值刷新（UI 用，带防闪烁） =====

  /** 请求单只基金估值（写 valuationMap + 更新盘中分时） */
  async function fetchValuation(fundCode: string): Promise<FundValuation | null> {
    const day = getTodayStr()
    attempts.set(fundCode, { at: Date.now(), failures: 0 })
    const data = await getFundValuation(fundCode, getFundType, currentPortfolioRate)
    const existing = valuationMap.value.get(fundCode)
    if (day !== getTodayStr() || !fundCodes.value.includes(fundCode)) return null
    if (existing?.navVersion && data?.navVersion && existing.navVersion>data.navVersion) return existing
    if (!data?.verification && existing && !existing.isEstimated && isConfirmationFresh(existing)
      && (data?.isEstimated || (existing.jzrq && data?.jzrq && existing.jzrq > data.jzrq))) return existing
    if (data) {
      valuationMap.value.set(fundCode, data)
      // 多源填充名称：fundgz 成功才有真名，写回映射供 fundgz 失败时兜底
      const realName = stripPlaceholderName(data.name, fundCode)
      if (realName) setFundName(fundCode, realName)
      updateIntradayPoints(fundCode, data)
      // 预取推算持仓：添加基金路径只调 fetchValuation（拿 fundgz/lsjz/delayDays），不触发持仓拉取——
      // 而 service loop 的 collect* 只读 estimatedHoldingsCache，持仓为空即 continue 跳过该基金，
      // 新基金的重仓股涨跌永远不取 → T+2/QDII 涨跌幅卡 --（其 gszzl 完全靠持仓加权，fundgz 多失败）。
      // 此处补一次预取（与 bootstrap 同链路，自带 LRU+去重，传 noop 不发股票行情请求），持仓就绪后
      // 立即用全局缓存里已有的重仓股涨跌加权一次（recompute 内部按缓存有无加权），不等 loop 心跳唤醒。
      void getEstimatedHoldings(fundCode, async () => new Map())
        .then(est => {
          if (est?.holdings.length) {
            void recomputeFundsForStocks(est.holdings.map(h => h.stockCode))
          }
        })
        .catch(() => { /* 静默：持仓拉取失败由 loop 下轮 collect 兜底 */ })
    }
    return data
  }

  /** 触发持仓股票收盘涨跌预加载（占位 no-op）。
   *  旧项目由详情页触发；新项目改为启动时由 service loop（em-close/yahoo）持续取数，
   *  详情页无需手动触发。保留方法签名供 fund-detail-pane 逻辑不动。 */
  function startStockPreload(): void {
    // no-op：service loop 启动后持续收集持仓股涨跌（collectMissingStocks）
  }

  /** 触发持仓股票实时涨跌取数（占位 no-op）。
   *  旧项目由详情页触发；新项目改为启动时由 em-realtime service loop 持续取数。 */
  function startRealtimeEstimate(): void {
    // no-op：em-realtime service loop 启动后持续刷新实时涨跌
  }

  // 只把同日五分钟内的持仓行情作为对照模型输入。
  function currentPortfolioRate(code: string) {
    const cached = estimatedHoldingsCache.value.get(code)
    if (!cached || cached.cachedDate !== getTodayStr() || !useSettingsStore().enablePrediction) return
    const holdings = cached.data.holdings
    const live = new Map<string, StockQuoteInfo>()
    const now = Date.now()
    for (const h of holdings) {
      const normalized = normalizeStockCodeTencent(h.stockCode).code
      const quote = stockRealtimeCache.value.get(normalized) ?? stockRealtimeCache.value.get(h.stockCode)
      if (!quote?.updatedAt || quote.date !== cached.cachedDate || quote.updatedAt > now || now - quote.updatedAt > 300000) continue
      live.set(h.stockCode, quote)
    }
    const estimate = portfolioEstimate(holdings, live)
    if (estimate && estimate.coverage >= 60) return estimate.rate
  }

  let activeRefresh: Promise<number> | undefined
  let manualRefresh: Promise<number> | undefined

  // 自动刷新共享当前批次。手动点击若遇到旧批次，等它结束后再取一次，避免旧响应回写。
  function refreshAllValuations(force = false, selected?: string[]): Promise<number> {
    if (manualRefresh) return manualRefresh
    if (!force) {
      activeRefresh ??= runRefresh(false, selected).finally(() => { activeRefresh = undefined })
      return activeRefresh
    }
    manualRefresh = Promise.resolve(activeRefresh)
      .then(() => runRefresh(true))
      .finally(() => { manualRefresh = undefined })
    return manualRefresh
  }

  // 单只估值到达即可显示，整批结束后统一结算。
  async function runRefresh(force: boolean, selected?: string[]): Promise<number> {
    const codes = [...new Set(selected ?? fundCodes.value)].filter(code => fundCodes.value.includes(code))
    if (!codes.length) return 0
    progress.value = { received: 0, total: codes.length, completed: 0 }
    const received = new Set<string>()
    const day = getTodayStr()

    refreshStatus.value = RefreshStatus.Loading
    try {
      const intradayUpdates: Record<string, IntradayPoint[]> = {}
      const refreshedCodes = new Set<string>()
      let published = 0
      let lastPaint = 0
      await batchGetValuation(codes, getFundType, (code, valuation) => {
        if (day !== getTodayStr() || !fundCodes.value.includes(code)) return
        const existing = valuationMap.value.get(code)
        // existing 的确认信息是否仍属当日。跨日后昨日确认值必须失去继承权，
        // 否则下面两个防闪烁分支会把昨日 gszzl/jzrq 搬到今天并逐轮自我延续。
        const existingFresh = isConfirmationFresh(existing)
        if (existing?.navVersion && valuation.navVersion && existing.navVersion>valuation.navVersion) return
        if (existing && !existing.isEstimated && existing.jzrq && valuation.jzrq && existing.jzrq > valuation.jzrq && !valuation.isEstimated) {
          return
        }
        if (existing?.isEstimated && valuation.isEstimated && existing.gztime && valuation.gztime
            && existing.gztime > valuation.gztime && existing.gztime.startsWith(day)) return
        refreshedCodes.add(code)
        // 在继承旧值前判定本轮结果，历史净值与延迟估算不计入新行情。
        const state = quoteState(code, valuation, false)
        if (state === 'confirmed' || state === 'live') {
          received.add(code)
          progress.value.received = received.size
        }
        // 已有确认值，新值反而是估算 → 继承确认状态字段、保留盘中 gz/gztime 供走势图重算
        //   （不论 T+1/T+2，已确认最高优：不被盘中估算覆盖 isEstimated/confirmedGszzl/gszzl/jzrq）。
        //   不用 continue：需放行走势图重算(596-615)，否则已确认基金盘中分时不更新。
        //   ⚠️ 必须同时满足 existingFresh：只比 isEstimated 不比日期时，T+1 次日 fundgz 一出估算
        //   就会继承昨日确认值，今日涨跌幅永久冻结（表现为"清缓存才恢复"）。
        if (!valuation.verification && existing && existingFresh && !existing.isEstimated && valuation.isEstimated) {
          valuation.prevConfirmedNav = existing.prevConfirmedNav
          valuation.prevConfirmedGszzl = existing.prevConfirmedGszzl
          valuation.study = existing.study
          valuation.rateMissing = existing.rateMissing
          valuation.dwjz = existing.dwjz
          valuation.isEstimated = false
          valuation.confirmedGszzl = existing.confirmedGszzl
          valuation.jzrq = existing.jzrq
          valuation.gszzl = existing.gszzl   // 今日涨跌维持确认值，不被盘中估算覆盖
          valuation.rateSource = existing.rateSource
          valuation.gz = existing.gz
          if (intradayMap.value[code]) intradayMap.value = { ...intradayMap.value, [code]: [] }
        }
        // T+2 未确认：保留已有推算值防闪烁归零。
        // 同日才可续用（跨日的推算值基于昨日持仓昨收，必须重算）；跨日时回退 estimatedGszzlMap，
        // 该 Map 自带美股基准日戳、跨日已在 restore/clearCrossDayCaches 清空，不会带来旧值。
        if (valuation.delayDays === 2 && valuation.isEstimated) {
          valuation.estimateCoverage = existing?.estimateCoverage
          const estGszzl = estimatedGszzlMap.value.get(code)
          if (existing?.isEstimated && !existing.rateMissing && isSameBaseDayAsLastRefresh() && Number.isFinite(existing.gszzl)) {
            valuation.rateMissing = existing.rateMissing
            valuation.gszzl = existing.gszzl
            valuation.rateSource = existing.rateSource
            valuation.gz = existing.gz
          } else if (estGszzl != null) {
            valuation.rateMissing = false
            valuation.gszzl = estGszzl
            valuation.rateSource = '持仓'
            if (valuation.dwjz > 0) valuation.gz = valuation.dwjz * (1 + estGszzl / 100)
          } else {
            valuation.rateMissing = true
            valuation.gszzl = 0
            valuation.rateSource = undefined
            valuation.gz = 0
          }
        }
        // 仅估算源成功时沿用已有的披露日期和净值，不覆盖核验结果。
        if (force && existing && valuation.isEstimated && !valuation.verification && !valuation.jzrq && existing.jzrq) {
          valuation.dwjz = existing.dwjz
          valuation.jzrq = existing.jzrq
          valuation.prevConfirmedNav = existing.prevConfirmedNav
          valuation.prevConfirmedGszzl = existing.prevConfirmedGszzl
          valuation.confirmedGszzl = existing.confirmedGszzl
        }
        // 保留 realtime 字段（防主刷新抹掉 loop 写入的实时值）。T+1/T+2 均需保留：
        // batchGetValuation 结果不带 realtime 字段，不加宽门控会盘中抹掉 T+1 实时胶囊。
        // 跨日失效由 expireCrossDayValuations 统一负责（realtimeUpdatedAt 只有 HH:mm 无法自证日期），
        // 此处不按内容判日期——T+2/QDII 未确认时 jzrq/gztime 本就落后，误判会导致胶囊每次刷新被抹掉。
        if (existing && existing.realtimeGszzl != null) {
          valuation.realtimeCoverage = existing.realtimeCoverage
          valuation.realtimeGszzl = existing.realtimeGszzl
          valuation.realtimeSource = existing.realtimeSource
          valuation.realtimeUpdatedAt = existing.realtimeUpdatedAt
        }
        // T+1 防闪烁：fundgz 失败合成值不覆盖已有非零估算
        if (valuation.delayDays !== 2 && valuation.isEstimated && !valuation.gztime
            && valuation.gszzl === 0 && existing?.isEstimated) {
          const existingDate = existing.gztime?.substring(0, 10) || ''
          if (existingDate === getTodayStr() && !existing.rateMissing && Number.isFinite(existing.gszzl)) {
            valuation.rateMissing = existing.rateMissing
            valuation.gszzl = existing.gszzl
            valuation.rateSource = existing.rateSource
            valuation.gz = existing.gz
            valuation.gztime = existing.gztime
          }
        }
        valuationMap.value.set(code, valuation)
        // 首条立即渲染，其余条目按帧合并，持仓结算仍在整批完成后执行。
        if (++published === 1 || Date.now() - lastPaint >= 80) {
          valuationMap.value = new Map(valuationMap.value)
          lastPaint = Date.now()
        }
        // T+2 水平线走势重新生成
        if (valuation.delayDays === 2 || (valuation.delayDays == null && valuation.gztime && !valuation.gztime.includes(':'))) {
          const points = generateIntradayPoints(valuation, intradayMap.value[code] || [])
          if (points) intradayUpdates[code] = points
          return
        }
        // T+1 追加当前估值点
        if (valuation.gz > 0 && valuation.gztime) {
          const timePart = valuation.gztime.includes(' ')
            ? valuation.gztime.split(' ')[1]?.substring(0, 5) ?? ''
            : ''
          if (timePart) {
            const ex = intradayMap.value[code] || []
            const lastPoint = ex[ex.length - 1]
            if (lastPoint && lastPoint.time === timePart) {
              intradayUpdates[code] = [...ex.slice(0, -1), { time: timePart, value: valuation.gz }]
            } else {
              intradayUpdates[code] = [...ex, { time: timePart, value: valuation.gz }]
            }
          }
        }
      }, currentPortfolioRate, force, () => {
        progress.value.completed++
      })
      if (day !== getTodayStr()) {
        refreshStatus.value = RefreshStatus.Failed
        return 0
      }
      for (const code of refreshedCodes) {
        if (!fundCodes.value.includes(code)) {
          refreshedCodes.delete(code)
          received.delete(code)
          delete intradayUpdates[code]
        }
      }
      // ⚠️ ref<Map>.set() 不触发响应式——循环内逐个 set 后必须整体重新赋值，首页 fundRows
      // （读 valuationMap.value）才会重算显示刷新后的估值。旧实现靠 intradayMap 变化间接触发，
      // 不可靠（intraday 无更新时 fundRows 不刷新）。此处显式触发。
      valuationMap.value = new Map(valuationMap.value)
      for (const [code, points] of Object.entries(intradayUpdates)) {
        intradayMap.value[code] = points
      }
      if (Object.keys(intradayUpdates).length > 0) persistIntradayMap()
      // 清理未刷新成功的过期估值（全部失败则保留，不归零）。
      // ⚠️ 不再用 isEstimated !== false 作前置门控：跨日残留的条目恰恰是 isEstimated=false，
      //    旧门控把它们全部放过，兜底形同虚设。改用 isValuationFresh 统一判日期——
      //    已确认且属于今日的跳过（已确认最高优），跨日过期的一律降级回估算态待重拉。
      if (refreshedCodes.size > 0) {
        for (const [code, v] of valuationMap.value) {
          if (!codes.includes(code) || refreshedCodes.has(code)) continue
          if (isValuationFresh(v)) continue
          // T+2/QDII 未确认基金的「今日涨跌」本就来自持仓加权推算，其 jzrq/gztime 天然落后，
          // 不能用日期判新鲜。推算值存放于 estimatedGszzlMap（带美股基准日戳、跨日已清空）——
          // 该 Map 仍有本基金条目即说明是当日推算，保留不归零，否则本轮取数失败会闪回 0.00%。
          if (v.delayDays === 2 && v.isEstimated && estimatedGszzlMap.value.has(code)) continue
          v.isEstimated = true
          v.rateMissing = true
          v.gszzl = 0
          v.rateSource = undefined
          v.gz = 0
        }
      }
      if (!refreshedCodes.size) {
        refreshStatus.value = RefreshStatus.Failed
        return 0
      }
      refreshStatus.value = RefreshStatus.Success
      lastRefreshTime.value = Date.now()
      // lastRefreshDate 统一用美股基准日（getBaseDay），与 clearCrossDayCaches 一致——
      // 跨日判定（use-cross-day）以美股 lastClosedDay 为准，三者口径必须相同，否则北京凌晨段误判。
      lastRefreshDate.value = getBaseDay()

      // 写缓存（下次启动预热）
      // ⚠️ valuation 从 valuationMap 取（而非 result）：recompute 在 loop 后台把 realtimeGszzl/推算 gszzl
      // 写进了 valuationMap，result 是 batchGetValuation 的原始结果不含这些字段。存 result 会导致重启
      // seedFromCache 恢复的 valuation 无 realtimeGszzl → 实时胶囊重启空白 --。故取 valuationMap 的最终版本。
      const cacheStore = useCacheStore()
      const caches: FundCache[] = []
      for (const code of refreshedCodes) {
        const valuation = valuationMap.value.get(code)
        if (!valuation) continue
        const existingCache = cacheStore.getCache(code)
        // 多源填充名称：估值接口拿到的非占位名写回 fundNameMap（fundgz 成功才有真名）
        const realName = stripPlaceholderName(valuation.name, code)
        if (realName) setFundName(code, realName)
        caches.push({
          fundCode: code,
          fundName: realName || existingCache?.fundName || getFundName(code),
          valuation,
          info: existingCache?.info ?? null,
          cachedAt: Date.now(),
          cachedDate: getTodayStr(),
        })
      }
      cacheStore.saveBatchCache(caches)

      // 持仓累计盈亏同步（确认净值推进 + 漏日回放）
      const holdingStore = useHoldingStore()
      // executePendingActions 内部调 fetchFundNetValueRange（走 pz: 串行 script 锁，
      // 与估值合并共用 pingzhongdata 加载，60s 缓存），
      // 不能 await：会阻塞 refreshAllValuations 完成、卡住 Loading 态，导致后续定时刷新全被挡。
      // 改异步不阻塞，与 syncYesterdayAmounts 解耦——executePendingActions 改持仓后下次刷新再同步。
      void holdingStore.executePendingActions(valuationMap.value).catch(() => { /* 静默 */ })
      holdingStore.syncYesterdayAmounts(valuationMap.value)
      void holdingStore.replayGappedHoldings(valuationMap.value).catch(() => { /* 静默 */ })

      return received.size
    } catch {
      refreshStatus.value = RefreshStatus.Failed
      return 0
    } finally {
      const at = Date.now()
      progress.value.received = day === getTodayStr() ? received.size : 0
      lastBatch.value = { received: progress.value.received, total: codes.length, finishedAt: at }
      if (day === getTodayStr()) {
        for (const code of codes) {
          if (!fundCodes.value.includes(code)) continue
          const v = valuationMap.value.get(code)
          const local = v?.delayDays === 2 && estimatedGszzlMap.value.has(code)
          const failures = received.has(code) || local ? 0 : (attempts.get(code)?.failures ?? 0) + 1
          attempts.set(code, { at, failures })
        }
      }
    }
  }

  // ===== 跨日清理 =====

  /** 清空已过期的实时缓存（手机端后台冻结→次日恢复用）。
   *  手机端切后台时定时器冻结，回到前台时若 A股交易日已变（跨日），
   *  内存 stockRealtimeCache 仍带昨日 stale 值，loop 重拉前会显示异常。
   *  本方法：比对"上次落盘的实时缓存交易日"与"当前 A股交易日"，不一致则清空内存实时缓存
   *  （+清 localStorage），让 service loop 回到前台后全量重拉。仅在跨日时清，同日不清（避免抹掉当日数据）。
   *  幂等：已空时无副作用。
   *
   *  按市场分片过期：realtime 缓存混存 A/HK/US/海外，各市场交易日不同步。从后台恢复时逐条按其
   *  所属市场当前交易日校验，丢弃旧交易日条目、保留仍有效条目（如美股周五实时在北京周六仍有效）。
   *  不再用单一 A 股口径全清——否则会把有效的非同步市场实时数据一起误删。 */
  function expireStaleRealtimeCache(): void {
    const cur = stockRealtimeCache.value
    if (cur.size === 0) return
    const days = new Map<string, string>()
    const kept = new Map<string, StockQuoteInfo>()
    let changed = false
    for (const [code, info] of cur) {
      if (!info || !realtimeEntryStillValid(info, days)) { changed = true; continue }
      kept.set(code, info)
    }
    if (changed) {
      stockRealtimeCache.value = kept
      if (kept.size === 0) {
        removeKey(STORAGE_KEYS.STOCK_REALTIME_CACHE)
        removeKey(STORAGE_KEYS.STOCK_REALTIME_DATE)
      } else {
        persistStockRealtimeCache()
      }
    }
  }

  /** 跨日清理：清空双全局缓存+持仓缓存（让 loop 全量重拉），重置 lastRefreshDate */
  function clearCrossDayCaches(): void {
    stockPrevDayCache.value = new Map()
    stockRealtimeCache.value = new Map()
    estimatedHoldingsCache.value = new Map()
    t1HoldingsCache.value = new Map()
    estimatedGszzlMap.value = new Map()
    removeKey(STORAGE_KEYS.ESTIMATED_GSZZL_CACHE)
    removeKey(STORAGE_KEYS.ESTIMATED_GSZZL_DATE)
    removeKey(STORAGE_KEYS.ESTIMATED_HOLDINGS_CACHE)
    removeKey(STORAGE_KEYS.ESTIMATED_HOLDINGS_DATE)
    intradayMap.value = {}
    expireCrossDayValuations()
    lastRefreshDate.value = getBaseDay()
  }

  /** 跨日剥离 valuationMap 里的「当日」语义（就地降级，不整体清空）。
   *  valuationMap 此前不参与跨日清理：昨日确认值（isEstimated=false）会残留到次日，
   *  被 refreshAllValuations 的防闪烁分支继承，今日涨跌幅/jzrq 永久冻结在昨日。
   *  整体清空会让首屏闪 --，故只重置当日字段（gszzl/gz/gztime/realtime*、isEstimated 回 true），
   *  保留 dwjz/name/delayDays/prevConfirmedNav 等跨日仍有效的信息供首屏展示，等刷新填新值。
   *  ⚠️ 必须先判真跨日再动手：本方法也被 refreshOnVisible 每次切前台调用，
   *  同日无条件执行会把 T+2/QDII 未确认基金的推算 gszzl 和实时胶囊每次切标签都抹掉。 */
  function expireCrossDayValuations(): void {
    // lastRefreshDate 为空（尚未刷新过）时不动：无从判断跨日，交首次刷新填值
    if (!lastRefreshDate.value) return
    if (lastRefreshDate.value === getBaseDay()) return
    let changed = false
    for (const [, v] of valuationMap.value) {
      if (isValuationFresh(v)) continue
      v.isEstimated = true
      v.rateMissing = true
      v.gszzl = 0
      v.rateSource = undefined
      v.gz = 0
      v.gztime = ''
      v.realtimeGszzl = undefined
      v.realtimeCoverage = undefined
      v.estimateCoverage = undefined
      v.study = undefined
      v.realtimeSource = undefined
      v.realtimeUpdatedAt = undefined
      changed = true
    }
    // ref<Map> 内元素就地改不触发响应式，需整体重新赋值让 fundRows 重算
    if (changed) valuationMap.value = new Map(valuationMap.value)
  }

  /** 清空与缓存相关的内存状态（不重置 lastRefreshDate，不触发跨日重建）。
   *  供设置页"清除缓存数据"调用：删 localStorage 键后同步清内存，
   *  避免刷新前的 300ms 窗口期内后台 loop 把已删数据 merge 回内存再被兜底落盘。 */
  function clearCacheDataInMemory(): void {
    attempts.clear()
    lastBatch.value = { received: 0, total: 0, finishedAt: 0 }
    stockPrevDayCache.value = new Map()
    stockRealtimeCache.value = new Map()
    estimatedHoldingsCache.value = new Map()
    t1HoldingsCache.value = new Map()
    estimatedGszzlMap.value = new Map()
    removeKey(STORAGE_KEYS.ESTIMATED_GSZZL_CACHE)
    removeKey(STORAGE_KEYS.ESTIMATED_GSZZL_DATE)
    removeKey(STORAGE_KEYS.ESTIMATED_HOLDINGS_CACHE)
    removeKey(STORAGE_KEYS.ESTIMATED_HOLDINGS_DATE)
    intradayMap.value = {}
    fundNameMap.value = {}
    valuationMap.value = new Map()
  }

  // ===== UI 方法 =====

  /** 设置排序（同字段点击切换方向，不同字段切默认方向） */
  function setSort(field: SortField, direction?: SortDirection): void {
    if (sortField.value === field && !direction) {
      sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
    } else {
      sortField.value = field
      sortDirection.value = direction ?? 'asc'
    }
  }

  /** 更新单个基金的盘中分时数据（估值刷新后调） */
  function updateIntradayPoints(code: string, valuation: FundValuation): void {
    const points = generateIntradayPoints(valuation, intradayMap.value[code] ?? [])
    if (points) {
      intradayMap.value = { ...intradayMap.value, [code]: points }
      persistIntradayMap()
    }
  }

  /** 批量拉取 T+1 基金新浪完整日走势，合并历史+实时点（卡片缩略图用）。
   *  T+2 用 generateIntradayPoints 合成水平线走势，不依赖新浪分时，跳过以降低首屏并发。
   *  实时点（来自 fundgz）覆盖历史点（更可靠）。 */
  async function fetchIntradayHistory(): Promise<void> {
    if (fundCodes.value.length === 0) return
    const updates: Record<string, IntradayPoint[]> = {}
    let hasUpdate = false
    const codes = fundCodes.value.filter(code => valuationMap.value.get(code)?.delayDays !== 2)
    const BATCH = INTRADAY_CONFIG.FETCH_BATCH
    for (let i = 0; i < codes.length; i += BATCH) {
      const batch = codes.slice(i, i + BATCH)
      const results = await Promise.allSettled(batch.map(code => fetchIntradayEstimate(code)))
      for (let j = 0; j < results.length; j++) {
        const r = results[j]
        if (r.status !== 'fulfilled' || !r.value.length) continue
        const code = batch[j]
        // T+2 跳过：用 generateIntradayPoints 合成水平线，不依赖新浪分时
        const v0 = valuationMap.value.get(code)
        if (v0 && (v0.delayDays === 2 || (v0.delayDays == null && v0.gztime && !v0.gztime.includes(':')))) continue
        // 合并：先放历史，再用已有实时点覆盖
        const merged = new Map<string, number>()
        for (const p of r.value) merged.set(p.time, p.value)
        for (const p of (intradayMap.value[code] || [])) merged.set(p.time, p.value)
        updates[code] = Array.from(merged.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([time, value]) => ({ time, value }))
        hasUpdate = true
      }
    }
    if (hasUpdate) {
      intradayMap.value = { ...intradayMap.value, ...updates }
      persistIntradayMap()
    }
  }

  /** 从缓存预热估值数据 - 启动时先填充，再异步刷新更新。
   *  T+2 未确认基金用缓存的推算 gszzl 覆盖，避免首屏显示 0。仅今日缓存。 */
  function seedFromCache(cacheMap: Map<string, FundCache>): void {
    const today = getTodayStr()
    const subscribed = new Set(fundCodes.value)
    let seeded = false
    for (const [code, cache] of cacheMap) {
      if (!cache.valuation || !subscribed.has(code)) continue
      if (cache.cachedDate !== today) continue
      // 二次防线：cachedDate 只记录「写盘时刻」，不代表估值内容属于今日。历史遗留缓存
      // （旧版本 recompute 无条件盖今日戳写入的）仍可能带昨日 gszzl/jzrq——此处按估值内容
      // 自身的日期再校验一次，跨日内容不 seed，避免污染值在重启后复活。
      // T+2/QDII 未确认放行：其 jzrq/gztime 天然落后，判日期会误杀；其 gszzl 随后由下方
      // estimatedGszzlMap（带基准日戳、跨日已清）覆盖为当日推算值，不会残留旧涨跌。
      const isT2Estimate = cache.valuation.delayDays === 2 && cache.valuation.isEstimated
      if (!isT2Estimate && !isValuationFresh(cache.valuation)) continue
      // T+2 未确认：用缓存的推算 gszzl 覆盖。
      // estimatedGszzlMap 带美股基准日戳、跨日已在 restore 时清空——取不到即说明推算值已跨日失效，
      // 此时必须把缓存里的旧 gszzl 归零，否则昨日推算涨跌会经缓存复活（缓存 cachedDate 可能仍是今日）。
      if (cache.valuation.delayDays === 2 && cache.valuation.isEstimated) {
        const estGszzl = estimatedGszzlMap.value.get(code)
        if (estGszzl != null) {
          cache.valuation.rateMissing = false
          cache.valuation.gszzl = estGszzl
          cache.valuation.rateSource = '持仓'
          if (cache.valuation.dwjz > 0) cache.valuation.gz = cache.valuation.dwjz * (1 + estGszzl / 100)
        } else {
          cache.valuation.rateMissing = true
          cache.valuation.gszzl = 0
          cache.valuation.rateSource = undefined
          cache.valuation.gz = 0
          cache.valuation.realtimeGszzl = undefined
          cache.valuation.realtimeSource = undefined
          cache.valuation.realtimeUpdatedAt = undefined
        }
      }
      valuationMap.value.set(code, cache.valuation)
      seeded = true
    }
    // ⚠️ ref<Map>.set() 不触发 Vue 响应式——fundRows computed 读 valuationMap.value 才追踪引用。
    // seed 后必须整体重新赋值，首页 fundRows 才会重算显示缓存数据，不等 batchGetValuation 完成。
    // 否则重启首屏空白，要等 batchGetValuation 末尾的 store.valuationMap = valuationMap 才出值。
    if (seeded) valuationMap.value = new Map(valuationMap.value)
  }

  /** 保存列配置（持久化） */
  function saveColumnConfig(columns: ColumnConfig[]): void {
    columnConfig.value = columns
    saveJSON(STORAGE_KEYS.COLUMN_CONFIG, columns)
  }

  /** 从 localStorage 恢复列配置 */
  function restoreColumnConfig(): void {
    const saved = loadJSON<ColumnConfig[] | null>(STORAGE_KEYS.COLUMN_CONFIG, null)
    if (Array.isArray(saved) && saved.length > 0) {
      columnConfig.value = saved
    }
  }

  // ===== LRU =====
  function lruSet<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
    if (map.has(key)) {
      map.delete(key)
    } else if (map.size >= maxSize) {
      const firstKey = map.keys().next().value
      if (firstKey !== undefined) map.delete(firstKey)
    }
    map.set(key, value)
  }

  /** 列配置初始化（从 DEFAULT_SETTINGS.VISIBLE_COLUMNS 构建） */
  function initColumnConfig(): ColumnConfig[] {
    return DEFAULT_SETTINGS.VISIBLE_COLUMNS.map(key => ({
      key, title: key, width: 120, sortable: true, visible: true,
    }))
  }

  return {
    // 状态
    fundCodes, pinnedCodes, pinRanks, setPinned, fundNameMap, valuationMap, estimatedGszzlMap, stockPrevDayCache, stockRealtimeCache,
    t1HoldingsCache, estimatedHoldingsCache, intradayMap, refreshStatus,
    lastRefreshTime, lastRefreshDate, viewMode, sortField, sortDirection, columnConfig,
    t2HintPending, periodReturnsMap, consecutiveDaysMap,
    // 计算属性
    isLoading, fundCount, progress, lastBatch, refreshPlan,
    // 读取
    getValuation, getFundName, resolveFundName,
    // 增删
    addFund, removeFund, batchAddFunds, setFundName,
    // 持久化
    restoreFundCodes, restoreFundNames, persistFundCodes, restoreStockCaches,
    persistStockPrevDayCache, persistStockRealtimeCache, restoreIntradayMap,
    restoreEstimatedGszzlMap, persistEstimatedGszzlMap,
    restoreEstimatedHoldingsCache, persistEstimatedHoldingsCache,
    recomputeAllFromCache,
    // merge/recompute
    mergeStockQuotesToCache, mergeRealtimeToCache, recomputeFundsForStocks,
    // 持仓取数
    getEstimatedHoldings, getT1Holdings, setT1Holdings, setEstimatedHoldingsCache,
    // 收集（供 service）
    collectMissingStocks, collectOverseasAll, collectAHkAll,
    // 跨日
    clearCrossDayCaches, clearCacheDataInMemory, expireStaleRealtimeCache, expireCrossDayValuations,
    // UI 方法
    setSort, updateIntradayPoints, fetchIntradayHistory, seedFromCache, saveColumnConfig, restoreColumnConfig,
    fetchValuation, refreshAllValuations,
    startStockPreload, startRealtimeEstimate,
    getPeriodReturns, fetchPeriodReturns, getConsecutiveDays,
  }
})
