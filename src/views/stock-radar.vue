<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch, nextTick } from 'vue'
import { defaults, localStocks } from '@/modules/stock/radar-catalog'
import { searchStocks } from '@/modules/stock/search/stock-search'
import { use } from 'echarts/core'
import { BarChart, CandlestickChart } from 'echarts/charts'
import { MarkPointComponent } from 'echarts/components'
import VChart from '@/components/fund-detail/chart-echarts'
import { useStockStore } from '@/modules/stock/stock-store'
import { useRadar } from '@/modules/stock/radar-state'
import { calcMACD } from 'stock-sdk/indicators'
import { averageAt, crossings, eligible, type Stock } from '@/modules/stock/radar-rules'
import { api } from '@/modules/stock/radar-data'
import { storeToRefs } from 'pinia'
import { useRadarScanner, type Result } from '@/modules/stock/radar-scanner'

use([CandlestickChart, BarChart, MarkPointComponent])
defineEmits(['close'])
const modal = ref<HTMLDialogElement>()
const radar = useRadar()
const store = useStockStore()
const scanner = useRadarScanner()
const { boards, flow, remoteAvailable, coverage, rows, errors, busy, total, done, stamp, extra,
  cacheFailed, previous, stale, reused, progress, scope, chosen, missed, selectedBoards } = storeToRefs(scanner)
const limited = computed(()=>Object.keys(coverage.value).filter(k=>coverage.value[k].source==='代表股'))
const groups = ['重点关注','异动','潜力观察','风险预警']
const selected = ref('')
const period = ref<'day'|'week'>('day')
const metric = ref('涨跌幅')
const editing = ref(false)
const filter = ref('')
const search = ref('')
const pending = ref<string[]>([])
const query = ref('')
const matches = ref<Stock[]>([])
const finding = ref(false)
const keyword = computed(() => query.value.trim().toLowerCase())
const industryHits = computed(() => boards.value.filter(b=>b.name.includes(keyword.value)))
const picker = computed(() => boards.value.filter(b=>b.name.includes(search.value.trim())))
const samples = computed(() => localStocks(keyword.value))
watch(keyword,(q,_,cleanup)=>{
  matches.value = []
  finding.value = !!q
  if (!q) return
  let cancelled = false
  const timer = window.setTimeout(async () => {
    const data = await searchStocks(q)
    if (cancelled) return
    matches.value = data.map(s=>({...s,emMarketCode:s.rawMarket})).filter(eligible)
    finding.value = false
  },300)
  cleanup(()=>{cancelled=true; clearTimeout(timer)})
})
const stockHits = computed(() => {
  const items: Stock[] = [...matches.value,...samples.value]
  if (/^\d{6}$/.test(keyword.value) && eligible({code:keyword.value})) items.push({code:keyword.value,name:keyword.value})
  return [...new Map(items.map(s=>[s.code,s])).keys()].slice(0,8).map(code=>items.find(s=>s.code===code)!)
})
function inspect(code:string) {
  period.value = 'day'
  selected.value = code
  void nextTick(()=>modal.value?.querySelector('.detail')?.scrollIntoView({block:'start'}))
}
function lookup(s:Stock) {
  query.value=''
  if (rows.value.some(r=>r.code===s.code)) inspect(s.code)
  else scanner.searchStock(s)
}
function choose(name:string) {
  query.value=''
  pending.value = [name]
  apply()
}
const visible = computed(() => rows.value.filter(r => !filter.value || r.sectors.includes(filter.value) || r.alerts.length)
  .sort((a,b) => (b.score ?? -1)-(a.score ?? -1)))
const scored = computed(()=>rows.value.filter(r=>r.score!==null).length)
const stats = computed(() => {
  const p = progress.value
  const updating = busy.value
  const skipped = updating ? p.skipped : scanner.skipped
  return {
    可评分: updating ? p.scored : scored.value,
    仅行情: updating ? p.quotes : rows.value.length-scored.value,
    失败: updating ? p.failed : done.value-rows.value.length-skipped,
    跳过: skipped,
  }
})
const columns = computed(() => groups.map(name => ({name, list: visible.value.filter(r => r.group === name)})))
const unread = computed(() => stale.value ? [] : rows.value.flatMap(r => r.ids).filter(id => !radar.read.includes(id)))
const current = computed(() => rows.value.find(r => r.code === selected.value))
const origins = computed(()=>{
  const r = current.value
  if (!r) return []
  return [extra.value?.code===r.code && '搜索', radar.owns(r.code) && '持仓',
    store.watchlist.some(s=>s.code===r.code) && '自选',
    ...r.sectors.map(name=>name+(limited.value.includes(name)?'代表股':'成分股'))].filter(Boolean)
})
function edit() {
  query.value = ''
  pending.value = [...scope.value]
  search.value = ''
  editing.value = true
}
function apply() {
  selected.value = filter.value = ''
  editing.value = false
  scanner.setIndustries(pending.value)
}
function tile(code: string, rate: number | null) {
  const value = metric.value === '涨跌幅' ? rate : flow.value.get(code)
  if (value == null || !Number.isFinite(value)) return { text: '—', color: 'var(--bg-input)' }
  const n = metric.value === '涨跌幅' ? value : value/1e8
  return { text: (n>0?'+':'') + n.toFixed(2) + (metric.value === '涨跌幅' ? '%' : '亿'),
    color: 'rgba(' + (n>=0?'238,84,86':'13,174,132') + ',' + Math.min(.55,.07+Math.abs(n)*.085) + ')' }
}
function add(r: Result) {
  store.addToWatchlist({code:r.code,name:r.name,market:'A',rawMarket:r.code.startsWith('6')?'1':'0'})
  void store.refresh()
}
function remove(s: Stock) {
  radar.toggle(s)
}
watch(rows, (items, old) => {
  if (!items.length) selected.value = ''
  if (!old.length && items.length && total.value===1) inspect(items[0].code)
  if (extra.value && !selected.value && !old.some(r=>r.code===extra.value?.code) && items.some(r=>r.code===extra.value?.code)) inspect(extra.value.code)
})
const chartData = computed(()=>{
  const r = current.value
  if (!r) return
  const weekly = period.value==='week'
  const bars = weekly ? r.weekly : r.bars
  const macd = r.score===null ? [] : calcMACD(bars.map(b=>b.close))
  const last = bars[bars.length-1]
  const averages = r.score===null ? [] : [5,10,20].map((n,index)=>({
    name:'MA'+n, color:['#ca7b12','#4485e7','#9c65db'][index],
    values:bars.slice(-60).map((_,i,tail)=>averageAt(bars,n,bars.length-tail.length+i+1)),
  }))
  return {bars,macd,crossings:crossings(macd),last,averages,latest:macd[macd.length-1]}
})
const chart = computed(() => {
  const source = chartData.value
  if (!source?.last) return {}
  const data = source.bars.slice(-60)
  const values = source.macd.slice(-60)
  const marks = source.crossings.slice(-60).flatMap((v,i) => v.up || v.down ? [{
    coord:[data[i].date,v.up ? data[i].low : data[i].high],value:v.up?'金':'死',
    symbol:'triangle',symbolRotate:v.up?0:180,symbolOffset:[0,v.up?11:-11],
    label:{show:false},itemStyle:{color:v.up?'#e44751':'#08997c'},
  }] : [])
  const dual = values.length>0
  const axis = {axisLine:{show:false},axisTick:{show:false},axisLabel:{color:'#8693a8',fontSize:10,hideOverlap:true}}
  const grids = dual ? [{top:18,height:'51%'},{top:'66%',bottom:30}] : [{top:18,bottom:30}]
  return {
    animation:false,
    grid:grids.map(g=>({...g,left:55,right:18})),
    axisPointer:{link:[{xAxisIndex:'all'}]},
    tooltip:{trigger:'axis',confine:true,renderMode:'richText'},
    xAxis:grids.map((_,i)=>({...axis,gridIndex:i,type:'category',data:data.map(b=>b.date),
      axisLabel:{...axis.axisLabel,show:!dual || i===1,formatter:(date:string)=>period.value==='week'?date.slice(2):date.slice(5)}})),
    yAxis:grids.map((_,i)=>({...axis,gridIndex:i,type:'value',scale:true,splitNumber:i?3:4,
      splitLine:{lineStyle:{color:'rgba(136,151,174,.18)'}}})),
    series:[
      {name:period.value==='week'?'周 K':'日 K',type:'candlestick',data:data.map(b=>[b.open,b.close,b.low,b.high]),
        itemStyle:{color:'#e84b56',color0:'#13a383',borderColor:'#e84b56',borderColor0:'#13a383'},
        markPoint:{symbolSize:10,data:marks}},
      ...source.averages.map(ma=>({type:'line',name:ma.name,data:ma.values,showSymbol:false,color:ma.color,lineStyle:{width:1.4}})),
      ...(dual ? [
        {type:'bar',name:'MACD',xAxisIndex:1,yAxisIndex:1,data:values.map(v=>({
          value:v.macd,itemStyle:{color:(v.macd??0)>=0?'#e84b56':'#13a383'},
        }))},
        ...(['dif','dea'] as const).map(k=>({type:'line',name:k.toUpperCase(),showSymbol:false,xAxisIndex:1,yAxisIndex:1,
          data:values.map(v=>v[k]),color:k==='dif'?'#4485e7':'#ca7b12',lineStyle:{width:1.6}})),
      ]:[]),
    ],
  }
})
onMounted(() => { modal.value?.showModal(); void scanner.open() })
onBeforeUnmount(() => { modal.value?.close() })
</script>

<template>
  <Teleport to="body">
    <dialog ref="modal" aria-label="选股雷达" @cancel.prevent="$emit('close')">
      <header>
        <h2>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <path d="M21.6 9a10 10 0 1 1-6.6-6.6M17.5 11a5.6 5.6 0 1 1-4.5-4.5M12 12l8-8"/>
            <circle cx="12" cy="12" r="1.2" fill="currentColor"/>
          </svg>
          选股雷达
        </h2>
        <button class="primary" :disabled="busy" @click="scanner.scan(true)">{{ busy ? '扫描中' : '重新扫描' }}</button>
        <button class="close" aria-label="关闭选股雷达" @click="$emit('close')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </header>
      <div class="searchbar">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
        </svg>
        <input v-model="query" type="search" aria-label="搜索股票或行业" placeholder="输入股票名称、六位代码或行业"
          @keydown.enter.prevent="industryHits.length && !stockHits.length ? choose(industryHits[0].name) : stockHits.length && lookup(stockHits[0])">
        <button @click="edit">选择行业</button>
      </div>
      <section v-if="keyword" class="results">
        <div v-if="industryHits.length" class="line"><b>行业与主题</b>
          <button v-for="b in industryHits.slice(0,8)" :key="b.code" @click="choose(b.name)">{{ b.name }}</button>
        </div>
        <div v-if="stockHits.length" class="line"><b>个股分析</b>
          <button v-for="s in stockHits" :key="s.code" @click="lookup(s)">{{ s.name }} · {{ s.code }}</button>
        </div>
        <small v-if="finding">正在查询更多股票…</small>
        <p v-else-if="!industryHits.length && !stockHits.length">未查到匹配结果。可输入六位 A 股代码直接查看。</p>
      </section>
      <section v-if="editing" class="picker">
        <div class="line"><input v-model="search" placeholder="筛选行业或主题" aria-label="搜索行业">
          <button @click="pending=[]">清空</button><button @click="editing=false">取消</button>
          <button class="primary" @click="apply">应用 {{ pending.length }}</button></div>
        <div class="choices">
          <label v-for="b in picker" :key="b.code">
            <input v-model="pending" type="checkbox" :value="b.code">{{ b.name }}
          </label>
          <small v-if="!picker.length">当前目录没有匹配项</small>
        </div>
      </section>
      <section class="overview" role="status">
        <svg class="sweep" viewBox="-120 -120 240 240" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="beam" x1="0" y1="1" x2="1" y2="0">
              <stop stop-color="#60dfff" stop-opacity="0"/><stop offset="1" stop-color="#80eaff" stop-opacity=".48"/>
            </linearGradient>
          </defs>
          <g stroke="currentColor" stroke-opacity=".32">
            <circle v-for="n in 5" :key="n" :r="n*23"/>
            <path d="M-115 0H115M0-115V115M-81-81 81 81M-81 81 81-81"/>
          </g>
          <path fill="url(#beam)" d="M0 0 -30 -111 A115 115 0 0 1 98 -60Z"/>
          <path stroke="#86ecff" d="M0 0 98 -60"/>
          <g fill="#9af4ff"><circle r="4"/><circle cx="42" cy="-36" r="4"/><circle cx="-52" cy="14" r="3"/><circle cx="18" cy="59" r="3"/></g>
        </svg>
        <div class="scan-data">
          <div class="scan-count">
            <span>{{ busy ? total ? '正在扫描' : '正在读取股票池' : stale ? '上次扫描' : '已处理' }}</span>
            <strong v-if="total">{{ done }} <i>/ {{ total }}</i></strong>
            <span v-if="total" class="percent">{{ Math.floor(done*100/total) }}%</span>
          </div>
          <progress v-if="total" :value="done" :max="total" aria-label="股票处理进度"/>
          <div class="stats" v-if="total">
            <span v-for="(num,label) in stats" :key="label">{{ label }} <b>{{ num }}</b></span>
          </div>
          <div class="scan-note">{{ stamp || '合并行业、自选与持仓，按股票代码去重' }}
            <span v-if="previous"> · {{ stale ? '历史结果，仅供回看' : '更新中，暂显上次结果' }}</span>
            <span v-else-if="busy"> · 关闭弹窗后继续</span>
            <span v-else-if="reused"> · 已恢复本机结果</span>
          </div>
        </div>
      </section>
      <p v-if="cacheFailed" role="alert">雷达缓存写入失败，刷新网页后可能需要重新扫描。</p>
      <div class="line scope">
        <b>关注行业</b>
        <small v-if="limited.length">{{ limited.length }} 个行业仅含代表股</small>
        <button v-if="filter" @click="filter=''">显示全部</button>
        <select v-if="remoteAvailable && selectedBoards.some(b=>b.remote)" v-model="metric" aria-label="热力图指标">
          <option>涨跌幅</option><option>今日主力净流入</option>
        </select>
        <button v-if="!selectedBoards.length" @click="pending=[...defaults];apply()">恢复默认行业</button>
      </div>
      <div class="tiles">
        <button v-for="b in selectedBoards" :key="b.code" :aria-pressed="filter===b.code"
          :style="{background:tile(b.remote || '',b.changePercent).color}" @click="filter=filter===b.code?'':b.code">
          <strong>{{ b.name }}</strong>
          <span v-if="b.remote && remoteAvailable">{{ tile(b.remote,b.changePercent).text }}</span>
          <small v-if="coverage[b.name]">{{ coverage[b.name].count }} 只 · {{ coverage[b.name].source }} {{ coverage[b.name].source==='历史缓存' ? coverage[b.name].day : '' }}</small>
          <small v-else>读取名单中…</small>
        </button>
      </div>
      <small v-if="missed.length">有 {{ missed.length }} 个已选行业暂未加载，已保留原选择。{{ !chosen.length ? '暂用默认行业。' : '' }}</small>
      <div v-if="radar.held.length" class="line holdings"><b>我的持仓</b>
        <button v-for="s in radar.held" :key="s.code" :aria-label="'解除持仓 '+s.name" @click="remove(s)">{{ s.name }} ×</button>
      </div>
      <p v-if="radar.failed" role="alert">本机保存失败，变更仅本页有效</p>
      <div v-if="unread.length" class="alert line" role="alert">
        {{ unread.length }} 条新死叉，请复核卖出条件 · {{ unread.join('、') }}
        <button @click="radar.acknowledge(unread)">标为已读</button>
      </div>
      <details v-if="errors.length" :open="!rows.length || !!extra">
        <summary>{{ errors[0] }}{{ errors.length>1 ? ' · 共 '+errors.length+' 条提示' : '' }}</summary>
        <p v-for="(e,i) in errors.slice(1)" :key="i">{{ e }}</p>
      </details>
      <section v-if="current" class="detail">
        <div class="line"><b>{{ current.name===current.code ? current.code : current.name+' · '+current.code }}</b>
          <strong>{{ current.time ? '最新报价' : '日收盘价' }} {{ current.last.close.toFixed(2) }} 元</strong>
          <button v-if="!store.watchlist.some(s=>s.code===current?.code)" @click="add(current)">加入自选</button>
          <button @click="selected=''">收起分析</button></div>
        <small>来自{{ origins.join('、') }} · {{ current.source }} · {{ current.time || (current.adjusted ? '前复权' : '普通日线') }}</small>
        <template v-if="current.bars.length && chartData?.last">
          <div class="line periods">
            <button :aria-pressed="period==='day'" @click="period='day'">日 K</button>
            <button :aria-pressed="period==='week'" :disabled="!current.weekly.length" @click="period='week'">周 K</button>
            <b>{{ period==='day'?'日线':'已收盘周线' }}截至 {{ chartData.last.date }}</b>
            <small>显示最近 {{ Math.min(60,chartData.bars.length) }} / {{ chartData.bars.length }} 根</small>
          </div>
          <small v-if="period==='week'">周 K 由日线合成，未收盘周不计入。该周开 {{ chartData.last.open }} · 高 {{ chartData.last.high }} · 低 {{ chartData.last.low }} · 收 {{ chartData.last.close }}</small>
          <div v-if="chartData.latest" class="legend">
            <span v-for="ma in chartData.averages" :key="ma.name" :style="{color:ma.color}">{{ period==='week'?'周':'日' }}{{ ma.name }} {{ ma.values[ma.values.length-1]?.toFixed(4) }}</span>
            <span>▲ 金叉　▼ 死叉</span>
          </div>
          <div v-if="chartData.latest" class="legend">
            <b>MACD (12, 26, 9)</b>
            <span style="color:#4485e7">DIF {{ chartData.latest.dif?.toFixed(3) }}</span>
            <span style="color:#ca7b12">DEA {{ chartData.latest.dea?.toFixed(3) }}</span>
            <span>柱 {{ chartData.latest.macd?.toFixed(3) }}</span>
          </div>
          <VChart :key="current.code+period" :option="chart" autoresize :style="{height:chartData.latest?'330px':'230px'}"/>
        </template>
        <p v-if="current.score===null">{{ current.detail }}</p>
        <template v-else>
          <div class="line breakdown">
            <b>评分依据 · {{ current.score }} 分</b>
            <small>满足 {{ current.evidence.filter(x=>x.ok).length }} 项 · 未满足 {{ current.evidence.filter(x=>x.ok===false).length }} 项 · 缺数据 {{ current.evidence.filter(x=>x.ok==null).length }} 项</small>
          </div>
          <small>日线截至 {{ current.last.date }}，周线截至 {{ current.week }}。切换图表不改变评分。金叉指 DIF 从下方或相等处上穿 DEA。</small>
          <div class="evidence" v-for="item in current.evidence" :key="item.name">
            <b>{{ item.name }}</b>
            <div>{{ item.actual }}<small>{{ item.rule }} · {{ item.weight }} 分</small></div>
            <strong :class="{matched:item.ok}">{{ item.ok==null?'缺数据':item.ok?'+'+item.weight+' 分':'未满足' }}</strong>
          </div>
        </template>
      </section>
      <div v-if="!busy && !rows.length" class="empty">
        <b>{{ total ? '未取得可验证的日线' : '没有可扫描的股票' }}</b>
        <p>{{ total ? '请稍后重试，或搜索其他 A 股。' : '选择行业，或输入股票名称、代码直接分析。' }}</p>
        <button v-if="!total" @click="pending=[...defaults];apply()">扫描默认行业</button>
      </div>
      <div v-if="scored && (!busy || previous)" class="grid" :class="{unpaired: columns.filter(c=>!c.list.length).length%2}">
        <section v-for="col in columns" :key="col.name">
          <b>{{ col.name }}<em>{{ col.list.length }}</em></b>
          <small v-if="!col.list.length">{{ col.name==='风险预警' && !radar.held.length ? '在自选卡片标记持仓后开启' : '暂无命中' }}</small>
          <button v-for="r in col.list" :key="r.code" class="row" @click="inspect(r.code)">
            <strong>{{ r.name }} · {{ r.code }}</strong><span>{{ r.score }} 分</span>
            <small>{{ r.reasons.join(' · ') }}</small>
          </button>
        </section>
      </div>
      <section v-if="visible.length" class="quotes">
        <div class="line"><b>全部股票 · {{ visible.length }}</b><small>点股票查看行情和依据</small></div>
        <div class="quote headings"><span>名称 / 代码</span><span>价格</span><span>信号</span><span>匹配分</span></div>
        <button v-for="r in visible" :key="r.code" class="quote" @click="inspect(r.code)">
          <strong>{{ r.name }} <small>{{ r.code }}</small></strong>
          <span>{{ r.last.close.toFixed(2) }}</span>
          <span>{{ r.score===null ? '仅行情' : r.group || '未命中' }}</span>
          <b>{{ r.score===null ? '—' : r.score+' 分' }}</b>
        </button>
      </section>
      <small>匹配分仅供复核，缺项不计分。日周线按收盘确认，盘中五分钟涨跌达到 3% 标注异动。{{ api ? '已配置公共扫描' : '浏览器直连' }}</small>
    </dialog>
  </Teleport>
</template>

<style scoped>
dialog,dialog * { box-sizing:border-box }
header,.line,.searchbar { display:flex; gap:10px; align-items:center; flex-wrap:wrap }
button,input,select { padding:7px 12px; border:1px solid var(--border-default); border-radius:9px; background:var(--bg-card); color:inherit; cursor:pointer; font:inherit; font-size:13px }
button:hover,button[aria-pressed=true],.searchbar:focus-within { border-color:var(--color-primary); box-shadow:0 0 0 2px var(--color-primary-glow) }
button:disabled { opacity:.68 }
small,p { color:var(--text-secondary); font-size:12px; overflow-wrap:anywhere }
p,.line { margin:8px 0 }
.searchbar input { border:none; background:transparent; outline:none; padding:6px 0; font-size:15px; min-width:0; flex:1; cursor:text }
section,.empty { background:var(--bg-card); border:1px solid var(--border-default); padding:12px 16px; border-radius:12px; margin:10px 0; min-width:0 }
.scope { margin:16px 0 10px }
.scope select,.quotes .line small { margin-left:auto }
.alert,details { padding:10px 12px; border-left:3px solid #ed9947; background:var(--bg-card); overflow-wrap:anywhere }
.tiles,.choices,.grid { display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(136px,1fr)); margin-bottom:8px }
.choices { max-height:190px; overflow:auto }
.choices label { display:flex; gap:6px; align-items:center; cursor:pointer; padding:5px }
.grid { grid-template-columns:repeat(2,minmax(0,1fr)); margin:12px 0 }
.grid section { margin:0; max-height:240px; overflow:auto; --dot:#ed5a4c }
.grid section:nth-child(2) { --dot:#e09525 }
.grid section:nth-child(3) { --dot:#3975e3 }
.grid section:nth-child(4) { --dot:#9465d6 }
.grid section>b:before { content:''; display:inline-block; width:9px; height:9px; border-radius:50%; background:var(--dot); margin-right:8px }
.grid small { display:block; margin-top:5px }
.row,.quote { width:100%; text-align:left; margin-top:6px; background:var(--bg-surface) }
.row span { float:right }
.quote { display:grid; grid-template-columns:2fr 1fr 1fr 60px; align-items:center; text-align:right; padding:10px; gap:6px }
.quote strong { text-align:left }
.quote b { color:var(--color-primary-light) }
.quotes { width:100%; max-height:340px; overflow:auto }
.headings { color:var(--text-secondary); font-size:12px; background:transparent; padding-block:2px }
.headings span:first-child { text-align:left }
details { margin:10px 0; max-height:170px; overflow:auto }
summary { cursor:pointer }
.detail { scroll-margin:78px }
.periods { margin:14px 0 8px }
.periods button[aria-pressed=true] { background:#235ccd; color:white; box-shadow:none }
.legend { display:flex; flex-wrap:wrap; gap:3px 14px; font-size:12px; margin-top:6px }
.breakdown { border-top:1px solid var(--border-default); padding-top:14px }
.breakdown small { margin-left:auto }
.evidence { display:grid; grid-template-columns:110px 1fr 65px; align-items:center; gap:10px; font-size:13px; padding:11px 0; border-bottom:1px solid var(--border-default) }
.evidence small { display:block; margin-top:3px; color:var(--text-muted) }
.evidence strong { text-align:right; color:var(--text-secondary); font-size:12px }
.evidence .matched { color:var(--color-primary-light) }
.empty { text-align:center; padding:30px 10px }
@media(max-width:580px) {
  .evidence { grid-template-columns:1fr auto; gap:3px }
  .evidence div { grid-area:2/1/3/3 }
  .breakdown small { margin-left:0 }
  .line,.searchbar { gap:6px }
  section { padding:9px }
  .grid { grid-auto-flow:dense }
  .grid.unpaired section:nth-last-child(1 of :not(:has(.row))) { grid-column:1/-1 }
  .grid section:has(.row) { grid-column:1/-1 }
  .grid section:nth-child(4):has(.row) { order:-1 }
  .tiles { grid-template-columns:repeat(3,minmax(0,1fr)) }
  .tiles button { font-size:13px }
  .picker input:not([type=checkbox]) { width:100% }
  .quote { padding:8px 5px; grid-template-columns:1.6fr 1fr 1.1fr 46px; font-size:12px }
  .quote small { display:block }
}

dialog { width:min(1040px,96vw); max-width:96vw; max-height:92dvh; margin:auto; color:var(--text-primary); font-size:14px; line-height:1.55; overscroll-behavior:contain; font-variant-numeric:tabular-nums; padding:0 28px 24px; border:0; border-radius:24px; background:var(--bg-card); box-shadow:0 32px 100px #09163640 }
dialog::backdrop { background:#0a183b66; backdrop-filter:blur(5px) }
header { position:sticky; top:0; z-index:2; background:var(--bg-card); padding:22px 0 18px; gap:10px }
h2 { font-size:21px; margin:0 auto 0 0; font-weight:700; display:flex; align-items:center; gap:10px }
h2 svg { width:36px; height:36px; background:var(--color-primary-glow); color:var(--color-primary); border-radius:12px; padding:6px }
button { transition:background .15s,box-shadow .15s }
button.primary { background:var(--color-primary); color:white; border-color:transparent; font-weight:600; padding-inline:17px; border-radius:11px }
.close { display:grid; place-items:center; width:36px; height:36px; padding:0; border:0; background:var(--bg-input); border-radius:50%; color:var(--text-secondary) }
.searchbar { padding:6px 8px 6px 14px; flex-wrap:nowrap; background:var(--bg-input); border:1px solid transparent; border-radius:14px; color:var(--text-secondary) }
.searchbar input { color:var(--text-primary) }
.searchbar button { font-weight:600; color:var(--color-primary); border:0; padding-inline:16px }
.overview { position:relative; isolation:isolate; overflow:hidden; margin:16px 0 20px; padding:20px 24px; border-radius:18px; border:0; color:#fff; background:radial-gradient(ellipse at 92% 0%,#1278ac,transparent 56%),linear-gradient(112deg,#10234f,#204490 70%,#184080) }
.sweep { position:absolute; height:155%; right:1%; top:-26%; z-index:-1; color:#9ceaff }
.scan-data { width:76%; max-width:705px }
.scan-count,.stats,.stats span { display:flex; align-items:center; gap:12px }
.scan-count { font-weight:600; color:#dbebff }
.scan-count strong { font-size:27px; line-height:1.2; letter-spacing:-.5px; color:white }
.scan-count i { font-style:normal; font-size:18px; font-weight:500; color:#cadfff }
.percent { margin-left:auto; color:#94f6fc }
progress { width:100%; display:block; appearance:none; border:0; height:5px; border-radius:8px; overflow:hidden; background:#ffffff30; margin:13px 0 14px }
progress::-webkit-progress-bar { background:transparent }
progress::-webkit-progress-value { background:linear-gradient(90deg,#669dff,#70f2e4); border-radius:8px }
progress::-moz-progress-bar { background:#70f2e4 }
.stats { justify-content:space-between; gap:12px; font-size:13px; color:#daeaff }
.stats span { gap:8px }
.stats b { font-size:18px; color:white }
.scan-note { margin-top:6px; font-size:12px; color:#c7dbfc }
.scope b,.quotes .line b { font-size:16px }
.tiles { gap:12px }
.tiles button { display:grid; align-items:center; font-size:14px; grid-template-columns:1fr auto; text-align:left; border:1px solid transparent; border-radius:14px; padding:14px 16px; gap:6px }
.tiles small { grid-column:1/-1 }
.tiles span { font-weight:650; font-size:15px }
.tiles button[aria-pressed=true] { border-color:var(--color-primary) }
.holdings { margin:16px 0; color:var(--text-secondary); font-size:13px }
.holdings button { background:var(--bg-input); border:0; border-radius:20px; padding:6px 12px; color:var(--text-primary) }
details,.alert { background:color-mix(in srgb,#f3a637 10%,transparent); border:0; border-radius:12px; font-size:13px }
@media(min-width:860px) {
  .grid:not(:has(.row)) { grid-template-columns:repeat(4,minmax(0,1fr)) }
}
.grid { margin-top:18px; gap:12px }
.grid section { border:0; background:var(--bg-surface); border-radius:15px; padding:15px 16px }
.grid section>b { display:flex; align-items:center }
.grid em { margin-left:auto; font-style:normal; font-size:16px }
.row,.quote { border:0; border-radius:8px; background:transparent; margin:0; padding-block:12px }
.row { margin-top:6px; background:var(--bg-card) }
.quotes { border:0; padding:0 2px; margin-top:18px }
.quote:not(.headings) { border-top:1px solid var(--border-default); border-radius:0 }
.headings { background:var(--bg-input); padding-block:9px }
.row:hover,.quote:not(.headings):hover { background:var(--color-primary-glow); box-shadow:none }
button:focus-visible,select:focus-visible { outline:2px solid var(--color-primary); outline-offset:2px }
@media(max-width:700px) {
  dialog { padding:0 14px 18px; border-radius:18px }
  header { padding:14px 0; gap:7px }
  h2 { gap:6px; font-size:17px }
  h2 svg { width:29px; height:29px; padding:4px }
  button.primary { padding-inline:10px }
  .overview { padding:15px; margin:12px 0; border-radius:15px }
  .scan-data { width:100% }
  .sweep { opacity:.27; right:-17% }
  .scan-count strong { font-size:22px }
  .stats { justify-content:space-between; gap:5px; font-size:12px }
  .stats span { flex-direction:column-reverse; gap:0 }
  .scan-note { font-size:11px }
  .tiles,.grid { gap:7px }
  .tiles button { display:flex; flex-direction:column; justify-content:center; gap:3px; padding:10px 4px; text-align:center; border-radius:12px }
  .tiles small { font-size:11px }
  .grid section { padding:12px }
  .scope select { max-width:42% }
  .searchbar button { padding-inline:9px }
  .searchbar input { font-size:13px }
}
</style>
