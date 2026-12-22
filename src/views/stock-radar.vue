<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowReactive, shallowRef, watch, nextTick } from 'vue'
import { catalog, defaults, localStocks, sampleStocks } from '@/modules/stock/radar-catalog'
import { searchStocks } from '@/modules/stock/search/stock-search'
import { use } from 'echarts/core'
import { BarChart, CandlestickChart } from 'echarts/charts'
import { MarkPointComponent } from 'echarts/components'
import VChart from '@/components/fund-detail/chart-echarts'
import { useStockStore } from '@/modules/stock/stock-store'
import { useRadar, generation } from '@/modules/stock/radar-state'
import { analyze, averageAt, calendar, eligible, previewOnly, type Stock } from '@/modules/stock/radar-rules'
import { directory, constituents, history, benchmark, minute, snapshot, pool, api } from '@/modules/stock/radar-data'
import { beijingNow } from '@/shared/utils/date-format'
import { isCnTradingDay } from '@/modules/fund/valuation/cn-trading-day'

use([CandlestickChart, BarChart, MarkPointComponent])
defineEmits(['close'])
const modal = ref<HTMLDialogElement>()
const radar = useRadar()
const store = useStockStore()
const next = generation()
const boards = shallowRef(catalog())
const limited = ref<string[]>([])
const remoteAvailable = ref(false)
const flow = ref(new Map<string, number | null>())
const groups = ['重点关注','异动','潜力观察','风险预警']
type Candidate = Stock & { sectors: string[] }
type Result = Candidate & (ReturnType<typeof analyze> | ReturnType<typeof previewOnly>) & {
  ids: string[]; source:string; adjusted:boolean; time?:string
}
const rows = shallowReactive<Result[]>([])
const errors = ref<string[]>([])
const busy = ref(false)
const total = ref(0)
const done = ref(0)
const stamp = ref('')
const selected = ref('')
const period = ref<'day'|'week'>('day')
const metric = ref('涨跌幅')
const editing = ref(false)
const filter = ref('')
const search = ref('')
const pending = ref<string[]>([])
const scope = computed(() => radar.resolveIndustries(boards.value))
const chosen = computed(() => boards.value.filter(b => scope.value.includes(b.code)))
const missed = computed(() => scope.value.filter(key => !chosen.value.some(b=>b.code===key)))
const selectedBoards = computed(() => chosen.value.length || !missed.value.length ? chosen.value : boards.value.filter(b=>defaults.includes(b.name)))
const query = ref('')
const matches = ref<Stock[]>([])
const finding = ref(false)
const extra = ref<Stock>()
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
  extra.value = s
  if (rows.some(r=>r.code===s.code)) inspect(s.code)
  else void scan()
}
function choose(name:string) {
  query.value=''
  pending.value = [name]
  apply()
}
const visible = computed(() => rows.filter(r => !filter.value || r.sectors.includes(filter.value) || r.alerts.length)
  .sort((a,b) => (b.score ?? -1)-(a.score ?? -1)))
const scored = computed(()=>rows.filter(r=>r.score!==null).length)
const columns = computed(() => groups.map(name => ({name, list: visible.value.filter(r => r.group === name)})))
const unread = computed(() => rows.flatMap(r => r.ids).filter(id => !radar.read.includes(id)))
const current = computed(() => rows.find(r => r.code === selected.value))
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
  extra.value = undefined
  radar.industries = [...pending.value]
  radar.save()
  editing.value = false
  void scan()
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
  void scan()
}
function report(e: unknown) {
  return e instanceof Error && !e.message.includes('http') && /^(行情|停牌|完整周线|交易日历)/.test(e.message) ? e.message : '行情暂不可用'
}
async function scan() {
  const active = next()
  busy.value = true
  selected.value = filter.value = ''
  errors.value = []
  limited.value = []
  rows.length = total.value = done.value = 0
  stamp.value = ''
  try {
    const now = beijingNow()
    const cal = calendar(now)
    const end = cal.days[cal.days.length-1]
    const clock = now.format('HH:mm')
    const live = isCnTradingDay(now) && ((clock >= '09:30' && clock < '11:30') || (clock >= '13:00' && clock < '15:00'))
    const [{list, money}, base, cached] = await Promise.all([
      Promise.race([directory(),new Promise<never>((_,reject)=>setTimeout(reject,3200))])
        .catch(() => ({list:[],money:new Map<string,number|null>()})),
      Promise.race([benchmark(cal.days).catch(() => undefined),new Promise<undefined>(resolve=>setTimeout(resolve,2200))]),
      snapshot().catch(() => null),
    ])
    if (!active()) return
    boards.value = catalog(list)
    remoteAvailable.value = !!list.length
    flow.value = money
    if (list.length && ![...money.values()].some(x => x != null)) errors.value.push('行业资金流不可用')
    if (!cached) errors.value.push('公共扫描不可用，已切换直连')
    if (list.length && scope.value.some((key,i)=>key!==radar.industries?.[i])) {
      radar.industries = [...scope.value]
      radar.save()
    }
    const ranks = list.filter(x => x.changePercent != null).sort((a,b) => b.changePercent!-a.changePercent!)
    const stocks = new Map<string, Candidate>()
    for (const s of [...(extra.value?[extra.value]:[]),...radar.held,...store.watchlist]) {
      if (eligible(s) && !stocks.has(s.code)) stocks.set(s.code,{...s,sectors:[],name:store.quoteMap.get(s.code)?.name || ('name' in s && typeof s.name === 'string' ? s.name : s.code)})
    }
    await pool(selectedBoards.value, active, async b => {
      let items: Stock[] = b.remote ? await Promise.race([
        constituents(b.remote).catch(() => []),new Promise<Stock[]>(resolve=>setTimeout(()=>resolve([]),4500)),
      ]) : []
      if (!active()) return
      if (!items.length) {
        items = sampleStocks(b.name)
        if (items.length) limited.value.push(b.name)
      }
      if (!items.length) errors.value.push(b.name + ' 成分股不可用')
      for (const {code,name} of items) {
        if (!eligible({code}) || (/ST|退/i.test(name) && !stocks.has(code))) continue
        const sectors = stocks.get(code)?.sectors ?? []
        stocks.set(code,{code,name,sectors:[...sectors,b.code]})
      }
    })
    if (!active()) return
    total.value = stocks.size
    stamp.value = end + ' 收盘 · ' + now.format('HH:mm') + ' 扫描'
    let failures = 0
    let skipped = 0
    let noMinute = 0
    await pool([...stocks.values()],active,async s => {
      try {
        const entry = cached?.[s.code]
        const bars = entry?.bars?.filter(b => b.date<=end)
        const useCache = bars?.[bars.length-1]?.date === end && entry && entry.fetched >= Date.parse(end+'T15:00:00+08:00') && entry.fetched <= Date.now()
        if (!useCache && failures >= 6) {
          skipped++
          return
        }
        const series = await history(s.code,cal,useCache ? bars : undefined).catch(e => {
          failures++
          throw e
        })
        if (!useCache && failures < 6) failures = 0
        if (!active()) return
        let move = entry?.move
        if (!series.reason && live && (!move || Date.now()-move.at>180000)) move = await minute(s.code).catch(() => undefined)
        if (!active()) return
        if (!live || !move || move.at>Date.now() || Date.now()-move.at>180000) move = undefined
        if (!series.reason && live && !move) noMinute++
        const rankIndex = ranks.findIndex(b=>s.sectors.includes(b.name))
        const ranked = ranks[rankIndex]
        const result = series.reason ? previewOnly(series.bars,series.price,series.reason,cal) : analyze(series.bars,cal,radar.owns(s.code),{
          move, benchmark:base,
          sector: ranked ? {name:ranked.name,rank:rankIndex+1,count:ranks.length,change:ranked.changePercent!,time:now.format('HH:mm')}:undefined,
          missingSector: !list.length ? '在线行业目录不可用，无法取得涨幅排名'
            : !s.sectors.length ? '未匹配关注行业，无法比较行业排名' : '已选行业缺少有效涨幅',
        })
        const ids = result.alerts.map(x => s.code+' '+x)
        rows.push({...s,...result,name:series.name || s.name,ids,source:series.source,adjusted:series.adjusted,time:series.time})
        if (extra.value?.code===s.code || total.value===1) inspect(s.code)
      } catch(e) {
        if (active()) errors.value.push(s.name+' '+s.code+' · '+report(e))
      } finally {
        if (active()) done.value++
      }
    })
    if (active() && skipped) errors.value.unshift('行情连续失败，本轮暂停直连，跳过 '+skipped+' 只。请稍后重扫')
    if (active() && noMinute) errors.value.push(noMinute+' 只缺少有效分钟行情，未判断盘中异动')
  } catch(e) {
    if (active()) errors.value.push(report(e))
  } finally {
    if (active()) busy.value = false
  }
}
const chartData = computed(()=>{
  const r = current.value
  if (!r) return
  const weekly = period.value==='week'
  const bars = weekly ? r.weekly : r.bars
  const macd = weekly ? r.weekMacd : r.dayMacd
  const crossings = weekly ? r.weeks : r.daily
  const last = bars[bars.length-1]
  const averages = r.score===null ? [] : [5,10,20].map((n,index)=>({
    name:'MA'+n, color:['#ca7b12','#4485e7','#9c65db'][index],
    values:bars.slice(-60).map((_,i,tail)=>averageAt(bars,n,bars.length-tail.length+i+1)),
  }))
  return {bars,macd,crossings,last,averages,latest:macd[macd.length-1]}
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
onMounted(() => { modal.value?.showModal(); void scan() })
onBeforeUnmount(() => { next(); modal.value?.close() })
</script>

<template>
  <Teleport to="body">
    <dialog ref="modal" aria-label="选股雷达" @cancel.prevent="$emit('close')">
      <header>
        <h2>选股雷达</h2>
        <button class="primary" :disabled="busy" @click="scan">{{ busy ? '扫描中' : '重新扫描' }}</button>
        <button @click="$emit('close')">返回</button>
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
      <div class="line scope">
        <b>关注行业</b>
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
          <span v-if="b.remote">{{ tile(b.remote,b.changePercent).text }}</span>
          <span v-else>{{ sampleStocks(b.name).length }} 只代表股</span>
        </button>
      </div>
      <small v-if="missed.length">有 {{ missed.length }} 个已选行业暂未加载，已保留原选择。{{ !chosen.length ? '暂用默认行业。' : '' }}</small>
      <small v-if="limited.length">{{ remoteAvailable ? limited.join('、') : '在线行业目录暂不可用' }} · 仅扫描代表股，个股行情单独获取</small>
      <div v-if="radar.held.length" class="line"><b>我的持仓</b>
        <button v-for="s in radar.held" :key="s.code" :aria-label="'解除持仓 '+s.name" @click="remove(s)">{{ s.name }} ×</button>
      </div>
      <p v-if="radar.failed" role="alert">本机保存失败，变更仅本页有效</p>
      <div v-if="unread.length" class="alert line" role="alert">
        {{ unread.length }} 条新死叉，请复核卖出条件 · {{ unread.join('、') }}
        <button @click="radar.acknowledge(unread)">标为已读</button>
      </div>
      <div class="line status" role="status">
        <b>{{ busy && !total ? '正在读取股票池…' : (busy ? '扫描中 ' : '已扫描 ') + done + ' / ' + total }}</b>
        <span v-if="total">可评分 {{ scored }} · 仅行情 {{ rows.length-scored }} · 失败 {{ done-rows.length }}</span>
        <small>{{ stamp }}</small>
      </div>
      <progress v-if="busy && total" :value="done" :max="total"/>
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
      <div v-if="scored" class="grid">
        <section v-for="col in columns" :key="col.name">
          <b>{{ col.name }}　{{ col.list.length }}</b>
          <small v-if="!col.list.length">{{ busy ? '扫描中…' : col.name==='风险预警' && !radar.held.length ? '在自选卡片标记持仓后开启' : '暂无命中' }}</small>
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
dialog { width:min(940px,96vw); max-width:96vw; max-height:92dvh; margin:auto; padding:0 24px 20px; border:1px solid var(--border-default); border-radius:20px; background:var(--bg-surface); color:var(--text-primary); font-size:14px; line-height:1.55; overscroll-behavior:contain; font-variant-numeric:tabular-nums }
dialog,dialog * { box-sizing:border-box }
dialog::backdrop { background:rgba(8,16,32,.52) }
header,.line,.searchbar { display:flex; gap:10px; align-items:center; flex-wrap:wrap }
header { position:sticky; top:0; padding:18px 0; background:var(--bg-surface); z-index:2 }
h2 { font-size:21px; margin:0 auto 0 0 }
button,input,select { padding:7px 12px; border:1px solid var(--border-default); border-radius:9px; background:var(--bg-card); color:inherit; cursor:pointer; font:inherit; font-size:13px }
button:hover,button[aria-pressed=true],.searchbar:focus-within { border-color:var(--color-primary); box-shadow:0 0 0 2px var(--color-primary-glow) }
button.primary { background:#235ccd; color:white; border-color:transparent }
button:disabled { opacity:.68 }
small,p { color:var(--text-secondary); font-size:12px; overflow-wrap:anywhere }
p,.line { margin:8px 0 }
.searchbar { background:var(--bg-card); padding:6px 8px 6px 14px; flex-wrap:nowrap; border:1px solid var(--border-default); border-radius:12px }
.searchbar input { border:none; background:transparent; outline:none; padding:6px 0; font-size:15px; min-width:0; flex:1; cursor:text }
section,.empty { background:var(--bg-card); border:1px solid var(--border-default); padding:12px 16px; border-radius:12px; margin:10px 0; min-width:0 }
.scope { margin:16px 0 10px }
.scope select,.status small,.quotes .line small { margin-left:auto }
.status { border-top:1px solid var(--border-default); padding-top:14px; margin-top:16px }
.alert,details { padding:10px 12px; border-left:3px solid #ed9947; background:var(--bg-card); overflow-wrap:anywhere }
progress { width:100%; height:5px; accent-color:var(--color-primary) }
.tiles,.choices,.grid { display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(136px,1fr)); margin-bottom:8px }
.choices { max-height:190px; overflow:auto }
.choices label { display:flex; gap:6px; align-items:center; cursor:pointer; padding:5px }
.tiles button { display:flex; justify-content:space-between; flex-wrap:wrap; align-items:center; padding:12px; gap:4px; font-size:14px }
.tiles span { font-size:12px }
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
  dialog { padding:0 12px 14px; border-radius:14px }
  header { padding:12px 0 }
  h2 { font-size:18px }
  .line,.grid,.tiles,.searchbar { gap:6px }
  section,.tiles button { padding:9px }
  .grid { grid-auto-flow:dense }
  .grid section:has(.row) { grid-column:1/-1 }
  .grid section:nth-child(4):has(.row) { order:-1 }
  .grid section:nth-child(4):not(:has(.row)) { grid-column:1/-1 }
  .tiles { grid-template-columns:repeat(3,minmax(0,1fr)) }
  .tiles button { font-size:13px; justify-content:center }
  .picker input:not([type=checkbox]) { width:100% }
  .quote { padding:8px 5px; grid-template-columns:1.6fr 1fr 1.1fr 46px; font-size:12px }
  .quote small { display:block }
  .searchbar input { font-size:13px }
  .status small { width:100% }
}
</style>
