/**
 * 基金估值合并（核心口径）
 *
 * 并发请求 fundgz（盘中估算）+ F10 lsjz（确认净值）+ 基金类型，合并出最终估值。
 *
 * 核心口径（T+1 / T+2 分流 + 确认状态判定）：
 *   - fundgz 提供盘中估算净值 gz 和预估涨跌 gszzl（isEstimated=true）。
 *   - lsjz 提供已确认净值 dwjz 和真实涨跌。
 *   - delayDays：1=国内基金(T+1)，2=QDII/FOF(T+2)，由基金类型判定。
 *   - 确认状态：
 *     · T+1：lsjz.jzrq >= fundgz 日期（或今日）→ 确认数据已出，用真实值覆盖估算。
 *     · T+2：lsjz.jzrq >= 上一交易日 → T+2 确认净值已出（滞后2天），覆盖估算；
 *            否则仅更新确认净值 dwjz/jzrq，保留估算 gszzl/gz，confirmedGszzl 留作成本回算。
 *   - prevConfirmedNav：滞后 delayDays 个交易日的确认净值（T+1=前1日，T+2=前2日），
 *     不随今日确认而前进，失败回退 dwjz。用于"昨日净值"列稳定显示。
 *
 * 两者都失败返回 null。fundgz 失败时仅从 lsjz 填充 dwjz/jzrq，gszzl/gz 设0（不显示过期涨跌）。
 */

import type { FundValuation } from '@/modules/fund/fund-types'
import { FUND_VALUATION_CONFIG } from '@/config/constants'
import { isValidFundCode } from '@/shared/utils/validation'
import { studyEstimate } from './estimate-study'
import { confirmedNav, navWindow, requiresCheck, verifiedWindow } from './nav-api'
import { fetchFundgz } from './fundgz-fetch'
import { fetchLsjzRealData, type LsjzRealData } from './lsjz-fetch'
import { detectDelayDays } from './fund-type'
import { getPreviousNTradingDay, getPreviousTradingDay, getTodayStr, isFundDay } from './cn-trading-day'
import type { FundTypeAndName } from '@/modules/fund/catalog/fund-code-catalog'

/** 基金类型+名称取数回调（由 catalog 注入：从基金目录/搜索同时取类型字符串和名称，带缓存） */
export type FundTypeResolver = (fundCode: string) => Promise<FundTypeAndName>

/**
 * 获取基金估值数据（fundgz + lsjz + 类型 三路并发合并）。
 * @param fundCode       基金代码
 * @param getFundType    基金类型+名称取数回调（注入，避免依赖 catalog 循环）
 * @returns 合并后的估值，两者都失败返回 null
 */
export async function getFundValuation(
  fundCode: string,
  getFundType: FundTypeResolver,
  localRate?: (code: string) => number | undefined,
  prefetched?: Promise<LsjzRealData | null>,
  force = false,
): Promise<FundValuation | null> {
  if (!isValidFundCode(fundCode)) return null

  // 确认日已到时不等待新浪响应，类型失败时不猜测确认周期。
  const estimateTask = fetchFundgz(fundCode).catch(() => null)
  const checked = requiresCheck(fundCode) ? verifiedWindow(fundCode) : null
  const [lsjzResult, typeAndName] = await Promise.all([
    checked ? checked.then(x=>x.latest) : confirmedNav(fundCode, fetchLsjzRealData(fundCode, force), undefined, prefetched),
    getFundType(fundCode),
  ])
  const delayDays = detectDelayDays(typeAndName.fundType)
  const alreadyConfirmed = lsjzResult && (lsjzResult.jzrq === getTodayStr()
    || (delayDays === 2 && lsjzResult.jzrq >= getPreviousTradingDay(undefined, fundCode)))
  const estimate = alreadyConfirmed ? null : await estimateTask

  // 当天无新估算时，不能用昨天的时间戳将昨天净值确认为今日数据。
  const target = isFundDay(fundCode) ? getTodayStr() : getPreviousTradingDay(undefined, fundCode)
  const gzResult = estimate?.gztime?.slice(0, 10) === target ? estimate : null

  // 两者都失败
  if (!gzResult && !lsjzResult && !checked) return null

  // 名称：优先 fundgz(新浪)实时名，空则用目录/搜索兜底名(typeAndName.fundName)。
  //   fundgz 失败（尤其 QDII/T+2 新浪无盘中估值）时 typeAndName.fundName 是唯一真名来源——若不补进
  //   result.name，refreshAllValuations 里 stripPlaceholderName 会把占位符"基金(code)"过滤为空、
  //   不写 fundNameMap，导致清缓存后(FUND_NAMES+FUND_CACHE.fundName 同被删)名称再也恢复不了。
  const fundName = gzResult?.name || typeAndName.fundName || ''
  // 构建基础 result：fundgz 成功用估算数据，失败时仅从 lsjz 填充 dwjz/jzrq
  // 保留数字字段兼容旧缓存，缺失状态独立标记。
  const result: FundValuation = gzResult
    ? { ...gzResult, isEstimated: true }
    : {
        fundcode: fundCode,
        name: `基金(${fundCode})`,
        gztime: '',
        gz: 0,
        dwjz: lsjzResult ? lsjzResult.dwjz : 0,
        gszzl: 0,
        rateMissing: true,
        jzrq: lsjzResult?.jzrq ?? '',
        isEstimated: true,
      }
  // 强制回源失败时，新浪估算值不能充当正式净值。
  if (force && !lsjzResult && gzResult) {
    result.dwjz = 0
    result.jzrq = ''
  }
  result.delayDays = delayDays
  if (checked) {
    const info = await checked
    result.navVersion = info.version
    result.verification = info.reason || '已核验'
    result.dwjz = lsjzResult?.dwjz ?? 0
    result.jzrq = lsjzResult?.jzrq ?? ''
  }
  // 名称兜底：fundgz 失败(占位符)或新浪返回空名时，用算出的 fundName(含目录兜底)覆盖 result.name，
  //   使 stripPlaceholderName 能拿到真名写回 fundNameMap，resolveFundName 也能直接命中。
  if ((!result.name || result.name === `基金(${fundCode})`) && fundName) {
    result.name = fundName
  }

  // 昨日净值：按 delayDays 严格取滞后 N 个交易日的确认净值
  fillPrevConfirmedNav(result, lsjzResult, delayDays)

  // 合并 lsjz 确认数据
  if (lsjzResult) {
    mergeLsjzConfirmation(result, lsjzResult, delayDays)
    if (!result.isEstimated) result.rateSource = result.rateMissing ? undefined : lsjzResult.rateSource
  }
  studyEstimate(result, typeAndName.fundType, lsjzResult, localRate?.(fundCode))
  return result
}

/** 填充昨日确认净值 prevConfirmedNav/prevConfirmedGszzl（滞后 delayDays 个交易日） */
function fillPrevConfirmedNav(
  result: FundValuation,
  lsjzResult: LsjzRealData | null,
  delayDays: 1 | 2,
): void {
  // T+1=前1个交易日，T+2=前2个交易日
  const cutoffDate = getPreviousNTradingDay(delayDays, undefined, result.fundcode)
  if (lsjzResult?.recentNavs?.length) {
    const recent = lsjzResult.recentNavs // 升序
    // 找 ≤ cutoffDate 的最新一条
    let idx = -1
    for (let i = recent.length - 1; i >= 0; i--) {
      if (recent[i].date <= cutoffDate) { idx = i; break }
    }
    if (idx >= 0 && recent[idx].nav > 0) {
      result.prevConfirmedNav = recent[idx].nav
      result.prevConfirmedGszzl = recent[idx].growth ?? undefined
      return
    }
  }
  // 回退策略：基金曲线取不到指定日期（cutoffDate）之前的净值时，不回退到最新条 dwjz——
  // 回退会让"今日确认净值"被当成"昨日净值"显示，是会引起错误的策略。
  // 此处留空（undefined），UI「昨日净值」列显示 --，而非用错误日期的数据顶替。
  result.prevConfirmedNav = undefined
  result.prevConfirmedGszzl = undefined
}

/** 合并 lsjz 确认数据：按 delayDays + jzrq 判定确认状态，覆盖或保留估算 */
function mergeLsjzConfirmation(
  result: FundValuation,
  lsjzResult: LsjzRealData,
  delayDays: 1 | 2,
): void {
  if (delayDays === 2) {
    // T+2：lsjz.jzrq >= 上一交易日 → 确认净值已出（滞后2个交易日）
    const prevTradingDay = getPreviousTradingDay(undefined, result.fundcode)
    if (lsjzResult.jzrq >= prevTradingDay) {
      result.dwjz = lsjzResult.dwjz
      result.gszzl = lsjzResult.gszzl ?? 0
      result.rateMissing = lsjzResult.gszzl == null
      result.gz = lsjzResult.gz
      result.jzrq = lsjzResult.jzrq
      result.isEstimated = false
      result.gztime = lsjzResult.jzrq
    } else {
      // T+2 确认数据未出：仅更新确认净值 dwjz/jzrq，保留估算 gszzl/gz
      result.dwjz = lsjzResult.dwjz
      result.jzrq = lsjzResult.jzrq
      result.confirmedGszzl = lsjzResult.gszzl ?? undefined // 留作成本价回算
    }
    // fundgz 有盘中估值时 gszzl/gz 保留；fundgz 失败时 gszzl=0/gz=0
  } else {
    const target = isFundDay(result.fundcode) ? getTodayStr() : getPreviousTradingDay(undefined, result.fundcode)
    const isConfirmed = lsjzResult.jzrq === target
    if (isConfirmed) {
      result.dwjz = lsjzResult.dwjz
      result.gszzl = lsjzResult.gszzl ?? 0
      result.rateMissing = lsjzResult.gszzl == null
      result.gz = lsjzResult.gz
      result.jzrq = lsjzResult.jzrq
      result.isEstimated = false
    } else {
      result.dwjz = lsjzResult.dwjz
      result.jzrq = lsjzResult.jzrq
      result.confirmedGszzl = lsjzResult.gszzl ?? undefined // 留作成本价回算
    }
  }
}

/**
 * 批量获取基金估值（并发池，最多 BATCH_CONCURRENCY 只并发）。
 * @param fundCodes    基金代码列表
 * @param getFundType  基金类型取数回调（注入）
 * @returns Map<fundCode, FundValuation>，失败的基金不入 Map
 */
export async function batchGetValuation(
  fundCodes: string[],
  getFundType: FundTypeResolver,
  onValue?: (code: string, value: FundValuation) => void,
  localRate?: (code: string) => number | undefined,
  force = false,
  onSettled?: (code: string) => void,
): Promise<Map<string, FundValuation>> {
  const result = new Map<string, FundValuation>()
  if (fundCodes.length === 0) return result

  // 任一请求结束便补入下一只，慢接口只占自己的一条并发通道。
  const codes = [...new Set(fundCodes)].filter(code => isValidFundCode(code))
  const lookup = navWindow(codes)
  let cursor = 0
  async function consume(): Promise<void> {
    while (cursor < codes.length) {
      const code = codes[cursor++]
      const valuation = await getFundValuation(code, getFundType, localRate, lookup(code), force).catch(() => null)
      if (valuation) {
        result.set(code, valuation)
        onValue?.(code, valuation)
      }
      onSettled?.(code)
    }
  }
  await Promise.all(Array.from({ length: Math.min(codes.length, FUND_VALUATION_CONFIG.BATCH_CONCURRENCY) }, consume))
  return result
}
