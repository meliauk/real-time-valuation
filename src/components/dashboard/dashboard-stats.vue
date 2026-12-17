<template>
  <!-- 仪表盘 - 横向贯通命令条（整条点击展开/收起） -->
  <div
    class="dashboard-strip glass-card"
    :class="[
      { 'is-collapsed': collapsed, 'pc-mode': pcMode },
      collapsed ? 'strip-' + overallColor : ''
    ]"
    role="button"
    tabindex="0"
    :aria-expanded="!collapsed"
    :title="collapsed ? '展开统计' : '收起统计'"
    @click="toggleCollapse"
    @keydown.enter.prevent="toggleCollapse"
    @keydown.space.prevent="toggleCollapse"
  >
    <!-- 装饰波纹，不表示净值走势 -->
    <svg class="portfolio-wave" viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true">
      <path v-for="i in 38" :key="i" :d="`M0 ${115+i*2} C185 ${140-i*4} 230 ${-30+i*6} 364 ${70+i*1.6} S514 ${45-i*3} 620 ${-12+i*4}`" />
    </svg>

    <!-- 展开状态：持有金额 -->
    <div class="strip-hero">
      <span class="hero-label">持有金额 <span class="unit">CNY</span></span>
      <span :class="['hero-value font-number', !p.holding && 'privacy-blur']">
        <NumberTransition :value="stats.totalHoldingAmount" type="compactMoney" />
      </span>
    </div>

    <div class="strip-divider"></div>

    <!-- 指标：2×2 矩阵 -->
    <div class="strip-metrics">
      <div class="metric-cell">
        <span :class="['metric-value font-number', todayFmt.cssClass, !p.todayProfit && 'privacy-blur']">
          <span v-if="stats.missingRateCount" :title="stats.missingRateCount + ' 只基金缺少涨幅'">--</span>
          <NumberTransition v-else :value="stats.todayProfit" type="compactProfit" />
        </span>
        <span class="metric-label">今日收益</span>
      </div>
      <div class="metric-cell metric-cell-extra">
        <span :class="['metric-value font-number', totalFmt.cssClass, !p.totalProfit && 'privacy-blur']">
          <NumberTransition :value="stats.totalProfit" type="compactProfit" />
        </span>
        <span class="metric-label">累计收益</span>
      </div>
      <div class="metric-cell">
        <span :class="['metric-rate font-number', todayRateFmt.cssClass, !p.todayRate && 'privacy-blur']">
          <span v-if="stats.missingRateCount" :title="stats.missingRateCount + ' 只基金缺少涨幅'">--</span>
          <NumberTransition v-else :value="stats.todayReturnRate" type="rate" />
        </span>
        <span class="metric-label">今日收益率</span>
      </div>
      <div class="metric-cell metric-cell-extra">
        <span :class="['metric-rate font-number', rateFmt.cssClass, !p.totalRate && 'privacy-blur']">
          <NumberTransition :value="stats.overallChangeRate" type="rate" />
        </span>
        <span class="metric-label">累计收益率</span>
      </div>
    </div>

    <!-- 统计卡片整体控制收起与展开 -->
    <button class="collapse-tab" tabindex="-1" aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline v-if="collapsed" points="6 9 12 15 18 9" />
        <polyline v-else points="6 15 12 9 18 15" />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, type PropType } from 'vue'
import NumberTransition from '@/components/shared/number-transition.vue'
import { formatProfitWithColor, formatRateWithColor } from '@/shared/utils/money-format'
import { useSettingsStore } from '@/modules/settings/settings-store'
import type { DashboardStats } from '@/modules/holding/holding-types'

const COLLAPSED_KEY = 'dashboard_stats_collapsed'

const props = defineProps({
  stats: { type: Object as PropType<DashboardStats>, required: true },
  /** 桌面布局 */
  pcMode: { type: Boolean, default: false },
})
const collapsed = ref(localStorage.getItem(COLLAPSED_KEY) === '1')

const settingsStore = useSettingsStore()
const p = computed(() => settingsStore.privacy)

function toggleCollapse(): void {
  collapsed.value = !collapsed.value
  localStorage.setItem(COLLAPSED_KEY, collapsed.value ? '1' : '0')
}

const todayFmt = computed(() => formatProfitWithColor(props.stats.todayProfit))
const totalFmt = computed(() => formatProfitWithColor(props.stats.totalProfit))
const todayRateFmt = computed(() => formatRateWithColor(props.stats.todayReturnRate))
const rateFmt = computed(() => formatRateWithColor(props.stats.overallChangeRate))

/** 整体涨跌色（用于收起状态边框） */
const overallColor = computed(() => {
  if (props.stats.todayProfit > 0) return 'rise'
  if (props.stats.todayProfit < 0) return 'fall'
  return 'flat'
})
</script>
