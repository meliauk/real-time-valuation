/**
 * 基金最新净值涨跌取数
 *
 * 从东方财富 pingzhongdata（Data_netWorthTrend 净值序列）取最新一条有涨跌的净值记录，
 * 作为 T+2 推算持仓的单日净值约束（优化器用基金当日净值涨跌反推持仓权重）。
 *
 * 仅采用最新披露的日增长率，缺失时跳过本次约束。
 */

import { fetchPingzhongNavData } from './pingzhongdata-fetch'

export interface NavRecord {
  date: string
  changeRate: number
}

export async function fetchLatestNavChange(fundCode: string): Promise<NavRecord | null> {
  const data = await fetchPingzhongNavData(fundCode)
  if (data?.gszzl == null) return null
  return { date: data.jzrq, changeRate: Math.round(data.gszzl * 100) / 100 }
}
