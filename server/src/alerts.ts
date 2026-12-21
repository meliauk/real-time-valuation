import type { Config } from './config.js'
import { db } from './quality.js'

type Sample = {code:string;sample:Record<string,{ok:boolean;ms:number}>;sampled_at:string}
export async function metrics(cfg: Config) {
  const start = Date.now()
  const stats = await db(cfg,'rpc/quality_stats',{codes:cfg.checked})
  const active = new Set<string>(stats.active)
  let failures = 0
  const services = ['primary','secondary','manager'].map(name=>{
    let ms = 0, count = 0, bad = 0
    for (const row of stats.samples as Sample[]) {
      const s = row.sample[name]
      if (!s) continue
      if (Date.now()-Date.parse(row.sampled_at)>cfg.interval*3) {
        active.add(row.code+'/'+name+'/stale')
        continue
      }
      count++
      ms += s.ms
      if (!s.ok) {
        failures++
        bad++
        active.add(row.code+'/'+name+'/failed')
      } else if (s.ms>cfg.slowMs) active.add(row.code+'/'+name+'/slow')
    }
    return {name,ok:count ? !bad : null,ms:count ? Math.round(ms/count) : null}
  })
  services.push({name:'Supabase',ok:true,ms:Date.now()-start})
  for (const code of cfg.checked) {
    if (!stats.samples.some((s:Sample)=>s.code===code)) active.add(code+'/no-sample')
  }
  const {expected,updated,conflicts,delayed,issues} = stats
  return {total:cfg.checked.length,expected,updated,conflicts,delayed,issues,services,failures,active:[...active]}
}

export function changes(previous:string[], current:string[]) {
  const old = new Set(previous), next = new Set(current)
  return {opened:[...next].filter(x=>!old.has(x)), recovered:[...old].filter(x=>!next.has(x))}
}
async function send(cfg:Config,update:ReturnType<typeof changes>) {
  const res = await fetch(cfg.webhook,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{'content-type':'application/json'},body:JSON.stringify(update)})
  if (!res.ok) throw Error('Notification failed')
}
let databaseDown=false
export async function notifyQuality(cfg:Config, redisReady=true) {
  let active:string[]
  try {
    active=(await metrics(cfg)).active
  } catch {
    if (!databaseDown) {
      await send(cfg,{opened:['Supabase/unavailable'],recovered:[]})
      databaseDown=true
    }
    return
  }
  if (databaseDown) {
    await send(cfg,{opened:[],recovered:['Supabase/unavailable']})
    databaseDown=false
  }
  if (!redisReady) active.push('Redis/unavailable')
  const sent = await db(cfg,'nav_alerts?select=id')
  const update = changes(sent.map((r:{id:string})=>r.id),active)
  if (!update.opened.length && !update.recovered.length) return
  await send(cfg,update)
  const url = new URL('/rest/v1/nav_alerts',cfg.url)
  const headers = {apikey:cfg.key,'content-type':'application/json',Prefer:'resolution=ignore-duplicates'}
  if (update.opened.length) {
    const save = await fetch(url,{method:'POST',headers,body:JSON.stringify(update.opened.map(id=>({id}))),
      redirect:'error',signal:AbortSignal.timeout(5000)})
    if (!save.ok) throw Error('Notification checkpoint failed')
  }
  for (const id of update.recovered) {
    url.searchParams.set('id','eq.'+id)
    const removed = await fetch(url,{method:'DELETE',headers,redirect:'error',signal:AbortSignal.timeout(5000)})
    if (!removed.ok) throw Error('Recovery checkpoint failed')
  }
}
