<template>
  <SettingsLayout title="基金页">
    <SettingsSection>
      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">自动刷新估值</span>
          <span class="setting-desc">交易时段内自动刷新基金估值数据</span>
        </div>
        <label class="switch">
          <input type="checkbox" aria-label="自动刷新估值" v-model="settingsStore.autoRefresh" />
          <span class="switch-slider"></span>
        </label>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">基金页估值刷新间隔</span>
          <span class="setting-desc">控制首页基金估值数据的自动刷新频率</span>
        </div>
        <select class="select-input" aria-label="基金页估值刷新间隔" v-model.number="settingsStore.refreshInterval">
          <option :value="5">5 秒 — 最实时，流量消耗大</option>
          <option :value="10">10 秒</option>
          <option :value="15">15 秒</option>
          <option :value="30">30 秒 — 省流量</option>
          <option :value="60">60 秒 — 推荐</option>
          <option :value="120">120 秒 — 最省流量</option>
        </select>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">基金经理变更检测</span>
          <span class="setting-desc">每日检测关注基金的基金经理是否变更并推送通知</span>
        </div>
        <label class="switch">
          <input type="checkbox" aria-label="基金经理变更检测" v-model="settingsStore.enableManagerCheck" />
          <span class="switch-slider"></span>
        </label>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <span class="setting-label">开启实时涨跌幅</span>
          <span class="setting-desc">拉取持仓股票行情并加权推算盘中实时涨跌（详情页实时胶囊 + 列表「实时涨跌幅」排序）。不关注可关闭以节省流量与算力</span>
        </div>
        <label class="switch">
          <input type="checkbox" aria-label="开启实时涨跌幅" v-model="settingsStore.enablePrediction" />
          <span class="switch-slider"></span>
        </label>
      </div>
    </SettingsSection>
  </SettingsLayout>
</template>

<script setup lang="ts">
/** 基金页设置子页 - 自动刷新估值/刷新间隔/经理变更检测 */
import SettingsLayout from '@/components/shared/settings-layout.vue'
import { useSettingsStore } from '@/modules/settings/settings-store'
import SettingsSection from '@/views/settings/settings-section.vue'

const settingsStore = useSettingsStore()
</script>
