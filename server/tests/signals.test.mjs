import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSignals, signalFeed } from '../dist/signals.js'
import { navTtl } from '../dist/data.js'
import { config } from '../dist/config.js'
import { buildApp } from '../dist/app.js'

const code = '000001'
const now = Date.now()
const row = { code, model:'overseas', rate:2, fxRate:-1, exposure:90, source:'fixture', asOf:new Date(now).toISOString() }
const cfg = config({ DATA_MODE:'supabase', SUPABASE_URL:'https://db.invalid', SUPABASE_KEY:'sb_secret_fake',
  HOT_FUNDS:code, ESTIMATE_URL:'https://feed.invalid/snapshot', ESTIMATE_TOKEN:'private-key' })

test('汇率复合、敞口、异常数据和重复模型', () => {
  const parse = items => parseSignals(items,[code],now)
  assert.equal(parse([row])[0].rate,0.882)
  assert.deepEqual(parse([row,row]),[])
  for (const bad of [{rate:null},{code:'000002'},{rate:Infinity},{exposure:105},{fxRate:null},{model:'missing'},
    {asOf:new Date(now+1).toISOString()},{asOf:new Date(now-300001).toISOString()}]) {
    assert.deepEqual(parse([{...row,...bad}]),[])
  }
  assert.equal(navTtl(Date.parse('2026-12-21T17:00:00+08:00')),15000)
  assert.equal(navTtl(Date.parse('2026-12-21T10:00:00+08:00')),60000)
})

test('同轮订阅与查询复用上游，SSE 增量首帧可解析',async t=>{
  const mock = t.mock.method(globalThis,'fetch',async () => Response.json({items:[row]}))
  const feed = signalFeed(cfg)
  const [first,second] = await Promise.all([feed.read(),feed.read()])
  assert.deepEqual(first,second)
  const stream = feed.stream(()=>false)
  await stream.next()
  const message = (await stream.next()).value
  assert.deepEqual(JSON.parse(message.slice(6)).items,first)
  await stream.return()
  assert.equal(mock.mock.callCount(),1)
  assert.equal(mock.mock.calls[0].arguments[1].headers.authorization,'Bearer private-key')
  const app = buildApp(cfg)
  t.after(()=>app.close())
  const res = await app.inject('/api/v1/estimates')
  assert.equal(res.statusCode,200)
  assert.equal(res.json().items[0].rate,0.882)
  assert.ok(!res.body.includes('private-key'))
})

test('无授权地址默认关闭，拒绝明文上游', async t=>{
  assert.throws(()=>config({ESTIMATE_URL:'http://feed.invalid'}))
  const app = buildApp(config({}))
  t.after(()=>app.close())
  assert.equal((await app.inject('/api/v1/estimates')).statusCode,404)
})
