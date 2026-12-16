// Real browser, synthetic samples. No microphone or external network access.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {record} from './fixture-data.mts'
import {chromium} from 'playwright-core'

declare global { interface Window { micStarts: number } }

const browser=await chromium.launch({channel:'chrome',headless:true})
try {
 const context=await browser.newContext({serviceWorkers:'block'})
 const page=await context.newPage()
 page.setDefaultTimeout(4000)
 const errors: string[]=[],requests: unknown[]=[]
 page.on('pageerror',e=>errors.push(e.message))
 let prefs={
  config:{language:'auto',preferred:'en-GB, ar',model:'fixture.bin',hold:'Ctrl+Shift+Space',toggle:'Alt+Shift+D',cleanup:'verbatim',dictionary:'',snippets:'',literal:false},
  project:{provider:'',dictionary:'',snippets:'',editor:''},providers:{},editors:{local:'Local server'},
  installed:true,enginePath:'/fixture/whisper-cli',selectedEngine:false,modelReady:true,localOnly:true,native:true
 }
 const project={kind:'creative',id:'c',name:'Demo'}
 await context.route('**/*',async route=>{
  const request=route.request(),{pathname,origin}=new URL(request.url())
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
  if(pathname==='/api/voice'){
   const data=record(request.postDataJSON()||{})
   if(data.op){requests.push(data);assert.equal(data.projectId,'c')}
   if(data.op==='save') {
    Object.assign(prefs, {config:record(data.config),project:record(data.project)})
   }
   if(data.op==='transcribe'){
    assert.ok(typeof data.pcm==='string' && data.pcm.length>0)
    return route.fulfill({json:{text:'Around one minute twenty, blue, scratch that, green'}})
   }
   if(data.op==='edit')return route.fulfill({json:{text:'At 01:20, choose green.'}})
   return route.fulfill({json:prefs})
  }
  if(pathname==='/secure.css')return route.fulfill({contentType:'text/css',body:readFileSync(new URL('../web/secure.css',import.meta.url))})
  if(!/^\/(voice|voice-text|ui|icons|transport|studio-grant)\.js$/.test(pathname))return route.abort()
  return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../web'+pathname,import.meta.url))})
 })
 await page.addInitScript(()=>{
  const track={stop(){}}
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{
   window.micStarts=(window.micStarts||0)+1
   return {getTracks:()=>[track],getAudioTracks:()=>[track]}
  }}})
  class FixtureAudioContext {
   sampleRate=16000
   async resume(){}
   async close(){}
   createMediaStreamSource(){return {connect(){}}}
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
 assert.deepEqual(errors,[])
 console.log('Dictation preview, shortcuts, contextual edits, local suggestion, undo, revision drift and secret-field checks passed.')
} finally {await browser.close()}
