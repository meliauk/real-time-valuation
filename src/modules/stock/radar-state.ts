import { defineStore } from 'pinia'
import { ref } from 'vue'
import { loadJSON, saveJSON } from '@/shared/cache/local-storage-io'
import { eligible, type Stock } from './radar-rules'
import { defaults, type Board } from './radar-catalog'

const key = 'stock-radar-v1'
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')

export const useRadar = defineStore('stock-radar', () => {
  const saved = loadJSON<{ held?: Stock[]; industries?: string[]; read?: string[] } | null>(key, null)
  const held = ref(Array.isArray(saved?.held) ? saved.held.filter(x => x && typeof x.name === 'string' && eligible(x)) : [])
  const industries = ref<string[] | null>(strings(saved?.industries) ? saved.industries : null)
  function resolveIndustries(boards: Board[]) {
    const keys = industries.value ?? defaults
    return [...new Set(keys.map(key => boards.find(b => b.remote === key)?.name ?? key))]
  }
  const read = ref(strings(saved?.read) ? saved.read : [])
  const failed = ref(false)
  function save() {
    failed.value = !saveJSON(key, { held: held.value, industries: industries.value, read: read.value })
  }
  function owns(code: string) {
    return held.value.some(x => x.code === code)
  }
  function toggle({ code, name, emMarketCode }: Stock) {
    if (!eligible({ code, emMarketCode })) return
    if (owns(code)) held.value = held.value.filter(x => x.code !== code)
    else held.value.push({ code, name, emMarketCode })
    save()
  }
  function acknowledge(ids: string[]) {
    read.value = [...new Set([...read.value, ...ids])].slice(-1000)
    save()
  }
  return { held, industries, read, failed, save, owns, toggle, acknowledge, resolveIndustries }
})

export function generation() {
  let id = 0
  return () => {
    const current = ++id
    return () => current === id
  }
}
