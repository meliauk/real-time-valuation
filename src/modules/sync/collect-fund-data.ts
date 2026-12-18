/**
 * 基金数据收集 - 把浏览器缓存里基金相关的 localStorage 数据拼成一个大 JSON
 *
 * 覆盖换设备初次访问所需的自选代码/名称、估值缓存、持仓、推算持仓、盘中分时、
 * 个股涨跌等全部缓存。键名直接用 STORAGE_KEYS 的值，方便日后按原键还原到新设备。
 */

import { STORAGE_KEYS } from '@/config/constants'
import { loadJSON, loadString, scopedKey, hasFailedWrite } from '@/shared/cache/local-storage-io'

/** 需要收集的 JSON 型缓存键（用 loadJSON 解析，值为 null 表示不存在则跳过） */
const JSON_KEYS = [
  STORAGE_KEYS.PINNED_FUNDS,
  STORAGE_KEYS.FUND_CODES,             // 自选基金代码
  STORAGE_KEYS.FUND_NAMES,             // 基金代码→名称映射
  STORAGE_KEYS.FUND_CACHE,             // 估值缓存
  STORAGE_KEYS.HOLDINGS,               // 持仓数据
  STORAGE_KEYS.HOLDING_ACTIONS,        // 持仓操作日志
  STORAGE_KEYS.PENDING_ACTIONS,        // T+1 待确认操作
  STORAGE_KEYS.ESTIMATED_GSZZL_CACHE,  // T+2 推算估值涨跌幅缓存
  STORAGE_KEYS.ESTIMATED_HOLDINGS_CACHE, // 推算持仓缓存
  STORAGE_KEYS.INTRADAY_MAP,           // 盘中分时点
  STORAGE_KEYS.STOCK_PREV_DAY_CACHE,   // 持仓股票昨收涨跌
  STORAGE_KEYS.STOCK_REALTIME_CACHE,   // 持仓股票实时涨跌
  STORAGE_KEYS.FUND_MANAGERS,          // 已知基金经理记录
  STORAGE_KEYS.TASKS,                  // 计划任务
] as const

/** 需要收集的字符串型缓存键（日期戳等，用 loadString 原样读取，不存在则跳过） */
const STRING_KEYS = [
  STORAGE_KEYS.HOLDINGS_VERSION,       // 持仓结构版本号
  STORAGE_KEYS.ESTIMATED_GSZZL_DATE,   // 推算估值涨跌缓存日期戳
  STORAGE_KEYS.ESTIMATED_HOLDINGS_DATE, // 推算持仓缓存日期戳
  STORAGE_KEYS.INTRADAY_MAP_DATE,      // 分时点日期戳
  STORAGE_KEYS.STOCK_PREV_DAY_DATE,    // 昨收涨跌缓存日期戳
  STORAGE_KEYS.STOCK_REALTIME_DATE,    // 实时涨跌缓存日期戳
] as const

/** 生成本地设备标识（无 crypto.randomUUID 时置空） */
function deviceId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : ''
}

// 自动同步只读账号数据，完整本地备份仍包含行情缓存。
export const durable = new Set<string>([
  STORAGE_KEYS.PINNED_FUNDS,
  STORAGE_KEYS.FUND_CODES, STORAGE_KEYS.FUND_NAMES, STORAGE_KEYS.HOLDINGS,
  STORAGE_KEYS.HOLDING_ACTIONS, STORAGE_KEYS.PENDING_ACTIONS, STORAGE_KEYS.TASKS,
  STORAGE_KEYS.HOLDINGS_VERSION,
])

export function collectFundData(compact = false): Record<string, unknown> {
  if (compact && hasFailedWrite(durable)) throw Error('本地存储异常')
  const payload: Record<string, unknown> = {
    _syncMeta: {
      at: new Date().toISOString(),
      deviceId: deviceId(),
    },
  }
  for (const key of JSON_KEYS) {
    if (compact && !durable.has(key)) continue
    const v = compact ? JSON.parse(localStorage.getItem(scopedKey(key)) ?? 'null') : loadJSON<unknown>(key, null)
    if (compact && v !== null) {
      if (key === STORAGE_KEYS.FUND_NAMES) {
        if (typeof v !== 'object' || Array.isArray(v)) throw Error('基金名称数据异常')
      } else if (!Array.isArray(v)) throw Error('基金快照数据异常')
    }
    if (v !== null) payload[key] = v
  }
  for (const key of STRING_KEYS) {
    if (compact && !durable.has(key)) continue
    const v = loadString(key)
    if (v !== null) payload[key] = v
  }
  return payload
}

// 只还原白名单。备份无法写入时停止，避免配额不足造成半份持仓。
export function restoreFundData(data: Record<string, unknown>) {
  const keys = [...JSON_KEYS, ...STRING_KEYS]
  if (!data || !keys.some(key => data[key] != null)) throw Error('空快照')
  for (const key of [STORAGE_KEYS.FUND_CODES, STORAGE_KEYS.PINNED_FUNDS, STORAGE_KEYS.HOLDINGS, STORAGE_KEYS.HOLDING_ACTIONS, STORAGE_KEYS.PENDING_ACTIONS]) {
    if (data[key] != null && !Array.isArray(data[key])) throw Error('快照格式错误')
  }
  const previous = keys.map(key => [scopedKey(key), localStorage.getItem(scopedKey(key))] as const)
  localStorage.setItem(scopedKey('before-restore'), JSON.stringify(collectFundData()))
  try {
    for (const key of keys) localStorage.removeItem(scopedKey(key))
    for (const key of JSON_KEYS) {
      if (data[key] != null) localStorage.setItem(scopedKey(key), JSON.stringify(data[key]))
    }
    for (const key of STRING_KEYS) {
      if (data[key] != null) localStorage.setItem(scopedKey(key), String(data[key]))
    }
  } catch (error) {
    for (const key of keys) localStorage.removeItem(scopedKey(key))
    for (const [key,value] of previous) if (value != null) localStorage.setItem(key,value)
    throw error
  }
}
