import { dateOK } from './reconcile.js'

export type Observation = { day:string; unit:string; rate:string }
type Site = 'primary'|'secondary'

function validate(rows:Observation[]) {
  const days=new Set<string>()
  if (!rows.length) throw Error('Empty source')
  for (const row of rows) {
    if (!dateOK(row.day) || days.has(row.day) || !/^\d{1,10}(\.\d{1,12})?$/.test(row.unit)
      || Number(row.unit)<=0 || !/^-?\d{1,3}(\.\d{1,10})?$/.test(row.rate) || Math.abs(+row.rate)>50)
      throw Error('Invalid source row')
    days.add(row.day)
  }
  return rows
}

// Parse only JSON data. Never execute third-party JavaScript or render HTML.
export function parseEast(text:string,code:string,from:string,to:string) {
  if (!new RegExp('var\\s+fS_code\\s*=\\s*["\']'+code+'["\']').test(text)) throw Error('Code mismatch')
  const json=/\bData_netWorthTrend\s*=\s*(\[[^;]*\])\s*;/.exec(text)?.[1]
  if (!json) throw Error('Missing trend')
  const rows:Observation[]=[]
  for (const item of JSON.parse(json)) {
    if (!Number.isSafeInteger(item.x)) throw Error('Bad timestamp')
    const day=new Date(item.x+28800000).toISOString().slice(0,10)
    if (day>=from && day<=to) rows.push({day,unit:String(item.y),rate:String(item.equityReturn)})
  }
  return validate(rows)
}

export function parseSina(text:string,code:string,from:string,to:string) {
  if (!/<title>([^<]*)<\/title>/i.exec(text)?.[1]?.includes('('+code+')')) throw Error('Code mismatch')
  const rows:Observation[]=[]
  for (const match of text.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells=Array.from(match[1]!.matchAll(/<td\b[^>]*>([^<]*)<\/td>/gi),m=>m[1]!.trim())
    if (cells.length!==4 || !/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(cells[0]!)) continue
    const day=cells[0]!.split('/').map(n=>n.padStart(2,'0')).join('-')
    if (day>=from && day<=to && cells[3]!.endsWith('%')) rows.push({day,unit:cells[1]!,rate:cells[3]!.slice(0,-1)})
  }
  return validate(rows)
}

export async function observe(site:Site,code:string,from:string,to:string) {
  const start=Date.now()
  const primary=site==='primary'
  const url=primary ? 'https://fund.eastmoney.com/pingzhongdata/'+code+'.js'
    : 'https://stock.finance.sina.com.cn/fundInfo/view/FundInfo_LSJZ.php?symbol='+code
  try {
    const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)})
    if (!res.ok || !res.body) throw Error('Source unavailable')
    const chunks:Buffer[]=[]
    let size=0
    for await (const chunk of res.body) {
      size+=chunk.byteLength
      if (size>4000000) throw Error('Response too large')
      chunks.push(Buffer.from(chunk))
    }
    const text=new TextDecoder(primary?'utf8':'gb18030').decode(Buffer.concat(chunks))
    const rows=(primary ? parseEast : parseSina)(text,code,from,to)
    return {rows,ms:Date.now()-start,ok:true}
  } catch {
    return {rows:[] as Observation[],ms:Date.now()-start,ok:false}
  }
}
