<template>
  <div class="settings-sub-page auth-page">
    <!-- 固定头部：返回按钮 + 标题 -->
    <header class="settings-header glass-card">
      <button class="back-btn" @click="back">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="15 18 9 12 15 6" />
        </svg>
        <span>返回</span>
      </button>
      <h2 class="page-title">{{ register ? '注册' : '登录' }}</h2>
      <div class="header-placeholder"></div>
    </header>

    <!-- 可滚动主体 -->
    <div class="settings-body">
      <div class="auth-card glass-card animate-slide-up">
        <!-- 品牌区 -->
        <div class="auth-brand">
          <div class="auth-logo">
            <svg width="40" height="40" viewBox="0 0 100 100" fill="none">
              <ellipse cx="50" cy="60" rx="35" ry="30" fill="#ef4444" />
              <ellipse cx="50" cy="65" rx="22" ry="20" fill="#fca5a5" />
              <circle cx="50" cy="32" r="18" fill="#ef4444" />
              <circle cx="44" cy="29" r="5" fill="white" />
              <circle cx="44" cy="29" r="2.5" fill="#1e293b" />
              <circle cx="56" cy="29" r="5" fill="white" />
              <circle cx="56" cy="29" r="2.5" fill="#1e293b" />
              <polygon points="50,36 46,40 54,40" fill="#f97316" />
            </svg>
          </div>
          <h3 class="auth-title">{{ register ? '创建账号' : '欢迎回来' }}</h3>
          <p class="auth-subtitle">使用邮箱和密码同步基金数据</p>
        </div>

        <!-- 表单 -->
        <form class="auth-form" @submit.prevent="handleLogin">
          <div class="form-field">
            <label class="field-label" for="email">邮箱</label>
            <div class="input-wrap">
              <svg class="input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
              <input
                id="email"
                v-model="username"
                type="email" required
                class="input-base auth-input"
                placeholder="请输入邮箱"
                autocomplete="username"
                :disabled="loading"
              />
            </div>
          </div>

          <div class="form-field">
            <label class="field-label" for="password">密码</label>
            <input id="password" v-model="password" class="input-base" type="password"
              :autocomplete="register ? 'new-password' : 'current-password'" required placeholder="请输入密码" :disabled="loading" />
          </div>
          <button type="submit" class="btn-base btn-primary auth-submit" :disabled="loading">
            {{ loading ? '请稍候…' : register ? '注册' : '登录' }}
          </button>
        </form>

        <!-- 忘记密码：仅登录态显示，用当前填写的邮箱发送重置邮件 -->
        <div v-if="!register" class="auth-forgot">
          <button type="button" class="auth-link auth-forgot-btn" :disabled="sending" @click="handleForgotPassword">
            {{ sending ? '发送中…' : '忘记密码？' }}
          </button>
        </div>

        <!-- 去注册 -->
        <div v-if="!register" class="auth-switch">
          <span>还没有账号？</span>
          <router-link to="/register" class="auth-link">立即注册</router-link>
        </div>

        <div v-else class="auth-switch"><router-link to="/login" class="auth-link">已有账号，去登录</router-link></div>
        <p class="auth-note text-muted">
          游客和登录账号的数据分别保存。旧云端数据需核验归属后迁移。
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'Login' })
const props = defineProps<{ register?: boolean }>()

import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus/es/components/message/index'
import { useAuthStore } from '@/modules/auth/auth-store'
import { sendRecovery } from '@/modules/sync/supabase-client'
import { useBreakpoint } from '@/composables/use-breakpoint'

const router = useRouter()
function back() {
  if (window.history.state?.back) router.back()
  else void router.replace('/mine')
}
const authStore = useAuthStore()
const { isDesktop } = useBreakpoint()

/** 邮箱格式校验，与浏览器 type=email 的宽松规则保持一致 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

const username = ref('')
const loading = ref(false)
const sending = ref(false)

const password = ref('')

/** 提交前本地校验邮箱与密码，避免明显错误交给服务端 */
function valid(): boolean {
  const email = username.value.trim()
  if (!email) { ElMessage.warning('请输入邮箱'); return false }
  if (!EMAIL_PATTERN.test(email)) { ElMessage.warning('邮箱格式不正确'); return false }
  if (!password.value) { ElMessage.warning('请输入密码'); return false }
  if (props.register && password.value.length < 6) { ElMessage.warning('密码至少 6 位'); return false }
  return true
}

/** 用当前填写的邮箱请求发送重置密码邮件 */
async function handleForgotPassword(): Promise<void> {
  const email = username.value.trim()
  if (!EMAIL_PATTERN.test(email)) { ElMessage.warning('请先填写正确的邮箱'); return }
  if (sending.value) return
  sending.value = true
  try {
    const res = await sendRecovery(email)
    if (res.ok) ElMessage.success('重置邮件已发送，请查收邮箱（含垃圾箱）')
    else ElMessage.warning(res.error || '发送失败，请稍后重试')
  } finally {
    sending.value = false
  }
}

async function handleLogin(): Promise<void> {
  if (loading.value) return
  if (!valid()) return
  loading.value = true
  try {
    const res = await (props.register ? authStore.register : authStore.login)(username.value, password.value)
    if (res.confirmEmail) {
      ElMessage.success('请查收确认邮件，确认后登录')
      await router.replace('/login')
      return
    }
    if (res.ok) {
      ElMessage.success('登录成功')
      // 按浏览器视口判断目标页：桌面端跳 PC 首页 /pc，移动端跳默认首页 /
      window.history.replaceState(null, '', router.resolve(isDesktop.value ? '/pc' : '/').href)
      window.location.reload()
    } else {
      ElMessage.warning(res.error || '登录失败')
    }
  } finally {
    password.value = ''
    loading.value = false
  }
}
</script>

<style scoped>
/* 登录页表单样式（独立 auth- 前缀，避免与 setting- 冲突） */
.auth-card {
  padding: var(--spacing-xl);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  max-width: 420px;
  margin: var(--spacing-lg) auto;
}

/* 品牌区 */
.auth-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-sm);
  padding-bottom: var(--spacing-md);
  border-bottom: 1px solid var(--border-subtle);
}
.auth-logo {
  display: flex;
  align-items: center;
  justify-content: center;
}
.auth-title {
  font-size: var(--font-xl);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}
.auth-subtitle {
  font-size: var(--font-xs);
  color: var(--text-muted);
  margin: 0;
}

/* 表单 */
.auth-form {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}
.form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.field-label {
  font-size: var(--font-xs);
  font-weight: 500;
  color: var(--text-secondary);
}
.input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}
.input-icon {
  position: absolute;
  left: 12px;
  color: var(--text-muted);
  pointer-events: none;
  flex-shrink: 0;
}
.auth-input {
  width: 100%;
  padding-left: 38px;
  padding-right: 38px;
  height: 44px;
  font-size: var(--font-sm);
}

.auth-submit {
  width: 100%;
  height: 44px;
  margin-top: var(--spacing-xs);
  font-size: var(--font-md);
  border-radius: var(--radius-md);
}
.auth-submit:disabled { opacity: 0.6; cursor: not-allowed; }

/* 切换注册 */
.auth-switch {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: var(--font-xs);
  color: var(--text-muted);
}
.auth-link {
  color: var(--color-primary-light);
  text-decoration: none;
  font-weight: 500;
  transition: color var(--transition-fast);
}
.auth-link:hover { color: var(--color-primary); }

/* 忘记密码入口：靠右的纯文字按钮 */
.auth-forgot {
  display: flex;
  justify-content: flex-end;
  margin-top: calc(var(--spacing-xs) * -1);
}
.auth-forgot-btn {
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  font-size: var(--font-xs);
  font-family: inherit;
}
.auth-forgot-btn:disabled { opacity: 0.6; cursor: not-allowed; }

.auth-note {
  font-size: 11px;
  text-align: center;
  line-height: 1.5;
  margin: 0;
}

@media (max-width: 767px) {
  .auth-card {
    padding: var(--spacing-lg);
    margin: var(--spacing-sm) 0;
  }
  .auth-title { font-size: var(--font-lg); }
}

.auth-page .auth-card { width: 100%; }
.auth-page .auth-submit { min-height: 46px; }
.auth-page .auth-link { display: inline-flex; align-items: center; min-height: 44px; }
@media (min-width: 1024px) {
  .auth-page .auth-card { padding: 32px 38px; max-width: 460px; margin-block: auto; }
  .auth-page .settings-header .header-placeholder { display: none; }
  .auth-page .settings-body { padding: 12px 0 32px; }
}
@media (max-height: 650px) {
  .auth-card .auth-logo { display: none; }
  .auth-page .auth-card { padding: 16px; margin: 0 auto; gap: 12px; }
}

</style>
