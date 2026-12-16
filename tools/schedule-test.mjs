import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const browser=await chromium.launch({headless:true,channel:'chrome'})
try{
 const page=await browser.newPage()
 page.setDefaultTimeout(4000)
 const project={id:'one',name:'Test',kind:'creative'},channel='UC'+('x'.repeat(22))
 const errors=[],posts=[]
 let browserStatus={},items=[]
 page.on('pageerror',e=>errors.push(e))
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url())
  if(u.origin!=='https://schedule.invalid')throw Error('unexpected request')
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main><dialog id="modal"></dialog><div id="toast"></div>'})
  if(u.pathname.match(/^\/[a-z-]+\.js$/))return route.fulfill({contentType:'text/javascript',body:await readFile('web'+u.pathname)})
  if(u.pathname==='/api/media')return route.fulfill({json:{items,sources:[],ffmpeg:true}})
  if(u.pathname==='/api/schedules'){
   if(req.method()==='POST'){
    posts.push(req.postDataJSON())
    return route.fulfill({json:[]})
   }
   return route.fulfill({json:[{id:'scheduleA',projectId:project.id,rate:'daily',enabled:true,waitingId:'onceOnly',prompt:'Synthetic video',next:new Date().toISOString(),youtube:{channel,kids:false,altered:true}}]})
  }
  if(u.pathname==='/api/browser')return route.fulfill({json:browserStatus})
  return route.abort()
 })
 await page.goto('https://schedule.invalid')
 await page.evaluate(async project=>{const {automation}=await import('/tools.js');await automation(document.querySelector('main'),{project,projects:[project],reload:async()=>{}})},project)
 await page.click('[data-resume-upload]')
 await page.waitForSelector('[data-do=check-grant]')
 assert.equal(await page.locator('[type=submit]').isDisabled(),true)
 assert.ok((await page.locator('dialog').innerText()).includes(channel))
 browserStatus={origin:'https://studio.youtube.com',studioGrant:'partial'}
 await page.click('[data-do=check-grant]')
 await page.waitForSelector('[data-do=check-grant]')
 assert.match(await page.locator('[data-grant]').innerText(),/Could not verify the Studio permission/)
 assert.equal(await page.locator('[type=submit]').isDisabled(),true)
 assert.deepEqual(posts,[])
 browserStatus={origin:'https://studio.youtube.com',studioGrant:'grant1',studioChannel:channel,studioUntil:new Date(Date.now()+3600000).toISOString()}
 await page.click('[data-do=check-grant]')
 await page.click('[type=submit]')
 await page.waitForSelector('dialog',{state:'hidden'})
 assert.deepEqual(posts,[{id:'scheduleA',action:'resume-upload',waitingId:'onceOnly',studioGrant:'grant1'}])
 await page.click('[data-skip-upload]')
 await page.click('[type=submit]')
 await page.waitForSelector('dialog',{state:'hidden'})
 assert.deepEqual(posts[1],{id:'scheduleA',action:'skip-upload',waitingId:'onceOnly'})
 await page.evaluate(async project=>{
  window.runtime={EventsOn:(name,fn)=>{
   if(name==='harness:creative-started')window.started=fn
   return ()=>{delete window.started}
  }}
  const {creative}=await import('/creative.js')
  const composer=()=>{
   const box=document.createElement('div')
   box.append(document.createElement('textarea'))
   return box
  }
  window.cleanup=await creative(document.querySelector('main'),{project},composer)
 },project)
 items=[{id:'scheduled',kind:'video',status:'running',createdAt:new Date().toISOString(),prompt:'Render the scheduled clip'}]
 await page.evaluate(()=>window.started('one'))
 await page.waitForSelector('[data-do=cr-stop]')
 items[0].status='complete'
 items[0].kind='text'
 await page.click('[data-do=cr-refresh]')
 await page.waitForSelector('[data-version="scheduled"]')
 await page.evaluate(()=>window.cleanup())
 assert.equal(await page.evaluate(()=>typeof window.started),'undefined')
 assert.deepEqual(errors,[])
 console.log('Permission retry, Approve, Skip, scheduled task notification and refresh passed')
}finally{await browser.close()}
