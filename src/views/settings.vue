<template>
  <SettingsLayout title="设置" overview>
    <template #action>
      <button class="reset-icon-btn" title="恢复默认设置" @click="showResetConfirm = true" aria-label="恢复默认设置">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
        <span>恢复默认</span>
      </button>
    </template>
    <nav class="entry-list" aria-label="设置分类">
      <RouterLink v-for="item in entries" :key="item.path" class="entry-item" :to="'/settings/' + item.path">
        <span class="entry-icon" :style="{ color: item.color }">
          <component :is="item.icon" width="24" height="24" aria-hidden="true" />
        </span>
        <span class="entry-text">
          <span class="entry-label">{{ item.label }}</span>
          <span class="entry-desc">{{ item.desc }}</span>
        </span>
        <ArrowRight class="entry-arrow" width="16" height="16" aria-hidden="true" />
      </RouterLink>
    </nav>
    <AdminUsers v-if="canListUsers" />
    <DataQuality />
    <template #overlay>
      <ConfirmModal
        :visible="showResetConfirm"
        title="恢复默认设置"
        desc="将主题、动画效果、刷新间隔等所有设置恢复为默认值。自选基金、持仓等数据不受影响。"
        confirm-text="确认恢复"
        cancel-text="取消"
        @confirm="executeResetDefaults"
        @cancel="showResetConfirm = false"
        @update:visible="showResetConfirm = false"
      />
    </template>
  </SettingsLayout>
</template>

<script setup lang="ts">
import { canListUsers } from '@/composables/use-presence'
import AdminUsers from './settings/admin-users.vue'
import DataQuality from './settings/data-quality.vue'
import { ref } from 'vue'
import { Monitor, TrendCharts, DataLine, Reading, Grid, Histogram, Coin, InfoFilled, ArrowRight } from '@element-plus/icons-vue'
import SettingsLayout from '@/components/shared/settings-layout.vue'
import { useSettingsStore } from '@/modules/settings/settings-store'
import ConfirmModal from '@/components/shared/confirm-modal.vue'

const settingsStore = useSettingsStore()
const showResetConfirm = ref(false)

const entries = [
  { path: 'appearance', label: '外观与视觉', desc: '主题、动画与毛玻璃效果', icon: Monitor, color: 'var(--color-primary)' },
  { path: 'fund', label: '基金页', desc: '估值刷新与基金经理变更提醒', icon: TrendCharts, color: '#0eaa92' },
  { path: 'stock', label: '股票页', desc: '自选股票自动刷新与间隔', icon: DataLine, color: '#8874ed' },
  { path: 'indices', label: '指数选择', desc: '选择看板展示的市场指数', icon: Histogram, color: '#df8b2a' },
  { path: 'news', label: '资讯页', desc: '资讯刷新与海外资讯来源', icon: Reading, color: '#388ce8' },
  { path: 'sector', label: '板块页', desc: '板块行情自动刷新与间隔', icon: Grid, color: '#0eaa92' },
  { path: 'data', label: '数据管理', desc: '账号同步与本地数据清理', icon: Coin, color: '#8874ed' },
  { path: 'about', label: '关于', desc: '版本、数据来源与免责声明', icon: InfoFilled, color: 'var(--color-primary)' },
]

function executeResetDefaults(): void {
  settingsStore.resetToDefaults()
  showResetConfirm.value = false
}
</script>

<style scoped>
.entry-list {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
.entry-list .entry-item {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 16px;
  padding: 20px 22px;
  text-decoration: none;
}
.entry-list .entry-item:hover { border-color: var(--color-primary) }
.entry-icon { width: 44px; height: 44px; display: grid; place-items: center }
.entry-arrow { grid-area: 1 / 2 }
.entry-text { display: grid; grid-column: 1 / -1; gap: 4px }
.entry-label { font-size: 17px; font-weight: 700; color: var(--text-primary) }
.entry-desc { font-size: 14px }
@media (max-width: 1023px) {
  .entry-list { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px }
  .entry-list .entry-item { grid-template-columns: auto 1fr auto }
  .entry-arrow { grid-column: 3 }
  .entry-text { grid-column: 2 }
  .entry-desc { font-size: 13px }
}
@media (max-width: 767px) {
  .entry-list { grid-template-columns: minmax(0, 1fr); gap: 10px }
}
</style>
