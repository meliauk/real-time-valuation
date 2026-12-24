<template>
  <section class="users-panel" aria-label="用户管理" :aria-busy="loading">
    <header>
      <h2>用户管理</h2>
      <span class="readonly">只读</span>
      <button :disabled="loading" @click="load(page)">{{ loading ? '更新中' : '刷新' }}</button>
    </header>
    <div class="totals">
      <div>
        <span>注册用户</span>
        <strong>{{ report?.total?.toLocaleString() ?? '—' }}</strong>
      </div>
      <div>
        <span><i class="dot" :class="{ active: report?.online != null }"></i>当前在线</span>
        <strong>{{ report?.online?.toLocaleString() ?? '—' }}</strong>
      </div>
    </div>
    <p role="status">{{ message }}</p>
    <template v-if="report">
      <div class="user-grid heading">
        <span>账号</span><span>状态</span><span>注册时间</span><span>最近登录</span>
      </div>
      <ul>
        <li v-for="(user, i) in report.users" :key="i" class="user-grid">
          <b>{{ user.email }}</b>
          <span class="state" :class="{ active: user.online }">
            <i class="dot"></i>{{ user.online == null ? '未知' : user.online ? '在线' : '离线' }}
          </span>
          <span><em>注册</em>{{ format(user.createdAt) }}</span>
          <span><em>登录</em>{{ user.lastLogin ? format(user.lastLogin) : '尚未登录' }}</span>
        </li>
      </ul>
      <p v-if="!report.users.length">本页暂无用户</p>
      <footer v-if="pages > 1 || page > 1">
        <button :disabled="loading || page <= 1" @click="load(page - 1)">上一页</button>
        <span>第 {{ page }} / {{ pages }} 页</span>
        <button :disabled="loading || page >= pages" @click="load(page + 1)">下一页</button>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue'
import dayjs from 'dayjs'
import { accountApiOrigin, currentEmail, tokenFor } from '@/modules/sync/supabase-client'
import { canListUsers } from '@/composables/use-presence'

interface Report {
  total: number
  online: number | null
  page: number
  pageSize: number
  users: { email: string; online: boolean | null; createdAt: string | null; lastLogin: string | null }[]
}

const report = ref<Report>()
const page = ref(1)
const loading = ref(false)
const failed = ref(false)
const updated = ref('')
const pages = computed(() => report.value ? Math.max(1, Math.ceil(report.value.total / report.value.pageSize)) : 1)
const message = computed(() => {
  if (failed.value) return '未能更新用户列表，请稍后重试。'
  if (!report.value) return '正在获取用户统计…'
  const status = report.value.online == null ? '在线统计暂不可用' : '近 2 分钟活跃账号，已去重'
  return status + ' · ' + updated.value + ' 更新'
})
const format = (time: string | null) => time ? dayjs(time).utcOffset(8).format('YYYY-MM-DD HH:mm') : '—'
let timer: ReturnType<typeof setInterval> | undefined
let seq = 0
async function load(target: number) {
  const email = currentEmail()
  if (loading.value || !email || !canListUsers.value || document.hidden) return
  const id = ++seq
  loading.value = true
  try {
    const token = await tokenFor(email)
    if (seq !== id || currentEmail() !== email) return
    const res = await fetch(accountApiOrigin() + '/api/v1/admin/users?page=' + target, {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(11000),
    })
    if (id !== seq || currentEmail() !== email) return
    if ([401, 403, 404].includes(res.status)) {
      canListUsers.value = false
      report.value = undefined
      return
    }
    if (!res.ok) throw Error()
    const data: Report = await res.json()
    if (id !== seq || currentEmail() !== email || !canListUsers.value) return
    report.value = data
    page.value = data.page
    updated.value = dayjs().utcOffset(8).format('HH:mm')
    failed.value = false
  } catch {
    if (id === seq) {
      failed.value = true
      report.value = undefined
    }
  } finally {
    if (id === seq) loading.value = false
  }
}
function refresh() { void load(page.value) }
function start() {
  if (timer != null) return
  refresh()
  timer = setInterval(refresh, 60_000)
  document.addEventListener('visibilitychange', refresh)
}
function stop() {
  seq++
  clearInterval(timer)
  timer = undefined
  loading.value = false
  report.value = undefined
  document.removeEventListener('visibilitychange', refresh)
}
onMounted(start)
onActivated(start)
onDeactivated(stop)
onUnmounted(stop)
</script>

<style scoped>
.users-panel {
  margin-top: 22px;
  padding: 20px;
  border: 1px solid var(--border-default);
  border-radius: 18px;
  background: var(--bg-card);
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}
header, footer, .state, .totals span { display:flex; align-items:center; gap:8px }
h2 { font-size:18px; font-weight:700 }
.readonly, button { font-size:12px; padding:4px 9px; border-radius:8px; color:var(--color-primary); background:color-mix(in srgb,currentColor 9%,transparent) }
button { cursor:pointer; padding:8px 14px; border:0; font-size:13px; min-height:36px }
button:hover { background:color-mix(in srgb,currentColor 15%,transparent) }
button:disabled { opacity:.5; cursor:default }
header button { margin-left:auto }
.totals { margin:16px 0 10px; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px }
.totals > div { background:linear-gradient(110deg,#122c59,#2256af); border-radius:14px; color:white; padding:18px 20px }
.totals > div + div { background:linear-gradient(110deg,#103a49,#13695e) }
.totals span { font-size:13px; color:#e5efff }
strong { display:block; margin-top:5px; font-size:30px; line-height:1.2 }
.dot { display:inline-block; width:7px; height:7px; border-radius:50%; background:currentColor }
.dot.active { color:#65efba }
p, footer, .heading { font-size:12px; color:var(--text-secondary); line-height:1.6 }
p { margin:10px 0 }
ul { margin:0; padding:0; list-style:none }
.user-grid { display:grid; grid-template-columns:minmax(0,1.3fr) .55fr 1fr 1fr; gap:12px; align-items:center; padding:14px 8px }
li { border-top:1px solid var(--border-default); font-size:13px; color:var(--text-secondary) }
b { color:var(--text-primary); font-weight:600; overflow-wrap:anywhere }
.state { font-size:12px; gap:6px }
.state.active { color:var(--color-fall) }
em { display:none }
footer { justify-content:center; padding-top:12px; gap:16px }
@media(max-width:760px) {
  .users-panel { padding:14px }
  .totals { gap:8px }
  .totals > div { padding:14px }
  strong { font-size:25px }
  .heading { display:none }
  li.user-grid { grid-template-columns:minmax(0,1fr) auto; gap:6px; padding:14px 0 }
  li span:nth-last-child(-n+2) { grid-column:1/-1; font-size:12px }
  em { display:inline-block; font-style:normal; margin-right:10px }
  b { font-size:14px }
  button { min-height:40px }
}
</style>
