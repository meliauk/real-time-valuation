<template>
  <SettingsLayout title="股票页">
    <SettingsSection>
      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">股票自动刷新</span>
          <span class="setting-desc">行情页自选股数据自动刷新</span>
        </div>
        <label class="switch">
          <input type="checkbox" aria-label="股票自动刷新" v-model="settingsStore.marketAutoRefresh" />
          <span class="switch-slider"></span>
        </label>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">股票刷新间隔</span>
          <span class="setting-desc">控制自选股数据的自动刷新频率</span>
        </div>
        <select class="select-input" aria-label="股票刷新间隔" v-model.number="settingsStore.marketRefreshInterval">
          <option :value="5">5 秒 — 最实时</option>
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
/** 股票页设置子页 - 股票自动刷新/刷新间隔 */
import SettingsLayout from '@/components/shared/settings-layout.vue'
import { useSettingsStore } from '@/modules/settings/settings-store'
import SettingsSection from '@/views/settings/settings-section.vue'

const settingsStore = useSettingsStore()
</script>
