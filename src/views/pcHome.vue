<template>
  <div class="pc-home">
    <DeskHeader>
        <SearchBar ref="searchBar" />
        <button class="btn-refresh" :class="{ spinning: refreshing }" @click="manualRefresh" :disabled="refreshing" title="刷新估值">
          <svg class="refresh-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          <span class="countdown-text">{{ countdown }}s</span>
        </button>
    </DeskHeader>
    <div class="desk-layout" :class="{ 'is-wide': wideList && sortedFundRows.length }">
      <main class="pc-center">
        <DashboardStats :stats="dashboardStats" :pc-mode="true" />
        <section class="pc-fund-list">
          <div class="book-head">
            <h2>我的基金 <small>{{ sortedFundRows.length }}</small></h2>
            <router-link v-if="syncState" class="sync-pill" role="status" to="/settings/data" :class="{ saved: syncState === '已同步' }">{{ syncState }}</router-link>
            <button v-if="sortedFundRows.length" type="button" class="width-toggle"
              :aria-pressed="wideList" aria-controls="market-sidebar" @click="wideList = !wideList">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <rect x="2" y="3" width="16" height="14" rx="2"/>
                <path v-if="wideList" d="M12 3v14M6 7l3 3-3 3"/>
                <path v-else d="M7 7l-3 3 3 3m6-6 3 3-3 3"/>
              </svg>
              {{ wideList ? '恢复侧栏' : '展开列表' }}
            </button>
            <router-link to="/manage" v-if="sortedFundRows.length">管理基金</router-link>
            <button v-if="sortedFundRows.length" @click="searchBar?.expand()">＋ 添加基金</button>
          </div>
        <FundList @add="searchBar?.expand()"
          :sorted-rows="sortedFundRows"
          :view-mode="viewMode"
          :sort-field="fundStore.sortField"
          :sort-direction="fundStore.sortDirection"
          :pc-mode="true"
          @remove-fund="handleRemoveFund"
          @quick-remove-fund="handleQuickRemoveFund"
          @change-view-mode="handleViewModeChange"
          @change-sort="handleSortChange"
          @clear-holdings="handleClearHoldings"
        />
        </section>
      </main>
      <aside id="market-sidebar" class="desk-side">
        <IndexBarPC />
        <section class="desk-sector">
          <h2>基金与行业</h2>
          <SectorFull />
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { syncState } from '@/modules/sync/sync-outbox'
import { ref, watch, onActivated, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index'

import DashboardStats from '@/components/dashboard/dashboard-stats.vue'
import FundList from '@/components/fund-list/fund-list.vue'
import DeskHeader from '@/components/shared/desk-header.vue'
import SearchBar from '@/components/search/search-bar.vue'
import IndexBarPC from '@/components/market/index-bar-pc.vue'
import SectorFull from '@/views/sector-full.vue'

import { useFundData } from '@/composables/use-fund-data'
import { useAutoRefresh } from '@/composables/use-auto-refresh'
import { useCrossDay } from '@/composables/use-cross-day'
import { confirm } from '@/composables/use-confirm'
import { useCloudSync } from '@/composables/use-cloud-sync'
import { useAutoSync } from '@/composables/use-auto-sync'
import { useFundStore } from '@/modules/fund/fund-store'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { useSettingsStore } from '@/modules/settings/settings-store'
import { removeKnownManager } from '@/composables/use-manager-check'
import type { ViewMode, SortField, SortDirection } from '@/modules/fund/fund-types'

const fundStore = useFundStore()
const holdingStore = useHoldingStore()
const settingsStore = useSettingsStore()
const wideList = ref(false)
const searchBar = ref<InstanceType<typeof SearchBar>>()
const { sortedFundRows, dashboardStats, refreshData } = useFundData()
const { maybePromptLoad } = useCloudSync()
// 每日 17:00 后自动补推（在加载弹框处理完后再执行）
const { maybeAutoSync } = useAutoSync()
useAutoRefresh()
useCrossDay()

// ===== 手动刷新 =====
const refreshing = ref(false)
const countdown = ref(settingsStore.refreshInterval)

let countdownTimer: ReturnType<typeof setInterval> | null = null

function startCountdown(): void {
  if (countdownTimer) return
  countdown.value = settingsStore.refreshInterval
  countdownTimer = setInterval(() => {
    countdown.value--
    if (countdown.value <= 0) countdown.value = settingsStore.refreshInterval
  }, 1000)
}

function stopCountdown(): void {
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null }
}

async function manualRefresh(): Promise<void> {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await refreshData()
    countdown.value = settingsStore.refreshInterval
  } finally {
    refreshing.value = false
  }
}

watch(() => settingsStore.refreshInterval, () => {
  countdown.value = settingsStore.refreshInterval
})

onMounted(() => {
  startCountdown()
  // 获取所有基金的周期收益（PC 端列表新增列）
  const codes = fundStore.fundCodes
  if (codes.length > 0) fundStore.fetchPeriodReturns([...codes])
})
onUnmounted(() => { stopCountdown() })

onActivated(() => {
  if (fundStore.fundCodes.length > 0 && fundStore.valuationMap.size === 0) refreshData()
  stopCountdown()
  startCountdown()
  // 延迟触发，避开启动公告等其它弹窗叠放；
  // 先处理「是否加载云端数据」，完成后再执行每日 17:00 自动补推
  setTimeout(async () => {
    await maybePromptLoad()
    void maybeAutoSync()
  }, 500)
})

// ===== T+2 提示 =====
watch(() => fundStore.t2HintPending, (pending) => {
  if (pending) fundStore.t2HintPending = false
}, { immediate: true })

// ===== 视图模式 =====
const viewMode = ref<ViewMode>(fundStore.viewMode)

// ===== 事件处理 =====

async function handleQuickRemoveFund(fundCode: string): Promise<void> {
  const ok = await confirm({
    title: '删除确认',
    desc: '确认删除该基金？持仓数据将一并清除。',
    confirmText: '确认删除',
    cancelText: '取消',
  })
  if (!ok) return
  fundStore.removeFund(fundCode)
  holdingStore.removeHoldingsByFund(fundCode)
  removeKnownManager(fundCode)
  ElMessage.success('已删除')
}

async function handleRemoveFund(fundCode: string): Promise<void> {
  const ok = await confirm({
    title: '移除确认',
    desc: '确认移除该基金？持仓数据将一并清除。',
    confirmText: '确认移除',
    cancelText: '取消',
  })
  if (!ok) return
  fundStore.removeFund(fundCode)
  holdingStore.removeHoldingsByFund(fundCode)
  removeKnownManager(fundCode)
  ElMessage.success('已移除')
}

async function handleClearHoldings(code: string): Promise<void> {
  const ok = await confirm({
    title: '清空持仓',
    desc: '确认清空该基金的持仓数据？清空后持仓金额和收益将归零。',
    confirmText: '确认清空',
    cancelText: '取消',
  })
  if (!ok) return
  holdingStore.settleAllByFund(code)
  ElMessage.success('已清空持仓')
}

function handleViewModeChange(mode: ViewMode): void {
  viewMode.value = mode
  fundStore.viewMode = mode
}

function handleSortChange(field: SortField, dir: SortDirection): void {
  fundStore.setSort(field, dir)
}
</script>
