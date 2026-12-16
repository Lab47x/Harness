// Offline integration test of version switching, explicit source changes and
// the Creative composer. Every page resource and API response is intercepted.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {record} from './fixture-data.mts'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({channel:'chrome',headless:true})
try{
 const context=await browser.newContext({serviceWorkers:'block'})
 const page=await context.newPage(),errors: string[]=[],requests: unknown[]=[]
 const sources=['one','two','three'].map(id=>({id,name:id,kind:'link',url:'https://example.org/'+id}))
 const item={workflowId:'weekly',workflowName:'Weekly film',research:'Earlier brief',status:'complete',kind:'video',title:'Original',createdAt:new Date().toISOString(),youtube:{channel:'private-account'},youtubeStatus:'saved',plan:{coverText:'Original',drafts:{instagram:'Post'}}}
 const state={ffmpeg:true,imageProviders:[],sources,items:[
  {...item,id:'latest',workflowSources:['one','two']},
  {...item,id:'earlier',workflowSources:['three']},
  {...item,id:'stale',workflowSources:['three','missing']}
 ]}
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(4000)
 await context.route('**/*',async route=>{
  const request=route.request(),u=new URL(request.url())
  if(u.origin!=='https://revision.invalid')throw Error('Unexpected origin')
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:`<!doctype html>
   <div id="toast"></div><dialog id="modal"></dialog><main></main><script type="module">
   import {creative} from '/creative.js'
   function composer(_,submit){
    const box=document.createElement('div')
    box.append(document.createElement('textarea'))
    window.submit=()=>submit('Change the music at 1:20')
    return box
   }
   await creative(document.querySelector('main'),{project:{id:'film'},account:{}},composer)
   </script>`})
  if(u.pathname==='/api/media'){
   if(request.method()==='POST')requests.push(request.postDataJSON())
   return route.fulfill({json:state})
  }
  if(!/^\/[a-z-]+\.js$/.test(u.pathname))return route.abort()
  return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../web'+u.pathname,import.meta.url))})
 })
 await page.goto('https://revision.invalid/')
 const version=page.locator('.cr-version')
 await version.waitFor()
 const selected=()=>page.locator('[data-pick][aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>n.closest('[data-source]')?.getAttribute('data-source')))
 assert.deepEqual(await selected(),['one','two'])
 assert.match(await page.locator('.cr-note').innerText(),/Weekly film.*cover.*drafts.*saved research/)
 await page.locator('[data-mode=image]').click()
 assert.deepEqual(await selected(),[])
 await page.locator('[data-mode=auto]').click()
 assert.deepEqual(await selected(),['one','two'])
 await version.selectOption('stale')
 assert.deepEqual(await selected(),[])
 await assert.rejects(page.evaluate(()=>window.submit()),/Choose sources/)
 assert.equal(requests.length,0)
 await version.selectOption('earlier')
 assert.deepEqual(await selected(),['three'])
 await page.locator('[data-source=one] [data-pick]').click()
 await page.evaluate(()=>window.submit())
 assert.equal(requests.length,1)
 const edit=record(requests[0])
 assert.equal(edit.parentId,'earlier')
 assert.equal(edit.fresh,false)
 assert.deepEqual(edit.sourceIds,['three','one'])
 for(const name of ['youtube','studioGrant','handoffs','workflow','workflowId'])assert.ok(!(name in edit))
 await version.selectOption('')
 assert.deepEqual(await selected(),[])
 await page.evaluate(()=>window.submit())
 assert.equal(record(requests[1]).parentId,'')
 assert.equal(record(requests[1]).fresh,true)

 const render={id:'render',kind:'video',createdAt:item.createdAt}
 const running={...state,items:[{...render,status:'running'},...state.items]}
 const finished={...state,items:[{...render,status:'complete'},...state.items]}
 const media='https://revision.invalid/api/media'
 const stop=page.getByRole('button',{name:'Stop',exact:true})
 const youtube=page.getByRole('button',{name:'YouTube',exact:true})
 await page.clock.install({time:0})
 await page.clock.pauseAt(60_000)
 await page.route(media+'*',route=>route.fulfill({json:route.request().method()==='GET'?running:finished}))
 for(const inFlight of [false,true]){
  await page.reload()
  await stop.waitFor()
  assert.equal(await youtube.isDisabled(),true)
  assert.equal(await version.inputValue(),'latest')
  const release=Promise.withResolvers<void>()
  if(inFlight){
   // Keep the poll's running snapshot until the settings save has finished.
   await page.route(media+'?*',async route=>{
    await release.promise
    await route.fulfill({json:running})
   },{times:1})
   const started=page.waitForRequest(media+'?*')
   await page.clock.fastForward(2000)
   await started
  }
  await page.getByRole('button',{name:'Image model and key'}).click()
  await page.getByRole('button',{name:'Save image providers'}).click()
  await page.getByText('Image providers saved').waitFor()
  if(inFlight){
   const stale=page.waitForResponse(media+'?*')
   release.resolve()
   await (await stale).finished()
  }else await page.clock.fastForward(2000)
  await stop.waitFor({state:'detached'})
  assert.equal(await youtube.isEnabled(),true)
  assert.equal(await version.inputValue(),'render')
  console.log('Render completed by settings save '+(inFlight?'during':'before')+' the poll passed')
 }
 assert.deepEqual(errors,[])
 console.log('Revision source selection, mode changes, stale files and independent approvals passed')
}finally{await browser.close()}
