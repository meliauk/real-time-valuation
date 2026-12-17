import {chromium} from 'playwright-core'
import {tmpdir} from 'node:os'
const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
try {
for(const [width,height,route] of [[1440,900,'pc'],[390,844,'']]){
const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:width>400?0.7:1})
page.on('pageerror',e=>console.log(e.message))
await page.goto('http://127.0.0.1:18595/#/'+route,{waitUntil:'domcontentloaded'})
await page.getByText('我知道了',{exact:true}).first().click({timeout:5500}).catch(()=>{})
await page.waitForTimeout(1100)
console.log(tmpdir(), await page.evaluate(()=>location.href))
await page.screenshot({path:tmpdir()+'/preview'+width+'.png'})
await page.locator('.portfolio-empty button').click({timeout:3000})
await page.locator('.expanded-input input').first().waitFor({timeout:2000})
await page.evaluate(()=>{
const codes=['000001','510300','110011','000003','000005','000006','000007']
localStorage.jgb_fund_codes=JSON.stringify(codes)
localStorage.jgb_fund_names=JSON.stringify(Object.fromEntries(codes.map((c,i)=>[c,'示例基金成长混合长期投资'+i])))
if(innerWidth===390)localStorage.jgb_user_settings=JSON.stringify({theme:'dark'})
})
await page.reload({waitUntil:'domcontentloaded'})
await page.locator('[data-fund-row]').first().waitFor({timeout:5000})
await page.waitForTimeout(600)
await page.screenshot({path:tmpdir()+'/populated'+width+'.png'})
await page.close()
}
}finally{await browser.close()}
