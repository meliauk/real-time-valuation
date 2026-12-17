import {chromium} from 'playwright-core'
import {tmpdir} from 'node:os'
const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
try {
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:0.62})
page.on('pageerror',e=>console.log(e.message))
await page.goto('http://127.0.0.1:18595/#/market',{waitUntil:'domcontentloaded'})
await page.getByText('我知道了',{exact:true}).first().click({timeout:4000}).catch(()=>{})
for(const width of [1440,1024,390]){
await page.setViewportSize({width,height:900})
for(const route of ['market','mine','pc']){
if(width===390 && route==='pc')continue
await page.goto('http://127.0.0.1:18595/#/'+route,{waitUntil:'domcontentloaded'})
await page.waitForTimeout(700)
console.log(width,route,await page.locator('.desk-inner nav').count(),await page.evaluate(()=>Array.from(document.querySelectorAll('.toolbar,.column,.desk-inner,.mine-body')).map(e=>e.scrollWidth-e.clientWidth)))
await page.screenshot({path:tmpdir()+'/'+route+width+'.png'})
}}}finally{await browser.close()}
