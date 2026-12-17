import { API_URLS, FUND_VALUATION_CONFIG } from '@/config/constants'
import { jsonpRequest, genCallbackName } from '@/shared/net/jsonp-main'
import { getTodayStr } from '../valuation/cn-trading-day'

interface Point {
  min_time?: string
  pre_nav?: number | string
  growthrate?: number | string
  pre_date?: string
}

interface Series {
  name?: string
  fund_name?: string
  networth?: Point[]
}

const pending = new Map<string, Promise<Series | undefined>>()
const recent = new Map<string, { at: number; data: Series }>()

// 估值每轮重新请求。分时图可复用同一轮已经收到的整条曲线。
export function loadSinaSeries(code: string, forChart = false): Promise<Series | undefined> {
  const key = getTodayStr() + ':' + code
  const active = pending.get(key)
  if (active) return active
  const cached = recent.get(key)
  if (forChart && cached && Date.now() - cached.at < 60_000) return Promise.resolve(cached.data)

  const callback = genCallbackName('jsonp_sina')
  const url = API_URLS.INTRADAY_ESTIMATE + '?symbol=' + code + '&callback=' + callback
  const request = jsonpRequest<{ result?: { data?: Series } }>(url, callback, FUND_VALUATION_CONFIG.FUNDGZ_TIMEOUT)
    .then(response => {
      const data = response?.result?.data
      if (data && Array.isArray(data.networth) && data.networth.length) {
        recent.delete(key)
        if (recent.size >= 128) recent.delete(recent.keys().next().value!)
        recent.set(key, { at: Date.now(), data })
      }
      return data
    }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}
