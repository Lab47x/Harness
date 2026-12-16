// Real browser, synthetic samples. No microphone or external network access.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {record} from './fixture-data.mts'
import {chromium} from 'playwright-core'

declare global { interface Window { micStarts: number; blurOnResume?: boolean; connections: number } }

const browser=await chromium.launch({channel:'chrome',headless:true})
try {
 const context=await browser.newContext({serviceWorkers:'block'})
 const page=await context.newPage()
 page.setDefaultTimeout(4000)
 const errors: string[]=[],requests: unknown[]=[]
 const personal=Promise.withResolvers<void>()
 page.on('pageerror',e=>errors.push(e.message))
 let prefs={
  config:{language:'auto',preferred:'en-GB, ar',model:'fixture.bin',hold:'Ctrl+Shift+Space',toggle:'Alt+Shift+D',cleanup:'verbatim',dictionary:'',snippets:'',literal:false},
  project:{provider:'',dictionary:'',snippets:'',editor:''},providers:{},editors:{local:'Local server'},
  installed:true,enginePath:'/fixture/whisper-cli',selectedEngine:false,modelReady:true,localOnly:true,native:true
 }
 const project={kind:'creative',id:'c',name:'Demo'}
 await context.route('**/*',async route=>{
  const request=route.request(),{pathname,origin,searchParams}=new URL(request.url())
  if(origin!=='https://voice.test')throw Error('external request')
  if(pathname==='/')return route.fulfill({contentType:'text/html',body:`
   <!doctype html><link rel="stylesheet" href="/secure.css">
   <div id="toast"></div><dialog id="modal"></dialog><main></main>
   <textarea id="prompt" data-voice-context="v1">Intro</textarea>
   <input name="token"><script type="module">
   import {initVoice,renderVoice} from "./voice.js"
   window.currentProject=${JSON.stringify(project)}
   await initVoice()
   await renderVoice(document.querySelector("main"),window.currentProject)
   </script>`})
  if(pathname==='/api/reviews')return route.fulfill({json:{items:[],policies:{},grants:{}}})
  if(pathname==='/api/voice'){
   const data=record(request.postDataJSON()||{})
   if(data.op)requests.push(data)
   if(!data.op&&searchParams.get('projectId')==='cloud')return route.fulfill({json:{
    ...prefs,localOnly:false,project:{...prefs.project,provider:'remote'},providers:{remote:'Remote'}
   }})
   if(!data.op&&!searchParams.get('projectId'))return route.fulfill({json:{
    ...prefs,project:{...prefs.project,editor:''},editors:{}
   }})
   if(data.op==='save') {
    Object.assign(prefs, {config:record(data.config),project:record(data.project)})
   }
   if(data.op==='transcribe'){
    assert.ok(typeof data.pcm==='string' && data.pcm.length>0)
    if(data.projectId==='')await personal.promise
    return route.fulfill({json:{text:'Around one minute twenty, blue, scratch that, green'}})
   }
   if(data.op==='edit')return route.fulfill({json:{text:'At 01:20, choose green.'}})
   return route.fulfill({json:prefs})
  }
  if(pathname==='/secure.css')return route.fulfill({contentType:'text/css',body:readFileSync(new URL('../web/secure.css',import.meta.url))})
  if(!/^\/(reviews|voice|voice-text|ui|icons|transport|studio-grant)\.js$/.test(pathname))return route.abort()
  return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../web'+pathname,import.meta.url))})
 })
 await page.addInitScript(()=>{
  const track={stop(){}}
  window.connections=0
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{
   window.micStarts=(window.micStarts||0)+1
   return {getTracks:()=>[track],getAudioTracks:()=>[track]}
  }}})
  class FixtureAudioContext {
   sampleRate=16000
   async resume(){if(window.blurOnResume)window.dispatchEvent(new Event('blur'))}
   async close(){}
   createMediaStreamSource(){window.connections++;return {connect(){}}}
   createScriptProcessor(){
    return {
     onaudioprocess(_event: {inputBuffer: {getChannelData(): Float32Array}}) { throw Error('Missing audio handler') },
     connect(){this.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(4096).fill(.1)}})},
     disconnect(){}
    }
   }
  }
  Object.assign(window,{AudioContext:FixtureAudioContext})
 })
 await page.goto('https://voice.test/')
 await page.selectOption('[name=cleanup]','smart')
 await page.selectOption('[name=editor]','local')
 assert.equal(await page.locator('[data-preview]').textContent(),'Around 01:20, change green.')
 await page.click('button[type=submit]')
 await page.getByText('Dictation settings saved.').waitFor({state:'attached'})
 const prompt=page.locator('#prompt')
 const action=(op: string)=>page.locator('[data-speech='+op+']')
 await prompt.focus()
 await prompt.press('End')
 await page.keyboard.press('Alt+Shift+d')
 await action('stop').click()
 await action('edit').click()
 await action('apply').waitFor()
 assert.equal(await prompt.inputValue(),'Intro Around 01:20, green.')
 assert.equal(record(requests.at(-1)).text,'Around 01:20, green.')
 await action('apply').click()
 assert.equal(await prompt.inputValue(),'Intro At 01:20, choose green.')
 await action('undo').click()
 assert.equal(await prompt.inputValue(),'Intro')
 await prompt.focus()
 await page.keyboard.down('Control')
 await page.keyboard.down('Shift')
 await page.keyboard.down('Space')
 await action('stop').waitFor()
 await prompt.evaluate(node=>node.setAttribute('data-voice-context','v2'))
 await page.keyboard.up('Space')
 await page.keyboard.up('Shift')
 await page.keyboard.up('Control')
 await page.getByText(/The field changed/).waitFor({state:'attached'})
 assert.equal(await prompt.inputValue(),'Intro')
 await page.focus('[name=token]')
 await page.keyboard.press('Alt+Shift+d')
 assert.equal(await page.evaluate(()=>window.micStarts),2)
 assert.deepEqual(requests.map(x=>record(x).op),['save','transcribe','edit','transcribe'])
 assert.ok(requests.every(x=>record(x).projectId==='c'))
 // The review picker is independent of the project in the surrounding shell.
 await page.evaluate(async()=>{
  const {renderReviews}:{renderReviews:unknown}=await import(new URL('/reviews.js',location.href).href)
  const main=document.querySelector('main')
  if(!main||typeof renderReviews!=='function')throw Error('Missing project fixture')
  const shell={id:'cloud',name:'Cloud',kind:'coding',repos:['/fixture']}
  Object.assign(window,{currentProject:shell})
  await renderReviews(main,shell,[shell,{...shell,id:'private',name:'Private'}])
 })
 await page.selectOption('select[name=project]','private')
 await page.click('.rv[data-voice-project=private] [data-rv=start]')
 const field=page.locator('dialog input[name=base]')
 await field.focus()
 await page.keyboard.press('Alt+Shift+d')
 await page.getByText('On device',{exact:true}).waitFor()
 await action('stop').click()
 await action('undo').waitFor()
 assert.equal(record(requests.at(-1)).projectId,'private')
 assert.equal(record(record(requests.at(-1)).project).provider,'')
 await action('undo').click()
 await field.focus()
 await page.keyboard.press('Alt+Shift+d')
 await action('stop').waitFor()
 await field.evaluate(node=>node.closest('form')?.setAttribute('data-voice-project','cloud'))
 await action('stop').waitFor({state:'detached'})
 assert.equal(requests.length,5)
 // Losing focus while audio activation is pending must never connect a source.
 await page.evaluate(()=>{window.blurOnResume=true})
 const connections=await page.evaluate(()=>window.connections)
 await field.focus()
 await page.keyboard.press('Alt+Shift+d')
 await page.waitForFunction(()=>window.micStarts===5)
 await page.locator('.voice-strip').waitFor({state:'detached'})
 assert.equal(await page.evaluate(()=>window.connections),connections)
 assert.equal(requests.length,5)

 // Opening a Personal dialog while the shell records must discard the audio.
 await page.keyboard.press('Escape')
 await page.evaluate(()=>{window.blurOnResume=false})
 await prompt.focus()
 await page.keyboard.press('Alt+Shift+d')
 await page.getByText('OpenAI · Remote',{exact:true}).waitFor()
 await page.evaluate(()=>{
  const modal=document.querySelector('dialog')
  if(!modal)throw Error('Missing shared dialog')
  modal.innerHTML='<input name="query" data-voice-project="">'
  modal.showModal()
 })
 await page.locator('.voice-strip').waitFor({state:'detached'})
 assert.equal(requests.length,5)
 await page.focus('dialog input[name=query]')
 await page.keyboard.press('Alt+Shift+d')
 await page.getByText('On device',{exact:true}).waitFor()
 const transcribing=page.waitForRequest('https://voice.test/api/voice')
 await action('stop').click()
 assert.equal((await transcribing).postDataJSON().projectId,'')
 await page.evaluate(()=>{document.querySelector('dialog')?.close()})
 personal.resolve()
 await page.getByText(/draft is in Dictation for Personal/).waitFor({state:'attached'})
 await page.evaluate(async()=>{
  const {renderVoice}:{renderVoice:unknown}=await import(new URL('/voice.js',location.href).href)
  if(typeof renderVoice!=='function')throw Error('Missing Dictation')
  await renderVoice(document.querySelector('main'),{id:'cloud',name:'Cloud'})
 })
 await page.getByText('Personal drafts',{exact:true}).click()
 assert.equal(await page.locator('[data-draft]').count(),1)
 assert.match(await page.locator('[data-draft]').inputValue(),/green/)
 assert.equal(requests.length,6)
 assert.deepEqual(errors,[])
 console.log('Dictation preview, shortcuts, contextual edits, local suggestion, undo, revision drift and secret-field checks passed.')
} finally {await browser.close()}
