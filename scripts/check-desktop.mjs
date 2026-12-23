import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const root = process.env.LAYOUT_DIST || 'dist'
const {version} = JSON.parse(readFileSync(root + '/version.json','utf8'))
const browser = await chromium.launch({channel:'chrome', headless:true})
const names = ['沪深300指数增强 A','先进制造产业精选混合 C','中证红利低波动 ETF 联接 A','科技创新成长混合','新能源车产业指数 C','黄金交易型开放式指数联接 A','全球消费主题精选混合','中短债稳健收益 A']
const codes = Array.from({length:32}, (_,i)=>String(i+1).padStart(6,'0'))
const origin = 'http://127.0.0.1:18595'
const page = await browser.newPage()
const errors = []
page.on('pageerror',e=>errors.push(e.message))
page.setDefaultTimeout(6000)
await page.route('**/*', route=>{
  const url = new URL(route.request().url())
  const code = url.pathname.match(/^\/pingzhongdata\/(\d{6})\.js$/)?.[1]
  if(code && codes.includes(code)) {
    const i = Number(code)
    const data = { fS_code:code,fS_name:names[(i-1)%names.length],
      syl_1y:Math.sin(i)*7,syl_3y:Math.cos(i)*14,syl_6y:Math.sin(i+1)*21,syl_1n:Math.cos(i+1)*42,
      Data_netWorthTrend:[{x:Date.now()-604800000,y:1},{x:Date.now(),y:1+Math.sin(i)*.025,equityReturn:i===3?0:i===4?null:Math.sin(i)*2.5}] }
    return route.fulfill({contentType:'application/javascript',body:'Object.assign(window,'+JSON.stringify(data)+')'})
  }
  if(url.origin!==origin || !/^\/[a-zA-Z0-9_./-]*$/.test(url.pathname) || url.pathname.includes('..')) return route.abort()
  return route.fulfill({path:root+(url.pathname==='/'?'/index.html':url.pathname)}).catch(()=>route.abort())
})
const positions = () => page.evaluate(()=>[...document.querySelectorAll('.desk-bar,.desk-inner,.desk-inner .fund-brand,.desk-inner nav a,.desk-inner .search-bar-wrap,.desk-settings')].map(el=>{
  const {x,y,width,height} = el.getBoundingClientRect()
  return [x,y,width,height].map(Math.round)
}))
try {
  for (const theme of ['light','dark']) {
    if (theme === 'light') await page.addInitScript(({version,codes,names})=>{
      const theme = location.search.includes('dark') ? 'dark' : 'light'
      const day = new Date(Date.now()+28800000).toISOString().slice(0,10)
      localStorage.jgb_startup_notice_shown = version
      localStorage.jgb_user_settings = JSON.stringify({theme})
      localStorage.jgb_fund_codes = JSON.stringify(codes)
      localStorage.jgb_fund_names = JSON.stringify(Object.fromEntries(codes.map((c,i)=>[c,names[i%names.length]])))
      localStorage.jgb_fund_cache = JSON.stringify(Object.fromEntries(codes.map((c,i)=>[c,{
        fundCode:c,cachedAt:Date.now(),cachedDate:day,valuation:{fundcode:c,name:names[i%names.length],
          gszzl:Math.sin(i+2)*2.51,gz:1.14+i*.05,dwjz:1.14+i*.05,jzrq:day,gztime:day,isEstimated:false,delayDays:1}
      }])))
      localStorage.jgb_holdings = JSON.stringify(codes.map((fundCode,i)=>({
        id:fundCode,fundCode,shares:12000+i*800,costPrice:1.2+i*.045,holdingDate:'2025-02-01',createdAt:Date.now()-86400000*365,
        settled:false,initialAmount:(12000+i*800)*(1.2+i*.045),yesterdayAmount:(12000+i*800)*(1.14+i*.05)
      })))
    },{version,codes,names})
    await page.goto(origin+'/?'+theme+'#/pc')
    await page.waitForSelector('.fund-row')
    await page.waitForFunction(()=>[...document.querySelectorAll('.period-val')].some(el=>el.innerText.includes('%')))
    for (const width of [1440,1024,1280,1366,1920]) {
      await page.setViewportSize({width,height:width===1440?900:768})
      await page.waitForTimeout(250)
      const home = await positions()
      const size = await page.locator('.pc-fund-list').boundingBox()
      const overflow = await page.locator('.list-body').evaluate(el=>el.scrollWidth-el.clientWidth)
      console.log(theme,width,Math.round(size.width),'overflow',overflow)
      assert.ok(overflow<=1)
      if (process.env.LAYOUT_SHOTS && [1280,1440].includes(width)) await page.screenshot({path:process.env.LAYOUT_SHOTS+'/'+theme+width+'.png'})
      if(width>=1280) {
        await page.click('.width-toggle')
        assert.ok((await page.locator('.pc-fund-list').boundingBox()).width > size.width+300)
        if (process.env.LAYOUT_SHOTS && width===1440) await page.screenshot({path:process.env.LAYOUT_SHOTS+'/'+theme+width+'-wide.png'})
        await page.click('.width-toggle')
        assert.equal((await page.locator('.pc-fund-list').boundingBox()).width,size.width)
      }
      await page.click('.desk-bar a[href$="/market"]')
      await page.waitForSelector('.hub-page')
      await page.waitForTimeout(200)
      assert.deepEqual(await positions(),home)
      if (process.env.LAYOUT_SHOTS && width===1440) await page.screenshot({path:process.env.LAYOUT_SHOTS+'/'+theme+width+'-market.png'})
      await page.click('.desk-bar a[href$="/pc"]')
      await page.waitForSelector('.pc-home')
      await page.waitForTimeout(200)
      assert.deepEqual(await positions(),home)
    }
  }
  const pin = code => page.locator('[data-fund-row="'+code+'"] .fund-pin')
  const pinned = () => page.locator('[data-fund-row].is-pinned').evaluateAll(rows => rows.map(row=>row.dataset.fundRow))
  const pair = await page.locator('.fund-row').evaluateAll(rows=>rows.slice(1,3).map(row=>row.dataset.fundRow))
  await pin(pair[0]).click()
  await page.locator('[data-fund-row="'+pair[1]+'"]').click({button:'right'})
  await page.click('.popup-pin')
  assert.deepEqual(await pinned(),[pair[1],pair[0]])
  await page.reload()
  await page.waitForSelector('.fund-row.is-pinned')
  assert.deepEqual(await pinned(),[pair[1],pair[0]])
  if (process.env.LAYOUT_SHOTS) await page.screenshot({path:process.env.LAYOUT_SHOTS+'/pin-pc.png'})
  await page.setViewportSize({width:320,height:640})
  await page.waitForSelector('.home-page .fund-row.is-pinned')
  const firstRow = page.locator('.home-page .fund-row').first()
  await firstRow.dispatchEvent('touchstart',{touches:[{identifier:1,clientX:80,clientY:400}]})
  await page.waitForSelector('.popup-pin')
  await firstRow.dispatchEvent('touchend',{touches:[]})
  assert.equal((await page.locator('.popup-pin').innerText()).trim(),'取消置顶')
  await page.click('.popup-pin')
  assert.deepEqual(await pinned(),[pair[0]])
  await pin(pair[1]).click()
  if (process.env.LAYOUT_SHOTS) await page.screenshot({path:process.env.LAYOUT_SHOTS+'/pin-mobile.png'})
  await page.setViewportSize({width:390,height:844})
  await page.click('[title="切换卡片视图"]')
  await page.waitForSelector('.fund-card.is-pinned')
  await pin(pair[0]).click()
  assert.deepEqual(await pinned(),[pair[1]])
  await page.click('.home-page .book-head a[href$="/manage"]')
  const search = page.getByRole('searchbox',{name:'筛选基金名称或代码'})
  await search.fill('000003')
  assert.equal(await page.locator('.fund-op-card').count(),1)
  assert.equal(await page.locator('.figures strong').last().innerText(),'0.00')
  await page.click('.batch-select-all')
  assert.equal(await page.locator('.card-selected').count(),1)
  await search.fill('000004')
  assert.equal(await page.locator('.figures strong').last().innerText(),'—')
  assert.equal(await page.locator('.batch-bar').count(),0)
  await search.fill('')
  await page.selectOption('.tools select','amount')
  assert.equal(await page.locator('.fund-op-card .code').first().innerText(),codes.at(-1))
  const first = page.locator('.fund-op-card').first()
  await first.getByText('编辑',{exact:true}).click()
  await page.getByRole('button',{name:'隐藏金额'}).click()
  assert.equal(await page.locator('.op-form').count(),0)
  assert.equal(await first.locator('.figures strong').first().innerText(),'••••••')
  await page.getByRole('button',{name:'显示金额',exact:true}).click()
  await first.getByText('取消',{exact:true}).click()
  await first.locator('.more').click()
  await first.getByText('删除基金',{exact:true}).click()
  await page.getByRole('button',{name:'取消',exact:true}).click()
  assert.equal(await page.locator('.fund-op-card').count(),codes.length)
  await page.click('.batch-select-all')
  await page.locator('.batch-actions .batch-btn').filter({hasText:/^置顶$/}).click()
  assert.equal(await page.locator('.pin-label').count(),codes.length)
  await page.click('.batch-select-all')
  await page.locator('.batch-actions .batch-btn').filter({hasText:/^取消置顶$/}).click()
  assert.equal(await page.locator('.pin-label').count(),0)
  console.log('Pin, context menu, reload, mobile cards and batch actions OK')
  assert.deepEqual(errors,[])
} finally {
  await browser.close()
}
