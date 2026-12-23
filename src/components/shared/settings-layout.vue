<template>
  <div :class="overview ? 'settings-page' : 'settings-sub-page'">
    <header class="settings-header settings-banner">
      <svg class="portfolio-wave" viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="i in 38" :key="i" :d="`M0 ${115+i*2} C185 ${140-i*4} 230 ${-30+i*6} 364 ${70+i*1.6} S514 ${45-i*3} 620 ${-12+i*4}`" />
      </svg>
      <button class="back-btn" type="button" @click="back">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="m15 18-6-6 6-6" />
        </svg>
        返回
      </button>
      <h1 class="page-title">{{ title }}</h1>
      <slot name="action">
        <RouterLink class="all-settings" to="/settings">全部设置</RouterLink>
      </slot>
    </header>
    <div class="settings-body">
      <slot />
    </div>
    <slot name="overlay" />
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'

const props = defineProps<{ title: string; overview?: boolean }>()
const router = useRouter()

function back() {
  if (window.history.state?.back) router.back()
  else void router.replace(props.overview ? '/mine' : '/settings')
}
</script>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  padding: 12px;
  gap: 12px;
  overflow: hidden;
}
.settings-page .settings-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 16px;
}
.settings-page .settings-banner, .settings-sub-page .settings-banner {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  align-items: center;
  flex: none;
  gap: 16px;
  padding: 22px 24px;
  border-radius: 16px;
  background: var(--dash-strip-bg);
  box-shadow: 0 7px 18px #1a4dac18;
}
.settings-banner .portfolio-wave { top: 0; height: 100%; opacity: .32; pointer-events: none }
.settings-banner h1.page-title {
  flex: 1;
  color: white;
  font-size: 24px;
  font-weight: 700;
  text-align: left;
}
.settings-banner :deep(:is(.back-btn,.reset-icon-btn,.all-settings)) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 42px;
  padding: 0 14px;
  border: 1px solid #ffffff75;
  border-radius: 10px;
  background: #102d62ad;
  font-size: 14px;
  color: white;
  text-decoration: none;
  cursor: pointer;
}
.settings-banner :deep(:is(.back-btn,.reset-icon-btn,.all-settings):hover) { background: #e0ecff; color: #102b5e }
.settings-banner :deep(:is(button,a):focus-visible) { outline: 2px solid white; outline-offset: 3px }
@media (max-width: 767px) {
  .settings-page .settings-banner, .settings-sub-page .settings-banner { padding: 10px; gap: 6px; border-radius: 14px }
  .settings-banner h1.page-title { text-align: center; font-size: 17px }
  .settings-banner :deep(:is(.back-btn,.reset-icon-btn,.all-settings)) { min-height: 44px; padding: 0 8px; font-size: 12px; gap: 2px }
  .settings-banner :deep(.reset-icon-btn svg) { display: none }
}
</style>
