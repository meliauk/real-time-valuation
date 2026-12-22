import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanner, movement } from '../dist/stock-radar.js'
import { config } from '../dist/config.js'
import { buildApp } from '../dist/app.js'

const now = Date.parse('2026-06-18T10:30:00+08:00')
const rows = Array.from({length:6},(_,i)=>({timestamp:now-(5-i)*60000,close:i===5?104:100}))
test('分钟异动不能跨午休或引用过期值',()=>{
  assert.equal(Math.round(movement(rows,now).pct),4)
  assert.equal(movement(rows,now+240000),undefined)
  assert.equal(movement([{...rows[0],timestamp:now-7200000},...rows.slice(1)],now),undefined)
})
test('同日复用，重入跳过，关闭后停止调度',async()=>{
  let days=0,minutes=0
  const task=scanner(['600000'],{
    async cn(code){days++;return [{code,date:'2026-06-17',open:10,high:10,low:10,close:10,volume:10}]},
    async cnMinute(){minutes++;return rows},
  })
  await Promise.all([task.tick(now),task.tick(now)])
  await task.tick(now+60000)
  assert.equal(days,1)
  assert.equal(minutes,2)
  assert.ok(task.snapshot()['600000'].move)
  await task.tick(now+6*3600000)
  assert.equal(days,2)
  task.stop()
  await task.tick(now)
  assert.equal(minutes,2)
})
test('跨收盘增量对齐，复权变化重拉全部，异常不覆盖',async()=>{
  const starts=[]
  let price=10
  const task=scanner(['600000'],{
    async cn(code,{startDate}){
      starts.push(startDate)
      return Array.from({length:8},(_,i)=>({code,date:'2026-06-'+(10+i),open:10,high:12,low:10,close:price,volume:10}))
        .filter(x=>x.date.replaceAll('-','')>=startDate)
    },
    async cnMinute(){ return [] },
  })
  await task.tick(now)
  price=11
  await task.tick(now+6*3600000)
  assert.equal(starts[1],'20260612')
  assert.equal(starts.length,3)
  assert.equal(task.snapshot()['600000'].bars[0].close,11)
  price=null
  await task.tick(now+7*3600000)
  assert.equal(task.snapshot()['600000'].bars[0].close,11)
})
test('默认关闭，开启后仅返回缓存且限流',async()=>{
  const url='/api/v1/stock-radar'
  assert.throws(()=>config({STOCK_RADAR_CODES:'bad'}))
  for(const enabled of [false,true]){
    const app=buildApp(config({STOCK_RADAR_CODES:enabled?'600000':''}))
    try {
      const r=await app.inject({url})
      assert.equal(r.statusCode,enabled?200:404)
      if(enabled){
        assert.deepEqual(r.json(),{})
        for(let i=1;i<12;i++) await app.inject({url})
        assert.equal((await app.inject({url})).statusCode,429)
      }
    } finally {await app.close()}
  }
})
