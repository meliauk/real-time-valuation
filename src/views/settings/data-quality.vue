<template>
  <section v-if="report" class="quality-panel" aria-label="基金数据监控中心">
    <header>
      <div><h2>基金数据监控中心</h2><small>{{ stamp }} · 每分钟刷新</small></div>
      <button :disabled="busy" @click="refresh">{{ busy ? '刷新中' : '刷新' }}</button>
    </header>
    <p v-if="failed" role="status">更新失败，当前显示上次结果</p>
    <div class="quality-grid">
      <section class="overview">
        <h3>核验进度</h3>
        <template v-if="summary">
          <small>{{ report.today || receivedDay }} · 北京时间 · 今日两源一致即计为已更新，超过截止时间仍未完成才计延迟。</small>
          <div class="progress-table">
            <div class="progress-row">
              <span>核验范围</span><span>覆盖<span class="full-label">基金</span></span>
              <span><span class="full-label">今日</span>应更新</span><span>已更新</span><span>完成率</span>
            </div>
            <div v-for="scope in [{label:'我的持仓',data:summary.personal},{label:'全部核验',data:summary.global}]" :key="scope.label" class="progress-row">
              <strong>{{ scope.label }}</strong><b>{{ scope.data.total }}</b><b>{{ scope.data.expected }}</b>
              <b>{{ scope.data.updated }}</b><b>{{ scope.data.percent }}</b>
            </div>
          </div>
          <small>本机持仓 {{ held.length }} 只，已覆盖 {{ summary.mine.length }} 只。服务端清单另含 {{ summary.all.length-summary.mine.length }} 只非持仓基金。</small>
          <small v-if="summary.uncovered.length" class="bad">未纳入核验，未计入完成率：{{ summary.uncovered.join('、') }}</small>
          <small v-if="!report.today">当前服务端仅提供最近记录，今日进度按净值日期核对，缺少当日明细时标记为待采样。</small>
          <h4>全部核验 · 今日状态</h4>
        </template>
        <div class="metrics" :class="{privateMetrics:summary}">
          <div v-for="(value,label) in cards" :key="label">
            <small>{{ label }}</small><b>{{ value }}</b>
          </div>
        </div>
        <small v-if="summary">私有比对不读取正式净值缓存，Redis 命中率不适用。</small>
      </section>
      <section>
        <h3>服务状态</h3>
        <div v-for="s in report.services" :key="s.name" class="service">
          <span>{{ names[s.name] ?? s.name }}</span>
          <span :class="{bad:s.ok===false, healthy:s.ok===true}">{{ s.ok == null ? '无样本' : s.ok ? '正常' : '异常' }}</span>
          <span>{{ s.ms == null ? '—' : s.ms+' ms' }}</span>
        </div>
      </section>
      <section v-if="summary">
        <h3>私有双源比对</h3>
        <small>仅供核对，不参与持仓结算。展开查看最近记录的净值和涨幅。</small>
        <details v-for="item in summary.all" :key="item.code">
          <summary>{{ item.held ? '持仓 · ' : '' }}{{ item.code }} {{ fundName(item.code) }} · {{ names[item.todayState] || item.todayState }}{{ item.late ? ' · 已超时' : '' }}</summary>
          <small v-if="item.expected && item.due">今日截止时间 {{ formatTime(item.due) }}（北京时间）</small>
          <small>最近记录 {{ item.day || '暂无' }} · {{ names[item.state] || item.state }}</small>
          <small v-if="item.sampledAt">采样于 {{ new Date(item.sampledAt).toLocaleString() }}</small>
          <div v-for="source in ['primary','secondary']" :key="source">
            {{ item.evidence?.[source]?.join(' / ') || names[source]+' 暂无数据' }}
          </div>
        </details>
      </section>
      <section :class="{ wide: !summary }">
        <h3>待处理异常{{ summary ? ' · 最近七个自然日' : '' }}</h3>
        <small v-if="!report.issues.length">暂无净值异常</small>
        <details v-for="issue in report.issues" :key="issue.code+issue.day">
          <summary>{{ issue.code }} · {{ issue.day }} · {{ names[issue.state] || issue.state }}</summary>
          <small><span v-if="issue.attempts">累计检查 {{ issue.attempts }} 次 · </span>{{ new Date(issue.changed_at).toLocaleString() }}</small>
          <div v-for="source in ['primary','secondary']" :key="source">
            {{ names[source] }}　{{ issue.evidence[source]?.join(' / ') || '无数据' }}
          </div>
        </details>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed,onMounted,onUnmounted,ref } from 'vue'
import { NAV_API } from '@/config/constants'
import { currentEmail,tokenFor } from '@/modules/sync/supabase-client'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { useFundStore } from '@/modules/fund/fund-store'
import { activeCodes,qualitySummary,type Comparison } from '@/modules/fund/quality-summary'
import { isCnTradingDay } from '@/modules/fund/valuation/cn-trading-day'
import { beijingNow } from '@/shared/utils/date-format'

interface Report {
  comparisons?:Comparison[]
  today?:string; sampleCount?:number
  total:number; expected:number; updated:number; conflicts:number; delayed:number
  failures:number; hits:number; reads:number
  services:Array<{name:string;ok:boolean|null;ms:number|null}>
  issues:Array<{code:string;day:string;state:string;attempts:number;changed_at:string;evidence:Record<string,string[]>}>
}
const names:Record<string,string>={primary:'主数据源',secondary:'核验源',manager:'管理人披露',
  matched:'两源一致',stale:'采样待更新',
  conflict:'来源冲突',missing:'缺少披露',waiting:'待披露',invalid:'数据异常',failed:'请求失败',
  closed:'今日休市',unsampled:'今日待采样'}
const report=ref<Report>()
const holdings=useHoldingStore()
const funds=useFundStore()
const held=computed(()=>activeCodes(holdings.holdings))
const receivedDay=ref('')
const tradingDay=ref(false)
const summary=computed(()=>report.value?.comparisons
  ? qualitySummary(report.value.comparisons,held.value,report.value.today || receivedDay.value,tradingDay.value)
  : null)
function fundName(code:string) {
  const name=funds.resolveFundName(code)
  return name===code ? '' : name
}
function formatTime(value:string) {
  return new Date(value).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false})
}
const stamp=ref('')
const failed=ref(false)
const busy=ref(false)
const pct=(a:number,b:number)=>b ? (100*a/b).toFixed(1)+'%' : '—'
const cards=computed(()=>{
  const r=report.value!
  if (summary.value) {
    const all=summary.value.all
    const count=(...states:string[])=>all.filter(item=>states.includes(item.todayState)).length
    return {'待披露':r.today ? count('waiting') : '未提供','数据冲突':count('conflict'),
      '更新延迟':r.today ? r.delayed : '未提供','待采样或过期':count('unsampled','stale'),
      '最近请求失败':r.sampleCount===0 ? '无样本' : r.failures,'Redis 命中率':'不适用'}
  }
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
    const now=beijingNow()
    receivedDay.value=now.format('YYYY-MM-DD')
    tradingDay.value=isCnTradingDay(now)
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
.quality-panel { margin-top:24px; color:var(--text-primary); font-variant-numeric:tabular-nums }
header { margin-bottom:14px }
h2 { font-size:20px; font-weight:700 }
h3 { font-size:16px; font-weight:650; margin-bottom:10px }
.quality-grid { display:grid; grid-template-columns:minmax(0,2fr) minmax(320px,1fr); gap:16px }
.quality-grid section {
  padding:20px; border:1px solid var(--border-default); border-radius:14px;
  background:var(--bg-card); box-shadow:var(--glass-shadow); overflow-wrap:anywhere;
}
.wide { grid-column:1 / -1 }
.healthy { color:var(--color-fall) }
.service .healthy, .service .bad { background:color-mix(in srgb,currentColor 10%,transparent); padding:2px 9px; border-radius:6px }
@media(max-width:1100px) {
  .quality-grid { grid-template-columns:minmax(0,1fr); gap:12px }
  .quality-grid section { padding:14px }
}
header,.service { display:flex; justify-content:space-between; align-items:center; gap:12px }
button:disabled { opacity:.7; cursor:wait }
button { flex:none; min-height:42px; border:0; padding:8px 14px; border-radius:9px; background:#2059d8; color:white; cursor:pointer }
small { display:block; font-size:13px; line-height:1.6; color:var(--text-secondary); margin:5px 0 }
.metrics { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin:18px 0 }
.metrics b { font-size:20px }
@media(min-width:901px) { .privateMetrics { grid-template-columns:repeat(6,1fr) } }
@media(min-width:521px) and (max-width:900px) { .privateMetrics { grid-template-columns:repeat(3,1fr) } }
.progress-table { margin:16px 0 10px; background:var(--bg-surface); border:1px solid var(--border-default); border-radius:12px }
.progress-row { display:grid; grid-template-columns:1.25fr repeat(4,1fr); align-items:center; padding:12px; font-size:13px; text-align:center }
.progress-row>*:first-child { text-align:left }
.progress-row+.progress-row { border-top:1px solid var(--border-default) }
.progress-row b { font-size:19px }
.progress-row:nth-child(2) { background:var(--color-primary-glow) }
h4 { margin:16px 0 6px }
.service,details { border-top:1px solid #8883; padding:10px 0; font-size:13px; overflow-wrap:anywhere }
.service span:first-child { width:90px }
.service span:last-child { width:76px; text-align:right }
.bad,p { color:var(--color-rise) }
summary { cursor:pointer }
@media(max-width:520px) {
  h2 { font-size:17px }
  .quality-grid section { padding:12px }
  .full-label { display:none }
  .progress-row { grid-template-columns:1.3fr .85fr 1fr 1fr 1fr }
  .metrics { grid-template-columns:repeat(2,1fr) }
  .progress-row { padding:10px 4px; font-size:12px }
  .progress-row b { font-size:14px }
}
</style>
