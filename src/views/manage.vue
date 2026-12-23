<template>
  <div class="manage-page" @keydown.esc="more = ''">
    <header class="manage-header">
      <button class="back-btn" type="button" @click="goBack">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
        返回
      </button>
      <h1>基金管理</h1>
      <label class="filter-search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input v-model="query" type="search" placeholder="筛选基金名称或代码" aria-label="筛选基金名称或代码" />
      </label>
    </header>
    <div ref="body" class="manage-body">
      <section class="overview" aria-label="全部基金概览">
        <svg class="portfolio-wave" viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true">
          <path v-for="i in 38" :key="i" :d="`M0 ${115+i*2} C185 ${140-i*4} 230 ${-30+i*6} 364 ${70+i*1.6} S514 ${45-i*3} 620 ${-12+i*4}`"/>
        </svg>
        <div>
          <span>持仓总金额（元）
            <button class="eye" :aria-label="hidden?'显示金额':'隐藏金额'" :title="hidden?'显示金额':'隐藏金额'" @click="hidden=!hidden">
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M2 12Q12-4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/>
                <path v-if="hidden" d="M3 3l18 18"/>
              </svg>
            </button>
          </span>
          <strong>{{ money(dashboardStats.totalHoldingAmount) }}</strong>
        </div>
        <div>
          <span>今日收益（元）</span>
          <strong :class="tone(today)">{{ money(today, true) }}</strong>
        </div>
        <div><span>持仓基金</span><strong>{{ heldCount }} <small>只</small></strong></div>
        <div><span>自选基金</span><strong>{{ funds.length }} <small>只</small></strong></div>
      </section>

      <div class="tools">
        <div class="filters" role="group" aria-label="基金分类">
          <button v-for="item in filters" :key="item.name" :aria-pressed="category===item.name" @click="category=item.name">
            {{ item.name }} <span>{{ item.rows.length }}</span>
          </button>
        </div>
        <label class="select-all batch-select-all">
          <input type="checkbox" :checked="allSelected" :indeterminate.prop="someSelected"
            :disabled="!visible.length" @change="toggleSelectAll" />
          全选
        </label>
        <select v-model="sort" aria-label="基金排序">
          <option value="default">默认排序</option>
          <option value="amount">持仓金额从高到低</option>
          <option value="profit">今日收益从高到低</option>
          <option value="loss">今日收益从低到高</option>
        </select>
      </div>
      <div v-if="selectedCodes.length" class="batch-bar">
        <b>已选 {{ selectedCodes.length }} 只</b>
        <div class="batch-actions">
          <button v-if="selectedCodes.some(code => !fundStore.pinRanks.has(code))" class="batch-btn" @click="batchPin(true)">置顶</button>
          <button v-if="selectedCodes.some(code => fundStore.pinRanks.has(code))" class="batch-btn" @click="batchPin(false)">取消置顶</button>
          <button class="batch-btn" @click="batchClear">清空持仓</button>
          <button class="batch-btn danger" @click="batchDelete">删除基金</button>
        </div>
        <button class="cancel" @click="selectedCodes=[]">取消选择</button>
      </div>

      <div class="fund-cards" :class="{ pair:visible.length===2 }">
        <article v-for="{code,name,amount,profit,pinned} in visible" :key="code" class="fund-op-card" :class="{ 'card-selected': selectedCodes.includes(code) }">
          <div class="card-row-top">
            <label class="identity">
              <input v-model="selectedCodes" type="checkbox" :value="code" :aria-label="'选择'+name" />
              <span class="card-info">
                <span class="card-name">{{ name }}</span>
                <span class="code">{{ code }}</span>
              </span>
            </label>
            <span v-if="pinned" class="pinned pin-label">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="m14 3 7 7-3 1-4 4v4l-9-9h4l4-4zM9 15l-6 6"/></svg>
              已置顶
            </span>
          </div>
          <div class="figures">
            <div>
              <span>持仓金额（元）</span>
              <strong v-if="amount>0">{{ money(amount) }}</strong>
              <strong v-else class="none">暂无持仓</strong>
            </div>
            <div>
              <span>今日收益（元）</span>
              <strong :class="tone(profit)">{{ money(profit, true) }}</strong>
            </div>
          </div>
          <div class="card-btns">
            <template v-if="amount>0">
              <button class="op-btn" :aria-expanded="activeForm[code]==='add'" @click="toggleForm(code,'add')">＋ 加仓</button>
              <button class="op-btn" :aria-expanded="activeForm[code]==='reduce'" @click="toggleForm(code,'reduce')">− 减仓</button>
            </template>
            <button class="op-btn" :aria-expanded="activeForm[code]==='edit'" @click="toggleForm(code,'edit')">{{ amount>0?'编辑':'录入持仓' }}</button>
            <button class="op-btn more" :aria-label="'更多操作 '+name" :aria-expanded="more===code" @click="more=more===code?'':code">
              <svg width="20" height="18" viewBox="0 0 24 20" fill="currentColor" aria-hidden="true"><circle v-for="x in [4,12,20]" :key="x" :cx="x" cy="10" r="1.9"/></svg>
            </button>
          </div>
          <div v-if="more===code" class="more-actions">
            <button @click="pinOne(code,!pinned)">{{ pinned?'取消置顶':'置顶' }}</button>
            <button v-if="amount>0" @click="more='';confirmClearHolding(code)">清空持仓</button>
            <button class="danger" @click="more='';confirmDelete(code)">删除基金</button>
          </div>
          <!-- 展开表单 -->
          <button v-if="hidden && activeForm[code]" class="reveal" @click="hidden=false">显示金额后继续编辑</button>
          <Transition v-if="!hidden" name="form-slide">
            <div v-if="activeForm[code]" class="op-form">
              <!-- 加仓表单 -->
              <template v-if="activeForm[code] === 'add'">
                <h4 class="form-title">加仓</h4>
                <div class="form-row">
                  <label class="form-label">投入金额</label>
                  <input aria-label="投入金额" v-model="formData[code].amount" type="text" inputmode="decimal" class="form-input" placeholder="元" @input="formData[code].amount = cleanDecimal(formData[code].amount)" />
                </div>
                <div class="form-hint">参考净值：{{ getReferenceNav(code).toFixed(4) }}</div>
                <div class="form-actions">
                  <button class="form-btn form-cancel" @click="closeForm(code)">取消</button>
                  <button class="form-btn form-confirm" @click="submitAdd(code)">确认加仓</button>
                </div>
              </template>

              <!-- 减仓表单 -->
              <template v-else-if="activeForm[code] === 'reduce'">
                <h4 class="form-title">减仓</h4>
                <div class="form-row">
                  <label class="form-label">赎回份额</label>
                  <input aria-label="赎回份额" v-model="formData[code].shares" type="text" inputmode="decimal" class="form-input" placeholder="份" @input="formData[code].shares = cleanDecimal(formData[code].shares)" />
                </div>
                <div class="form-hint">当前持有：{{ holdingStore.getTotalShares(code).toFixed(2) }} 份</div>
                <div class="form-actions">
                  <button class="form-btn form-cancel" @click="closeForm(code)">取消</button>
                  <button class="form-btn form-confirm" @click="submitReduce(code)">确认减仓</button>
                </div>
              </template>

              <!-- 编辑/录入持仓 -->
              <template v-else-if="activeForm[code] === 'edit'">
                <h4 class="form-title">{{ amount > 0 ? '编辑持仓' : '录入持仓' }}</h4>
                <div class="form-row">
                  <label class="form-label">持仓金额</label>
                  <input aria-label="持仓金额" v-model="formData[code].holdingAmount" type="text" inputmode="decimal" class="form-input" placeholder="元" @input="formData[code].holdingAmount = cleanDecimal(formData[code].holdingAmount)" />
                </div>
                <div class="form-row">
                  <label class="form-label">累计收益</label>
                  <input aria-label="累计收益" v-model="formData[code].totalProfit" type="text" inputmode="decimal" class="form-input" placeholder="元（正盈负亏）" @input="formData[code].totalProfit = cleanDecimal(formData[code].totalProfit, true)" />
                </div>
                <div class="form-hint">投入本金 = ¥{{ calcPrincipal(code).toFixed(2) }}</div>
                <div class="form-actions">
                  <button class="form-btn form-cancel" @click="closeForm(code)">取消</button>
                  <button class="form-btn form-confirm" @click="submitEdit(code)">确认修改</button>
                </div>
              </template>
            </div>
          </Transition>

          <!-- 待确认计划（加仓/减仓，T+1 确认前可撤销） -->
          <PendingPlanList v-if="!hidden" :fund-code="code" />
          <button v-else-if="holdingStore.getPendingByFund(code).length" class="reveal" @click="hidden=false">显示金额并查看待确认计划</button>
        </article>

        <div v-if="fundStore.fundCodes.length === 0" class="empty-tip">
          <p class="text-muted">添加基金后，即可在这里管理持仓</p>
          <router-link to="/">前往看板添加基金 →</router-link>
        </div>
        <div v-else-if="!visible.length" class="empty-tip">
          <p>没有符合条件的基金</p>
          <button @click="query='';category='全部'">查看全部基金</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, reactive, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus/es/components/message/index'
import { useFundData } from '@/composables/use-fund-data'
import { useSettingsStore } from '@/modules/settings/settings-store'
import { removeKnownManager } from '@/composables/use-manager-check'
import { confirm } from '@/composables/use-confirm'
import PendingPlanList from '@/components/shared/pending-plan-list.vue'
import { cleanDecimal, decimalOf } from '@/shared/decimal-input'

const router = useRouter()
function goBack() {
  if (window.history.state?.back) router.back()
  else void router.replace('/')
}

const {fundRows, dashboardStats, fundStore, holdingStore} = useFundData()
const settings = useSettingsStore()
const hidden = ref(!settings.privacy.holding || !settings.privacy.todayProfit || !settings.privacy.totalProfit)
const body = ref<HTMLElement>()
const more = ref('')
const query = ref('')
const category = ref('全部')
const sort = ref('default')
const selectedCodes = ref<string[]>([])
const format = new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})

function money(value:number|null, signed=false) {
  if (hidden.value) return '••••••'
  if (value==null) return '—'
  return (signed && value>0 ? '+' : '') + format.format(value)
}

function tone(value:number|null) {
  if (hidden.value || !value) return ''
  return value>0 ? 'gain' : 'loss'
}

const funds = computed(()=>fundRows.value.map(row=>({
  code:row.fundCode,
  name:row.fundName==='--' ? row.fundCode : row.fundName,
  amount:row.holdingAmount,
  profit:row.holdingAmount>0 && row.hasTodayData ? row.todayProfit : null,
  pinned:fundStore.pinRanks.has(row.fundCode),
})))
const today = computed(()=>dashboardStats.value.missingRateCount || funds.value.some(f=>f.amount>0 && f.profit==null)
  ? null : dashboardStats.value.todayProfit)
const heldCount = computed(()=>funds.value.filter(f=>f.amount>0).length)
const matches = computed(()=>{
  const text = query.value.trim().toLowerCase()
  return funds.value.filter(f=>f.code.includes(text) || f.name.toLowerCase().includes(text))
})
const filters = computed(()=>[
  {name:'全部', rows:matches.value},
  {name:'已持仓', rows:matches.value.filter(f=>f.amount>0)},
  {name:'未持仓', rows:matches.value.filter(f=>f.amount<=0)},
  {name:'已置顶', rows:matches.value.filter(f=>f.pinned)},
])
const visible = computed(()=>{
  const rows = filters.value.find(item=>item.name===category.value)!.rows
  return [...rows].sort((a,b)=>{
    if (sort.value==='amount') return b.amount-a.amount
    if (sort.value==='default') {
      const pins = fundStore.pinRanks
      return (pins.get(a.code) ?? pins.size)-(pins.get(b.code) ?? pins.size)
    }
    if (a.profit==null || b.profit==null) return Number(a.profit==null)-Number(b.profit==null)
    return sort.value==='profit' ? b.profit-a.profit : a.profit-b.profit
  })
})

watch([query,category,sort],()=>{
  if (body.value) body.value.scrollTop = 0
  more.value = ''
})

// 全选和批量操作只作用于当前可见基金。
watch(visible, rows=>{
  const codes = new Set(rows.map(row=>row.code))
  selectedCodes.value = selectedCodes.value.filter(code=>codes.has(code))
  if (!codes.has(more.value)) more.value = ''
})
const allSelected = computed(()=>visible.value.length>0 && visible.value.length===selectedCodes.value.length)
const someSelected = computed(()=>selectedCodes.value.length>0 && !allSelected.value)
function toggleSelectAll() {
  selectedCodes.value = allSelected.value ? [] : visible.value.map(row=>row.code)
}

function pinOne(code:string, pinned:boolean) {
  more.value = ''
  if (!fundStore.setPinned([code], pinned)) ElMessage.error('置顶状态保存失败，请检查存储空间')
}

function batchPin(pinned: boolean) {
  if (!fundStore.setPinned(selectedCodes.value, pinned)) {
    ElMessage.error('置顶状态保存失败，请检查存储空间')
    return
  }
  selectedCodes.value = []
  ElMessage.success(pinned ? '已置顶' : '已取消置顶')
}

async function batchClear(): Promise<void> {
  const targets = [...selectedCodes.value]
  const ok = await confirm({
    title: '批量清空持仓',
    desc: `确认清空选中的 ${targets.length} 只基金的持仓数据？`,
    confirmText: '确认清空',
    cancelText: '取消',
  })
  if (!ok) return
  for (const code of targets) {
    closeForm(code)
    holdingStore.settleAllByFund(code)
  }
  ElMessage.success(`已清空 ${targets.length} 只基金的持仓`)
  selectedCodes.value = []
}

async function batchDelete(): Promise<void> {
  const targets = [...selectedCodes.value]
  const ok = await confirm({
    title: '批量删除',
    desc: `确认删除选中的 ${targets.length} 只基金？持仓数据将一并清除。`,
    confirmText: '确认删除',
    cancelText: '取消',
  })
  if (!ok) return
  for (const code of targets) {
    closeForm(code)
    fundStore.removeFund(code)
    holdingStore.removeHoldingsByFund(code)
    removeKnownManager(code)
  }
  ElMessage.success(`已删除 ${targets.length} 只基金`)
  selectedCodes.value = []
}

// ===== 单只操作 =====
const activeForm = reactive<Record<string, 'add' | 'reduce' | 'edit' | null>>({})
// 输入框统一存字符串，保证小数点能逐字符输入；提交时再用 decimalOf 转成数字
const formData = reactive<Record<string, {
  amount: string
  shares: string
  holdingAmount: string
  totalProfit: string
}>>({})

function ensureFormData(code: string): void {
  if (!formData[code]) {
    formData[code] = {
      amount: '',
      shares: '',
      holdingAmount: '',
      totalProfit: '',
    }
  }
}

function toggleForm(code: string, type: 'add' | 'reduce' | 'edit'): void {
  more.value = ''
  ensureFormData(code)
  if (activeForm[code] === type) {
    activeForm[code] = null
  } else {
    if (type === 'edit') {
      // 编辑/录入：有持仓预填真实已有数据，无持仓保持空便于录入
      const v = fundStore.getValuation(code)
      const holdAmt = holdingStore.getFundHoldingAmount(code, v?.dwjz, v?.gszzl, v?.isEstimated)
      if (holdAmt > 0) {
        formData[code].holdingAmount = holdAmt.toFixed(2)
        formData[code].totalProfit = holdingStore.getFundAccumulatedProfit(code, v?.dwjz, v?.gszzl, v?.isEstimated).toFixed(2)
      } else {
        formData[code].holdingAmount = ''
        formData[code].totalProfit = ''
      }
    }
    activeForm[code] = type
  }
}

function closeForm(code: string): void {
  activeForm[code] = null
}

function getReferenceNav(code: string): number {
  return fundStore.getValuation(code)?.dwjz ?? 0
}

function calcPrincipal(code: string): number {
  const d = formData[code]
  if (!d) return 0
  return holdingStore.editedPrincipal(code, decimalOf(d.holdingAmount) ?? 0, decimalOf(d.totalProfit) ?? 0)
}

function submitAdd(code: string): void {
  const d = formData[code]
  const nav = getReferenceNav(code)
  const amount = decimalOf(d.amount)
  if (amount === null || amount <= 0) { ElMessage.warning('请输入有效金额'); return }
  if (nav <= 0) { ElMessage.warning('当前净值不可用'); return }
  const delayDays = fundStore.getValuation(code)?.delayDays ?? 1
  holdingStore.createPendingAdd(code, amount, nav, delayDays)
  ElMessage.success('加仓申请已提交，待净值确认后生效')
  closeForm(code)
  d.amount = ''
}

function submitReduce(code: string): void {
  const d = formData[code]
  const nav = getReferenceNav(code)
  const shares = decimalOf(d.shares)
  if (shares === null || shares <= 0) { ElMessage.warning('请输入有效份额'); return }
  if (nav <= 0) { ElMessage.warning('当前净值不可用'); return }
  const delayDays = fundStore.getValuation(code)?.delayDays ?? 1
  holdingStore.createPendingReduce(code, shares, nav, delayDays)
  ElMessage.success('减仓申请已提交，待净值确认后生效')
  closeForm(code)
  d.shares = ''
}

function submitEdit(code: string): void {
  const d = formData[code]
  const holdingAmount = decimalOf(d.holdingAmount)
  if (holdingAmount === null || holdingAmount <= 0) { ElMessage.warning('请输入持仓金额'); return }
  const v = fundStore.getValuation(code)
  if (!holdingStore.replaceHolding(code, holdingAmount, decimalOf(d.totalProfit) ?? 0, v)) {
    ElMessage.warning('请检查金额和收益，投入本金应大于零')
    return
  }
  ElMessage.success('持仓已更新')
  closeForm(code)
}

async function confirmClearHolding(code: string): Promise<void> {
  const name = fundStore.resolveFundName(code)
  const ok = await confirm({
    title: '清空持仓',
    desc: `确认清空「${name}」的持仓数据？`,
    confirmText: '确认清空',
    cancelText: '取消',
  })
  if (!ok) return
  holdingStore.settleAllByFund(code)
  closeForm(code)
  ElMessage.success('已清空持仓')
}

async function confirmDelete(code: string): Promise<void> {
  const name = fundStore.resolveFundName(code)
  const ok = await confirm({
    title: '删除确认',
    desc: `确认删除「${name}」？持仓数据将一并清除。`,
    confirmText: '确认删除',
    cancelText: '取消',
  })
  if (!ok) return
  closeForm(code)
  fundStore.removeFund(code)
  holdingStore.removeHoldingsByFund(code)
  removeKnownManager(code)
  const idx = selectedCodes.value.indexOf(code)
  if (idx >= 0) selectedCodes.value.splice(idx, 1)
  ElMessage.success('已删除')
}
</script>

<style scoped>
.manage-page {
  display:flex;
  flex-direction:column;
  height:100%;
  padding:12px;
  gap:12px;
  overflow:hidden;
  color:var(--text-primary);
  font-size:14px;
  font-variant-numeric:tabular-nums;
}
.manage-body { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; padding:0 1px 22px }
button,select,input { color:inherit; font:inherit }
button,select,.filter-search {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:6px;
  min-height:38px;
  padding:0 14px;
  border-radius:10px;
  border:1px solid var(--border-default);
  background:var(--bg-card);
  cursor:pointer;
  color:var(--text-secondary);
}
button:hover,button[aria-expanded=true],.filter-search:focus-within { border-color:var(--color-primary); color:var(--color-primary) }
.manage-header,.tools,.filters,.batch-bar,.batch-actions,.card-row-top,.identity,.select-all,.pinned,.card-btns,.more-actions,.form-row,.form-actions {
  display:flex;
  align-items:center;
  gap:12px;
}
.manage-header h1 { font-size:22px; font-weight:700; margin:0 }
.manage-header .back-btn { background:var(--bg-card); border:1px solid var(--border-default); padding:0 12px 0 8px }
.filter-search { margin-left:auto; width:min(320px,45%); justify-content:flex-start; cursor:text }
.filter-search input { background:none; border:0; outline:none; width:100%; min-width:0; color:var(--text-primary) }
.filter-search input::placeholder { color:var(--text-muted) }
.overview {
  display:grid;
  grid-template-columns:1.45fr 1.25fr 1fr .85fr;
  isolation:isolate;
  position:relative;
  overflow:hidden;
  background:var(--dash-strip-bg);
  border-radius:18px;
  padding:26px clamp(20px,2vw,38px);
  color:white;
  box-shadow:0 8px 22px #13356a15;
}
.overview .portfolio-wave { height:110%; top:0; opacity:.32; pointer-events:none }
.overview>div+div { border-left:1px solid #ffffff38; padding-left:clamp(16px,3vw,54px) }
.overview span { display:flex; align-items:center; min-height:26px; color:#d7e7ff }
.eye { padding:0; border:0; background:none; min-height:28px; width:32px; color:inherit }
.eye:hover { background:#ffffff24; color:white }
strong { display:block; overflow-wrap:anywhere; letter-spacing:-.025em; font-weight:650; margin-top:6px; line-height:1.3 }
.overview strong { font-size:clamp(24px,2vw,36px) }
.overview small { font-size:14px; font-weight:400; color:#d7e7ff }
.overview .gain { color:#ffb8bd }
.overview .loss { color:#79f6d4 }
.tools { margin:22px 0 16px; flex-wrap:wrap }
.filters { gap:5px }
.filters button { border:0; background:transparent; font-weight:550; gap:7px }
.filters span { font-size:12px; opacity:.84 }
.filters [aria-pressed=true] { color:var(--color-primary); background:var(--color-primary-glow); font-weight:650 }
.select-all { user-select:none; cursor:pointer; margin-left:auto; gap:7px; color:var(--text-secondary); min-height:38px }
input[type=checkbox] { flex:none; width:17px; height:17px; cursor:pointer; accent-color:var(--color-primary); margin:0 }
.tools select { padding:0 8px; font-size:13px }
.batch-bar { padding:10px 16px; margin-bottom:16px; background:var(--bg-card); border:1px solid var(--color-primary); border-radius:14px; flex-wrap:wrap }
.batch-bar b,.empty-tip button,.reveal { color:var(--color-primary) }
.batch-actions { flex-wrap:wrap; gap:8px }
.cancel { margin-left:auto; border:none }
.danger,.danger:hover { color:var(--color-rise) }
.danger:hover { border-color:currentColor }
.fund-cards { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; gap:16px }
.fund-op-card {
  padding:22px;
  min-width:0;
  background:var(--bg-card);
  border:1px solid var(--border-default);
  box-shadow:var(--glass-shadow);
  border-radius:18px;
}
.fund-op-card.card-selected { border-color:var(--color-primary); box-shadow:0 0 0 1px var(--color-primary) inset }
.card-row-top { align-items:flex-start; justify-content:space-between }
.identity { cursor:pointer; min-width:0; align-items:flex-start }
.identity input { margin-top:4px }
.identity .card-info { min-width:0; display:flex; flex-direction:column; gap:4px }
.identity .card-info .card-name { font-size:16px; font-weight:650; overflow-wrap:anywhere }
.code { font-size:13px; letter-spacing:.055em; color:var(--text-muted) }
.pinned { gap:4px; font-size:12px; background:var(--color-primary-glow); color:var(--color-primary); border-radius:8px; padding:5px 8px; flex:none }
.figures { display:grid; grid-template-columns:1fr 1fr; margin:22px 0 18px; gap:10px }
.figures>div+div { text-align:right }
.figures span { color:var(--text-secondary); font-size:13px }
.figures strong { font-size:clamp(19px,1.45vw,26px) }
.figures .none { font-size:16px; color:var(--text-muted) }
.gain { color:var(--color-rise) }
.loss { color:var(--color-fall) }
.card-btns,.more-actions { gap:8px }
.op-btn,.more-actions button { flex:1; padding:0 6px }
.card-btns .more { flex:0 0 42px }
.more-actions { margin-top:10px }
.reveal { margin-top:12px; width:100% }
.op-form { margin-top:14px; background:var(--bg-surface); border-radius:12px; padding:14px }
.form-title { font-size:15px; margin:0 0 12px }
.form-row { margin-bottom:10px }
.form-label { color:var(--text-secondary); flex:none }
.form-input { flex:1; min-width:0; background:var(--bg-card); border:1px solid var(--border-default); padding:0 12px }
.form-hint { color:var(--text-secondary); font-size:13px; overflow-wrap:anywhere }
.form-actions { justify-content:flex-end; margin-top:14px }
.form-slide-enter-active { transition:opacity .16s }
.form-slide-enter-from { opacity:0 }
.empty-tip { display:flex; align-items:center; justify-content:center; padding:50px 0 }
@media(min-width:1360px) {
  .fund-cards:not(.pair) { grid-template-columns:repeat(3,minmax(0,1fr)) }
}
@media(max-width:1023px) {
  .fund-op-card { padding:16px }
  .overview { grid-template-columns:1.3fr 1.3fr 1fr 1fr }
  .overview strong { font-size:22px }
  .overview>div+div { padding-left:12px }
}
@media(max-width:767px) {
  .manage-page { font-size:13px; padding:10px; gap:10px }
  .manage-header { gap:8px; flex-wrap:wrap }
  .manage-header h1 { font-size:18px }
  .filter-search { padding:0 8px; width:auto; min-width:0; flex:1; gap:4px }
  .filter-search svg { flex:none }
  .filter-search input::placeholder { font-size:12px }
  .overview { grid-template-columns:repeat(2,minmax(0,1fr)); padding:15px; gap:12px 8px }
  .overview>div+div { border:0; padding:0 }
  .overview>div:nth-of-type(n+3) { border-top:1px solid #ffffff38; padding-top:8px; display:flex; align-items:center; gap:8px; flex-wrap:wrap }
  .overview .portfolio-wave { width:100%; opacity:.2 }
  .overview strong { font-size:clamp(17px,4.7vw,22px); margin-top:2px }
  .overview>div:nth-of-type(n+3) strong { font-size:16px; margin-top:0 }
  .overview span,.overview small { font-size:12px }
  .tools { margin:10px 0; gap:6px }
  .filters { width:100%; gap:2px; justify-content:space-between }
  .filters button { padding:0 5px; gap:3px; font-size:12px; min-height:42px }
  .select-all { margin-left:0; margin-right:auto; min-height:44px }
  .batch-actions { order:1; width:100% }
  .batch-btn,.more-actions button { padding:0 8px; min-height:42px }
  .fund-cards { grid-template-columns:minmax(0,1fr); gap:12px }
  .identity .card-info .card-name { font-size:15px }
  .figures { margin:16px 0 }
  .figures strong { font-size:18px }
  .card-btns { gap:5px }
  .filters,.batch-actions,.more-actions { flex-wrap:wrap }
}
@media(max-width:400px) {
  .filter-search { flex-basis:100% }
}
</style>
