<template>
  <div class="settings-sub-page">
    <header class="settings-header glass-card">
      <button class="back-btn" type="button" @click="back">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="m15 18-6-6 6-6" />
        </svg>
        返回
      </button>
      <h1 class="page-title">{{ title }}</h1>
      <RouterLink class="all-settings" to="/settings">全部设置</RouterLink>
    </header>
    <div class="settings-body">
      <slot />
    </div>
    <slot name="overlay" />
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'

defineProps<{ title: string }>()
const router = useRouter()

function back() {
  if (window.history.state?.back) router.back()
  else void router.replace('/settings')
}
</script>

<style scoped>
.all-settings { color: var(--color-primary); font-size: 14px; text-decoration: none; display: flex; align-items: center; min-height: 44px }
@media (max-width: 767px) {
  .all-settings { font-size: 12px; width: 60px; justify-content: flex-end }
}
</style>
