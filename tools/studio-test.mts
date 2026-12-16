// node tools/studio-test.mts requires local Chrome (or HARNESS_TEST_BROWSER).
// Every request from this disposable context is intercepted. Studio is a
// synthetic HTML fixture at the expected origin, never the live service.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright-core'
import test from 'node:test'

import {runInNewContext} from 'node:vm'
import {record, stringField} from './fixture-data.mts'

declare global {
  interface Window {
    mode: string
    log: {
      save: number
      publish: number
      upload?: number
      visibility?: string
      closed?: boolean
    }
  }
}

const source=readFileSync(new URL('../extension/studio.js',import.meta.url),'utf8')
const script=stringField(runInNewContext(source+'\nstudioStep.toString()'))
const channel='UC'+'a'.repeat(22),job='local-fixture'
const url='https://studio.youtube.com/channel/'+channel
const uploadUrl=url+'/videos/upload?d=ud'
const draftUrl=uploadUrl+'&udvid=ABCDEFGHIJK'
const video=Buffer.from('synthetic media, no external files')
const thumbnail=Buffer.from('synthetic image')
const hash=(buf: Buffer)=>createHash('sha256').update(buf).digest('hex')
const meta={
  title:'A short walk',description:'Footage from the ridge.',tags:['hike','walk'],visibility:'Unlisted',
  kids:false,altered:true,videoBytes:video.length,thumbnailBytes:thumbnail.length,
  videoHash:hash(video),thumbnailHash:hash(thumbnail)
}

const html=`<!doctype html><html lang="en"><head><style>
  tp-yt-paper-dialog,ytcp-chip-bar,ytcp-chip,#textbox,ytcp-thumbnail-uploader img {display:block;min-height:18px}
  tp-yt-paper-radio-button {display:block;padding:6px}
  ytcp-uploads-dialog,ytcp-video-share-dialog {display:contents}
</style></head>
<body>
<ytcp-header><button id="avatar-btn" aria-label="Google Account: Fixture operator">Account</button></ytcp-header>
<ytcp-navigation-drawer><a href="/channel/${channel}/videos">Content</a></ytcp-navigation-drawer>
<button id="create-icon">Create</button>
<div id="mount"></div>
<script>
const $=s=>document.querySelector(s),mount=$('#mount')
const log=window.log={save:0,publish:0,clicks:0}
$('#create-icon').onclick=()=>{
  mount.innerHTML='<ytcp-text-menu><tp-yt-paper-item id="text-item-0">Upload videos</tp-yt-paper-item></ytcp-text-menu>'
  $('#text-item-0').onclick=()=>{
    if(window.mode==='upload-route')history.pushState({},'',location.pathname+'/videos/upload?d=ud')
    mount.innerHTML='<ytcp-uploads-dialog><tp-yt-paper-dialog><ytcp-uploads-file-picker><input type="file" accept="video/*"></ytcp-uploads-file-picker></tp-yt-paper-dialog></ytcp-uploads-dialog>'
    $('input').onchange=e=>{
      if(window.mode==='upload-route')history.replaceState({},'',location.href+'&udvid=ABCDEFGHIJK')
      log.upload=e.target.files[0].size
      wizard()
    }
  }
}
const radio=(n,t,checked=false)=>'<tp-yt-paper-radio-button name="'+n+'" role="radio" aria-checked="'+checked+'">'+t+'</tp-yt-paper-radio-button>'
function wizard(){
  $('tp-yt-paper-dialog').innerHTML='<ytcp-video-info><a href="https://youtu.be/ABCDEFGHIJK">Video URL</a></ytcp-video-info><section></section>'
  const root=$('section')
  root.innerHTML='<div id="step-badge-0" aria-selected="true">Details</div>'+
    '<ytcp-social-suggestions-textbox id="title-textarea"><div id="textbox" role="textbox" contenteditable="true">Harness</div></ytcp-social-suggestions-textbox>'+
    '<ytcp-social-suggestions-textbox id="description-textarea"><div id="textbox" role="textbox" contenteditable="true"></div></ytcp-social-suggestions-textbox>'+
    '<ytcp-thumbnail-uploader><input type="file" accept="image/jpeg"></ytcp-thumbnail-uploader>'+
    '<div id="made-for-kids-group">'+radio('VIDEO_MADE_FOR_KIDS_MFK','Yes')+radio('VIDEO_MADE_FOR_KIDS_NOT_MFK','No')+'</div>'+
    '<button id="toggle-button">Show more</button><aside></aside><button id="next-button">Next</button>'
  $('ytcp-thumbnail-uploader input').onchange=e=>{
    log.cover=e.target.files[0].size
    const img=new Image()
    img.src='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
    $('ytcp-thumbnail-uploader').append(img)
  }
  $('#toggle-button').onclick=()=>{
    $('aside').innerHTML='<div id="ai-disclosure">'+radio('VIDEO_GEN_AI_DISCLOSURE_YES','Yes')+radio('VIDEO_GEN_AI_DISCLOSURE_NO','No')+'</div>'+
      '<ytcp-chip-bar><input id="text-input" placeholder="Add tag"></ytcp-chip-bar>'
    $('#text-input').onkeydown=e=>{
      if(e.key!=='Enter')return
      const chip=document.createElement('ytcp-chip')
      chip.textContent=e.target.value
      $('ytcp-chip-bar').append(chip)
      e.target.value=''
    }
  }
  root.onclick=e=>{
    const target=e.target
    if(target.matches('[role=radio]')){
      if(target.getAttribute('name')==='PUBLIC')log.publish++
      if(window.mode==='unresponsive')return
      if(window.mode!=='conflict'||target.getAttribute('name')!=='UNLISTED') {
        for(const old of target.parentElement.querySelectorAll('[role=radio]'))old.setAttribute('aria-checked','false')
      }
      target.setAttribute('aria-checked','true')
    }
    if(target.id==='next-button') {
      const i=++log.clicks
      if(i===1){
        log.title=$('#title-textarea #textbox').innerText
        log.description=$('#description-textarea #textbox').innerText
        log.tags=[...document.querySelectorAll('ytcp-chip')].map(x=>x.textContent)
        log.audience=$('#made-for-kids-group [aria-checked=true]').getAttribute('name')
        log.ai=$('#ai-disclosure [aria-checked=true]').getAttribute('name')
      }
      if(i<3) {
        root.innerHTML='<div id="step-badge-'+i+'" aria-current="step">Step</div><button id="next-button">Next</button>'
        return
      }
      root.innerHTML='<div id="step-badge-3" aria-current="step">Visibility</div>'+
        '<div id="privacy">'+radio('PUBLIC','Public',true)+radio('PRIVATE','Private')+radio('UNLISTED','Unlisted')+
        (window.mode==='duplicate'?radio('UNLISTED','Unlisted'):'')+'</div>'+
        '<button id="done-button">'+(window.mode==='publish'?'Publish':'Save')+'</button>'
    }
    if(target.id==='done-button'){
      const visibility=$('#privacy [aria-checked=true]').getAttribute('name')
      if(window.mode==='upload-route')log.visibility=visibility
      if(visibility!=='UNLISTED'||target.innerText!=='Save')log.publish++
      log.save++
      if(window.mode==='pending')return
      const result=window.mode==='wrong-link'?'ZZZZZZZZZZZ':'ABCDEFGHIJK'
      mount.innerHTML='<ytcp-video-share-dialog><tp-yt-paper-dialog>'+
        (window.mode==='no-visibility'?'<h2>Unlisted</h2>':
          '<div id="visibility">'+(window.mode==='different'?'Private':'Visibility: Unlisted')+'</div>')+
        (window.mode==='public-text'?'<p>The video is Public</p>':'')+
        '<a href="https://youtu.be/'+result+'">Video link</a><button id="close-button">Close</button></tp-yt-paper-dialog></ytcp-video-share-dialog>'
      $('#close-button').onclick=()=>{log.closed=true;mount.replaceChildren()}
    }
  }
}
</script></body></html>`

test('Studio UI adapter in an isolated Chrome execution world',async t=>{
  const browser=await chromium.launch(process.env.HARNESS_TEST_BROWSER?
    {executablePath:process.env.HARNESS_TEST_BROWSER,headless:true}:{channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const context=await browser.newContext({serviceWorkers:'block'})
  let rejected=0
  await context.route('**/*',route=>{
    if(route.request().url()===url && route.request().isNavigationRequest())
      return route.fulfill({body:html,contentType:'text/html'})
    rejected++
    return route.abort()
  })
  const page=await context.newPage(),cdp=await context.newCDPSession(page)
  const errors: string[]=[]
  page.on('pageerror',err=>errors.push(err.message))
  async function setup(mode='normal'){
    await page.goto(url)
    await page.evaluate(m=>window.mode=m,mode)
    const tree=await cdp.send('Page.getFrameTree')
    const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:tree.frameTree.frame.id,worldName:'fixture'})
    const call=async(op: string,payload: Record<string,unknown>=meta,who=channel,until=Date.now()+120000)=>{
      const r=await cdp.send('Runtime.callFunctionOn',{
        executionContextId,functionDeclaration:script,
        arguments:[who,job,op,payload,until].map(value=>({value})),awaitPromise:true,returnByValue:true
      })
      assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails))
      return record(r.result.value)
    }
    const begin=async()=>{
      assert.equal(page.url(),url)
      assert.equal((await call('probe')).state,'ok')
      assert.equal((await call('start')).state,'working')
      assert.equal((await call('start')).state,'working')
      if(mode==='upload-route')assert.equal(page.url(),uploadUrl)
      assert.equal((await call('start')).state,'ok')
    }
    const transfer=async(buf=video)=>{
      await begin()
      for(const [kind,file] of [['video',buf],['thumbnail',thumbnail]] as const) {
        for(let offset=0;offset<file.length;offset+=8){
          const data=file.subarray(offset,offset+8).toString('base64')
          assert.equal((await call('chunk',{kind,data,offset})).state,'ok')
        }
      }
      const staged=await call('stage')
      if(mode==='upload-route')assert.equal(page.url(),draftUrl)
      return staged
    }
    const finish=async()=>{
      assert.equal((await transfer()).state,'ok')
      for(let i=0;i<25;i++){
        const r=await call('advance')
        if(r.state!=='working')return r
      }
      return {state:'waiting'}
    }
    return {begin,transfer,call,finish}
  }
  await t.test('metadata, declarations, attachment, Unlisted and matching receipt',async()=>{
    const {finish}=await setup()
    assert.deepEqual(await finish(),{state:'saved',videoId:'ABCDEFGHIJK'})
    assert.deepEqual(await page.evaluate(()=>window.log),{
      save:1,publish:0,clicks:3,upload:video.length,cover:thumbnail.length,title:meta.title,
      description:meta.description,tags:meta.tags,audience:'VIDEO_MADE_FOR_KIDS_NOT_MFK',ai:'VIDEO_GEN_AI_DISCLOSURE_YES',closed:true
    })
  })
  await t.test('Studio history transitions from dashboard to uploader to matching draft permit one Unlisted Save',async()=>{
    const {finish}=await setup('upload-route')
    assert.deepEqual(await finish(),{state:'saved',videoId:'ABCDEFGHIJK'})
    const log=await page.evaluate(()=>window.log)
    assert.equal(log.save,1)
    assert.equal(log.visibility,'UNLISTED')
    assert.equal(log.publish,0)
  })
  for(const [change,route] of [
    ['changed channel',draftUrl.replace(channel,'UC'+'b'.repeat(22))],
    ['unexpected query',draftUrl+'&unexpected=1'],
    ['mismatched udvid',draftUrl.replace('ABCDEFGHIJK','ZZZZZZZZZZZ')]
  ] as const){
    await t.test('Studio uploader blocks '+change+' before Save',async()=>{
      const {transfer,call}=await setup('upload-route')
      assert.equal((await transfer()).state,'ok')
      await page.evaluate(next=>history.replaceState({},'',next),route)
      assert.equal(page.url(),route)
      assert.equal((await call('advance')).state,'blocked')
      const log=await page.evaluate(()=>window.log)
      assert.equal(log.save,0)
      assert.equal(log.publish,0)
    })
  }
  await t.test('different channel, sign-in and altered declarations block before upload',async()=>{
    const {call}=await setup()
    assert.equal((await call('probe',{},'UC'+'b'.repeat(22))).state,'blocked')
    assert.equal((await call('probe')).state,'ok')
    assert.equal((await call('start',{...meta,kids:undefined})).state,'blocked')
    assert.equal((await call('start',{...meta,visibility:'Public'})).state,'blocked')
    await page.evaluate(()=>{const el=document.createElement('input');el.type='password';document.body.append(el)})
    assert.equal((await call('start')).state,'blocked')
    assert.equal(await page.evaluate(()=>window.log.upload),undefined)
  })
  await t.test('a matching URL alone or a hidden drawer does not prove the active channel',async()=>{
    const {call}=await setup()
    await page.locator('ytcp-navigation-drawer').evaluate(el=>el.setAttribute('hidden',''))
    assert.equal((await call('probe')).state,'blocked')
    await page.locator('ytcp-navigation-drawer').evaluate(el=>el.remove())
    assert.equal((await call('probe')).state,'blocked')
    assert.equal((await call('start')).state,'blocked')
  })
  await t.test('changing the account since approval blocks start without disclosing either label',async()=>{
    const {call}=await setup()
    assert.deepEqual(await call('probe'),{state:'ok'})
    await page.locator('#avatar-btn').evaluate(el=>el.setAttribute('aria-label','Google Account: Replacement'))
    const result=await call('start')
    assert.equal(result.state,'blocked')
    assert.doesNotMatch(JSON.stringify(result),/Fixture operator|Replacement/)
    assert.equal(await page.locator('#text-item-0').count(),0)
  })
  await t.test('a visible channel ID suffices when Studio has no account label',async()=>{
    const {finish}=await setup()
    await page.locator('ytcp-header').evaluate(el=>el.remove())
    assert.deepEqual(await finish(),{state:'saved',videoId:'ABCDEFGHIJK'})
  })
  await t.test('changed file hash prevents upload',async()=>{
    const {transfer}=await setup()
    const bad=Buffer.from(video);bad.writeUInt8(bad.readUInt8(0)^1,0)
    assert.equal((await transfer(bad)).state,'blocked')
    assert.equal(await page.evaluate(()=>window.log.upload),undefined)
  })
  await t.test('expired grant never attaches a file',async()=>{
    const {begin,call}=await setup()
    await begin()
    assert.equal((await call('chunk',{kind:'video',data:video.toString('base64'),offset:0},channel,Date.now()-1000)).state,'blocked')
    assert.equal((await call('stage')).state,'blocked')
    assert.equal(await page.evaluate(()=>window.log.upload),undefined)
  })
  await t.test('cancelling and out-of-order chunks terminate the transfer',async()=>{
    const {begin,call}=await setup()
    await begin()
    assert.equal((await call('chunk',{kind:'video',offset:9,data:'Yg=='})).state,'blocked')
    assert.equal((await call('stage')).state,'blocked')
    const next=await setup()
    await next.begin()
    assert.equal((await next.call('abort')).state,'ok')
    assert.equal((await next.call('stage')).state,'blocked')
  })
  await t.test('a different channel before Save aborts',async()=>{
    const {call,transfer}=await setup()
    await transfer()
    for(let i=0;i<24 && !await page.locator('#done-button').count();i++)await call('advance')
    assert.equal(await page.locator('#done-button').count(),1)
    await page.evaluate(()=>history.replaceState({},'',location.pathname.replace(/a+$/,'b'.repeat(22))))
    assert.equal((await call('advance')).state,'blocked')
    assert.equal(await page.evaluate(()=>window.log.save),0)
  })
  for (const change of ['missing drawer','conflicting drawer','different account']){
    await t.test(change+' before Save aborts with an unchanged URL',async()=>{
      const {call,transfer}=await setup()
      await transfer()
      for(let i=0;i<24 && !await page.locator('#done-button').count();i++)await call('advance')
      assert.equal(await page.locator('#done-button').count(),1)
      const drawer=page.locator('ytcp-navigation-drawer')
      if(change==='missing drawer')await drawer.evaluate(el=>el.remove())
      if(change==='conflicting drawer')await drawer.locator('a').evaluate(el=>el.setAttribute('channel-id','UC'+'b'.repeat(22)))
      if(change==='different account')await page.locator('#avatar-btn').evaluate(el=>el.setAttribute('aria-label','Google Account: Replacement'))
      assert.equal((await call('advance')).state,'blocked')
      assert.equal(await page.evaluate(()=>window.log.save),0)
    })
  }
  await t.test('visibility must stay unchanged before Save',async()=>{
    const {call,transfer}=await setup()
    await transfer()
    for(let i=0;i<24 && !await page.locator('#done-button').count();i++)await call('advance')
    assert.equal((await call('advance')).state,'working')
    assert.equal((await call('advance')).state,'working')
    await page.locator('[name=PUBLIC]').evaluate(el=>el.setAttribute('aria-checked','true'))
    assert.equal((await call('advance')).state,'blocked')
    assert.equal(await page.evaluate(()=>window.log.save),0)
  })
  await t.test('real user input takes control of the wizard',async()=>{
    const {call,transfer}=await setup()
    assert.equal((await transfer()).state,'ok')
    await page.locator('#title-textarea #textbox').click()
    assert.equal((await call('advance')).state,'blocked')
    assert.equal(await page.evaluate(()=>window.log.save),0)
  })
  for(const mode of ['publish','duplicate','conflict','wrong-link','different','public-text','no-visibility','pending']){
    await t.test(mode+' never confirms success or retries Save',async()=>{
      const {finish}=await setup(mode)
      assert.equal((await finish()).state,mode==='pending'?'waiting':'blocked')
      const log=await page.evaluate(()=>window.log)
      assert.equal(log.publish,0)
      assert.equal(log.save,['wrong-link','different','public-text','no-visibility','pending'].includes(mode)?1:0)
      assert.equal(log.closed,undefined)
    })
  }
  assert.equal(rejected,0)
  assert.deepEqual(errors,[])
})
