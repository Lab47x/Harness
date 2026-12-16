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
 const workflows=[{id:'weekly',name:'Weekly film',kind:'video',prompt:'Weekly film'}]
 const state={projectId:'film',imageLocalOnly:false,ffmpeg:true,imageProviders:[],sources,workflows,items:[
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
   window.runtime={EventsOn(name,fn){
    const notify=()=>fn('film')
    window.addEventListener(name,notify)
    return ()=>window.removeEventListener(name,notify)
   }}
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
 const scheduled={...render,id:'scheduled'}
 const replaced={...state,items:[{...scheduled,status:'running'},...finished.items]}
 const bothFinished={...state,items:[{...scheduled,status:'complete'},...finished.items]}
 const media='https://revision.invalid/api/media'
 // Inspect the underlying controls even while the settings dialog is modal.
 const stop=page.locator('[data-do=cr-stop]')
 const youtube=page.locator('[data-do=cr-youtube]')
 const saved=page.getByText('Image providers saved')
 await page.clock.install({time:0})
 await page.clock.pauseAt(60_000)
 let snapshot=running
 await page.route(media+'*',route=>route.fulfill({json:snapshot}))
 async function startRender(){
  snapshot=running
  await page.reload()
  await stop.waitFor()
  assert.equal(await youtube.isDisabled(),true)
  assert.equal(await version.inputValue(),'latest')
 }
 async function saveSettings(){
  await page.getByRole('button',{name:'Image model and key'}).click()
  await page.getByRole('button',{name:'Save image providers'}).click()
 }
 async function holdResponse(url:string,body:typeof running=running){
  const release=Promise.withResolvers<void>(),intercepted=Promise.withResolvers<void>()
  await page.route(url,async route=>{
   intercepted.resolve()
   await release.promise
   await route.fulfill({json:body})
  },{times:1})
  // Wait for this handler to own the request before installing another
  // handler for the same URL, even when Chromium emits both events together.
  const started=Promise.all([page.waitForRequest(url),intercepted.promise])
  return {started,async respond(){
   const stale=page.waitForResponse(url)
   release.resolve()
   await (await stale).finished()
  }}
 }
 async function expectFinished(id:string){
  await stop.waitFor({state:'detached'})
  assert.equal(await youtube.isEnabled(),true)
  assert.equal(await version.inputValue(),id)
 }
 async function expectReplacement(){
  await page.locator('[data-entry=scheduled] [data-do=cr-stop]').waitFor()
  assert.equal(await stop.count(),1)
  assert.equal(await youtube.isDisabled(),true)
  snapshot=bothFinished
  await page.clock.fastForward(2000)
  await expectFinished('scheduled')
 }
 for(const inFlight of [false,true]){
  for(const next of [finished,replaced]){
   await startRender()
   const poll=inFlight?await holdResponse(media+'?*'):null
   if(poll){
    await page.clock.fastForward(2000)
    await poll.started
   }
   snapshot=next
   await saveSettings()
   await saved.waitFor()
   if(poll)await poll.respond()
   if(next===replaced)await expectReplacement()
   else await expectFinished('render')
  }
 }
 // The poll finishes A while the POST still carries the old running snapshot.
 await startRender()
 const save=await holdResponse(media)
 await saveSettings()
 await save.started
 snapshot=finished
 await page.clock.fastForward(2000)
 await expectFinished('render')
 await save.respond()
 await saved.waitFor()
 await expectFinished('render')
 await page.evaluate(()=>window.submit())

 // A save overlaps two polls. The second poll returns A complete while
 // the readback of the newly scheduled job B is still in flight.
 await startRender()
 const spanning=await holdResponse(media,replaced)
 await saveSettings()
 await spanning.started
 const progress={...running,items:[{...render,status:'running',step:'Finishing video'},...state.items]}
 await page.route(media+'?*',route=>route.fulfill({json:progress}),{times:1})
 await page.clock.fastForward(2000)
 await page.locator('.cr-working').filter({hasText:'Finishing video'}).waitFor()
 const old=await holdResponse(media+'?*',finished)
 await page.clock.fastForward(2000)
 await old.started
 const current=await holdResponse(media+'?*',replaced)
 await spanning.respond()
 await current.started
 await old.respond()
 await current.respond()
 await saved.waitFor()
 await expectReplacement()

 // The job notification can arrive during a save, including when the
 // user has already dismissed the corresponding dialog.
 for(const action of ['settings','dismiss-settings','save-workflow','delete-workflow']){
  snapshot=finished
  await page.reload()
  await version.waitFor()
  const delayed=await holdResponse(media,finished)
  if(action.endsWith('workflow')){
   await page.click('[data-do=cr-workflows]')
   if(action==='save-workflow'){
    await page.click('[data-do=new-workflow]')
    await page.fill('dialog [name=name]','Draft')
    await page.fill('dialog [name=prompt]','Assemble the footage')
   }else await page.click('[data-do=delete-template]')
   await page.click('dialog [type=submit]')
  }else await saveSettings()
  await delayed.started
  if(action!=='settings')await page.keyboard.press('Escape')
  snapshot=replaced
  const notified=await holdResponse(media+'?*',replaced)
  await page.evaluate(()=>window.dispatchEvent(new Event('harness:creative-started')))
  await notified.started
  await delayed.respond()
  if(action==='settings')await saved.waitFor()
  await notified.respond()
  await expectReplacement()
  assert.equal(await page.locator('dialog[open]').count(),0)
 }

 // A scheduled task can take over after the last poll but before Stop reaches Go.
 await startRender()
 snapshot=replaced
 const stopping=page.waitForRequest(media)
 await stop.click()
 assert.deepEqual((await stopping).postDataJSON(),{action:'stop',itemId:'render',projectId:'film'})
 await expectReplacement()
 console.log('Settings and poll response order, replacement job progress and targeted Stop passed')
 assert.deepEqual(errors,[])
 console.log('Revision source selection, mode changes, stale files and independent approvals passed')
}finally{await browser.close()}
