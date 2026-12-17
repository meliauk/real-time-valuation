import { describe, expect, it } from 'vitest'
import { COPY_HEADERS, fundRowToCells, fundRowToTsv, fundRowsToTsv } from '@/shared/utils/clipboard-text'
import type { FundRowData } from '@/composables/use-fund-data'
import type { PrivacySettings } from '@/modules/settings/settings-store'

/** 全部可见的隐私开关 */
const visible: PrivacySettings = { holding: true, todayProfit: true, todayRate: true, totalProfit: true, totalRate: true }
/** 全部隐藏的隐私开关 */
const hidden: PrivacySettings = { holding: false, todayProfit: false, todayRate: false, totalProfit: false, totalRate: false }

/** 构造一只基金的复制用行数据 */
function makeRow(patch: Partial<FundRowData> = {}): FundRowData {
  return {
    fundCode: '018485',
    fundName: '测试基金',
    lastNetValue: 1.234567,
    changeRate: 1.5,
    hasTodayData: true,
    holdingAmount: 27499.55,
    todayProfit: 123.456,
    totalProfit: -50.5,
    periodReturns: [
      { title: '近1周', value: 5.45 },
      { title: '近1月', value: 19.05 },
    ],
    ...patch,
  } as unknown as FundRowData
}

describe('列表复制文本', () => {
  it('列数与表头一致，金额与净值按固定精度输出', () => {
    const cells = fundRowToCells(makeRow(), visible)
    expect(cells).toHaveLength(COPY_HEADERS.length)
    expect(cells[0]).toBe('测试基金')
    expect(cells[1]).toBe('018485')
    expect(cells[2]).toBe('27499.55')
    expect(cells[3]).toBe('123.46')
    expect(cells[4]).toBe('-50.50')
    expect(cells[5]).toBe('1.2346')
    expect(cells[6]).toBe('1.50%')
    expect(cells[7]).toBe('5.45%')
    expect(cells[8]).toBe('19.05%')
    // 缺失的周期收益按 -- 输出，保持列对齐
    expect(cells[9]).toBe('--')
  })

  it('隐私项关闭时金额与收益被脱敏', () => {
    const cells = fundRowToCells(makeRow(), hidden)
    expect(cells[2]).toBe('***')
    expect(cells[3]).toBe('***')
    expect(cells[4]).toBe('***')
    // 净值与涨跌属于公开行情，不受隐私开关影响
    expect(cells[5]).toBe('1.2346')
    expect(cells[6]).toBe('1.50%')
  })

  it('无持仓时金额与收益显示 --', () => {
    const cells = fundRowToCells(makeRow({ holdingAmount: 0 }), visible)
    expect(cells[2]).toBe('--')
    expect(cells[3]).toBe('--')
    expect(cells[4]).toBe('--')
  })

  it('无数值涨跌时与页面一致显示 --', () => {
    const cells = fundRowToCells(makeRow({ hasTodayData: false }), visible)
    expect(cells[6]).toBe('--')
  })

  it('单行用制表符分隔，整表带表头与换行', () => {
    const row = makeRow()
    expect(fundRowToTsv(row, visible)).toContain('\t')
    const tsv = fundRowsToTsv([row, row], visible)
    const lines = tsv.split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe(COPY_HEADERS.join('\t'))
  })
})
