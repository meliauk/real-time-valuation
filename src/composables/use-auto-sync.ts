import { useCloudSync } from './use-cloud-sync'
import { hasSyncAsked } from '@/modules/sync/sync-flag'
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index'
import { useAuthStore } from '@/modules/auth/auth-store'
import { useFundStore } from '@/modules/fund/fund-store'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { drain, syncState, syncing } from '@/modules/sync/sync-outbox'
import {
  hasDailySyncedToday,
  getLastSyncAt,
  shanghaiNowHour,
} from '@/modules/sync/sync-flag'

/** 自动同步触发小时（Asia/Shanghai）：每天 17:00 起可补推 */
const AUTO_SYNC_HOUR = 17

export function useAutoSync() {
  const authStore = useAuthStore()
  const { maybePromptLoad } = useCloudSync()

  /** 上次同步时间（ISO 字符串；无记录为 null） */
  const lastSyncAt = ref<string | null>(null)
  /** 今天（Asia/Shanghai）是否已完成同步 */
  const syncedToday = ref(false)

  /** 当前云端登录用户名（未登录为 null） */
  const userName = computed<string | null>(() => authStore.currentUserName)

  /**
   * 从本地缓存刷新同步状态（用户名变化或同步完成后调用）。
   * 同步标记是纯 localStorage 数据，非响应式，需手动刷新到 ref 供 UI 展示。
   */
  function refreshSyncState(): void {
    const name = authStore.currentUserName
    lastSyncAt.value = name ? getLastSyncAt(name) : null
    syncedToday.value = name ? hasDailySyncedToday(name) : false
  }

  /**
   * 本地是否存在可同步的实质数据（自选基金或持仓）。
   * 用于避免在空本地环境下上传空 JSON 覆盖云端已有数据。
   * @returns true=有可同步数据
   */
  function hasLocalData(): boolean {
    return useFundStore().fundCodes.length > 0 || useHoldingStore().holdings.length > 0
  }

  /**
   * 执行一次全量上传（版本匹配后上传）。
   * @param name 云端登录用户名
   * @param silent 是否静默（true=自动补推，失败仅轻提示不打断；false=手动同步，给出明确成功/失败提示）
   * @returns true=同步成功，false=失败
   * @throws 不抛出：内部捕获并转为提示，保证调用方流程不中断
   */
  async function doSync(silent: boolean): Promise<boolean> {
    try {
      useHoldingStore().flushAllPersist()
      const res = await drain(true)
      if (!res?.ok) {
        if (res?.conflict && !silent) await maybePromptLoad(true)
        else if (!silent) ElMessage.warning(syncState.value || '暂时无法同步')
        return false
      }
      refreshSyncState()
      if (!silent) ElMessage.success(syncState.value)
      return true
    } catch {
      return false
    }
  }

  /**
   * 手动同步：设置页按钮调用，强制全量上传（忽略当日已同步标记）。
   * 未登录或本地无数据时给出提示并返回。
   */
  async function manualSync(): Promise<void> {
    const name = authStore.currentUserName
    if (!name) {
      ElMessage.warning('请先登录后再同步')
      return
    }
    if (syncing.value) return
    if (!hasLocalData() && !syncState.value) {
      ElMessage.info('本地暂无可同步的基金数据')
      return
    }
    await doSync(false)
  }

  /**
   * 自动补推：首页进入时调用。
   * 仅当已登录、当前为上海时区 17:00 之后、当天未同步、且本地有实质数据时静默上传一次。
   * 可安全重复调用（未登录/未到时间/已同步/正在同步 均直接返回）。
   */
  async function maybeAutoSync(): Promise<void> {
    const name = authStore.currentUserName
    if (!name || syncing.value) return
    if (!hasSyncAsked(name) || (window as any).__skipPersistOnUnload) return
    if (shanghaiNowHour() < AUTO_SYNC_HOUR) return
    if (hasDailySyncedToday(name)) return
    if (!hasLocalData()) return
    await doSync(true)
  }

  watch(syncState, refreshSyncState)
  return {
    syncState,
    syncing,
    lastSyncAt,
    syncedToday,
    userName,
    refreshSyncState,
    manualSync,
    maybeAutoSync,
  }
}
