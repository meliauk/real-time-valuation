<template>
  <div class="settings-page">
    <!-- 顶部导航：返回按钮 + 标题 + 恢复默认 -->
    <header class="settings-header glass-card">
      <button class="back-btn" @click="back">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="15 18 9 12 15 6"/>
        </svg>
        <span>返回</span>
      </button>
      <h1 class="settings-title">设置</h1>
      <button class="reset-icon-btn" title="恢复默认设置" @click="showResetConfirm = true" aria-label="恢复默认设置">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
        <span>恢复默认</span>
      </button>
    </header>

    <!-- 可滚动主体：各板块设置入口 -->
    <div class="settings-body">
      <DataQuality />
      <nav class="entry-list glass-card" aria-label="设置分类">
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
    </div>

    <!-- 恢复默认确认弹窗 -->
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
  </div>
</template>

<script setup lang="ts">
import DataQuality from './settings/data-quality.vue'
import { ref } from 'vue'
import { Monitor, TrendCharts, DataLine, Reading, Grid, Histogram, Coin, InfoFilled, ArrowRight } from '@element-plus/icons-vue'
import { useRouter } from 'vue-router'
import { useSettingsStore } from '@/modules/settings/settings-store'
import ConfirmModal from '@/components/shared/confirm-modal.vue'

const router = useRouter()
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

function back() {
  if (window.history.state?.back) router.back()
  else void router.replace('/mine')
}

function executeResetDefaults(): void {
  settingsStore.resetToDefaults()
  showResetConfirm.value = false
}
</script>

<style scoped>
.settings-page {
  padding: var(--spacing-md);
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  gap: var(--spacing-sm);
}

.settings-header {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  flex-shrink: 0;
}

/* 返回按钮：沿用 manage.vue 的 .back-btn 样式 */
.back-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: var(--font-xs);
  transition: all var(--transition-fast);
  flex-shrink: 0;
}
.back-btn:hover { color: var(--text-primary); border-color: var(--border-hover); }

/* 恢复默认设置图标按钮 */
.reset-icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-rise-glow);
  background: var(--color-rise-glow);
  color: var(--color-rise);
  cursor: pointer;
  transition: all var(--transition-fast);
  flex-shrink: 0;
}
.reset-icon-btn:hover {
  background: var(--color-rise);
  color: #fff;
  border-color: var(--color-rise);
  box-shadow: var(--shadow-rise-glow);
}

.settings-title {
  flex: 1;
  font-size: var(--font-lg);
  font-weight: 700;
  color: var(--text-primary);
  text-align: center;
}

.settings-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: var(--spacing-md);
}

/* 栏目入口列表：与 mine.vue 同款，hover 只选中单个条目 */
.entry-list {
  display: flex;
  flex-direction: column;
  padding: var(--spacing-xs) var(--spacing-sm);
}
.entry-list.glass-card:hover {
  background-color: transparent;
  border-color: var(--border-default);
  box-shadow: var(--glass-shadow);
}
.entry-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-md) var(--spacing-sm);
  background: transparent;
  border: none;
  border-top: 1px solid var(--border-default);
  cursor: pointer;
  text-align: left;
  transition: background var(--transition-fast);
  font-family: inherit;
}
.entry-item:first-child {
  border-top: none;
}
.entry-item:hover {
  background: var(--bg-card-hover);
}
.entry-item:active {
  background: var(--color-primary-glow);
  transform: scale(0.995);
}
.entry-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: transform var(--transition-fast);
}
.entry-item:hover .entry-icon,
.entry-item:active .entry-icon {
  transform: translateX(2px);
}
.entry-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}
.entry-label {
  font-size: var(--font-md);
  font-weight: 600;
  color: var(--text-primary);
}
.entry-desc {
  font-size: var(--font-xs);
  color: var(--text-muted);
}
.entry-arrow {
  flex-shrink: 0;
  color: var(--text-muted);
  opacity: 0.6;
  transition: transform var(--transition-fast), opacity var(--transition-fast);
}
.entry-item:hover .entry-arrow,
.entry-item:active .entry-arrow {
  transform: translateX(2px);
  opacity: 1;
}

@media (max-width: 767px) {
  .settings-page { padding: var(--spacing-sm); }
  .settings-header { padding: var(--spacing-sm) var(--spacing-md); }
}
.entry-item { text-decoration: none; min-width: 0; }
.entry-icon { width: 40px; height: 40px; background: color-mix(in srgb, currentColor 10%, transparent); border-radius: 12px; }
.reset-icon-btn span { display: none; }
@media (min-width: 1024px) {
  .settings-page .settings-header.glass-card {
    padding: 6px 0;
    border: 0;
    box-shadow: none;
    background: transparent;
    backdrop-filter: none;
  }
  .settings-header .back-btn { display: none; }
  .settings-header .settings-title { font-size: 26px; text-align: left; }
  .reset-icon-btn { width: auto; padding: 0 14px; gap: 8px; color: var(--text-secondary); background: var(--paper); border-color: var(--panel-line); }
  .reset-icon-btn span { display: inline; }
  .reset-icon-btn:hover { color: var(--color-primary); background: var(--paper); border-color: currentColor; box-shadow: none; }
  .settings-body .entry-list.glass-card {
    display: grid;
    grid-template-columns: repeat(4,minmax(0,1fr));
    gap: 18px;
    padding: 2px;
    background: transparent;
    border: none;
    box-shadow: none;
    backdrop-filter: none;
  }
  .settings-page .entry-list .entry-item {
    position: relative;
    padding: 24px;
    border: 1px solid var(--panel-line);
    border-radius: 18px;
    box-shadow: var(--lift);
    background: var(--paper);
    flex-direction: column;
    align-items: flex-start;
    gap: 22px;
    transition: border-color .15s, box-shadow .15s;
  }
  .settings-page .entry-list .entry-item:hover { border-color: var(--color-primary); box-shadow: 0 6px 16px #1642a00c; }
  .settings-page .entry-item .entry-arrow { position: absolute; top: 40px; right: 22px; }
  .settings-page .entry-item .entry-text { gap: 7px; }
  .settings-page .entry-item .entry-label { font-size: 18px; }
  .settings-page .entry-item .entry-desc { font-size: 13px; line-height: 1.6; }
}
</style>
