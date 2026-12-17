/**
 * 金额与份额输入框的文本处理
 *
 * 原生 type="number" 配合 v-model.number 会在输入过程中把 "123." 立即转成 123，
 * 导致小数点无法逐字符输入（粘贴整串却能成功）。改为文本输入 + 清洗函数后，
 * 输入与粘贴行为一致，提交时再统一转成数字。
 */

/**
 * 清洗金额/份额文本：只保留数字、最多一个小数点，可选保留首位负号。
 * @param text 输入框原始文本
 * @param allowNegative 是否允许负号（累计收益需要）
 * @returns 清洗后的文本，交给输入框回显
 */
export function cleanDecimal(text: string, allowNegative = false): string {
  // 先剔除非法字符，负号单独处理避免出现在中间
  const keep = allowNegative ? /[^\d.-]/g : /[^\d.]/g
  let value = text.replace(keep, '')
  // 只保留第一个小数点，后续的重复点全部去掉
  const firstDot = value.indexOf('.')
  if (firstDot >= 0) {
    value = value.slice(0, firstDot + 1) + value.slice(firstDot + 1).replace(/\./g, '')
  }
  if (allowNegative) {
    const negative = value.startsWith('-')
    value = (negative ? '-' : '') + value.replace(/-/g, '')
  }
  return value
}

/**
 * 把清洗后的文本转成数字。
 * @param text 输入框文本
 * @returns 有效数字；空串、只有负号或非法值时返回 null
 */
export function decimalOf(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed === '-' || trimmed === '.') return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}
