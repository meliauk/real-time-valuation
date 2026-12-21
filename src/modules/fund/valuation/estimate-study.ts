import { loadJSON, saveJSON } from '@/shared/cache/local-storage-io'
import { beijingNow } from '@/shared/utils/date-format'
import type { FundValuation } from '../fund-types'
import type { LsjzRealData } from './lsjz-fetch'
import { getPreviousTradingDay, isFundDay } from './cn-trading-day'
import { signalsFor } from './signal-client'

export interface Observation {
  date: string
  rates: Record<string, number>
  actual?: number
}

export interface Study {
  date: string
  rate?: number
  sources: string[]
  baseline: (number | null)[]
  errors: (number | null)[]
  count: number
  reference?: { source:string; rate:number; asOf:string }
  selected: boolean
}

export function evaluate(history: Observation[], date: string, rates: Record<string, number>) {
  const prior = history.filter(row => row.date < date && Number.isFinite(row.actual))
    .sort((a,b) => a.date.localeCompare(b.date)).slice(-60)
  function mae(rows: Observation[], model: string) {
    const values = rows.filter(row => Number.isFinite(row.rates[model]))
    if (!values.length) return null
    return values.reduce((sum,row) => sum + Math.abs(row.rates[model] - row.actual!), 0) / values.length
  }
  let sum = 0
  let mass = 0
  const entries = Object.entries(rates).filter(([,rate]) => Number.isFinite(rate) && rate >= -100 && rate <= 100)
  const sorted = entries.map(([,rate]) => rate).sort((a,b) => a-b)
  const median = sorted[Math.floor(sorted.length / 2)]
  const accepted = entries.filter(([,rate]) => entries.length < 3 || Math.abs(rate - median) <= 3)
  for (const [model,rate] of accepted) {
    const samples = prior.filter(row => Number.isFinite(row.rates[model])).slice(-20)
    const error = samples.length >= 5 ? mae(samples,model)! : 0.5
    const weight = 1 / Math.max(0.1, error)
    sum += rate * weight
    mass += weight
  }
  const paired = prior.filter(row => Number.isFinite(row.rates.sina) && Number.isFinite(row.rates.blend))
  const windows = [5,20,60]
  const errors = windows.map(n => mae(paired.slice(-n), 'blend'))
  const baseline = windows.map(n => mae(paired.slice(-n), 'sina'))
  const rate = accepted.length >= 2 ? Number((sum / mass).toFixed(4)) : undefined
  return { rate, errors, baseline, count: paired.length, models: accepted.map(([name]) => name) }
}

// 只以已观测的收盘前预测做样本。确认日后不能倒填当日预测。
export function studyEstimate(v: FundValuation, type: string, nav: LsjzRealData | null, localRate?: number) {
  const code = v.fundcode
  const time = beijingNow()
  const date = time.format('YYYY-MM-DD')
  const hhmm = time.format('HH:mm')
  const key = 'estimate-study-v1:' + code
  const stored = loadJSON<Observation[]>(key, [])
  const history = Array.isArray(stored) ? stored.filter(row => row && typeof row.date === 'string'
    && /^\d{4}-\d\d-\d\d$/.test(row.date) && row.rates && typeof row.rates === 'object'
    && row.date <= date).slice(-61) : []
  let changed = false
  for (const point of nav?.recentNavs ?? []) {
    const match = history.find(row => row.date === point.date)
    if (match && typeof point.growth === 'number' && Number.isFinite(point.growth) && match.actual !== point.growth) {
      match.actual = point.growth
      changed = true
    }
  }
  const rates: Record<string,number> = {}
  const names: Record<string,string> = {}
  const eligible = !!type && v.delayDays === 1 && v.isEstimated && isFundDay(code) && !/货币|QDII|FOF/i.test(type)
  if (eligible) {
    const age = time.valueOf() - Date.parse(v.gztime.replace(' ', 'T') + '+08:00')
    if (v.rateSource === '新浪' && !v.rateMissing && age >= 0 && age <= 300000) {
      rates.sina = v.gszzl
      names.sina = '新浪'
    }
    if (localRate != null && /股票|混合|指数/.test(type)) {
      rates.holdings = localRate
      names.holdings = '持仓加权'
    }
    for (const signal of signalsFor(code)) {
      if (date !== new Date(Date.parse(signal.asOf) + 28800000).toISOString().slice(0,10)) continue
      rates[signal.model] = signal.rate
      names[signal.model] = signal.source
    }
  }
  const result = evaluate(history,date,rates)
  const study: Study = { ...result, date, sources: result.models.map(model => names[model]), selected:false }
  if (v.delayDays === 2) {
    const foreign = signalsFor(code).find(item => item.model === 'overseas' || item.model === 'gold')
    if (foreign) study.reference = { source:foreign.source, rate:foreign.rate, asOf:foreign.asOf }
  }
  if (eligible && hhmm >= '14:50' && hhmm <= '15:00' && rates.sina != null) {
    const existing = history.find(row => row.date === date)
    if (existing?.actual == null) {
      const sample = result.rate == null ? rates : { ...rates, blend:result.rate }
      if (!existing) {
        history.push({ date, rates:sample })
        changed = true
      } else if (Object.keys(sample).length >= Object.keys(existing.rates).length && JSON.stringify(sample) !== JSON.stringify(existing.rates)) {
        existing.rates = sample
        changed = true
      }
    }
  }
  if (changed) saveJSON(key,history.slice(-61))
  const allowed = String(import.meta.env.VITE_ESTIMATE_CODES ?? '').split(',').map(s => s.trim())
  const comparable = history.filter(row => row.date < date && Number.isFinite(row.actual) && Number.isFinite(row.rates.blend)
    && Number.isFinite(row.rates.sina)).slice(-20)
  const sameModels = comparable.every(row => result.models.length === Object.keys(row.rates).length - 1
    && result.models.every(model => Number.isFinite(row.rates[model])))
  if (eligible && sameModels && allowed.includes(code) && result.count >= 20 && result.errors[1]! < result.baseline[1]!
    && result.rate != null && result.models.includes('sina') && Math.abs(result.rate - rates.sina) <= 1
    && nav && nav.jzrq === getPreviousTradingDay(undefined,code) && nav.dwjz > 0) {
    study.selected = true
    v.gszzl = result.rate
    v.gz = nav.dwjz * (1 + result.rate / 100)
    v.rateSource = '综合估算'
  }
  if (study.reference || result.rate != null || result.count) v.study = study
}
