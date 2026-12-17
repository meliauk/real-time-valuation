/**
 * 列表复制工具：把基金行拼成 TSV 文本并写入剪贴板
 *
 * TSV（制表符分隔）可直接粘贴进 Excel / WPS 成为多列，比逗号分隔更稳。
 * 复制内容遵循页面隐私开关：对应项关闭时用 *** 占位，避免绕过隐私模式导出金额。
 */

import type { FundRowData } from '@/composables/use-fund-data'
import type { PrivacySettings } from '@/modules/settings/settings-store'

/** 隐私项关闭时的占位符 */
const MASK = '***'

/** 复制表头，与 fundRowToCells 的列顺序一一对应 */
export const COPY_HEADERS = [
  '基金名称', '代码', '持仓金额', '今日收益', '累计收益', '昨日净值', '今日涨跌',
  '近1周', '近1月', '近3月', '近6月', '近1年',
]

/** 数字格式化为固定小数位，非有限数值返回 -- */
function num(value: number | null | undefined, digits = 2): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '--'
}

/** 取周期收益并带百分号，缺失返回 -- */
function period(row: FundRowData, title: string): string {
  const item = row.periodReturns.find(pr => pr.title === title)
  return item ? item.value.toFixed(2) + '%' : '--'
}

/**
 * 把单只基金转成复制用的单元格数组。
 * @param row 列表行数据
 * @param privacy 隐私开关，false 表示该项在页面上是隐藏的
 * @returns 与 COPY_HEADERS 等长的字符串数组
 */
export function fundRowToCells(row: FundRowData, privacy: PrivacySettings): string[] {
  const hasHolding = row.holdingAmount > 0
  const holding = privacy.holding ? (hasHolding ? num(row.holdingAmount) : '--') : MASK
  const todayProfit = privacy.todayProfit ? (hasHolding ? num(row.todayProfit) : '--') : MASK
  const totalProfit = privacy.totalProfit ? (hasHolding ? num(row.totalProfit) : '--') : MASK
  // 今日涨跌是公开行情，不受隐私开关控制；无数据时与页面一致显示 --
  const change = row.hasTodayData === false ? '--' : num(row.changeRate) + '%'
  return [
    row.fundName || row.fundCode,
    row.fundCode,
    holding,
    todayProfit,
    totalProfit,
    num(row.lastNetValue, 4),
    change,
    period(row, '近1周'), period(row, '近1月'), period(row, '近3月'), period(row, '近6月'), period(row, '近1年'),
  ]
}

/**
 * 单行复制文本（不含表头）。
 * @param row 列表行数据
 * @param privacy 隐私开关
 * @returns 制表符分隔的单行文本
 */
export function fundRowToTsv(row: FundRowData, privacy: PrivacySettings): string {
  return fundRowToCells(row, privacy).join('\t')
}

/**
 * 整表复制文本（含表头，可直接粘贴进表格软件）。
 * @param rows 当前排序后的行数据
 * @param privacy 隐私开关
 * @returns 以换行分隔的多行 TSV 文本
 */
export function fundRowsToTsv(rows: FundRowData[], privacy: PrivacySettings): string {
  return [COPY_HEADERS.join('\t'), ...rows.map(row => fundRowToTsv(row, privacy))].join('\n')
}

/**
 * 写入剪贴板。
 * @param text 待复制文本
 * @returns 是否复制成功；Clipboard API 不可用或被拒时降级到 execCommand
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 非安全上下文或用户拒绝授权时走下面的降级方案
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}
