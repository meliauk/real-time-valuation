import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcile } from '../dist/reconcile.js'
import { collect, retry, windows } from '../dist/collector.js'

const day = '2025-01-02'
const row = { code:'000001', name:'样本', navDate:day, unitNav:'1.12', dailyReturn:'2.00',
  source:'fixture', publishedAt:day+'T20:00:00+08:00' }
const feed = { expected:[day], rows:[row] }
test('calendar, duplicates, invalid and latest correction', () => {
  const corrected = { ...row, unitNav:'1.15', publishedAt:day+'T21:00:00+08:00' }
  const result = reconcile({expected:[day,'2025-01-03'],rows:[row, corrected, row, {...row,unitNav:'0'}]},row.code,day,'2025-01-03')
  assert.deepEqual(result.rows,[corrected])
  assert.deepEqual(result.issues.map(i=>i.split(':')[0]),['duplicate','duplicate','invalid','missing'])
  assert.equal(reconcile({...feed,rows:[row,{...row,unitNav:'2'}]},row.code,day,day).rows.length,0)
})
test('retry and bounded windows', async () => {
  let n = 0
  await retry(async () => { if (++n < 3) throw Error() }, 0)
  assert.equal(n,3)
  await assert.rejects(retry(async () => { throw Error() },0))
  assert.deepEqual([...windows('2024-01-01','2024-02-01')],[['2024-01-01','2024-01-31'],['2024-02-01','2024-02-01']])
  assert.throws(()=>[...windows('2025-02-29',day)])
})
test('offline HTTP feed to database RPC',async t => {
  const calls = []
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push({url,init})
    return Response.json(calls.length===1 ? feed : [{day,outcome:'inserted'}])
  })
  const report = await collect('https://example.invalid/feed','token','https://db.invalid','server',row.code,day,day)
  assert.equal(report.results[0].outcome,'inserted')
  assert.equal(calls[0].url.searchParams.get('from'),day)
  assert.equal(calls[0].init.headers.apikey,undefined)
  assert.deepEqual(JSON.parse(calls[1].init.body),{items:[row]})
})

test('reject implausible returns, invalid dates, future disclosures and foreign codes', () => {
  const rows = [{dailyReturn:'75'},{publishedAt:'2025-02-30T20:00:00Z'},
    {publishedAt:'2099-01-01T22:00:00Z'},{code:'000002'}].map(patch=>({...row,...patch}))
  const report = reconcile({...feed,rows},row.code,day,day)
  assert.equal(report.rows.length,0)
  assert.equal(report.issues.length,5)
})
