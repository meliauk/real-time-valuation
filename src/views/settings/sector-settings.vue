<template>
  <SettingsLayout title="板块页">
    <SettingsSection>
      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">板块自动刷新</span>
          <span class="setting-desc">仅在榜单可见时刷新，非交易时段降低频率</span>
        </div>
        <label class="switch">
          <input type="checkbox" aria-label="板块自动刷新" v-model="settingsStore.sectorAutoRefresh" />
          <span class="switch-slider"></span>
        </label>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">板块刷新间隔</span>
          <span class="setting-desc">行业榜最短 15 秒刷新，单只 ETF 延时资金流仅在点击时查询</span>
        </div>
        <select class="select-input" aria-label="板块刷新间隔" v-model.number="settingsStore.sectorRefreshInterval">
          <option :value="5">5 秒</option>
          <option :value="10">10 秒</option>
          <option :value="15">15 秒</option>
          <option :value="30">30 秒</option>
          <option :value="60">60 秒 — 推荐</option>
          <option :value="120">120 秒 — 最省流量</option>
        </select>
      </div>
    </SettingsSection>
  </SettingsLayout>
</template>

<script setup lang="ts">
/** 板块页设置子页 - 板块自动刷新/刷新间隔 */
import SettingsLayout from '@/components/shared/settings-layout.vue'
import { useSettingsStore } from '@/modules/settings/settings-store'
import SettingsSection from '@/views/settings/settings-section.vue'

const settingsStore = useSettingsStore()
</script>
