<template>
  <div class="sector-full-page">
    <!-- 场内 ETF、行业与场外披露使用不同口径。 -->
    <nav class="market-switcher" ref="marketSwitcherRef">
      <span class="market-indicator" :style="marketIndicatorStyle"></span>
      <button
        v-for="m in MARKETS"
        :key="m.key"
        :ref="el => setMarketRef(el, m.key)"
        :class="['market-pill', { active: market === m.key }]"
        @click="switchMarket(m.key)"
      >
        {{ m.label }}
      </button>
    </nav>

    <!-- 二级维度切换：今日涨幅 / 资金流向 / 成交额 等（横向滑动胶囊） -->
    <nav v-if="market !== 'offboard'" class="metric-switcher" ref="metricSwitcherRef">
      <span class="metric-indicator" :style="metricIndicatorStyle"></span>
      <button
        v-for="mt in metrics"
        :key="mt.key"
        :ref="el => setMetricRef(el, mt.key)"
        :class="['metric-pill', { active: metric === mt.key }]"
        @click="switchMetric(mt.key)"
      >
        <span class="metric-emoji">{{ mt.emoji }}</span>
        {{ mt.label }}
      </button>
    </nav>

    <!-- 统一功能区：右(刷新) -->
    <header v-if="market !== 'offboard'" class="toolbar">
      <div class="toolbar-left">
        <span class="toolbar-title">{{ currentMetric.label }}</span>
        <span class="toolbar-sub">{{ sourceLine }}</span>
      </div>
      <button class="btn-refresh" :class="{ spinning: loading }" @click="manualRefresh" :disabled="loading || loadingMore" :title="`刷新${currentMetric.label}`">
        <svg class="refresh-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="23 4 23 10 17 10" />
          <polyline points="1 20 1 14 7 14" />
          <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
        </svg>
        <span class="countdown-text">{{ loading ? '加载中' : countdown ? countdown + 's' : '刷新' }}</span>
      </button>
    </header>

    <!-- 失败提示横幅：取数失败时保留旧数据并提示，不空屏 -->
    <div v-if="errorTip && rows.length" class="error-banner">
      <svg class="error-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
      <span>{{ errorTip }}</span>
    </div>

    <!-- 内容滚动区：上下滑动展示全部榜单 -->
    <div class="sector-body" ref="bodyRef" @scroll.passive="handleScroll">
      <!-- 骨架屏：榜单首屏拉取时用占位行替代纯文字「加载中」，结构与 rank-row 等高贴合榜单观感。
           底部分页的「加载更多」是增量加载，保留文字态不换骨架（无首屏空白问题）。 -->
      <div v-if="loading && rows.length === 0" class="rank-list">
        <div v-for="i in 10" :key="i" class="rank-row skel-row">
          <span class="rank-no skel-rank"></span>
          <div class="rank-info">
            <span class="skel-line skel-rank-name"></span>
            <span class="skel-line skel-rank-code"></span>
          </div>
          <div class="rank-metric skel-line skel-rank-metric"></div>
        </div>
      </div>
      <div v-else-if="rows.length === 0 && errorTip" class="empty-text">
        <p>{{ errorTip }}</p>
        <button class="sector-retry" @click="manualRefresh" :disabled="loading || loadingMore">重新加载</button>
      </div>
      <div v-else-if="rows.length === 0" class="empty-text">
        <p>{{ market === 'offboard' ? '场外排行暂未接入' : '暂无数据' }}</p>
        <p class="empty-sub">{{ currentMarket.hint }}</p>
      </div>
      <div v-else class="rank-list">
        <div
          v-for="(item, idx) in rows"
          :key="item.code"
          class="rank-row"
        >
          <span class="rank-no" :class="topBadge(idx)">{{ idx + 1 }}</span>
          <div class="rank-info">
            <span class="rank-name">{{ item.name }}</span>
            <span class="rank-code font-number">{{ item.code }}<template v-if="item.quoteTime"> · 报价 {{ item.quoteTime }}</template></span>
          </div>
          <button v-if="market === 'onboard' && currentMetric.valueField === 'rate'" class="flow-button"
            :aria-expanded="flowCode === item.code" @click="toggleFlow(item.code)">
            {{ flowCode === item.code ? '收起' : '资金流' }}
          </button>
          <!-- 维度主数值：随当前 metric 切换展示 -->
          <div class="rank-metric font-number" :class="metricValueClass(item)">
            {{ metricValueText(item) }}
          </div>
          <!-- 资金流向榜时，右侧补涨跌幅辅助列 -->
          <span v-if="currentMetric.valueField === 'flow'" class="rank-rate font-number" :class="rateClass(item.rate)">
            {{ rateText(item.rate) }}
          </span>
          <div v-if="market === 'onboard' && flowCode === item.code" class="flow-note" role="status">
            <div v-if="tradeNote">{{ tradeNote }}</div>
            {{ flowNote }}
            <a class="flow-button" :href="'https://data.eastmoney.com/zjlx/' + item.code + '.html'"
              target="_blank" rel="noopener noreferrer">查看东财 ↗</a>
            <button v-if="flowFailed" class="flow-button" @click="loadFlow(item.code, true)">重试</button>
          </div>
        </div>
      </div>
      <!-- 分页状态：加载更多 / 没有更多 -->
      <div v-if="rows.length > 0" class="load-more">
        <span v-if="loadingMore" class="load-more-text">加载中...</span>
        <span v-else-if="!hasMore" class="load-more-text">已展示 {{ rows.length }} 条</span>
        <button v-else class="load-more-hint" @click="loadMore">加载更多 · {{ rows.length }}</button>
      </div>
      <div class="bottom-spacer"></div>
    </div>

    <!-- 回到顶部 -->
    <button v-show="showBackTop" class="back-to-top" @click="scrollToTop" title="回到顶部">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="18 15 12 9 6 15" />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'SectorFull' })

import { ref, computed, watch, onActivated, onDeactivated, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { getBeijingTodayStr } from '@/shared/utils/date-format'
import { STORAGE_KEYS } from '@/config/constants'
import { getTradeWindow } from '@/modules/fund/services/etf-flow'
import { getEtfFlow, getIndustryRank } from '@/modules/fund/services/stock-sdk'
import { PAGE_SIZE, canKeepRank, getRank, rankInterval, MAX_ROWS, type MetricKey, type EtfRow, type RankPage } from '@/modules/fund/services/etf-rank'
import { useSettingsStore } from '@/modules/settings/settings-store'

const settingsStore = useSettingsStore()

// ===== 市场 / 维度配置 =====
const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
type MarketKey = 'industry' | 'onboard' | 'offboard'
const MARKETS = [
  { key: 'onboard', label: '场内 ETF', hint: '暂无有效行情' },
  { key: 'industry', label: '行业', hint: '暂无行业行情' },
  { key: 'offboard', label: '场外', hint: '场外基金以披露净值为准，暂不提供盘中排名。' },
] as const
const ONBOARD_METRICS = [
  { key: 'gainers', label: '涨幅榜', emoji: '📈', valueField: 'rate' },
  { key: 'losers', label: '跌幅榜', emoji: '📉', valueField: 'rate' },
  { key: 'inflow', label: '主力流入', emoji: '💰', valueField: 'flow' },
  { key: 'outflow', label: '主力流出', emoji: '💸', valueField: 'flow' },
] as const

const market = ref<MarketKey>(loadMarket())
const metrics = computed(() => market.value === 'industry' ? ONBOARD_METRICS.slice(0, 2) : ONBOARD_METRICS)
const etfMetric = ref<MetricKey>(loadMetric())
const industryMetric = ref<MetricKey>('gainers')
const metric = computed(() => market.value === 'industry' ? industryMetric.value : etfMetric.value)
const currentMetric = computed(() =>
  ONBOARD_METRICS.find(m => m.key === metric.value) ?? ONBOARD_METRICS[0])
const currentMarket = computed(() =>
  MARKETS.find(m => m.key === market.value) ?? MARKETS[0])

function loadMarket(): MarketKey {
  const raw = localStorage.getItem(STORAGE_KEYS.SECTOR_MARKET)
  return raw === 'offboard' || raw === 'industry' ? raw : 'onboard'
}
function loadMetric(): MetricKey {
  const raw = localStorage.getItem(STORAGE_KEYS.SECTOR_METRIC)
  if (raw === 'losers' || raw === 'inflow' || raw === 'outflow') return raw
  return 'gainers'
}
function switchMarket(m: MarketKey): void {
  if (market.value === m) return
  market.value = m
  localStorage.setItem(STORAGE_KEYS.SECTOR_MARKET, m)
  nextTick(() => { updateMarketIndicator(); updateMetricIndicator() })
}
function switchMetric(m: MetricKey): void {
  if (metric.value === m) return
  if (market.value === 'industry') industryMetric.value = m
  else {
    etfMetric.value = m
    localStorage.setItem(STORAGE_KEYS.SECTOR_METRIC, m)
  }
  nextTick(updateMetricIndicator)
}

// ===== 胶囊滑块指示器（测量激活按钮位置/宽度，平滑滑动） =====
const marketSwitcherRef = ref<HTMLElement | null>(null)
const metricSwitcherRef = ref<HTMLElement | null>(null)
const marketRefs: Record<string, HTMLElement> = {}
const metricRefs: Record<string, HTMLElement> = {}
const marketIndicator = ref({ x: 0, w: 0 })
const metricIndicator = ref({ x: 0, w: 0 })
const marketIndicatorStyle = computed(() => ({
  transform: `translateX(${marketIndicator.value.x}px)`,
  width: `${marketIndicator.value.w}px`,
}))
const metricIndicatorStyle = computed(() => ({
  transform: `translateX(${metricIndicator.value.x}px)`,
  width: `${metricIndicator.value.w}px`,
}))
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setMarketRef(el: any, key: MarketKey): void { if (el instanceof HTMLElement) marketRefs[key] = el }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setMetricRef(el: any, key: MetricKey): void { if (el instanceof HTMLElement) metricRefs[key] = el }
function updateMarketIndicator(): void {
  const el = marketRefs[market.value]
  if (el) marketIndicator.value = { x: el.offsetLeft, w: el.offsetWidth }
}
function updateMetricIndicator(): void {
  const el = metricRefs[metric.value]
  if (el) metricIndicator.value = { x: el.offsetLeft, w: el.offsetWidth }
}

// ===== 数据 =====
const rows = ref<EtfRow[]>([])
const loading = ref(false)
const loadingMore = ref(false)
const hasMore = ref(false)
const countdown = ref(0)
const showBackTop = ref(false)
const bodyRef = ref<HTMLElement | null>(null)
const errorTip = ref('')
const firstPage = ref<RankPage>()
const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, timeStyle: 'medium' })
const sourceLine = computed(() => firstPage.value
  ? firstPage.value.source + ' · ' + clock.format(firstPage.value.fetchedAt) + ' 获取'
  : currentMarket.value.label)
const mounted = ref(false)
const visible = ref(!document.hidden)
const active = computed(() => mounted.value && visible.value && props.active && market.value !== 'offboard')
let timer: ReturnType<typeof setInterval> | undefined
let scrollTimer: number | null = null
let generation = 0
let nextPage = 2
let failures = 0

function stopTimer() {
  clearInterval(timer)
  timer = undefined
  countdown.value = 0
}

function schedule() {
  stopTimer()
  if (!active.value || loading.value || !settingsStore.sectorAutoRefresh) return
  const seconds = Math.max(market.value === 'industry' ? 15 : 0, rankInterval(settingsStore.sectorRefreshInterval))
  countdown.value = failures ? Math.max(seconds, Math.min(300, 15 * 2 ** Math.min(failures, 5))) : seconds
  const due = Date.now() + countdown.value * 1000
  timer = setInterval(() => {
    countdown.value = Math.max(0, Math.ceil((due - Date.now()) / 1000))
    if (countdown.value === 0 && !loadingMore.value) void refreshRanks()
  }, 1000)
}

const flowCode = ref('')
const flowNote = ref('')
const tradeNote = ref('')
const flowFailed = ref(false)
let flowRequest = 0
function toggleFlow(code: string) {
  flowRequest++
  flowCode.value = flowCode.value === code ? '' : code
  if (flowCode.value) void loadFlow(code)
}

async function loadFlow(code: string, force = false) {
  const request = ++flowRequest
  flowFailed.value = false
  flowNote.value = '正在查询主力净额…'
  tradeNote.value = ''
  void getTradeWindow(code).then(({ date, start, end, buy, sell }) => {
    if (request !== flowRequest) return
    tradeNote.value = '腾讯财经 · ' + date + ' ' + start + '–' + end
      + ' · 区间主动买卖净额 ' + flowText(buy - sell) + '元（不含中性成交）'
  }).catch(() => {
    if (request === flowRequest) tradeNote.value = '腾讯财经 · 区间成交明细不足或连接失败'
  })
  try {
    const row = rows.value.find(item => item.code === code)
    const snapshot = firstPage.value
    const flow = !force && snapshot?.source === '东方财富' && canKeepRank(snapshot.fetchedAt)
      && Date.now() - snapshot.fetchedAt < 15000 && row?.inflow != null && row.quoteTime?.length === 19
      && row.quoteTime.startsWith(getBeijingTodayStr())
      ? { yuan: row.inflow, time: row.quoteTime, kind: 'rank', stale: false }
      : await getEtfFlow(code, force)
    if (request !== flowRequest) return
    const kind = flow.kind === 'snapshot' ? '延时快照' : flow.kind === 'rank' ? '榜单快照' : '日线'
    const label = flow.yuan < 0 ? '主力净流出' : flow.yuan === 0 ? '主力净额' : '主力净流入'
    flowFailed.value = Boolean(flow.stale)
    const prefix = flow.stale ? '刷新失败，上次记录 · ' : ''
    flowNote.value = prefix + '东方财富 · ' + kind + ' · ' + flow.time + ' · ' + label + ' ' + flowText(flow.yuan).replace(/^[+-]/, '') + '元'
  } catch (error) {
    if (request !== flowRequest) return
    flowFailed.value = true
    flowNote.value = '东财主力净额 · ' + (error instanceof Error ? error.message : '查询失败')
  }
}

async function refreshRanks(force = false) {
  if (!active.value || loading.value || loadingMore.value) return
  stopTimer()
  const ticket = ++generation
  const key = metric.value
  loading.value = true
  try {
    const industry = market.value === 'industry'
    const page = industry ? await getIndustryRank(key === 'losers', force) : await getRank(key, 1, undefined, force)
    if (ticket !== generation) return
    failures = 0
    errorTip.value = ''
    firstPage.value = page
    rows.value = industry ? page.rows.slice(0, PAGE_SIZE) : page.rows
    if (!rows.value.some(row => row.code === flowCode.value)) {
      flowRequest++
      flowCode.value = ''
    } else if (force) {
      void loadFlow(flowCode.value)
    }
    nextPage = 2
    hasMore.value = industry ? page.rows.length > PAGE_SIZE : page.more
  } catch {
    if (ticket !== generation) return
    failures++
    hasMore.value = false
    const old = firstPage.value
    if (old && canKeepRank(old.fetchedAt)) {
      errorTip.value = '刷新失败，当前为上次获取的行情'
    } else {
      firstPage.value = undefined
      rows.value = []
      errorTip.value = currentMetric.value.valueField === 'flow'
        ? '东方财富主力净流入数据暂不可用，请稍后重试'
        : market.value === 'industry' ? '行业行情暂不可用，请稍后重试' : 'ETF 涨跌行情暂不可用，请稍后重试'
    }
  } finally {
    if (ticket === generation) {
      loading.value = false
      schedule()
    }
  }
}

async function loadMore() {
  if (!active.value || loading.value || loadingMore.value || !hasMore.value || !firstPage.value) return
  if (market.value === 'industry') {
    rows.value = firstPage.value.rows.slice(0, rows.value.length + PAGE_SIZE)
    hasMore.value = rows.value.length < firstPage.value.rows.length
    return
  }
  const ticket = generation
  loadingMore.value = true
  try {
    const page = await getRank(metric.value, nextPage, firstPage.value.source)
    if (ticket !== generation) return
    const seen = new Set(rows.value.map(row => row.code))
    const extra = page.rows.filter(row => !seen.has(row.code))
    const field = currentMetric.value.valueField === 'flow' ? 'inflow' : 'rate'
    const last = rows.value[rows.value.length - 1]?.[field]
    const first = extra[0]?.[field]
    const asc = metric.value === 'losers' || metric.value === 'outflow'
    if (first != null && last != null && (asc ? first < last : first > last)) {
      errorTip.value = '行情排序已变化，请刷新榜单'
      hasMore.value = false
      return
    }
    nextPage++
    rows.value = rows.value.concat(extra).slice(0, MAX_ROWS)
    hasMore.value = page.more && extra.length > 0 && rows.value.length < MAX_ROWS
    errorTip.value = ''
  } catch {
    if (ticket === generation) errorTip.value = '本页暂不可用，稍后点击加载更多'
  } finally {
    if (ticket === generation) loadingMore.value = false
  }
}

function manualRefresh() {
  void refreshRanks(true)
}

// ===== 滚动 =====
function handleScroll(): void {
  if (scrollTimer) cancelAnimationFrame(scrollTimer)
  scrollTimer = requestAnimationFrame(() => {
    const el = bodyRef.value
    if (!el) return
    showBackTop.value = el.scrollTop > 400
    // 距底部 < 120px 触发加载更多
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
      void loadMore()
    }
  })
}
function scrollToTop(): void {
  bodyRef.value?.scrollTo({ top: 0, behavior: 'smooth' })
}

// ===== 展示格式化 =====
function rateClass(rate: number | null): string {
  if (rate == null) return 'text-muted'
  return rate > 0 ? 'text-rise' : rate < 0 ? 'text-fall' : 'text-flat'
}
function rateText(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return '--'
  return `${rate > 0 ? '+' : ''}${rate.toFixed(2)}%`
}
function amountClass(v: number | null): string {
  if (v == null) return 'text-muted'
  return v > 0 ? 'text-rise' : v < 0 ? 'text-fall' : 'text-flat'
}
/** 主力净流入：亿元/万元，带正负号 */
function flowText(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '--'
  const sign = v > 0 ? '+' : ''
  const abs = Math.abs(v)
  if (abs >= 1e8) return `${sign}${(v / 1e8).toFixed(2)}亿`
  if (abs >= 1e4) return `${sign}${(v / 1e4).toFixed(2)}万`
  return `${sign}${Number.isInteger(v) ? v : v.toFixed(2)}`
}
/** 当前维度主数值文本（按 valueField 取 涨跌幅 / 主力净流入） */
function metricValueText(item: EtfRow): string {
  return currentMetric.value.valueField === 'rate' ? rateText(item.rate) : flowText(item.inflow)
}
function metricValueClass(item: EtfRow): string {
  return currentMetric.value.valueField === 'rate' ? rateClass(item.rate) : amountClass(item.inflow)
}
function topBadge(idx: number): string {
  if (idx === 0) return 'no-top1'
  if (idx === 1) return 'no-top2'
  if (idx === 2) return 'no-top3'
  return ''
}

// ===== 生命周期 =====
watch([market, metric, active], ([m, key, enabled], [oldMarket, oldKey]) => {
  generation++
  flowRequest++
  flowCode.value = ''
  stopTimer()
  loading.value = false
  loadingMore.value = false
  if (m !== oldMarket || key !== oldKey || (firstPage.value && !canKeepRank(firstPage.value.fetchedAt))) {
    rows.value = []
    firstPage.value = undefined
    hasMore.value = false
    errorTip.value = ''
    failures = 0
    if (bodyRef.value) bodyRef.value.scrollTop = 0
  }
  if (enabled) {
    void refreshRanks()
    void nextTick(onResize)
  }
}, { flush: 'sync' })
watch(() => [settingsStore.sectorAutoRefresh, settingsStore.sectorRefreshInterval], schedule)

function visibilityChanged() {
  visible.value = !document.hidden
}
function activate() {
  visibilityChanged()
  window.addEventListener('resize', onResize)
  document.addEventListener('visibilitychange', visibilityChanged)
  mounted.value = true
  void nextTick(onResize)
}
function deactivate() {
  mounted.value = false
  stopTimer()
  if (scrollTimer != null) cancelAnimationFrame(scrollTimer)
  window.removeEventListener('resize', onResize)
  document.removeEventListener('visibilitychange', visibilityChanged)
}
onMounted(activate)
onActivated(activate)
onDeactivated(deactivate)
onBeforeUnmount(deactivate)
function onResize(): void { updateMarketIndicator(); updateMetricIndicator() }
</script>

<style scoped>
.sector-retry { margin-top: 12px; color: var(--color-primary); padding: 6px 14px; border-radius: 8px; background: var(--bg-surface); cursor: pointer; }
.sector-full-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  gap: var(--spacing-sm);
}

/* ===== 顶层层级胶囊切换器（场内/场外） ===== */
.market-switcher {
  position: relative;
  display: flex;
  gap: 4px;
  flex-shrink: 0;
  padding: 4px;
  background: var(--bg-surface);
  border-radius: var(--radius-full);
  border: 1px solid var(--border-default);
}
.market-indicator {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  border-radius: var(--radius-full);
  background: var(--color-primary);
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), width 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  z-index: 0;
}
.market-pill {
  position: relative;
  z-index: 1;
  flex: 1;
  padding: 6px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: var(--font-sm);
  font-weight: 500;
  border-radius: var(--radius-full);
  transition: color var(--transition-fast);
  white-space: nowrap;
}
.market-pill.active { color: #fff; font-weight: 600; }

/* ===== 二级维度胶囊切换器（涨幅/跌幅/流入/流出，平均分布） ===== */
.metric-switcher {
  position: relative;
  display: flex;
  gap: 4px;
  flex-shrink: 0;
  padding: 4px;
  background: var(--bg-surface);
  border-radius: var(--radius-full);
  border: 1px solid var(--border-default);
}
.metric-indicator {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  border-radius: var(--radius-full);
  background: var(--bg-card-hover);
  border: 1px solid var(--color-primary-glow);
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), width 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  z-index: 0;
}
.metric-pill {
  position: relative;
  z-index: 1;
  flex: 1;
  padding: 6px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: var(--font-xs);
  font-weight: 500;
  border-radius: var(--radius-full);
  transition: color var(--transition-fast);
  white-space: nowrap;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  overflow: hidden;
}
.metric-pill.active { color: var(--color-primary); font-weight: 600; }
.metric-emoji { font-size: var(--font-xs); flex-shrink: 0; }

/* ===== 工具栏（标题 + 刷新） ===== */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
  padding: var(--spacing-xs) var(--spacing-sm);
  flex-shrink: 0;
  min-height: 40px;
  position: relative;
  z-index: 200;
  background: var(--bg-surface);
  border-radius: var(--radius-md);
}
.toolbar-left {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-sm);
  min-width: 0;
  flex: 1;
}
.toolbar-title {
  font-size: var(--font-md);
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
}
.toolbar-sub {
  font-size: var(--font-xs);
  color: var(--text-muted);
}

/* ===== 失败提示横幅 ===== */
.error-banner {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: var(--radius-md);
  background: var(--color-fall-glow);
  border: 1px solid var(--color-fall-glow);
  color: var(--color-fall);
  font-size: var(--font-xs);
  line-height: 1.4;
}
.error-icon { flex-shrink: 0; }

/* ===== 内容滚动区 ===== */
.sector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  padding-bottom: 80px;
}

/* ===== 榜单行 ===== */
.rank-list {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border-radius: var(--radius-md);
  overflow: hidden;
  flex-shrink: 0;   /* 内容自然高度，不被 body flex 压缩；超出由 sector-body 滚动 */
}
.flow-button, .flow-note {
  font-size: var(--font-xs);
  color: var(--text-secondary);
}
.flow-button {
  border: none;
  background: var(--bg-surface);
  color: var(--color-primary);
  padding: 6px;
  border-radius: 6px;
  cursor: pointer;
}
.flow-note {
  flex-basis: 100%;
  padding: 4px 0;
  line-height: 1.6;
}
.rank-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-xs) var(--spacing-sm);
  border-bottom: 1px solid var(--border-default);
  transition: background var(--transition-fast);
  flex-shrink: 0;   /* 行不被压缩，保持可读高度 */
  min-height: 40px;
}
.rank-row:last-child { border-bottom: none; }
.rank-row:hover { background: var(--bg-card-hover); }

.rank-no {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: var(--radius-full);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  color: var(--text-muted);
  background: var(--bg-input);
}
.rank-no.no-top1 { background: var(--color-rise); color: #fff; }
.rank-no.no-top2 { background: var(--color-rise-glow); color: var(--color-rise-light); }
.rank-no.no-top3 { background: var(--color-fall-glow); color: var(--color-fall-light); }

.rank-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.rank-name {
  font-size: var(--font-sm);
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 500;
}
.rank-code {
  font-size: 10px;
  color: var(--text-muted);
  font-family: var(--font-mono, monospace);
}

/* 维度主数值（随 metric 切换） */
.rank-metric {
  font-size: var(--font-sm);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
  min-width: 72px;
  text-align: right;
}
/* 涨跌幅辅助列（资金流向/成交额榜时右侧补涨跌幅） */
.rank-rate {
  font-size: var(--font-xs);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
  min-width: 56px;
  text-align: right;
}

/* ===== 刷新按钮 ===== */
.btn-refresh {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: var(--font-xs);
  transition: all var(--transition-fast);
  white-space: nowrap;
}
.btn-refresh:hover {
  border-color: var(--color-primary);
  color: var(--color-primary-light);
  background: var(--color-primary-glow);
}
.btn-refresh:disabled { opacity: 0.6; cursor: not-allowed; }
.refresh-icon { flex-shrink: 0; transition: transform 0.6s ease; }
.btn-refresh.spinning .refresh-icon { animation: spin 0.8s linear infinite; }
@keyframes spin {
  from { transform: rotate(0deg); }
  to   { transform: rotate(360deg); }
}
.countdown-text {
  font-variant-numeric: tabular-nums;
  min-width: 28px;
  text-align: right;
}

/* ===== 状态文字 ===== */
.loading-text,
.empty-text {
  font-size: var(--font-sm);
  color: var(--text-muted);
  text-align: center;
  padding: var(--spacing-xl);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

/* ===== 骨架屏（榜单首屏占位）===== */
.skel-row { pointer-events: none; }
.skel-line {
  display: block;
  border-radius: var(--radius-sm);
  background-image: linear-gradient(90deg, var(--bg-card) 0%, var(--bg-card-hover) 50%, var(--bg-card) 100%);
  background-size: 200% 100%;
  animation: shimmer 1.5s ease-in-out infinite;
}
.skel-rank { background: var(--bg-input); }
.skel-rank-name { width: 50%; height: 13px; }
.skel-rank-code { width: 32%; height: 11px; margin-top: 2px; }
.skel-rank-metric { min-height: 14px; background: var(--bg-surface); }
@media (prefers-reduced-motion: reduce) {
  .skel-line { animation: none; }
}

.empty-sub {
  font-size: var(--font-xs);
  color: var(--text-muted);
  opacity: 0.7;
  line-height: 1.5;
  padding: 0 var(--spacing-md);
}

.bottom-spacer { height: 80px; }

/* 分页状态指示 */
.load-more {
  text-align: center;
  padding: var(--spacing-sm);
}
.load-more-text {
  font-size: var(--font-xs);
  color: var(--text-muted);
}
.load-more-hint {
  font-size: var(--font-xs);
  color: var(--text-muted);
  opacity: 0.7;
}

/* ===== 涨跌色 ===== */
.text-rise { color: var(--color-rise); }
.text-fall { color: var(--color-fall); }
.text-flat { color: var(--text-muted); }
.text-secondary { color: var(--text-secondary); }

/* ===== 回到顶部 ===== */
.back-to-top {
  position: fixed;
  bottom: 80px;
  right: 20px;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border-default);
  background: var(--glass-bg);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: var(--text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
  transition: all 0.3s ease;
  animation: fade-in-up 0.3s ease;
}
.back-to-top:hover {
  background: var(--bg-card-hover);
  border-color: var(--color-primary);
  color: var(--color-primary-light);
  transform: translateY(-2px);
}
@keyframes fade-in-up {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
}

@media (max-width: 767px) {
  .back-to-top { bottom: 70px; right: 12px; width: 36px; height: 36px; }
}
.toolbar-left { flex-wrap: wrap; gap: 2px 8px; }
.toolbar-sub { font-size: 11px; font-variant-numeric: tabular-nums; }
.load-more-hint { background: none; border: 0; min-height: 40px; cursor: pointer; }
@media (max-width: 480px) {
  .metric-emoji { display: none; }
  .metric-pill { padding-inline: 3px; min-height: 40px; }
}
</style>
