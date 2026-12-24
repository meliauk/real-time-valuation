import { effectScope } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { usePresence, canListUsers } from '@/composables/use-presence'
const auth = vi.hoisted(() => ({ email: 'sample@test.local' as string | null }))
vi.mock('@/modules/sync/supabase-client', () => ({
  currentEmail: () => auth.email, tokenFor: async () => 'sample', accountApiOrigin: () => 'https://api.test',
}))
let scope = effectScope()
const request = vi.fn()
beforeEach(() => {
  scope = effectScope()
  auth.email = 'sample@test.local'
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', request.mockReset().mockImplementation(async () => Response.json({ canListUsers: true })))
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('游客不发请求', async () => {
  auth.email = null
  scope.run(usePresence)
  await vi.advanceTimersByTimeAsync(120000)
  expect(request).not.toHaveBeenCalled()
})
it('前台每分钟上报，隐藏暂停，退出立即移除管理员权限', async () => {
  scope.run(usePresence)
  await vi.advanceTimersByTimeAsync(61000)
  expect(request).toHaveBeenCalledTimes(2)
  expect(canListUsers.value).toBe(true)
  Object.assign(document, { hidden: true })
  await vi.advanceTimersByTimeAsync(60000)
  expect(request).toHaveBeenCalledTimes(2)
  Object.assign(document, { hidden: false })
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(1)
  expect(request).toHaveBeenCalledTimes(3)
  window.dispatchEvent(new Event('fund:logout'))
  expect(canListUsers.value).toBe(false)
  await vi.advanceTimersByTimeAsync(60000)
  expect(request).toHaveBeenCalledTimes(3)
})
it('账号切换后丢弃迟到的授权响应', async () => {
  request.mockImplementationOnce(async () => {
    auth.email = 'other@test.local'
    return Response.json({ canListUsers: true })
  })
  scope.run(usePresence)
  await vi.advanceTimersByTimeAsync(1)
  expect(canListUsers.value).toBe(false)
})
