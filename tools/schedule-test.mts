import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
type Task = {id: string; kind: 'video' | 'text'; status: 'running' | 'complete'; createdAt: string; prompt: string}
type OnStarted = (id: string) => void
declare global {
 interface Window {
  started?: OnStarted
  cleanup(): void
 }
}
const browser=await chromium.launch({headless:true,channel:'chrome'})
try{
 const page=await browser.newPage()
 page.setDefaultTimeout(4000)
 const project={id:'one',name:'Test',kind:'creative'},channel='UC'+('x'.repeat(22))
 const errors: Error[]=[],posts: unknown[]=[]
 let browserStatus: Record<string,string>={},items: Task[]=[]
 page.on('pageerror',e=>errors.push(e))
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url())
  if(u.origin!=='https://schedule.invalid')throw Error('unexpected request')
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main><dialog id="modal"></dialog><div id="toast"></div>'})
  if(u.pathname.match(/^\/[a-z-]+\.js$/))return route.fulfill({contentType:'text/javascript',body:await readFile('web'+u.pathname)})
  if(u.pathname==='/api/media')return route.fulfill({json:{projectId:project.id,imageLocalOnly:true,items,sources:[],ffmpeg:true}})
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
 await page.evaluate(async project=>{
  const url = new URL('/tools.js', location.href)
  const {automation}: {automation: unknown} = await import(url.href)
  if(typeof automation !== 'function')throw Error('Missing automation view')
  const other={id:'two',name:'Code',kind:'coding'}
  await automation(document.querySelector('main'),{project,projects:[project,other],reload:async()=>{}})
 },project)
 await page.click('[data-do=schedule]')
 const form=page.locator('dialog form')
 assert.equal(await form.getAttribute('data-voice-project'),project.id)
 await page.selectOption('dialog select[name=projectId]','two')
 assert.equal(await form.getAttribute('data-voice-project'),'two')
 assert.equal(await form.getAttribute('data-voice-project-name'),'Code')
 await page.keyboard.press('Escape')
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
  Object.assign(window,{runtime:{EventsOn:(name: string,fn: OnStarted)=>{
   if(name==='harness:creative-started')window.started=fn
   return ()=>{delete window.started}
  }}})
  const url = new URL('/creative.js', location.href)
  const {creative}: {creative: unknown}=await import(url.href)
  if(typeof creative!=='function')throw Error('Missing creative view')
  const composer=()=>{
   const box=document.createElement('div')
   box.append(document.createElement('textarea'))
   return box
  }
  const cleanup: unknown=await creative(document.querySelector('main'),{project},composer)
  if(typeof cleanup!=='function')throw Error('Missing creative teardown')
  window.cleanup=()=>cleanup()
 },project)
 const scheduled: Task={id:'scheduled',kind:'video',status:'running',createdAt:new Date().toISOString(),prompt:'Render the scheduled clip'}
 items=[scheduled]
 await page.evaluate(()=>{
  if(!window.started)throw Error('Missing scheduled task listener')
  window.started('one')
 })
 await page.waitForSelector('[data-do=cr-stop]')
 scheduled.status='complete'
 scheduled.kind='text'
 await page.click('[data-do=cr-refresh]')
 await page.waitForSelector('[data-version="scheduled"]')
 await page.evaluate(()=>window.cleanup())
 assert.equal(await page.evaluate(()=>typeof window.started),'undefined')
 assert.deepEqual(errors,[])
 console.log('Permission retry, Approve, Skip, scheduled task notification and refresh passed')
}finally{await browser.close()}
