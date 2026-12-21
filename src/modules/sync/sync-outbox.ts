import { ref } from 'vue'
import { scopedKey, pageOwner, hasFailedWrite } from '@/shared/cache/local-storage-io'
import { collectFundData, durable } from './collect-fund-data'
import { currentEmail, currentRevision, syncUserConfig } from './supabase-client'
import { hasSyncAsked, markDailySyncedToday, markLastSyncAt } from './sync-flag'

const dirty = scopedKey('snapshot-dirty')
const pending = scopedKey('snapshot-pending')
export const syncState = ref('')
export const syncing = ref(false)
let timer: ReturnType<typeof setTimeout>
let delay = 1000
let generation = 0
let paused = false

function schedule(ms: number) {
  clearTimeout(timer)
  timer = setTimeout(() => { void drain() }, ms)
}

export function resetOutbox() {
  generation++
  delay = 1000
  clearTimeout(timer)
  localStorage.removeItem(dirty)
  localStorage.removeItem(pending)
  syncState.value = ''
}

export function pauseForClear() {
  paused = true
  resetOutbox()
}

export function markChanged() {
  if (paused || !pageOwner || !currentEmail()) return
  try {
    localStorage.setItem(dirty, JSON.stringify({ id: crypto.randomUUID(), expected: currentRevision() }))
    syncState.value = '待同步'
    schedule(650)
  } catch {
    syncState.value = '本地存储异常'
  }
}

export function resumeSync() {
  if (!pageOwner || !currentEmail() || paused) return
  try {
    if (!localStorage.getItem(dirty) && !localStorage.getItem(pending)) return
  } catch {
    syncState.value = '本地存储异常'
    return
  }
  syncState.value = '待同步'
  schedule(100)
}

export async function drain(manual = false) {
  const email = currentEmail()
  if (!email || syncing.value || paused) return
  if (!manual && !hasSyncAsked(email)) return
  if (hasFailedWrite(durable)) {
    syncState.value = '本地保存失败，请检查空间'
    return
  }
  if (!navigator.onLine) {
    if (manual) markChanged()
    syncState.value = '离线待同步'
    return
  }
  const epoch = generation
  syncing.value = true
  clearTimeout(timer)
  try {
    const raw = localStorage.getItem(dirty)
    let frozen = localStorage.getItem(pending)
    if (!frozen && !raw && !manual) return
    if (!frozen) {
      const change = raw ? JSON.parse(raw) : { expected: currentRevision() }
      const payload = collectFundData(true)
      if (Object.keys(payload).length < 2) throw Error()
      frozen = JSON.stringify({ ...change, payload })
      localStorage.setItem(pending, frozen)
    }
    const job = JSON.parse(frozen)
    syncState.value = '同步中'
    const result = await syncUserConfig(email, job.payload, job.expected, job.ticket)
    if (epoch !== generation || currentEmail() !== email) return
    if (hasFailedWrite(durable)) {
      syncState.value = '本地保存失败，请检查空间'
      return
    }
    if (result.pending) {
      if (result.ticket && result.ticket !== job.ticket && localStorage.getItem(pending) === frozen) {
        localStorage.setItem(pending, JSON.stringify({ ...job, ticket: result.ticket }))
      }
      syncState.value = '等待云端确认'
      schedule(Math.min(delay, 15000))
      delay = Math.min(15000, delay * 2)
      return result
    }
    if (result.conflict) {
      syncState.value = '版本冲突'
      return result
    }
    if (!result.ok) throw Error()
    if (localStorage.getItem(pending) === frozen) localStorage.removeItem(pending)
    const latest = localStorage.getItem(dirty)
    if (latest) {
      const change = JSON.parse(latest)
      if (change.id === job.id) localStorage.removeItem(dirty)
      else if (change.expected === job.expected) {
        change.expected = currentRevision()
        localStorage.setItem(dirty, JSON.stringify(change))
      }
    }
    markLastSyncAt(email)
    markDailySyncedToday(email)
    delay = 1000
    syncState.value = '已同步'
    resumeSync()
    return result
  } catch {
    if (generation === epoch && currentEmail() === email) {
      syncState.value = '同步失败，待重试'
      schedule(delay)
      delay = Math.min(60000, delay * 2)
    }
  } finally {
    syncing.value = false
  }
}
