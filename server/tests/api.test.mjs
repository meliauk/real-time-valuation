import test from 'node:test'
import assert from 'node:assert/strict'
import { config } from '../dist/config.js'
import { buildApp } from '../dist/app.js'
import { FundData } from '../dist/data.js'
import { InvalidData, validNav } from '../dist/provider.js'

const code = '000001'
const nav = { code, name: '测试', source: 'fixture', unitNav: '1.234567891234', dailyReturn: '0.00',
  navDate: '2026-01-05', publishedAt: '2026-01-05T20:30:00+08:00' }
const start = Date.parse('2026-01-06T00:00:00Z')
const base = '/api/v1/funds/'
const batch = codes => ({ method: 'POST', url: base + 'batch', payload: { codes } })
function make(t, env = {}, provider) {
  const app = buildApp(config(env), provider)
  t.after(() => app.close())
  return app
}

test('production cannot silently serve mock data', async t => {
  assert.throws(() => config({ NODE_ENV: 'production', DATA_MODE: 'mock' }))
  assert.throws(() => config({ DATA_MODE: 'supabase' }))
  assert.throws(() => config({ REDIS_ENABLED: 'true', NODE_ENV: 'production' }))
  assert.throws(() => config({ HOT_FUNDS: 'abc' }))
  const app = make(t, { DATA_MODE: 'disabled' })
  assert.equal((await app.inject('/health')).statusCode, 200)
  assert.equal((await app.inject(base + code)).statusCode, 503)
})

test('batch preserves order, zero, missing return and missing fund separately', async t => {
  const app = make(t)
  const res = await app.inject(batch([code, '000002', code, '999999']))
  assert.equal(res.statusCode, 200)
  const { mode, items } = res.json()
  assert.equal(mode, 'mock')
  assert.equal(items.length, 3)
  assert.equal(items[0].data.dailyReturn, '0.00')
  assert.equal(items[1].data.dailyReturn, null)
  assert.equal(items[2].status, 'missing')
  assert.equal((await app.inject(base + '999999')).statusCode, 404)
})

test('strict request schema and allowed browser origin', async t => {
  const app = make(t)
  for (const codes of [[], [123456], ['123'], code, Array(101).fill(code)]) {
    assert.equal((await app.inject(batch(codes))).statusCode, 400)
  }
  const origin = config({}).origin
  const res = await app.inject({ url: base + code, headers: { origin } })
  assert.equal(res.headers['access-control-allow-origin'], origin)
})

test('cache, forced warmup, overlapping updates, retry and stale expiration', async () => {
  let now = start, calls = 0
  const service = new FundData({ name: 'fixture', async latest() {
    if (++calls > 2) throw Error('network')
    return nav
  } }, 'test', undefined, () => now)
  await Promise.all(Array.from({ length: 30 }, () => service.query(code)))
  await service.query(code)
  assert.equal(calls, 1)
  await Promise.all([service.warm([code]), service.warm([code])])
  assert.equal(calls, 2)
  now += 61_000
  assert.equal((await service.query(code)).status, 'stale')
  assert.equal(calls, 4)
  now += 86400000
  assert.equal((await service.query(code)).status, 'unavailable')
})

test('reject malformed or future observations and older replacements', async () => {
  for (const bad of [{ unitNav: '0' }, { code: '000000' }, { unitNav: 1.2 }, { dailyReturn: 'NaN' },
    { publishedAt: '2030-01-01T00:00:00Z' }, { navDate: '2026-02-30' }]) {
    assert.equal(validNav({ ...nav, ...bad }, code, start), false)
  }
  let current = nav
  const service = new FundData({ name: 'test', latest: async () => current }, 'test', undefined, () => start)
  await service.query(code)
  current = { ...nav, navDate: '2026-01-04' }
  const result = await service.query(code, true)
  assert.equal(result.status, 'stale')
  assert.equal(result.data.navDate, nav.navDate)
  assert.equal(service.stats.invalid, 1)
})

test('Redis hit, broken JSON, disconnected and failed writes', async () => {
  let calls = 0
  const provider = { name: 'fixture', async latest() { calls++; return nav } }
  const redis = { status: 'ready', get: async () => JSON.stringify({ at: start, data: nav }),
    set: async () => { throw Error('offline') } }
  const create = () => new FundData(provider, 'test', redis, () => start)
  assert.equal((await create().query(code)).status, 'ok')
  assert.equal(calls, 0)
  redis.get = async () => '{'
  const service = create()
  assert.equal((await service.query(code)).status, 'ok')
  assert.equal(service.stats.redisErrors, 2)
  redis.status = 'reconnecting'
  assert.equal((await create().query(code)).status, 'ok')
  assert.equal(calls, 2)
})

test('Supabase adapter batches 30 lookups and preserves decimal text', async t => {
  const codes = Array.from({ length: 30 }, (_, i) => String(i + 1).padStart(6, '0'))
  const mocked = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/rest/v1/fund_nav_latest')
    assert.equal(options.headers.apikey, 'sb_secret_fixture')
    assert.equal(url.searchParams.get('code'), 'in.(' + codes.join(',') + ')')
    return Response.json([nav])
  })
  const app = make(t, { DATA_MODE: 'supabase', SUPABASE_URL: 'https://example.invalid', SUPABASE_KEY: 'sb_secret_fixture' })
  const res = await app.inject(batch(codes))
  assert.equal(mocked.mock.callCount(), 1)
  assert.equal(res.json().items[0].data.unitNav, nav.unitNav)
  assert.equal(res.json().items[1].status, 'missing')
})

test('invalid provider data produces safe API error', async t => {
  const app = make(t, {}, { name: 'test', latest: async () => { throw new InvalidData('private detail') } })
  const res = await app.inject(base + code)
  assert.equal(res.statusCode, 503)
  assert.equal(res.body.includes('private detail'), false)
})

test('rate limit applies to requests from the same client', async t => {
  const app = make(t)
  for (let i = 0; i < 120; i++) assert.equal((await app.inject(base + code)).statusCode, 200)
  const denied = await app.inject(base + code)
  assert.equal(denied.statusCode, 429)
  assert.equal(denied.json().error, 'RATE_LIMIT')
})
test('scheduler starts one warmup on ready and releases its timer on shutdown', async () => {
  let calls = 0
  const app = buildApp(config({ HOT_FUNDS: '000001,000001' }), {
    name: 'fixture', async latest() { calls++; return nav },
  })
  await app.ready()
  await app.inject(base + code)
  assert.equal(calls, 1)
  await app.close()
})

test('sync is opt-in and derives account from verified token only', async t => {
  const request = { method:'POST', url:'/api/v1/sync', payload:{ expected:0, account:'forged', payload:{codes:[]} } }
  assert.equal((await make(t).inject(request)).statusCode,404)
  const api = make(t,{DATA_MODE:'supabase',SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'sb_secret_test',SYNC_ENABLED:'true'})
  assert.equal((await api.inject(request)).statusCode,401)
  const id = '00000000-0000-4000-8000-000000000001'
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if (url.endsWith('/auth/v1/user')) return Response.json({id})
    assert.equal(JSON.parse(opts.body).account,id)
    assert.equal(opts.body.includes('fakeToken'),false)
    assert.equal(url.endsWith('/rpc/apply_queued_snapshot'),true)
    return Response.json(1)
  })
  const result = await api.inject({...request,headers:{authorization:'Bearer fakeToken'}})
  assert.deepEqual(result.json(),{version:1})
})
