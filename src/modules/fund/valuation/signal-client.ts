import { NAV_API } from '@/config/constants'

interface Signal {
  code: string
  model: string
  asOf: string
  rate: number
  source: string
}

const rows = new Map<string,Signal>()
let stream: EventSource | undefined

export function signalsFor(code: string) {
  return [...rows.values()].filter(item => {
    const age = Date.now() - Date.parse(item.asOf)
    return item.code === code && age >= 0 && age <= 300000
  })
}

export function openSignals() {
  if (!NAV_API.url || import.meta.env.VITE_ESTIMATE_STREAM !== 'true' || stream || typeof EventSource === 'undefined') return
  let connection: EventSource
  try {
    connection = new EventSource(NAV_API.url + '/api/v1/estimates/stream')
  } catch {
    return
  }
  stream = connection
  connection.onopen = () => rows.clear()
  connection.onmessage = event => {
    if (stream !== connection) return
    try {
      const data = JSON.parse(event.data)
      if (!Array.isArray(data.items) || !Array.isArray(data.removed)) return
      for (const key of data.removed) rows.delete(key)
      for (const item of data.items) {
        if (!item || !/^\d{6}$/.test(item.code) || !['index','etf','bond','gold','overseas','equity','external'].includes(item.model)
          || typeof item.source !== 'string' || !Number.isFinite(item.rate) || typeof item.asOf !== 'string') continue
        rows.set(item.code + ':' + item.model,item)
      }
    } catch {
      rows.clear()
    }
  }
}

export function closeSignals() {
  stream?.close()
  stream = undefined
  rows.clear()
}
