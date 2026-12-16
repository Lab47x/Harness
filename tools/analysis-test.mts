// Exercise the actual Creative composer and preview with a private mock API.
// No model or account is required.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {record, required} from './fixture-data.mts'
import {chromium} from 'playwright-core'

declare global { interface Window { submit(): Promise<void> } }

const browser=await chromium.launch({channel:'chrome',headless:true})
try{
 const context=await browser.newContext({serviceWorkers:'block'})
 const page=await context.newPage(),errors: string[]=[],requests: unknown[]=[],scans: unknown[]=[]
 const state={projectId:'film',imageLocalOnly:true,sources:[{id:'voice',name:'interview.ogg',kind:'audio',url:'/sample'}],items:[]}
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(4000)
 await context.route('**/*',async route=>{
  const request=route.request(),u=new URL(request.url())
  if(u.origin!=='https://analysis.invalid')throw Error('Unexpected origin')
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:`<!doctype html>
   <div id="toast"></div><dialog id="modal"></dialog><main></main><script type="module">
   import {creative} from '/creative.js'
   function composer(_,submit){
    const box=document.createElement('div')
    box.append(document.createElement('textarea'))
    window.submit=()=>submit('Draft a video')
    return box
   }
   await creative(document.querySelector('main'),{project:{id:'film'},account:{}},composer)
   </script>`})
  if(u.pathname==='/api/media/analysis'){
   scans.push(request.postDataJSON())
   return route.fulfill({json:{sourceId:'voice',expires:Math.floor(Date.now()/1000)+900,token:'stub',text:'private preview'}})
  }
  if(u.pathname==='/api/media'){
   if(request.method()==='POST')requests.push(request.postDataJSON())
   return route.fulfill({json:state})
  }
  if(!/^\/[a-z-]+\.js$/.test(u.pathname))return route.abort()
  return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../web'+u.pathname,import.meta.url))})
 })
 await page.goto('https://analysis.invalid/')
 const preview=page.locator('[data-open]'),scan=page.locator('[data-do=scan]'),attach=page.locator('[data-do=attach]')
 await preview.click()
 await scan.click()
 await page.locator('#modal textarea').waitFor()
 assert.equal(record(scans[0]).speech,false)
 assert.equal(requests.length,0)
 await page.locator('#modal [data-close]').first().click()
 await page.evaluate(()=>window.submit())
 assert.equal(record(requests.at(-1)).sourceNotes,undefined)
 await preview.click()
 await page.locator('#modal [type=checkbox]').check()
 await page.locator('#modal [type=number]').fill('87')
 await scan.click()
 await page.locator('#modal textarea').fill('approved revision')
 assert.deepEqual(scans[1],{projectId:'film',sourceId:'voice',start:87,speech:true})
 await attach.click()
 assert.equal(requests.length,1)
 await page.evaluate(()=>window.submit())
 assert.deepEqual(record(requests.at(-1)).sourceIds,['voice'])
 const notes=record(requests.at(-1)).sourceNotes
 assert(Array.isArray(notes))
 assert.equal(record(required(notes[0])).text,'approved revision')
 await page.evaluate(()=>window.submit())
 assert.equal(record(requests.at(-1)).sourceNotes,undefined)
 await preview.click()
 await scan.click()
 await attach.click()
 await page.locator('[data-pick]').click()
 await page.evaluate(()=>window.submit())
 assert.equal(record(requests.at(-1)).sourceNotes,undefined)
 assert.deepEqual(errors,[])
 console.log('Source preview, explicit attachment, one-shot sharing and deselection passed')
}finally{await browser.close()}
