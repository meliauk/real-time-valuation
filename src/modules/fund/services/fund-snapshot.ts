import { API_URLS, LSJZ_CONFIG } from '@/config/constants'
import { runScriptTask } from '@/shared/net/script-data-locks'
import { isValidFundCode } from '@/shared/utils/validation'
import { getPreviousTradingDay } from '../valuation/cn-trading-day'
import { getBeijingTodayStr } from '@/shared/utils/date-format'

interface NetWorthPoint { x: number; y: number | string; equityReturn?: number | null }
interface Snapshot {
  netWorthData: NetWorthPoint[] | null
  windowData: Record<string, any>
  rememberRecent?: (rows: NetWorthPoint[]) => void
}

const snapshots = new Map<string, { at: number; data: Snapshot }>()

// 仅保留校验后的最近四条，完整脚本的刷新会使相同代码的摘要失效。
const compact = new Map<string, { at:number; rows:NetWorthPoint[] }>()

// 共享同一份原始快照，各消费者自行提取字段，避免同一个任务键返回不同结构。
export async function loadFundSnapshot(code: string, latestOnly = false, force = false): Promise<Snapshot | null> {
  if (!isValidFundCode(code)) return null
  const day = getBeijingTodayStr()
  const key = day + ':' + code
  const hit = snapshots.get(key)
  const now = Date.now()
  if (!force && hit && hit.at <= now && now - hit.at < 60_000) return hit.data
  const recent = !force && latestOnly && compact.get(key)
  if (recent && now >= recent.at) {
    const hour = new Date(now + 28800000).getUTCHours()
    const latest = new Date(recent.rows[recent.rows.length - 1].x + 28800000).toISOString().slice(0,10)
    const normal = hour >= 9 && hour < 15 && latest >= getPreviousTradingDay(undefined,code)
    if (now - recent.at < (normal ? 180000 : 60000)) return { netWorthData:recent.rows, windowData:{} }
  }
  return runScriptTask('pz:' + key, async () => {
    const data = await loadRaw(code)
    if (!data || getBeijingTodayStr() !== day) return null
    compact.delete(key)
    if (data.netWorthData?.length) {
      const at = Date.now()
      data.rememberRecent = rows => {
        if (!rows.length || snapshots.get(key)?.data !== data) return
        if (compact.size >= 512) compact.delete(compact.keys().next().value!)
        compact.set(key,{at,rows})
      }
      snapshots.delete(key)
      if (snapshots.size >= 64) snapshots.delete(snapshots.keys().next().value!)
      snapshots.set(key, { at: Date.now(), data })
    }
    return data
  })
}

function loadRaw(fundCode: string): Promise<Snapshot | null> {
  return new Promise((resolve) => {
    const w = window as any
    const url = `${API_URLS.FUND_DETAIL}${fundCode}.js?rt=${Date.now()}`
    const script = document.createElement('script')
    let done = false

    const timer = setTimeout(() => {
      if (done) return
      done = true
      cleanup()
      resolve(null)
    }, LSJZ_CONFIG.TIMEOUT)

    /** 清理本次读过的全局变量，避免污染下一次 pingzhongdata 加载。
     *  已取出的引用快照不受影响（delete 只删 window 属性，不动对象本身）。 */
    const keysToClean = [
      'Data_netWorthTrend', 'fS_name', 'fS_type', 'Data_currentFundManager',
      'Data_fluctuationScale', 'fS_purchaseStatus', 'fS_redeemStatus', 'fund_Rate',
      'fund_minsg', 'syl_1y', 'syl_3y', 'syl_6y', 'syl_1n', 'Data_assetAllocation',
      'Data_fundSharesPositions', 'Data_holderStructure', 'Data_rateInSimilarType',
      'stockCodesNew', 'stockCodes', 'zqCodesNew', 'zqCodes', 'fS_code',
    ]
    function clearGlobals(): void {
      for (const k of keysToClean) {
        try { delete w[k] } catch { w[k] = undefined }
      }
    }
    function cleanup(): void {
      clearTimeout(timer)
      clearGlobals()
      if (script.parentNode) script.parentNode.removeChild(script)
    }

    script.onload = () => {
      if (done) return
      done = true
      if (w.fS_code != null && String(w.fS_code) !== fundCode) {
        cleanup()
        resolve(null)
        return
      }
      const windowData: Record<string, any> = {
        fS_name: w.fS_name,
        fS_type: w.fS_type,
        Data_currentFundManager: w.Data_currentFundManager,
        Data_fluctuationScale: w.Data_fluctuationScale,
        fS_purchaseStatus: w.fS_purchaseStatus,
        fS_redeemStatus: w.fS_redeemStatus,
        fund_Rate: w.fund_Rate,
        fund_minsg: w.fund_minsg,
        syl_1y: w.syl_1y, syl_3y: w.syl_3y, syl_6y: w.syl_6y, syl_1n: w.syl_1n,
        Data_assetAllocation: w.Data_assetAllocation,
        Data_fundSharesPositions: w.Data_fundSharesPositions,
        Data_holderStructure: w.Data_holderStructure,
        Data_rateInSimilarType: w.Data_rateInSimilarType,
        stockCodesNew: w.stockCodesNew,
      }
      const netWorthData = Array.isArray(w.Data_netWorthTrend) ? w.Data_netWorthTrend : null
      cleanup()  // 先取完值再清全局（windowData 是引用快照，clearGlobals 不影响已取对象）
      resolve({ netWorthData, windowData })
    }
    script.onerror = () => {
      if (done) return
      done = true
      cleanup()
      resolve(null)
    }
    clearGlobals()
    script.src = url
    document.head.appendChild(script)
  })
}
