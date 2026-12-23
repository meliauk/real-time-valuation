/**
 * pingzhongdata 净值取数（替代失效的 F10 lsjz）
 *
 * 天天基金 F10 lsjz 接口（F10DataApi.aspx）已失效，改用 pingzhongdata
 * 的 Data_netWorthTrend 净值序列取最近净值，供估值合并使用。
 *
 * 返回结构与 lsjz-fetch 的 LsjzRealData 兼容，使 fund-valuation-merge 改动最小：
 *   - dwjz：最新已确认净值（末条 y）
 *   - gszzl：最新条真实涨跌（末条 equityReturn）
 *   - gz：同 dwjz
 *   - jzrq：最新条净值日期（末条 x 时间戳 → YYYY-MM-DD）
 *   - recentNavs：最近4条升序净值（供按 delayDays 取滞后N交易日净值）
 *
 * script 注入加载，onload 后从全局变量读 Data_netWorthTrend + fS_name
 * （参考 fund-full-data-fetch.ts 的 loadPingzhongdataAll 模式）。
 */

import { getBeijingTodayStr } from '@/shared/utils/date-format'
import { loadFundSnapshot } from '../services/fund-snapshot'
import type { LsjzRow } from './lsjz-parser'
import { safeParseFloat } from '@/shared/utils/safe-math'
import { isValidFundCode } from '@/shared/utils/validation'

/** 净值取数结果（lsjz-fetch 历史遗留命名，lsjz 接口失效后改由 pingzhongdata 提供） */
export interface LsjzRealData {
  rateSource?: string
  /** 最新已确认净值（dwjz） */
  dwjz: number
  /** 最新条真实涨跌（gszzl，百分比） */
  gszzl: number | null
  /** 净值估算值（同 dwjz） */
  gz: number
  /** 最新条净值日期（jzrq） */
  jzrq: string
  /** 最近4条升序净值（供滞后N交易日取值） */
  recentNavs: LsjzRow[]
}

/** pingzhongdata 净值序列原始项 */
interface PingzhongTrendPoint {
  /** 时间戳（毫秒） */
  x: number
  /** 单位净值 */
  y: number | string
  /** 日增长率（百分比，可能缺失） */
  equityReturn?: number | null
}

/**
 * 取基金最近净值数据（从 pingzhongdata 的 Data_netWorthTrend）。
 * @param fundCode 基金代码
 * @returns 最近净值+涨跌，失败返回 null
 */
export async function fetchPingzhongNavData(fundCode: string, force = false): Promise<LsjzRealData | null> {
  if (!isValidFundCode(fundCode)) return null

  const rows = await fetchPingzhongTrend(fundCode, true, force)
  if (!rows || rows.length === 0) return null

  const latest = rows[rows.length - 1]
  const dwjz = latest.nav
  const gszzl = latest.growth

  // recentNavs：最近4条升序，供 fillPrevConfirmedNav 按 delayDays 取滞后N交易日净值
  return {
    dwjz,
    gszzl,
    gz: dwjz,
    jzrq: latest.date,
    recentNavs: rows.slice(-4),
    rateSource: '天天基金',
  }
}

// 原始快照由 loadFundSnapshot 缓存，解析结果随原始数组释放。
const trendCache = new WeakMap<PingzhongTrendPoint[], LsjzRow[]>()

/**
 * 取基金完整净值序列（升序，成立至今）。带 60s 内存缓存；失败返回 null。
 * 供估值合并（fetchPingzhongNavData）、计划结算/漏日回放（fetchFundNetValueRange）共用。
 * @param fundCode 基金代码
 * @returns 升序净值行数组，取数失败返回 null
 */
export async function fetchPingzhongTrend(fundCode: string, latestOnly = false, force = false): Promise<LsjzRow[] | null> {
  if (!isValidFundCode(fundCode)) return null

  const snapshot = await loadFundSnapshot(fundCode, latestOnly, force)
  const trend = snapshot?.netWorthData
  if (!trend?.length) return null
  const hit = trendCache.get(trend)
  if (hit) return hit

  // 过滤有效项并升序（pingzhongdata 本身升序，保险起见再排一次）
  const today = getBeijingTodayStr()
  const rows = trend
    .filter((d) => d && Number.isSafeInteger(d.x) && d.x > 0 && d.x < 8640000000000000 - 28800000 && Number.isFinite(Number(d.y)) && Number(d.y) > 0)
    .sort((a, b) => a.x - b.x)
    .map((d) => ({
      date: new Date(d.x + 8 * 3600_000).toISOString().slice(0, 10),
      nav: safeParseFloat(d.y),
      growth: Number.isFinite(d.equityReturn as number) ? safeParseFloat(d.equityReturn) : null,
    }))
  if (!rows.length || rows[rows.length - 1].date > today) return null
  if (rows.some((row, i) => i > 0 && row.date === rows[i - 1].date)) return null

  if (snapshot?.rememberRecent) {
    snapshot.rememberRecent(rows.slice(-4).map(row => ({
      x: Date.parse(row.date + 'T00:00:00+08:00'), y:row.nav, equityReturn:row.growth,
    })))
  }
  trendCache.set(trend, rows)
  return rows
}
