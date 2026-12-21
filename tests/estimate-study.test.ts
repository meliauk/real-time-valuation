import { expect, it, vi, afterEach } from 'vitest'
import { evaluate, studyEstimate } from '@/modules/fund/valuation/estimate-study'
import { portfolioEstimate } from '@/modules/fund/calc/gszzl-weight'
import type { FundValuation } from '@/modules/fund/fund-types'

afterEach(()=>{ vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('低覆盖拒绝、单一集中持仓例外、未报价权重不放大',()=>{
  const h = (stockCode:string,ratio:number)=>({stockCode,stockName:stockCode,ratio})
  const q = {changeRate:2,market:'US' as const,date:null,source:null}
  const quotes = new Map([['a',q],['b',q]])
  expect(portfolioEstimate([h('a',20)],quotes)).toBeNull()
  expect(portfolioEstimate([h('a',90)],quotes)?.rate).toBeCloseTo(1.8)
  expect(portfolioEstimate([h('a',15),h('b',10),h('c',40)],quotes)).toBeNull()
  expect(portfolioEstimate([h('a',60),h('b',50)],quotes)).toBeNull()
  expect(portfolioEstimate([h('a',30),h('b',10),h('c',15)],quotes)).toMatchObject({coverage:40,rate:0.8})
})

it('仅用预测日期之前已确认样本，异常来源剔除，零涨幅参与回测',()=>{
  const rows = Array.from({length:21},(_,i)=>({date:'2026-01-'+String(i+1).padStart(2,'0'),rates:{sina:2,index:0,blend:0.5},actual:0}))
  const r = evaluate(rows,'2026-01-21',{sina:2,index:0,external:80})
  expect(r.count).toBe(20)
  expect(r.rate).toBeLessThan(0.2)
  expect(r.models).toEqual(['sina','index'])
  expect(r.errors[1]).toBe(0.5)
  expect(r.baseline[1]).toBe(2)
  expect(evaluate(rows,'2026-01-01',{sina:2}).rate).toBeUndefined()
})

it('盘中对照不覆盖基线，真实净值公布后计分，未授权不切主值',()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-17T14:57:30+08:00'))
  const store = new Map<string,string>()
  vi.stubGlobal('localStorage',{getItem:(k:string)=>store.get(k),setItem:(k:string,v:string)=>store.set(k,v)})
  const v: FundValuation = {fundcode:'000001',name:'样本',gszzl:2,gz:1.02,dwjz:1,gztime:'2026-12-17 14:56',isEstimated:true,delayDays:1,rateSource:'新浪'}
  studyEstimate(v,'混合型',null,1)
  expect(v.study?.rate).toBe(1.5)
  expect(v.gszzl).toBe(2)
  const confirmed = {...v,isEstimated:false,gszzl:0,study:undefined} as FundValuation
  studyEstimate(confirmed,'混合型',{gz:1,dwjz:1,jzrq:'2026-12-17',gszzl:0,recentNavs:[{date:'2026-12-17',nav:1,growth:0}]})
  vi.setSystemTime(new Date('2026-12-18T10:00:00+08:00'))
  studyEstimate(confirmed,'混合型',null)
  expect(confirmed.study?.count).toBe(1)
  expect(confirmed.gszzl).toBe(0)
})

it('20 个共同样本、白名单和同一模型集均满足才允许替换',()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-17T14:57:30+08:00'))
  const rows = Array.from({length:20},(_,i)=>({date:'2026-11-'+String(i+1).padStart(2,'0'),
    rates:{sina:2,holdings:1,blend:1.2},actual:1}))
  vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify(rows),setItem:()=>{}})
  vi.stubEnv('VITE_ESTIMATE_CODES','000001')
  const v: FundValuation = {fundcode:'000001',name:'样本',gszzl:2,gz:1.02,dwjz:1,gztime:'2026-12-17 14:56',isEstimated:true,delayDays:1,rateSource:'新浪'}
  const nav = {gz:1,dwjz:1,jzrq:'2026-12-16',gszzl:0,recentNavs:[]}
  studyEstimate(v,'混合型',nav,1)
  expect(v.study?.selected).toBe(true)
  expect(v.gszzl).toBeGreaterThan(1)
  expect(v.gszzl).toBeLessThan(1.1)
  const other = {...v,gszzl:2,rateSource:'新浪',study:undefined}
  rows.pop()
  studyEstimate(other,'混合型',nav,1)
  expect(other.gszzl).toBe(2)
})
