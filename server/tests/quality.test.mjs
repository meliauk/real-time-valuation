import test from 'node:test'
import assert from 'node:assert/strict'
import { config } from '../dist/config.js'
import { checkWindow, deadline, agree } from '../dist/quality.js'
import { changes, notifyQuality } from '../dist/alerts.js'
import { buildApp } from '../dist/app.js'
import { qualityRoutes } from '../dist/data.js'
import Fastify from 'fastify'
import { parseSina, parseEast } from '../dist/public-nav.js'
import { collectPrivate, privateReport, summarizePrivate } from '../dist/quality.js'

const today='2026-12-21'
const before=Date.parse(today+'T17:58:48+08:00')
const privateConfig=config({DATA_MODE:'supabase',SUPABASE_URL:'https://db.test',SUPABASE_KEY:'sb_secret_test',
  PRIVATE_NAV_CODES:'019633,025422,000001,110022'})
function sampleFor(code,state='matched',date=today,at=before) {
  return {code,sampled_at:new Date(at).toISOString(),sample:{
    primary:{ok:state!=='failed',ms:100},secondary:{ok:true,ms:30},
    rows:[{day:date,state,due:deadline(date,false,23),evidence:{}}]}}
}

test('私有核验在截止前立即计入四只已匹配基金，重复当日记录只算一次',()=>{
  const data=privateConfig.privateCodes.map(c=>sampleFor(c))
  data[0].sample.rows.push({...data[0].sample.rows[0]})
  const r=summarizePrivate(privateConfig,data,before)
  assert.deepEqual([r.today,r.total,r.expected,r.updated,r.delayed,r.failures],[today,4,4,4,0,0])
})
test('私有清单按当日记录统计，过去的冲突不计入今天，截止点才报延迟',()=>{
  const at=Date.parse(today+'T23:00:00+08:00')
  const data=privateConfig.privateCodes.map((c,i)=>sampleFor(c,['matched','waiting','conflict','failed'][i],today,at-60000))
  data[1].sample.rows.push({day:'2026-12-18',state:'conflict',due:deadline('2026-12-18',false,23),evidence:{}})
  const r=summarizePrivate(privateConfig,data,at-1)
  assert.deepEqual([r.updated,r.waiting,r.delayed,r.conflicts,r.failures,r.issues.length],[1,1,0,1,1,3])
  assert.equal(r.comparisons[1].state,'waiting')
  const after=summarizePrivate(privateConfig,data,at)
  assert.deepEqual([after.updated,after.waiting,after.delayed,after.comparisons[1].state],[1,0,3,'missing'])
})
test('缺样本不缩小清单，过期和昨日记录不能充当今日完成，休市无计划',()=>{
  const rows=[sampleFor('019633','matched',today,before-3*cfg.privateMs),sampleFor('025422','matched','2026-12-18')]
  const r=summarizePrivate(privateConfig,rows,before)
  assert.deepEqual([r.expected,r.updated,r.sampleCount],[4,0,1])
  assert.deepEqual(r.comparisons.map(c=>c.todayState),['stale','unsampled','unsampled','unsampled'])
  const closed=summarizePrivate({...privateConfig,closedDays:[today]},[],before)
  assert.deepEqual([closed.expected,closed.updated,closed.sampleCount],[0,0,0])
  const sunday=summarizePrivate(privateConfig,[],Date.parse('2026-12-20T15:59:59Z'))
  assert.equal(sunday.expected,0)
  assert.equal(summarizePrivate(privateConfig,[],Date.parse('2026-12-20T16:00:00Z')).expected,4)
})

const code='000001', day='2025-01-02', id='11111111-1111-1111-1111-111111111111'
const cfg=config({DATA_MODE:'supabase',SUPABASE_URL:'https://db.test',SUPABASE_KEY:'sb_secret_test',
  HOT_FUNDS:code,NAV_CHECK_CODES:code,NAV_VERIFY_URL:'https://second.test',QUALITY_ADMINS:id,
  QUALITY_WEBHOOK:'https://hooks.test'})
const row={code,navDate:day,unitNav:'1.2500',name:'test',source:'primary',dailyReturn:'0',publishedAt:day+'T14:00:00Z'}
test('private public-page adapters isolate matches from settlement and anonymous access',async t=>{
  const a='var fS_code = "000001"; var Data_netWorthTrend = [{"x":'+Date.parse(day+'T00:00:00+08:00')+',"y":1.25,"equityReturn":0.43}];'
  const b='<title>Test(000001)</title><tr><td>2025/1/2</td><td>1.2500</td><td>1.25</td><td>0.434%</td></tr>'
  assert.throws(()=>parseEast(a,'000002',day,day))
  assert.throws(()=>parseSina(b,'000002',day,day))
  assert.throws(()=>parseSina(b.replace('0.434%',''),code,day,day))
  const privateCfg={...cfg,checked:[],hot:[],privateCodes:[code]}
  let sample
  const writes=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if (String(url).includes('eastmoney.com')) return new Response(a)
    if (String(url).includes('sina.com.cn')) return new Response(b)
    if (String(url).includes('/auth/')) return Response.json({id:'22222222-2222-2222-2222-222222222222'})
    if (init.method==='POST') {
      writes.push(url.pathname)
      sample=JSON.parse(init.body)
      return new Response(null,{status:201})
    }
    return Response.json([sample])
  })
  await collectPrivate(privateCfg,code,day,day)
  assert.deepEqual(writes,['/rest/v1/nav_private_samples'])
  assert.equal((await privateReport(privateCfg)).comparisons[0].state,'matched')
  const app=buildApp(privateCfg)
  t.after(()=>app.close())
  assert.equal((await app.inject('/api/v1/verified/'+code)).statusCode,404)
  assert.equal((await app.inject({url:'/api/v1/admin/quality',headers:{authorization:'Bearer sample'}})).statusCode,403)
})
test('private worker cannot be combined with official import',()=>{
  assert.throws(()=>config({PRIVATE_NAV_CODES:code,DATA_MODE:'supabase',SUPABASE_URL:'https://db.test',
    SUPABASE_KEY:'sb_secret_test',COLLECT_ENABLED:'true'}))
})
test('disclosure precision, missing returns, and delayed Friday',()=>{
  assert.ok(agree(row,{...row,unitNav:'1.25004'},4))
  assert.ok(!agree(row,{...row,unitNav:'1.25005'},4))
  assert.ok(!agree(row,{...row,dailyReturn:null},4))
  assert.equal(deadline('2025-01-03',true,23),'2025-01-06T15:00:00.000Z')
})
test('verified cache uses current version, tolerates Redis outages, fails closed on database failure',async t=>{
  const keys=new Map()
  const redis={status:'ready',get:async k=>keys.get(k),set:async(k,v)=>keys.set(k,v)}
  let version=1,reads=0
  t.mock.method(globalThis,'fetch',async url=>{
    if (!version) return new Response(null,{status:401})
    if (url.pathname.endsWith('nav_quality')) return Response.json([{revision:version}])
    reads++
    return Response.json({version,rows:[]})
  })
  const create=()=>{
    const app=Fastify()
    t.after(()=>app.close())
    qualityRoutes(app,cfg,'test',redis)
    return app
  }
  const url='/api/v1/verified/'+code
  const a=create(),b=create()
  await a.inject(url)
  await b.inject(url)
  assert.equal(reads,1)
  version=2
  assert.equal((await a.inject(url)).json().version,2)
  assert.equal((await b.inject(url)).json().version,2)
  assert.equal(reads,2)
  redis.status='end'
  version=3
  assert.equal((await a.inject(url)).json().version,3)
  version=0
  assert.equal((await a.inject(url)).statusCode,500)
})
test('conflict isolated, manager resolution, same upstream blocked',async t=>{
  let recorded
  let other='second'
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if (url.hostname==='db.test') {
      recorded=JSON.parse(init.body).items[0]
      return new Response(null,{status:204})
    }
    const data=url.hostname==='first.test' ? row : {...row,source:url.hostname==='second.test'?other:'manager',unitNav:'1.26'}
    return Response.json({expected:[day],rows:[data]})
  })
  const run=options=>checkWindow(options,'https://first.test','',code,day,day)
  await run(cfg)
  assert.equal(recorded.state,'conflict')
  assert.equal(recorded.nav,undefined)
  await run({...cfg,official:'https://manager.test'})
  assert.equal(recorded.nav.source,'manager')
  other='primary'
  await run(cfg)
  assert.equal(recorded.state,'invalid')
})
test('private monitor, version changes invalidate cached rows',async t=>{
  const app=buildApp({...cfg,hot:[]})
  t.after(()=>app.close())
  let version=1,reads=0
  t.mock.method(globalThis,'fetch',async url=>{
    if (String(url).includes('/auth/')) return Response.json({id})
    if (url.pathname.endsWith('quality_stats')) return Response.json({active:[],samples:[],issues:[]})
    if (url.pathname.endsWith('nav_quality')) return Response.json([{revision:version}])
    reads++
    return Response.json({version,rows:[]})
  })
  const endpoint='/api/v1/admin/quality'
  assert.equal((await app.inject(endpoint)).statusCode,403)
  assert.equal((await app.inject({url:endpoint,headers:{authorization:'Bearer example'}})).statusCode,200)
  const url='/api/v1/verified/'+code
  assert.equal((await app.inject(url)).json().version,1)
  await app.inject(url)
  assert.equal(reads,1)
  version++
  assert.equal((await app.inject(url)).json().version,2)
  assert.equal(reads,2)
  assert.equal((await app.inject(url+'?from=bad')).statusCode,400)
  assert.equal((await app.inject('/api/v1/verified/123456')).statusCode,404)
})
test('notification failure retains checkpoint, recovery only once',async t=>{
  assert.deepEqual(changes(['a','b'],['b','c','c']),{opened:['c'],recovered:['a']})
  let active=['a'],sent=[],calls=0
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if (String(url).includes('quality_stats')) return Response.json({active,samples:[{code,sample:{}}]})
    if (String(url).includes('hooks.test')) return new Response(null,{status:++calls===1?500:204})
    if (init.method==='POST') sent=JSON.parse(init.body)
    if (init.method==='DELETE') sent=[]
    return Response.json(sent)
  })
  await assert.rejects(notifyQuality(cfg))
  assert.deepEqual(sent,[])
  await notifyQuality(cfg)
  await notifyQuality(cfg)
  active=[]
  await notifyQuality(cfg)
  await notifyQuality(cfg)
  assert.equal(calls,3)
})
