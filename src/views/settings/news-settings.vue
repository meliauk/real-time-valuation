<template>
  <SettingsLayout title="资讯页">
    <SettingsSection>
      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">资讯自动刷新</span>
          <span class="setting-desc">行情页自动拉取最新财经资讯</span>
        </div>
        <label class="switch">
          <input type="checkbox" aria-label="资讯自动刷新" v-model="settingsStore.newsAutoRefresh" />
          <span class="switch-slider"></span>
        </label>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">海外财经资讯</span>
          <span class="setting-desc">拉取 Yahoo Finance、CNBC 等海外 RSS 源。国内网络可能加载较慢，默认关闭</span>
        </div>
        <label class="switch">
          <input type="checkbox" aria-label="海外财经资讯" v-model="settingsStore.overseasNews" />
          <span class="switch-slider"></span>
        </label>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">资讯刷新间隔</span>
          <span class="setting-desc">行情页资讯列表的自动刷新间隔</span>
        </div>
        <select class="select-input" aria-label="资讯刷新间隔" v-model.number="settingsStore.newsRefreshInterval">
          <option :value="30">30 秒</option>
          <option :value="60">1 分钟</option>
          <option :value="120">2 分钟 — 推荐</option>
          <option :value="300">5 分钟</option>
        </select>
      </div>
    </SettingsSection>
  </SettingsLayout>
</template>

<script setup lang="ts">
/** 资讯页设置子页 - 资讯自动刷新/海外资讯/刷新间隔 */
import SettingsLayout from '@/components/shared/settings-layout.vue'
import { useSettingsStore } from '@/modules/settings/settings-store'
import SettingsSection from '@/views/settings/settings-section.vue'

const settingsStore = useSettingsStore()
</script>
