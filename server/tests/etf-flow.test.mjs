import test from 'node:test'
import assert from 'node:assert/strict'
import { buildApp } from '../dist/app.js'
import { config } from '../dist/config.js'

test('ETF 固定上游、合并读取、拒绝串码和无效分项', async t => {
  const app = buildApp(config({ NODE_ENV: 'test' }))
  t.after(() => app.close())
  let calls = 0
  const old = globalThis.fetch
  t.after(() => { globalThis.fetch = old })
  const data = { code: '510300', market: 1, klines: ['2025-12-18,12,0,0,9,3'] }
  globalThis.fetch = async (url, options) => {
    calls++
    assert.equal(new URL(url).hostname, 'push2his.eastmoney.com')
    assert.equal(options.redirect, 'error')
    return Response.json({ rc: 0, data })
  }
  const get = code => app.inject({ method: 'GET', url: '/api/v1/etf-flow/' + code })
  assert.equal((await get('000001')).statusCode, 400)
  assert.equal(calls, 0)
  const results = await Promise.all([get('510300'), get('510300')])
  assert.deepEqual(results[0].json().data, data)
  assert.equal(results[1].statusCode, 200)
  assert.equal(calls, 1)
  assert.equal((await get('510050')).statusCode, 503)
  data.code = '510050'
  data.klines = ['2025-12-18,99,0,0,9,3']
  assert.equal((await get('510050')).statusCode, 503)
  data.klines = ['2025-12-18,0,0,0,0,0']
  assert.equal((await get('510050')).statusCode, 200)
})
