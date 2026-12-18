import { resetOutbox, resumeSync } from '@/modules/sync/sync-outbox'
import { ref } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index'
import { useAuthStore } from '@/modules/auth/auth-store'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { acceptVersion, loadUserConfig } from '@/modules/sync/supabase-client'
import { restoreFundData } from '@/modules/sync/collect-fund-data'
import { hasSyncAsked, markSyncAsked } from '@/modules/sync/sync-flag'
import { confirm } from '@/composables/use-confirm'

export function useCloudSync() {
  const authStore = useAuthStore()

  /** 是否正在弹框/加载中（防重入） */
  const prompting = ref(false)

  /**
   * 首页进入时调用：已登录且未询问过则弹「是否加载云端数据」。
   * 可安全重复调用（未登录 / 已询问 / 正在弹 均直接返回）。
   */
  async function maybePromptLoad(conflict = false): Promise<void> {
    const name = authStore.currentUserName
    if (!name || prompting.value) return
    if (!conflict && hasSyncAsked(name)) return

    prompting.value = true
    try {
      const ok = await confirm({
        title: conflict ? '其他设备已更新' : '加载云端数据',
        desc: `检测到账号「${name}」，是否先在本机备份当前数据，再加载云端版本？保留本机不会覆盖云端。`,
        confirmText: '加载',
        cancelText: '保留本机',
      })
      // 用户已做选择（无论加载与否），标记已询问，本次登录会话内不再弹（登出后清空重问）
      if (!ok) {
        markSyncAsked(name)
        resumeSync()
        return
      }

      const res = await loadUserConfig(name)
      if (!res.ok) {
        ElMessage.error(res.error || '加载失败')
        return
      }
      if (!res.data) {
        acceptVersion(0)
        markSyncAsked(name)
        resumeSync()
        ElMessage.info('云端暂无数据，修改基金后将自动同步')
        return
      }
      useHoldingStore().flushAllPersist()
      restoreFundData(res.data)
      resetOutbox()
      acceptVersion(res.version!)
      markSyncAsked(name)
      ElMessage.success('云端数据已加载，正在刷新...')
      // 跳过 beforeunload 兜底落盘：新设备首次恢复时，内存 store 仍是空数据，
      // reload 前的 flushAllPersist/flushPersist 会用空内存覆盖刚写回 localStorage 的真实数据，
      // 导致持仓/缓存「看似没加载」。置 flag 复用 data-management 的清除保护机制。
      ;(window as unknown as { __skipPersistOnUnload?: boolean }).__skipPersistOnUnload = true
      window.location.reload()
    } catch {
      ElMessage.error("恢复失败，请检查数据格式和浏览器可用空间")
    } finally {
      prompting.value = false
    }
  }

  return { maybePromptLoad }
}
