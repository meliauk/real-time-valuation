<template>
  <section v-if="report" class="quality-panel glass-card" aria-label="基金数据监控中心">
    <header>
      <div><strong>基金数据监控中心</strong><small>{{ stamp }} · 每分钟刷新</small></div>
      <button :disabled="busy" @click="refresh">{{ busy ? '刷新中' : '刷新' }}</button>
    </header>
    <p v-if="failed" role="status">更新失败，当前显示上次结果</p>
    <div class="metrics">
      <div v-for="(value,label) in cards" :key="label">
        <small>{{ label }}</small><b>{{ value }}</b>
      </div>
    </div>
    <div v-for="s in report.services" :key="s.name" class="service">
      <span>{{ names[s.name] ?? s.name }}</span>
      <span :class="{bad:s.ok===false}">{{ s.ok == null ? '无样本' : s.ok ? '正常' : '异常' }}</span>
      <span>{{ s.ms == null ? '—' : s.ms+' ms' }}</span>
    </div>
    <template v-if="report.comparisons">
      <h4>私有双源比对</h4>
      <small>最近七个自然日，仅供核对，不参与持仓结算。展开查看最近一日净值和涨幅。</small>
      <details v-for="item in report.comparisons" :key="item.code">
        <summary>{{ item.code }} · {{ item.day || '—' }} · {{ names[item.state] }}</summary>
        <small v-if="item.sampledAt">采样于 {{ new Date(item.sampledAt).toLocaleString() }}</small>
        <div v-for="source in ['primary','secondary']" :key="source">
          {{ item.evidence?.[source]?.join(' / ') || names[source]+' 暂无数据' }}
        </div>
      </details>
    </template>
    <h4>待处理异常</h4>
    <small v-if="!report.issues.length">暂无净值异常</small>
    <details v-for="issue in report.issues" :key="issue.code+issue.day">
      <summary>{{ issue.code }} · {{ issue.day }} · {{ names[issue.state] || issue.state }}</summary>
      <small><span v-if="issue.attempts">累计检查 {{ issue.attempts }} 次 · </span>{{ new Date(issue.changed_at).toLocaleString() }}</small>
      <div v-for="source in ['primary','secondary']" :key="source">
        {{ names[source] }}　{{ issue.evidence[source]?.join(' / ') || '无数据' }}
      </div>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed,onMounted,onUnmounted,ref } from 'vue'
import { NAV_API } from '@/config/constants'
import { currentEmail,tokenFor } from '@/modules/sync/supabase-client'

interface Report {
  comparisons?:Array<{code:string;day?:string;state:string;sampledAt?:string;evidence?:Record<string,string[]>}>
  total:number; expected:number; updated:number; conflicts:number; delayed:number
  failures:number; hits:number; reads:number
  services:Array<{name:string;ok:boolean|null;ms:number|null}>
  issues:Array<{code:string;day:string;state:string;attempts:number;changed_at:string;evidence:Record<string,string[]>}>
}
const names:Record<string,string>={primary:'主数据源',secondary:'核验源',manager:'管理人披露',
  matched:'两源一致',stale:'采样待更新',
  conflict:'来源冲突',missing:'缺少披露',waiting:'更新延迟',invalid:'数据异常',failed:'请求失败'}
const report=ref<Report>()
const stamp=ref('')
const failed=ref(false)
const busy=ref(false)
const pct=(a:number,b:number)=>b ? (100*a/b).toFixed(1)+'%' : '—'
const cards=computed(()=>{
  const r=report.value!
  return {'核验基金':r.total,'今日应更新':r.expected,'已更新':r.updated,'完成率':pct(r.updated,r.expected),
    '数据冲突':r.conflicts,'更新延迟':r.delayed,'最近请求失败':r.failures,'Redis 命中率':pct(r.hits,r.reads)}
})
let timer:number|undefined
async function refresh() {
  const email=currentEmail()
  if (!email) { report.value=undefined; return }
  if (!NAV_API.url || busy.value) return
  busy.value=true
  try {
    const token=await tokenFor(email)
    const res=await fetch(NAV_API.url+'/api/v1/admin/quality',{headers:{authorization:'Bearer '+token},
      signal:AbortSignal.timeout(8000),redirect:'error',cache:'no-store'})
    if ([401,403,404].includes(res.status)) { report.value=undefined; window.clearInterval(timer); return }
    if (!res.ok) throw Error()
    const data=await res.json()
    report.value=currentEmail()===email ? data : undefined
    stamp.value=new Date().toLocaleTimeString()
    failed.value=false
  } catch { failed.value=true }
  finally { busy.value=false }
}
onMounted(()=>{ void refresh(); timer=window.setInterval(refresh,60000) })
onUnmounted(()=>window.clearInterval(timer))
</script>

<style scoped>
.quality-panel { padding:18px; margin-bottom:16px; color:var(--text-primary); font-variant-numeric:tabular-nums }
header,.service { display:flex; justify-content:space-between; align-items:center; gap:12px }
button { border:0; padding:8px 14px; border-radius:9px; background:#166958; color:white; cursor:pointer }
small { display:block; color:var(--text-secondary); margin:5px 0 }
.metrics { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin:18px 0 }
.metrics b { font-size:20px }
.service,details { border-top:1px solid #8883; padding:10px 0; font-size:13px; overflow-wrap:anywhere }
.service span:first-child { width:90px }
.service span:last-child { width:76px; text-align:right }
.bad,p { color:#d96143 }
summary { cursor:pointer }
@media(max-width:520px) { .metrics { grid-template-columns:repeat(2,1fr) } }
</style>
