export interface Comparison {
  code: string
  day?: string
  state: string
  sampledAt?: string
  evidence?: Record<string,string[]>
  todayState?: string
  expected?: boolean
  late?: boolean
  due?: string
}

export function activeCodes(holdings: {fundCode:string; shares:number; settled?:boolean}[]) {
  return [...new Set(holdings.filter(h=>!h.settled && h.shares>0).map(h=>h.fundCode))]
}

export function qualitySummary(items:Comparison[],held:string[],today:string,tradingDay:boolean) {
  const codes=new Set(held)
  const all=[...new Map(items.map(item=>[item.code,item])).values()].map(item=>{
    // 旧接口可能只返回上一披露日，不将它当作今天已核验。
    const expected=item.expected ?? (tradingDay || item.day===today)
    const state=item.todayState ?? (!expected ? 'closed' : item.state==='stale' ? 'stale'
      : item.day===today ? item.state : 'unsampled')
    return {...item,expected,todayState:state,held:codes.has(item.code)}
  })
  function progress(rows:typeof all) {
    const planned=rows.filter(r=>r.expected)
    const updated=planned.filter(r=>r.todayState==='matched').length
    return {
      total:rows.length,expected:planned.length,updated,
      percent:planned.length ? Number((100*updated/planned.length).toFixed(1))+'%' : rows.length ? '休市' : '无覆盖',
    }
  }
  const mine=all.filter(item=>item.held)
  return {all,mine,global:progress(all),personal:progress(mine),
    uncovered:[...codes].filter(code=>!mine.some(item=>item.code===code))}
}
