import { expect,it } from 'vitest'
import { activeCodes,qualitySummary } from '../src/modules/fund/quality-summary'

const today='2026-12-21'
const items=['019633','025422','000001','110022'].map(code=>({code,day:today,state:'matched'}))
it('持仓去重、排除清仓和零份额，兼容旧接口当日提前完成',()=>{
  const held=activeCodes([
    {fundCode:'019633',shares:10},{fundCode:'019633',shares:1},{fundCode:'025422',shares:20},
    {fundCode:'000001',shares:0},{fundCode:'110022',shares:99,settled:true},
  ])
  const s=qualitySummary([...items,items[0]],held,today,true)
  expect(s.personal).toEqual({total:2,expected:2,updated:2,percent:'100%'})
  expect(s.global).toEqual({total:4,expected:4,updated:4,percent:'100%'})
  expect(s.uncovered).toEqual([])
})
it('未覆盖持仓单列，昨日一致、今日过期和待披露都不算完成',()=>{
  const s=qualitySummary([items[0],{...items[1],day:'2026-12-18'},
    {...items[2],todayState:'stale'},{...items[3],todayState:'waiting'}],
    ['019633','025422','000099'],today,true)
  expect(s.uncovered).toEqual(['000099'])
  expect(s.personal.percent).toBe('50%')
  expect(s.global.percent).toBe('25%')
  expect(s.mine[1].todayState).toBe('unsampled')
})
it('服务端明确的休市优先，零分母显示原因',()=>{
  const s=qualitySummary([{...items[0],expected:false,todayState:'closed'}],[],today,true)
  expect(s.personal.percent).toBe('无覆盖')
  expect(s.global.percent).toBe('休市')
})
