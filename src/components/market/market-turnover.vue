<script setup lang="ts">
import { computed, defineAsyncComponent, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef } from 'vue'
import { loadFundDetailChart } from '@/components/fund-detail/chart-lib'
import { useBreakpoint } from '@/composables/use-breakpoint'
import { loadTurnover, minutes, tradingWindow } from '@/modules/index/market-turnover'

const Chart = defineAsyncComponent(loadFundDetailChart)
const { isDesktop } = useBreakpoint()
const expanded = ref(false)
const explain = ref(false)
const data = shallowRef<Awaited<ReturnType<typeof loadTurnover>>>(null)
const loading = ref(false)
const failed = ref(false)
const formatter = new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})
const amount = (n?:number|null) => n == null ? '—' : formatter.format(n / 1e8)
const pct = (n:number) => (n>0?'+':'') + n.toFixed(2) + '%'
const old = computed(()=>failed.value || data.value?.delayed)
const change = computed(()=>{
  const d = data.value
  if (!d || d.delta == null || !d.baseline) return null
  return {
    label:d.delta>0?'放量':d.delta<0?'缩量':'持平',
    tone:d.delta>0?'rise':d.delta<0?'fall':'',
    text:amount(Math.abs(d.delta)),
    percent:pct(100*d.delta/d.baseline),
  }
})
const forecast = computed(()=>{
  const d = data.value
  if (!d || old.value || d.conflict) return null
  return d.estimate
})

let active = false
let lastTry = 0
let generation = 0
let timer: ReturnType<typeof setInterval> | undefined
async function refresh() {
  if (!active || document.hidden || loading.value) return
  const id = ++generation
  lastTry = Date.now()
  loading.value = true
  try {
    const next = await loadTurnover()
    if (id!==generation) return
    const prev = data.value
    if (!next || (prev?.date===next.date && (prev.index>next.index || (prev.index===next.index && !prev.snapshot && next.snapshot)))) {
      failed.value = true
      return
    }
    data.value = next
    failed.value = false
  } catch {
    if (id===generation) failed.value = true
  } finally {
    if (id===generation) loading.value = false
  }
}
function tick() {
  if (document.hidden) return
  const w = tradingWindow()
  if (Date.now()-lastTry<60000 && (!data.value || failed.value || w.date===data.value.date)) return
  if (w.live || w.date!==data.value?.date || data.value.index<w.cutoff || failed.value || data.value.conflict || data.value.snapshot) void refresh()
}
function start() {
  if (active) return
  active = true
  tick()
  document.addEventListener('visibilitychange',tick)
  timer = setInterval(tick,5000)
}
function stop() {
  active = false
  if (loading.value) lastTry = 0
  generation++
  loading.value = false
  clearInterval(timer)
  document.removeEventListener('visibilitychange',tick)
}
onMounted(start)
onActivated(start)
onDeactivated(stop)
onBeforeUnmount(stop)

const chart = computed(()=>{
  const d = data.value
  if (!d) return {}
  const colors = ['#92a2bf','#3379f6','#0aac9b']
  return {
    animation:false,
    color:colors,
    grid:{left:5,right:7,top:9,bottom:24},
    tooltip:{
      trigger:'axis',confine:true,renderMode:'richText',backgroundColor:'#132342',borderWidth:0,
      textStyle:{color:'#fff',fontSize:12},
      formatter:(points:{dataIndex:number}[])=>{
        const i=points[0]?.dataIndex
        if (i==null) return ''
        const a=d.values[i], b=d.previous[i]
        const lines=[minutes[i]]
        if (a!=null) lines.push(d.date.slice(5)+'   '+amount(a)+' 亿')
        if (b!=null) lines.push(d.previousDate.slice(5)+'   '+amount(b)+' 亿')
        if (a!=null && b && !d.conflict) lines.push('同期变化   '+pct((a/b-1)*100))
        if (forecast.value && i>d.index) lines.push('预估   '+amount(d.projection[i])+' 亿')
        return lines.join('\n')
      },
    },
    xAxis:{
      type:'category',data:minutes,boundaryGap:false,axisLine:{show:false},axisTick:{show:false},
      axisLabel:{fontSize:11,color:'#8191ab',interval:59,hideOverlap:true,
        formatter:(text:string,i:number)=>i===120?'11:30 / 13:00':(!isDesktop.value && i%120?'':text),
        alignMinLabel:'left',alignMaxLabel:'right'},
    },
    yAxis:{type:'value',min:0,splitNumber:3,axisLabel:{show:false},splitLine:{lineStyle:{type:'dashed',color:'rgba(130,149,180,.21)'}}},
    series:[
      {name:'前一交易日',type:'line',data:d.previous,showSymbol:false,lineStyle:{width:1.6,type:'dashed'}},
      {name:'本日',type:'line',data:d.values.map((value,i)=>i===d.index ? {value,symbolSize:7} : value),symbol:'circle',symbolSize:0,showAllSymbol:true,lineStyle:{width:2.5},z:4,
        areaStyle:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:'#377afd45'},{offset:1,color:'#377afd03'}]}}},
      {name:'预估',type:'line',data:forecast.value ? d.projection : [],showSymbol:false,lineStyle:{width:2,type:'dashed'}},
    ],
  }
})
</script>

<template>
  <section class="turnover" aria-label="市场成交额">
    <header>
      <svg class="symbol" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
        <path d="M4 20v-4m5 4v-8m6 8v-5m5 5V9M3 11l6-6 5 3 7-6"/>
      </svg>
      <h2>{{ isDesktop ? '市场成交额' : '沪深 A 股成交额' }}</h2>
      <span class="scope">沪深 A 股指数</span>
      <time v-if="data">{{ data.date.slice(5) }} {{ minutes[data.index] }}</time>
      <button type="button" class="check" :class="{warn:old || data?.conflict}" :aria-expanded="explain" @click="explain=!explain">
        {{ old ? data ? '数据延迟' : '暂不可用' : data?.check || '核验中' }}
        <span aria-hidden="true">ⓘ</span>
      </button>
      <button type="button" class="refresh" :disabled="loading" aria-label="刷新市场成交额" title="刷新市场成交额" @click="refresh">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 10a9 9 0 1 0-2 8M21 4v6h-6"/>
        </svg>
      </button>
    </header>
    <div v-if="explain" class="note">
      上证 A 股指数与深证 A 指的成交额合计，不含北交所。按北京时间对齐交易分钟，前一交易日为 {{ data?.previousDate || '—' }}。
      <template v-if="data">
        {{ data.source }} {{ amount(data.current) }} 亿<span v-if="data.other!=null">，{{ data.source==='腾讯'?'东财':'腾讯' }} {{ amount(data.other) }} 亿</span>。
      </template>
      腾讯与东财逐市场核验，任一市场同期偏差超过 0.5% 时暂停比较和预估。盘中预估按近四个交易日同期成交占比的中位数计算，至少需要两个完整样本，09:35 起展示。
    </div>
    <div v-if="!data" class="placeholder" role="status">{{ loading ? '正在获取沪深分时成交额…' : '暂无可对齐的沪深成交额，请稍后刷新' }}</div>
    <template v-else>
      <div v-if="old || data.conflict" class="warning" role="status">
        {{ data.conflict ? (data.referenceConflict?'上个交易日同期':'当前')+'成交额存在来源差异，仅展示'+data.source+'数据。' : '未取得最新数据，保留 '+data.date+' '+minutes[data.index]+' 的记录。' }}
      </div>
      <div v-if="data.snapshot" class="snapshot">
        <strong>{{ amount(data.current) }} <small>亿</small></strong>
        <span>仅有沪深成交额快照，暂无分时趋势、同期对比和全天预估。</span>
      </div>
      <div v-else class="body">
        <div class="metrics">
          <div>
            <span>{{ data.closed ? '全天成交额' : '累计成交额' }}</span>
            <strong>{{ amount(data.current) }} <small>亿</small></strong>
            <p>{{ data.closed ? data.date+' 收盘' : '上日同期 '+amount(data.baseline)+' 亿' }}</p>
          </div>
          <div :class="change?.tone">
            <span>较前一交易日{{ data.closed?'':'同期' }}</span>
            <strong v-if="change"><small>{{ change.label }}</small> {{ change.text }} <small>亿</small></strong>
            <strong v-else>—</strong>
            <p><b v-if="change" class="badge">{{ change.percent }}</b><template v-else>{{ data.conflict?'核验未通过':'缺少可比数据' }}</template></p>
          </div>
          <div v-if="!data.closed" class="forecast">
            <span>预估全天成交额</span>
            <strong>{{ amount(forecast) }} <small v-if="forecast">亿</small></strong>
            <p v-if="forecast && data.previous[240]">较上日全天 <b>{{ pct((forecast/data.previous[240]-1)*100) }}</b></p>
            <p v-else-if="forecast">{{ data.samples }} 日同期估算</p>
            <p v-else>{{ old || data.conflict ? '暂停预估' : data.index<5 ? '09:35 起预估' : '历史样本不足' }}</p>
          </div>
          <div v-else>
            <span>前一交易日全天</span>
            <strong>{{ amount(data.previous[240]) }} <small>亿</small></strong>
            <p>{{ data.previousDate }}</p>
          </div>
        </div>
        <button v-if="!isDesktop" type="button" class="toggle" :aria-expanded="expanded" @click="expanded=!expanded">
          {{ expanded?'收起趋势 ∧':'查看成交趋势 ∨' }}
        </button>
        <div v-if="isDesktop || expanded" class="trend">
          <div class="legend">
            <span>{{ data.date.slice(5) }}</span>
            <span v-if="data.previous.length">{{ data.previousDate.slice(5) }}</span>
            <span v-if="forecast" class="estimate">预估</span>
          </div>
          <Chart :option="chart" :autoresize="true" class="chart"/>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.turnover {
  flex:none;
  position:relative;
  padding:14px 20px 18px;
  color:var(--text-primary);
  font-size:13px;
  font-variant-numeric:tabular-nums;
  background:linear-gradient(110deg,var(--color-primary-glow),transparent 31%),var(--bg-card);
  border:1px solid var(--border-default);
  border-radius:18px;
  box-shadow:var(--glass-shadow);
}
header,button,.legend,.legend span { display:flex; align-items:center; gap:8px }
header { flex-wrap:wrap; gap:6px 10px }
.symbol,.forecast strong { color:var(--color-primary) }
h2 { font-size:16px; font-weight:700; margin:0 }
.scope,time,.metrics span,p,.legend,.note,.placeholder { color:var(--text-secondary) }
.scope { font-size:12px; border-left:1px solid var(--border-default); padding-left:10px }
time { margin-left:auto; font-size:12px }
button { background:none; color:var(--text-secondary); cursor:pointer; padding:0; font:inherit; border:none; min-height:30px; justify-content:center }
button:hover { color:var(--color-primary) }
.refresh { width:30px; border-radius:50%; background:var(--bg-input) }
.refresh:disabled svg { animation:spin 1s linear infinite }
@keyframes spin { to { transform:rotate(360deg) } }
@media(prefers-reduced-motion:reduce) { .refresh:disabled svg { animation:none } }
.check { font-size:12px; border-radius:16px; padding:0 10px; color:var(--color-primary); background:var(--color-primary-glow); gap:5px }
.warn,.warning { color:var(--text-primary); background:#ed9b2521 }
.note,.warning,.placeholder { padding:10px 12px; border-radius:10px; font-size:13px; line-height:1.65; margin-top:8px }
.note { background:var(--bg-input) }
.placeholder { display:grid; place-items:center; min-height:106px }
.snapshot { display:flex; align-items:center; gap:6px 24px; flex-wrap:wrap; color:var(--text-secondary) }
.snapshot strong { color:var(--text-primary) }
.body { display:grid; align-items:center; grid-template-columns:1.65fr 1fr; gap:16px; margin-top:6px }
.metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)) }
.metrics>div+div { border-left:1px solid var(--border-default); padding-left:clamp(12px,1.55vw,30px) }
.metrics span { font-size:13px }
strong { display:block; font-size:clamp(20px,1.72vw,31px); letter-spacing:-.03em; line-height:1.5; margin:5px 0; font-weight:700 }
small { font-size:13px; font-weight:500; letter-spacing:normal }
p { margin:0; font-size:12px; line-height:22px }
p b { font-weight:600 }
.rise { --tone:var(--color-rise) }
.fall { --tone:var(--color-fall) }
.rise strong,.fall strong,.badge { color:var(--tone,var(--text-primary)) }
.badge { padding:3px 8px; border-radius:6px; background:color-mix(in srgb,var(--tone,var(--text-primary)) 10%,transparent) }
.trend { min-width:0; position:relative }
.chart { height:118px; width:100% }
.legend { pointer-events:none; position:absolute; top:3px; left:5px; z-index:1; font-size:11px; gap:13px }
.legend span { gap:5px }
.legend span:before { content:''; width:15px; border-top:2px dashed #92a2bf }
.legend span:first-child:before { border-top:2px solid #3379f6 }
.legend .estimate:before { border-color:#0aac9b }
@media(max-width:1023px) {
  .turnover { padding:9px 12px 5px; border-radius:14px; max-height:54dvh; overflow:auto }
  .body { display:block; margin-top:8px }
  header { gap:5px }
  h2 { font-size:14px }
  .symbol { width:16px }
  .scope { display:none }
  .check { padding:0 6px; font-size:11px }
  .toggle { width:100%; font-size:12px; min-height:32px; margin-top:4px }
  .chart { height:136px }
}
@media(max-width:620px) {
  .metrics { grid-template-columns:1fr 1fr; gap:6px 0 }
  .metrics span,.metrics p { font-size:11px }
  .metrics>div:nth-child(2) { grid-row:2; grid-column:1/-1; border:0; padding:6px 0 0; border-top:1px solid var(--border-default); display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:3px }
  .metrics>div:nth-child(2) strong { font-size:15px }
  strong { margin:1px 0; font-size:clamp(17px,5vw,23px) }
  small { font-size:11px }
  .metrics p { line-height:18px }
  time { font-size:11px }
  .refresh { width:26px }
}
@media(max-width:360px) {
  .turnover { padding-inline:8px }
  .symbol { display:none }
  h2 { font-size:13px }
  .metrics>div+div { padding-left:7px }
  .metrics p { font-size:11px }
}
</style>
