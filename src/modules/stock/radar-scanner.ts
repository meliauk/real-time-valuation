import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { catalog, defaults, type Board } from './radar-catalog'
import { useStockStore } from './stock-store'
import { useRadar, generation } from './radar-state'
import { analyze, calendar, eligible, previewOnly, type Stock } from './radar-rules'
import { directory, boardMembers, retryRadar, history, benchmark, minute, snapshot, pool } from './radar-data'
import { readRadar, saveRadar } from './radar-cache'
import { beijingNow } from '@/shared/utils/date-format'
import { isCnTradingDay } from '@/modules/fund/valuation/cn-trading-day'

type Candidate = Stock & { sectors: string[] }
type Summary<T> = Omit<T, 'daily' | 'weeks' | 'dayMacd' | 'weekMacd'>
export type Result = Candidate & (Summary<ReturnType<typeof analyze>> | Summary<ReturnType<typeof previewOnly>>) & {
  ids: string[]; source:string; adjusted:boolean; time?:string
}
type Coverage = Record<string, {source:string; count:number; day:string}>
type Snapshot = {
  skipped:number; key:string; cycle:string; at:number; rows:Result[]; total:number; stamp:string
  boards:Board[]; flow:Map<string,number|null>; coverage:Coverage; errors:string[]
}

const interval = 300000
export function scanTime(now = beijingNow()) {
  const clock = now.format('HH:mm')
  const trading = isCnTradingDay(now)
  const live = trading && ((clock >= '09:30' && clock < '11:30') || (clock >= '13:00' && clock < '15:00'))
  const phase = live ? 'live' : !trading ? 'closed' : clock < '09:30' ? 'before' : clock < '13:00' ? 'break' : 'closed'
  return {live, cycle:now.format('YYYY-MM-DD') + phase}
}

export const useRadarScanner = defineStore('radar-scanner', () => {
  const radar = useRadar()
  const store = useStockStore()
  const next = generation()
  const boards = shallowRef(catalog())
  const flow = shallowRef(new Map<string, number | null>())
  const remoteAvailable = computed(() => flow.value.size > 0)
  const coverage = ref<Coverage>({})
  const rows = shallowRef<Result[]>([])
  const errors = ref<string[]>([])
  const busy = ref(false)
  const total = ref(0)
  const done = ref(0)
  const stamp = ref('')
  const extra = shallowRef<Stock>()
  const cacheFailed = ref(false)
  const previous = ref(false)
  const stale = ref(false)
  const reused = ref(false)
  const skippedCount = ref(0)
  const progress = ref({scored:0, quotes:0, failed:0, skipped:0})
  const scope = computed(() => radar.resolveIndustries(boards.value))
  const chosen = computed(() => boards.value.filter(b => scope.value.includes(b.code)))
  const missed = computed(() => scope.value.filter(key => !chosen.value.some(b=>b.code===key)))
  const selectedBoards = computed(() => chosen.value.length || !missed.value.length ? chosen.value : boards.value.filter(b=>defaults.includes(b.name)))
  const identity = computed(() => JSON.stringify([
    [...scope.value].sort(), radar.held.map(s=>s.code).sort(),
    store.watchlist.filter(eligible).map(s=>s.code).sort(), extra.value?.code,
  ]))
  let started = false
  let cycle = ''
  let at = 0
  let timer: ReturnType<typeof setInterval> | undefined

  function due() {
    const time = scanTime()
    return time.cycle !== cycle || (time.live && Date.now()-at >= interval)
  }

  function tick() {
    if (busy.value || !started) return
    if (due()) void scan()
  }

  async function open() {
    if (started) {
      if (!busy.value && !rows.value.length && total.value && Date.now()-at >= interval) void scan()
      else tick()
      return
    }
    started = true
    timer = setInterval(tick, 15000)
    const active = next()
    busy.value = true
    const saved = await readRadar<Snapshot>('last')
    if (!active()) return
    if (saved?.key === identity.value && saved.at <= Date.now() && saved.rows?.length) {
      skippedCount.value = saved.skipped
      cycle = saved.cycle
      at = saved.at
      rows.value = saved.rows
      boards.value = saved.boards
      flow.value = saved.flow
      coverage.value = saved.coverage
      stamp.value = saved.stamp
      total.value = done.value = saved.total
      errors.value = saved.errors
      reused.value = true
      busy.value = false
      if (!due()) return
    }
    await scan()
  }

  onScopeDispose(() => { clearInterval(timer); next() })
  watch(identity, () => {
    if (!started) return
    rows.value = []
    stamp.value = ''
    coverage.value = {}
    void scan()
  })

  function searchStock(s: Stock) {
    if (extra.value?.code === s.code) void scan(true)
    else extra.value = {...s}
  }

  function setIndustries(names:string[]) {
    const key = identity.value
    extra.value = undefined
    radar.industries = [...names]
    radar.save()
    if (key === identity.value) void scan(true)
  }

  function report(e: unknown) {
    return e instanceof Error && !e.message.includes('http') && /^(行情|停牌|完整周线|交易日历)/.test(e.message) ? e.message : '行情暂不可用'
  }

  async function scan(force = false) {
    const active = next()
    const old = rows.value
    const oldStamp = stamp.value
    const oldCoverage = coverage.value
    const oldBoards = boards.value
    const oldFlow = flow.value
    const oldTotal = total.value
    if (!old.length) {
      skippedCount.value = 0
      reused.value = false
    }
    const results: Result[] = []
    busy.value = true
    previous.value = !!old.length
    stale.value = previous.value && (due() || stale.value)
    errors.value = []
    progress.value = {scored:0, quotes:0, failed:0, skipped:0}
    total.value = done.value = 0
    const now = beijingNow()
    const time = scanTime(now)
    const live = time.live
    cycle = time.cycle
    at = Date.now()
    try {
      const cal = calendar(now)
      const end = cal.days[cal.days.length-1]
      const day = isCnTradingDay(now) ? now.format('YYYY-MM-DD') : end
      const [{list, money}, base, cached, known] = await Promise.all([
        retryRadar(directory).catch(() => ({list:[],money:new Map<string,number|null>()})),
        Promise.race([benchmark(cal.days).catch(() => undefined),new Promise<undefined>(resolve=>setTimeout(resolve,2200))]),
        snapshot().catch(() => null),
        readRadar<Board[]>('directory'),
      ])
      if (!active()) return
      const previousDirectory = known ?? oldBoards.flatMap(b => b.remote
        ? [{name:b.name,code:b.remote,changePercent:null}] : [])
      const missing = previousDirectory.filter(b => scope.value.includes(b.name) && !list.some(x=>x.name===b.name))
      boards.value = catalog(list.length ? [...list,...missing] : previousDirectory)
      if (list.length) {
        void saveRadar('directory',[...list,...missing].map(({code,name})=>({code,name,changePercent:null})))
      } else {
        errors.value.push('行业目录暂不可用，涨幅与资金流缺失')
      }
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
      const ranges:Coverage = {}
      await pool(selectedBoards.value, active, async b => {
        const group = await boardMembers(b, day, force && !!list.length)
        if (!active()) return
        if ('persisted' in group && !group.persisted) cacheFailed.value = true
        if (!group.items.length) errors.value.push(b.name + ' 成分股不可用')
        const codes = new Set<string>()
        for (const {code,name} of group.items) {
          if (!eligible({code}) || (/ST|退/i.test(name) && !stocks.has(code))) continue
          codes.add(code)
          const sectors = stocks.get(code)?.sectors ?? []
          stocks.set(code,{code,name,sectors:[...sectors,b.code]})
        }
        ranges[b.name] = {source:group.source, day:group.day, count:codes.size}
      })
      if (!active()) return
      coverage.value = ranges
      total.value = stocks.size
      const label = end + ' 收盘 · ' + now.format(end === now.format('YYYY-MM-DD') ? 'HH:mm' : 'MM-DD HH:mm') + ' 扫描'
      if (!old.length) stamp.value = label
      const reusable = new Map(old.filter(r=>!force && r.score!==null && r.last.date===end).map(r=>[r.code,r]))
      let failures = 0
      let skipped = 0
      let noMinute = 0
      await pool([...stocks.values()],active,async s => {
        try {
          const entry = cached?.[s.code]
          const bars = entry?.bars?.filter(b => b.date<=end)
          const useCache = bars?.[bars.length-1]?.date === end && entry && entry.fetched >= Date.parse(end+'T15:00:00+08:00') && entry.fetched <= Date.now()
          if (!useCache && !reusable.has(s.code) && failures >= 6) {
            skipped++
            progress.value.skipped++
            return
          }
          const prev = reusable.get(s.code)
          const series = prev ? {bars:prev.bars,source:prev.source,adjusted:true,name:prev.name,reason:undefined,time:undefined} : await history(s.code,cal,useCache ? bars : undefined).catch(e => {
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
          // 交叉和 MACD 序列仅在展开图表时需要，避免为每只股票持久化几百个派生对象。
          const {daily, weeks, dayMacd, weekMacd, ...summary} = result
          results.push({...s,...summary,name:series.name || s.name,ids,source:series.source,adjusted:series.adjusted,time:series.time})
          if (result.score===null) progress.value.quotes++
          else progress.value.scored++
          if (!old.length && (results.length===1 || results.length%10===0)) rows.value = results.slice()
        } catch(e) {
          if (active()) progress.value.failed++
          if (active()) errors.value.push(s.name+' '+s.code+' · '+report(e))
        } finally {
          if (active()) done.value++
        }
      })
      if (active() && skipped) errors.value.unshift('行情连续失败，本轮暂停直连，跳过 '+skipped+' 只。请稍后重扫')
      if (active() && noMinute) errors.value.push(noMinute+' 只缺少有效分钟行情，未判断盘中异动')
      if (!active()) return
      if (results.length || !old.length) {
        skippedCount.value = skipped
        rows.value = results
        stamp.value = label
        stale.value = false
        reused.value = false
        previous.value = false
        if (results.length && !extra.value) {
          const saved:Snapshot = {skipped,key:identity.value,cycle,at,rows:results,total:stocks.size,stamp:label,
            boards:boards.value,flow:money,coverage:ranges,errors:[...errors.value]}
          if (!await saveRadar('last',saved) && active()) cacheFailed.value = true
        }
      }
    } catch(e) {
      if (active()) errors.value.push(report(e))
    } finally {
      if (active()) {
        if (previous.value) {
          stale.value = true
          stamp.value = oldStamp
          coverage.value = oldCoverage
          boards.value = oldBoards
          flow.value = oldFlow
          done.value = total.value = oldTotal
          errors.value.unshift('更新失败，保留上次结果')
        }
        busy.value = false
        if (scanTime().cycle !== cycle) void scan()
      }
    }
  }
  return {open,skipped:skippedCount,scan,searchStock,setIndustries,boards,flow,remoteAvailable,coverage,rows,errors,busy,total,
    done,stamp,extra,cacheFailed,previous,stale,reused,progress,scope,chosen,missed,selectedBoards}
})
