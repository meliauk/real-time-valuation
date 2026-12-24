import { onScopeDispose, ref } from 'vue'
import { accountApiOrigin, currentEmail, tokenFor } from '@/modules/sync/supabase-client'

export const canListUsers = ref(false)

export function usePresence() {
  const email = currentEmail() ?? ''
  canListUsers.value = false
  if (!email) return
  let stopped = false
  let pending = false
  let last = -Infinity
  async function report() {
    if (stopped || pending || document.hidden || !navigator.onLine || currentEmail() !== email) return
    const now = Date.now()
    if (now >= last && now - last < 60_000) return
    last = now
    pending = true
    try {
      const origin = accountApiOrigin()
      if (!origin) return
      const token = await tokenFor(email)
      if (stopped || document.hidden || currentEmail() !== email) return
      const response = await fetch(origin + '/api/v1/presence', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      })
      const allowed = response.ok && (await response.json()).canListUsers === true
      canListUsers.value = !stopped && currentEmail() === email && allowed
    } catch {
      canListUsers.value = false
    } finally {
      pending = false
    }
  }
  const timer = setInterval(report, 60_000)
  function stop() {
    stopped = true
    canListUsers.value = false
    clearInterval(timer)
    document.removeEventListener('visibilitychange', report)
    window.removeEventListener('online', report)
    window.removeEventListener('fund:logout', stop)
  }
  document.addEventListener('visibilitychange', report)
  window.addEventListener('online', report)
  window.addEventListener('fund:logout', stop)
  onScopeDispose(stop)
  void report()
}
