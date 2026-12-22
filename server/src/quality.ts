import type { Config } from './config.js'
import { request } from './collector.js'
import { reconcile, dateOK } from './reconcile.js'
import type { Nav } from './provider.js'
import { observe, type Observation } from './public-nav.js'

export async function db(cfg: Config, path: string, body?: object) {
  return request(new URL('/rest/v1/' + path, cfg.url), {
    method: body ? 'POST' : 'GET', headers: { apikey: cfg.key, 'content-type':'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}

type Sample = { ok: boolean; ms: number }
type Feed = { rows: Nav[]; expected: string[]; issues: string[]; deadlines?: Record<string,string> }
async function read(url: string, token: string | undefined, code: string, from: string, to: string,
  samples: Record<string,Sample>, name: string): Promise<Feed | undefined> {
  const start = Date.now()
  try {
    const endpoint = new URL(url)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw Error('Invalid source')
    for (const [k,v] of Object.entries({code,from,to})) endpoint.searchParams.set(k,v)
    const data = await request(endpoint, {headers: token ? {authorization:'Bearer ' + token} : {}})
    const checked = reconcile(data,code,from,to)
    samples[name] = {ok:true,ms:Date.now()-start}
    return {...checked,expected:data.expected,deadlines:data.deadlines}
  } catch {
    samples[name] = {ok:false,ms:Date.now()-start}
  }
}

// Round decimal strings without binary floating point drift.
function scaled(value: string, digits: number) {
  const [int,frac=''] = value.replace(/^-/,'').split('.')
  const n = BigInt(int + frac.padEnd(digits,'0').slice(0,digits)) + BigInt(Number(frac[digits] ?? 0) >= 5)
  return value.startsWith('-') ? -n : n
}
export function agree(a: Nav,b: Nav,precision: number) {
  return a.code === b.code && a.navDate === b.navDate && a.dailyReturn !== null && b.dailyReturn !== null
    && scaled(a.unitNav,precision) === scaled(b.unitNav,precision)
    && scaled(a.dailyReturn,2) === scaled(b.dailyReturn,2)
}
export function deadline(day: string, delayed: boolean, hour: number, custom?: string) {
  const date = new Date(day+'T00:00:00Z')
  if (delayed) {
    do { date.setUTCDate(date.getUTCDate()+1) } while ([0,6].includes(date.getUTCDay()))
  }
  const fallback = date.getTime() + (hour-8)*3600000
  return new Date(custom && Number.isFinite(Date.parse(custom)) && Date.parse(custom)>=Date.parse(day)-28800000
    ? Date.parse(custom) : fallback).toISOString()
}
export async function checkWindow(cfg: Config, source: string, token: string, code: string, from: string, to: string) {
  const sample: Record<string,Sample> = {}
  const [a,b] = await Promise.all([
    read(source,token,code,from,to,sample,'primary'),
    read(cfg.secondary,cfg.verifyToken,code,from,to,sample,'secondary'),
  ])
  const days = new Set([...(a?.expected ?? []),...(b?.expected ?? [])])
  const items = []
  let manager: Promise<Feed|undefined> | undefined
  for (const day of days) {
    const due = deadline(day,cfg.delayed.includes(code),cfg.dueHour,a?.deadlines?.[day])
    const left = a?.rows.find(r=>r.navDate===day)
    const right = b?.rows.find(r=>r.navDate===day)
    let nav: Nav | undefined
    let state = Date.parse(due)>Date.now() ? 'waiting' : a && b ? 'missing' : 'failed'
    if ([a,b].some(f=>f?.issues.some(i=>i==='conflict:'+day || i==='invalid:'+day))) state='invalid'
    else if (left && right) {
      if (left.source.trim() === right.source.trim()) state='invalid'
      else if (agree(left,right,cfg.precision)) nav=left
      else if (left.dailyReturn!==null && right.dailyReturn!==null) {
        state='conflict'
        if (cfg.official) {
          manager ??= read(cfg.official,cfg.managerToken,code,from,to,sample,'manager')
          const disclosure = await manager
          const official = disclosure?.rows.find(r=>r.navDate===day)
          if (official && !disclosure?.issues.some(issue=>issue.endsWith(':'+day)) && official.dailyReturn!==null
            && ![left.source.trim(),right.source.trim()].includes(official.source.trim())) nav=official
        }
      }
    }
    const summary = (row?: Nav) => row && [row.source,row.unitNav,row.dailyReturn]
    items.push({day,due,state:nav?'verified':state,nav,
      evidence:{primary:summary(left),secondary:summary(right),manager:nav!==left ? nav?.source : undefined,publishedAt:nav?.publishedAt}})
  }
  await db(cfg,'rpc/record_quality',{p_code:code,items,sample})
  const issues = items.filter(x=>!['verified','waiting'].includes(x.state)).map(x=>x.state+':'+x.day)
  if (!a || !b) issues.push('upstream')
  return {code,from,to,issues,results:[],sample}
}

export async function retryDays(cfg:Config,code:string,before:string) {
  const rows = await db(cfg,'nav_quality?select=day&code=eq.'+code+'&day=lt.'+before+
    '&state=in.(missing,failed,waiting,conflict,invalid)&attempts=lt.5&order=day&limit=5')
  return (rows as {day:string}[]).map(r=>r.day).filter(dateOK)
}

export function comparePrivate(left:Observation,right:Observation,precision:number) {
  return left.day===right.day && scaled(left.unit,precision)===scaled(right.unit,precision)
    && scaled(left.rate,2)===scaled(right.rate,2)
}

export async function collectPrivate(cfg:Config,code:string,from:string,to:string) {
  if (!cfg.privateCodes.includes(code)) throw Error('Not in private list')
  const [a,b]=await Promise.all([observe('primary',code,from,to),observe('secondary',code,from,to)])
  const rows=[]
  for (let t=Date.parse(from);t<=Date.parse(to);t+=86400000) {
    const date=new Date(t)
    const day=date.toISOString().slice(0,10)
    const left=a.rows.find(x=>x.day===day)
    const right=b.rows.find(x=>x.day===day)
    if (!left && !right && ([0,6].includes(date.getUTCDay()) || cfg.closedDays.includes(day))) continue
    const due=deadline(day,false,cfg.dueHour)
    const state=left && right ? (comparePrivate(left,right,cfg.precision)?'matched':'conflict')
      : !a.ok || !b.ok ? 'failed' : Date.parse(due)>Date.now()?'waiting':'missing'
    rows.push({day,due,state,evidence:{
      primary:left && ['天天基金',left.unit,left.rate+'%'],
      secondary:right && ['新浪基金',right.unit,right.rate+'%']}})
  }
  const sample={rows,primary:{ok:a.ok,ms:a.ms},secondary:{ok:b.ok,ms:b.ms}}
  const res=await fetch(new URL('/rest/v1/nav_private_samples?on_conflict=code',cfg.url),{
    method:'POST',headers:{apikey:cfg.key,'content-type':'application/json',Prefer:'resolution=merge-duplicates,return=minimal'},
    redirect:'error',signal:AbortSignal.timeout(5000),
    body:JSON.stringify({code,sampled_at:new Date().toISOString(),sample})})
  if (!res.ok) throw Error('Private sample not saved')
}

type PrivateRow={day:string;due:string;state:string;evidence:Record<string,string[]>}
type PrivateSample={code:string;sampled_at:string;sample:{rows:PrivateRow[];primary:Sample;secondary:Sample}}
export async function privateReport(cfg:Config) {
  const start=Date.now()
  const samples:PrivateSample[]=await db(cfg,'nav_private_samples?select=code,sample,sampled_at&code=in.('+cfg.privateCodes.join(',')+')')
  const now=Date.now()
  return summarizePrivate(cfg,samples,now,now-start)
}

export function summarizePrivate(cfg:Config,samples:PrivateSample[],start:number,dbMs:number|null=null) {
  const local=new Date(start+28800000)
  const today=local.toISOString().slice(0,10)
  const tradingDay=![0,6].includes(local.getUTCDay()) && !cfg.closedDays.includes(today)
  const fresh=samples.filter(s=>start-Date.parse(s.sampled_at)<cfg.privateMs*3)
  const services=['primary','secondary'].map(key=>{
    const entries=fresh.map(s=>key==='primary'?s.sample.primary:s.sample.secondary)
    return {name:key,ok:entries.length ? entries.every(x=>x.ok) && entries.length===cfg.privateCodes.length : null,
      ms:entries.length ? Math.round(entries.reduce((n,x)=>n+x.ms,0)/entries.length) : null}
  })
  services.push({name:'Supabase',ok:true,ms:dbMs})
  const rows=samples.flatMap(s=>s.sample.rows.map(r=>({...r,code:s.code,changed_at:s.sampled_at,
    state:r.state==='waiting' && Date.parse(r.due)<=start?'missing':r.state})))
  const issues=rows.filter(r=>!['matched','waiting'].includes(r.state)).sort((a,b)=>b.day.localeCompare(a.day))
  const comparisons=cfg.privateCodes.map(code=>{
    const sample=samples.find(s=>s.code===code)
    const history=rows.filter(r=>r.code===code).sort((a,b)=>b.day.localeCompare(a.day))
    const latest=history[0]
    const current=history.find(r=>r.day===today)
    const stale=!sample || !fresh.includes(sample)
    // 截止时间只影响延迟判定，提前完成的核验当天即入统计。
    const expected=tradingDay || !!current
    const todayState=!expected ? 'closed' : !sample ? 'unsampled' : stale ? 'stale' : current?.state ?? 'unsampled'
    const due=current?.due ?? deadline(today,false,cfg.dueHour)
    const late=expected && todayState!=='matched' && Date.parse(due)<=start
    return {code,day:latest?.day,state:stale ? 'stale' : latest?.state ?? todayState,
      evidence:latest?.evidence,sampledAt:sample?.sampled_at,todayState,expected,late,due}
  })
  return {today,total:comparisons.length,expected:comparisons.filter(c=>c.expected).length,
    updated:comparisons.filter(c=>c.todayState==='matched').length,
    conflicts:comparisons.filter(c=>c.todayState==='conflict').length,delayed:comparisons.filter(c=>c.late).length,
    waiting:comparisons.filter(c=>c.todayState==='waiting').length,
    issues,services,comparisons,sampleCount:fresh.length,
    failures:fresh.reduce((n,s)=>n+Number(!s.sample.primary.ok)+Number(!s.sample.secondary.ok),0)}
}
