<template>
  <div class="mine-page" :class="{ 'desk-page': isDesktop }">
    <DeskHeader v-if="isDesktop" />
    <!-- 可滚动主体 -->
    <div class="mine-body">
      <section class="account-banner" aria-label="个人中心">
        <svg class="portfolio-wave" viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true">
          <path v-for="i in 38" :key="i" :d="`M0 ${115+i*2} C185 ${140-i*4} 230 ${-30+i*6} 364 ${70+i*1.6} S514 ${45-i*3} 620 ${-12+i*4}`" />
        </svg>
        <div class="avatar" aria-hidden="true">{{ avatarInitial }}</div>
        <div class="user-info">
          <h1 class="user-name">{{ displayName }}</h1>
          <p class="user-hint">
            <span class="status-dot" :class="{ online: isLoggedIn }"></span>
            {{ isLoggedIn ? '已登录 · 云端同步' : '游客模式 · 数据保存在本机' }}
          </p>
        </div>
        <button v-if="isLoggedIn" class="account-action" type="button" @click="handleLogout">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>
          </svg>
          退出登录
        </button>
        <button v-else type="button" class="account-action login" @click="goLogin">登录 / 注册</button>
      </section>

      <nav class="entry-list" aria-label="个人中心功能">
        <button class="entry-item" @click="go('/settings')">
          <span class="entry-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </span>
          <span class="entry-text">
            <span class="entry-label">设置</span>
            <span class="entry-desc">外观、自动刷新与隐私</span>
          </span>
          <svg class="entry-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>

        <button class="entry-item" @click="go('/settings/data')">
          <span class="entry-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <ellipse cx="12" cy="5" rx="8" ry="3" />
              <path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0" />
            </svg>
          </span>
          <span class="entry-text">
            <span class="entry-label">数据管理</span>
            <span class="entry-desc">管理本机自选、持仓与缓存</span>
          </span>
          <svg class="entry-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>

        <button class="entry-item" @click="go('/charity')">
          <span class="entry-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
            </svg>
          </span>
          <span class="entry-text">
            <span class="entry-label">公益</span>
            <span class="entry-desc">请作者喝杯奶茶</span>
          </span>
          <svg class="entry-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>

        <button class="entry-item" @click="go('/settings/about')">
          <span class="entry-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
          </span>
          <span class="entry-text">
            <span class="entry-label">关于</span>
            <span class="entry-desc">版本、数据来源与使用提示</span>
          </span>
          <svg class="entry-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </nav>
    </div>
  </div>
</template>

<script setup lang="ts">
import DeskHeader from '@/components/shared/desk-header.vue'
import { useBreakpoint } from '@/composables/use-breakpoint'

const { isDesktop } = useBreakpoint()

/**
 * 我的页 - 用户中心入口
 * 顶部用户卡：登录入口（未登录点此登录，已登录显示云端用户名并支持退出），
 * 下方栏目入口：设置 / 数据管理 / 公益 / 关于。
 */
defineOptions({ name: 'Mine' })

import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useRandomNickname } from '@/composables/use-random-nickname'
import { useAuthStore } from '@/modules/auth/auth-store'

const router = useRouter()
const { user } = useRandomNickname()
const authStore = useAuthStore()

/** 是否已云端登录 */
const isLoggedIn = computed(() => !!authStore.currentUserName)
/** 展示名：已登录用用户名，未登录用随机昵称 */
const displayName = computed(() => authStore.currentUserName ?? user.value.nickname)
/** 头像首字 */
const avatarInitial = computed(() => displayName.value.charAt(0).toUpperCase())

function go(path: string): void {
  router.push(path)
}

/** 跳登录页 */
function goLogin(): void {
  router.push('/login')
}

/** 退出登录 */
async function handleLogout() {
  await authStore.logout()
  window.location.reload()
}
</script>

<style scoped>
.mine-page {
  padding: var(--spacing-md);
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}

/* 可滚动主体 */
.mine-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  padding-bottom: 80px;
}

.account-banner {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 36px 32px;
  border-radius: 16px;
  background: var(--dash-strip-bg);
  box-shadow: 0 7px 18px #1a4dac18;
  color: white;
}
.account-banner .portfolio-wave { top: 0; height: 100%; pointer-events: none }
.avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 76px;
  height: 76px;
  border-radius: 50%;
  background: #eaf2ff;
  color: #184394;
  box-shadow: 0 0 0 4px #ffffff30;
  font-size: 30px;
  font-weight: 700;
}
.user-info { flex: 1 1 0; min-width: 0 }
.user-name {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.4;
  overflow-wrap: anywhere;
  color: white;
}
.user-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 0;
  font-size: 14px;
  color: #dfebff;
}
.status-dot { width: 7px; height: 7px; border-radius: 50%; background: #bfd4ff; flex: none }
.status-dot.online { background: #62f2bf }
.account-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 18px;
  min-height: 42px;
  border-radius: 10px;
  border: 1px solid #ffffff85;
  background: #102d62a8;
  color: white;
  cursor: pointer;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
}
.account-action.login { background: white; color: #16449b }
.account-action:hover { background: #e0ecff; color: #102b5e }
.account-banner .account-action:focus-visible { outline: 3px solid white; outline-offset: 4px }
.entry-list {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
.entry-item {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 16px;
  padding: 22px;
  cursor: pointer;
  text-align: left;
  font-family: inherit;
}
.entry-icon {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  color: var(--color-primary-light);
}
.entry-item:nth-child(2) .entry-icon { color: #128779 }
.entry-item:nth-child(3) .entry-icon { color: var(--color-rise) }
.entry-item:nth-child(4) .entry-icon { color: #8664df }
.entry-text { display: grid; gap: 4px; grid-column: 1 / -1 }
.entry-label { font-size: 17px; color: var(--text-primary); font-weight: 700 }
.entry-desc { font-size: 14px }
.entry-arrow { grid-area: 1 / 2 }
@media (max-width: 1023px) {
  .entry-list { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px }
  .entry-item { grid-template-columns: auto 1fr auto }
  .entry-text { grid-column: 2 }
  .entry-arrow { grid-column: 3 }
  .entry-desc { font-size: 13px }
}
@media (max-width: 767px) {
  .mine-page { padding: var(--spacing-sm) }
  .mine-body { gap: 12px }
  .account-banner { flex-wrap: wrap; gap: 16px; padding: 22px 18px 18px }
  .avatar { width: 48px; height: 48px; font-size: 21px }
  .user-name { font-size: 18px }
  .user-hint { font-size: 12px; gap: 6px }
  .account-action { width: 100%; min-height: 44px }
  .entry-list { grid-template-columns: minmax(0, 1fr); gap: 10px }
}
</style>
