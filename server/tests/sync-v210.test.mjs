import test from 'node:test'
import assert from 'node:assert/strict'
import { config } from '../dist/config.js'
import { buildApp } from '../dist/app.js'

const request = {method:'POST',url:'/api/v1/sync',payload:{expected:0,account:'forged',payload:{jgb_fund_codes:[]}}}
const env = {DATA_MODE:'supabase',SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'sb_secret_test',SYNC_ENABLED:'true'}
function start(t, options) {
  const app = buildApp(config(options))
  t.after(() => app.close())
  return app
}

test('默认关闭同步接口', async t => {
  assert.equal((await start(t,{}).inject(request)).statusCode,404)
})
test('无认证请求和非法版本不能触发写入', async t => {
  const app = start(t,env)
  const spy = t.mock.method(globalThis,'fetch',async () => { throw Error('unexpected') })
  assert.equal((await app.inject(request)).statusCode,401)
  assert.equal((await app.inject({...request,payload:{expected:-1,payload:{a:1}}})).statusCode,400)
  assert.equal(spy.mock.callCount(),0)
})
test('Redis 关闭时以已验证身份写入，忽略伪造账号且不传递令牌到 RPC', async t => {
  const app = start(t,env)
  const id = '00000000-0000-4000-8000-000000000001'
  const calls = []
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    calls.push([url,opts])
    if (url.endsWith('/auth/v1/user')) return Response.json({id})
    return Response.json(1)
  })
  const res = await app.inject({...request,headers:{authorization:'Bearer fakeToken'}})
  assert.equal(res.statusCode,200)
  assert.deepEqual(res.json(),{version:1})
  assert.equal(calls.length,2)
  assert.equal(calls[0][1].headers.authorization,'Bearer fakeToken')
  assert.equal(calls[1][0],env.SUPABASE_URL+'/rest/v1/rpc/apply_queued_snapshot')
  assert.deepEqual(JSON.parse(calls[1][1].body),{account:id,expected:0,payload:request.payload.payload})
  assert.equal(JSON.stringify(calls[1]).includes('fakeToken'),false)
})

test('模拟 Redis 领取失败后延迟重试，收到数据库版本才删除任务', async () => {
  const { queue } = await import('../dist/sync-queue.js')
  const job = {account:'fixture',expected:2,payload:{codes:['000001']}}
  const calls = []
  const transaction = {
    set(...args) { calls.push(['set',...args]); return this },
    zrem(...args) { calls.push(['zrem',...args]); return this },
    hdel(...args) { calls.push(['hdel',...args]); return this },
    async exec() { return [[null,'OK']] },
  }
  const redis = {
    async eval() { return ['fixture-id',JSON.stringify(job)] },
    async hincrby() { return 1 },
    async zadd(...args) { calls.push(['zadd',...args]) },
    multi() { return transaction },
  }
  const tasks = queue(redis,'test')
  const before = Date.now()
  await assert.rejects(tasks.consume(async () => { throw Error('connection') }), /retry scheduled/)
  assert.equal(calls.length,1)
  assert.equal(calls[0][0],'zadd')
  assert.ok(calls[0][3] >= before + 2000)
  assert.equal(await tasks.consume(async data => {
    assert.deepEqual(data,job)
    return 3
  }),true)
  assert.deepEqual(calls.map(c => c[0]),['zadd','set','set','zrem','hdel','hdel'])
  assert.equal(calls[1][2],3)
})

test('模拟 Redis 连接失败，使用同一个受版本保护的 RPC', async t => {
  const { Redis } = await import('ioredis')
  const connection = t.mock.method(Redis.prototype,'connect',async function () {
    this.status = 'ready'
  })
  t.mock.method(Redis.prototype,'eval',async () => { throw Error('offline') })
  t.mock.method(Redis.prototype,'disconnect',() => {})
  const app = start(t,{...env,REDIS_ENABLED:'true'})
  const calls = []
  t.mock.method(globalThis,'fetch',async url => {
    calls.push(url)
    if (url.endsWith('/auth/v1/user')) return Response.json({id:'00000000-0000-4000-8000-000000000001'})
    return Response.json(0)
  })
  const res = await app.inject({...request,headers:{authorization:'Bearer token'}})
  assert.equal(connection.mock.callCount(),1)
  assert.deepEqual(res.json(),{version:0})
  assert.equal(calls.length,2)
})

test('production Supabase defaults to sync + Redis, explicit switches win', () => {
  const prod = {...env, NODE_ENV:'production', REDIS_PASSWORD:'fixture'}
  delete prod.SYNC_ENABLED
  assert.equal(config(prod).sync,true)
  assert.equal(config(prod).redis,true)
  assert.equal(config({...prod,SYNC_ENABLED:'false'}).sync,false)
  assert.equal(config({...prod,REDIS_ENABLED:'false'}).redis,false)
  assert.throws(() => config({...prod,SYNC_ENABLED:'typo'}))
  assert.throws(() => config({...prod,REDIS_PASSWORD:''}))
  assert.equal(config({NODE_ENV:'production'}).sync,false)
})
test('health distinguishes direct writes and unavailable queue counts', async t => {
  const res = await start(t,env).inject('/health')
  assert.deepEqual(res.json().sync, {enabled:true,queueEnabled:false,workerRunning:false,pending:null,retrying:null})
  assert.equal(res.headers['cache-control'],'no-store')
})
test('queue counts use metadata only', async () => {
  const {queue} = await import('../dist/sync-queue.js')
  const tasks = queue({ zcard:async()=>5, hlen:async()=>2 },'fixture')
  assert.deepEqual(await tasks.counts(),{pending:5,retrying:2})
})

test('回执按账号隔离，区分排队、冲突和成功', async () => {
  const { queue } = await import('../dist/sync-queue.js')
  let version = null
  const job = { account:'owner', expected:2, payload:{ code:'000001' } }
  const tasks = queue({
    get: async key => key.includes(':owner:') ? version : null,
    hget: async () => version === null ? JSON.stringify(job) : null,
  }, 'test')
  const id = tasks.ticket(job)
  assert.equal(await tasks.status('other',id), undefined)
  assert.equal(await tasks.status('owner',id), 'pending')
  version = '0'
  assert.equal(await tasks.status('owner',id), 0)
  version = '3'
  assert.equal(await tasks.status('owner',id), 3)
  assert.equal(await tasks.status('other',id), undefined)
})
