<template>
  <header class="desk-bar">
      <div class="desk-inner">
        <FundBrand />
        <nav>
          <router-link to="/pc" :class="{ 'router-link-active': $route.path==='/manage' }">基金看板</router-link>
          <router-link to="/market">市场行情</router-link>
          <router-link to="/mine" :class="{ 'router-link-active': $route.path.startsWith('/settings') }">个人中心</router-link>
        </nav>
        <slot><SearchBar /></slot>
        <router-link class="desk-settings" to="/settings" aria-label="设置" title="设置">
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M4 6H10M14 6H20M4 12H6M10 12H20M4 18H14M18 18H20"/>
            <circle cx="12" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>
          </svg>
        </router-link>
      </div>
    </header>
</template>

<script setup lang="ts">
import FundBrand from './fund-brand.vue'
import SearchBar from '@/components/search/search-bar.vue'
</script>
