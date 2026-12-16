// Run with node tools/extension-test.mts. No browser, network, account or npm
// install is needed. The worker and each injected function use separate VMs.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import {record, required, stringField} from './fixture-data.mts'

// The VM crosses a serialization boundary. Unknown fields are intentional in
// messages which exercise malformed input and unsupported operations.
type Message = Record<string, unknown>
type Step = (...args: unknown[]) => Promise<unknown>
interface FixturePage {
  text: string
  active: boolean
  location: URL
  password: boolean
  documentId: string
  dashboard?: boolean
  readerStep?: Step
  step?: Step
  override?: Message
}
type TextNode = {nodeType: number, text: string}
type Fixture = ReturnType<typeof fixture>
type Listeners = {
  message: (message: Message, sender: {id:string, url:string}, reply: (value: unknown)=>void) => unknown
  update: (id: number, changes: Message) => void
  remove: (id: number) => void
  replace: (next: number, previous: number) => void
}
type Script = {
  target: {tabId: number, documentIds?: string[]}
  func: {name:string, toString(): string}
  args?: unknown[]
  world: string
}
type Injection = {id:number, doc:string | undefined, mode:string, name:string, args:unknown[]}
const unregistered = (): never => assert.fail('Fixture callback not registered')

const read = (name: string) => readFileSync(new URL('../extension/' + name, import.meta.url), 'utf8')
const manifest = record(JSON.parse(read('manifest.json')))
const workerName = stringField(record(manifest.background).service_worker)
const popupName = stringField(record(manifest.action).default_popup)
const code = '45291.' + 'A'.repeat(52)
const tabId = 7

function fixture(url='http://localhost:3000/preview') {
  const location = new URL(url)
  const page: FixturePage = {text:'Demo heading', active:true, location, password:false, documentId:'document-1'}
  const window = {
    isSecureContext:location.protocol==='https:',
    scrollY:0,
    get top(): object { return this },
    scrollBy({top}: {top:number}) { this.scrollY = Math.max(0, this.scrollY + top) },
    getSelection:() => ({rangeCount:1, isCollapsed:false, getRangeAt:() => ({intersectsNode:() => true})})
  }
  const document = {
    hidden:false, body:{matches:() => false},
    documentElement:{scrollWidth:1200, clientWidth:1000, scrollHeight:2700},
    querySelector:(selector: string) => page.password && selector.includes('input[type=password]') ? {} : null,
    querySelectorAll:(selector: string) => {
      if (page.dashboard && selector.includes('ytcp-navigation-drawer a[')) return [{
        isConnected:true,closest:()=>null,getClientRects:()=>[{}],getBoundingClientRect:()=>({height:30}),
        getAttribute:(name: string)=>name==='href'?location.pathname+'/videos':null
      }]
      if (selector.split(',').includes('#create-icon') && page.dashboard) return [{
        id:'create-icon',innerText:'Create',isConnected:true,closest:()=>null,
        getClientRects:()=>[{}],getBoundingClientRect:()=>({height:40})
      }]
      return selector === 'h1' ? [{}] : []
    },
    createTreeWalker(_body: unknown, _flags: number, filter: {acceptNode(node: TextNode): number}) {
      const nodes = [{nodeType:3, text:page.text}]
      return {nextNode() {
        const node = nodes.pop()
        return node && filter.acceptNode(node) === 1 ? node : null
      }}
    },
    createRange() {
      let selected: TextNode | undefined
      return {
        selectNodeContents(node: TextNode) { selected = node },
        getBoundingClientRect:() => ({width:120,height:20,top:10,bottom:30,left:0,right:120}),
        toString() { return required(selected).text }
      }
    }
  }

  let now = 1700000000000, serial = 0
  const timers = new Map<number, {callback: ()=>void, due:number}>()
  const clock = class extends Date { static override now() { return now } }
  function advance(milliseconds: number) {
    now += milliseconds
    for (const [id,timer] of timers) if (timer.due <= now) {
      timers.delete(id)
      timer.callback()
    }
  }
  const world = vm.createContext({
    window, document, location, Date:clock, innerHeight:900, innerWidth:1000,
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'}),
    Node:{TEXT_NODE:3}, NodeFilter:{FILTER_ACCEPT:1,FILTER_REJECT:2,FILTER_SKIP:3}
  })
  const sent: Message[] = [], injections: Injection[] = []
  const events: Listeners = {message:unregistered, update:unregistered, remove:unregistered, replace:unregistered}
  const listener = <K extends keyof Listeners>(key: K) => ({
    addListener(fn: Listeners[K]) { events[key] = fn }
  })
  const runtime = {
    id:'a'.repeat(32), getURL:(path: string): string => 'chrome-extension://' + runtime.id + '/' + path,
    onMessage:listener('message')
  }
  const chrome = {
    runtime, action:{setBadgeText:async () => {}},
    tabs:{
      onUpdated:listener('update'), onRemoved:listener('remove'), onReplaced:listener('replace'),
      get:async (id: number) => ({id,active:page.active,url:location.href})
    },
    scripting:{async executeScript({target,func,args=[],world:mode}: Script) {
      injections.push({id:target.tabId, doc:target.documentIds?.[0], mode, name:func.name, args})
      if (target.documentIds && target.documentIds[0] !== page.documentId) throw Error('Document detached')
      // Chrome serializes the injected function without the worker's closures.
      const injected: unknown = vm.runInContext('(' + func.toString() + ')', world)
      assert(typeof injected === 'function')
      // The separate Chrome fixture covers the DOM wizard. Exercise the real
      // probe here, then stand in for the wizard response at the boundary.
      const result: unknown=func.name==='readerStep' && args[1]!=='probe' && page.readerStep ?
        await page.readerStep(...args) : func.name==='studioStep' && args[2]!=='probe' && page.step ?
        await page.step(...args) : await injected(...args)
      return [{frameId:0,documentId:page.documentId,result}]
    }}
  }

  let socket: Socket, grant: unknown
  class Socket {
    readonly address: string
    readyState: number
    onopen: ()=>void = unregistered
    onmessage: (event:{data:string})=>Promise<void> = unregistered
    constructor(address: string) {
      this.address = address
      this.readyState = 1
      socket = this
      queueMicrotask(() => this.onopen())
    }
    close() { this.readyState = 3 }
    receive(msg: Message) { return this.onmessage({data:JSON.stringify(msg)}) }
    send(data: string) {
      const msg = record(JSON.parse(data))
      sent.push(msg)
      const reply = (response: Message) => queueMicrotask(() => this.receive(response))
      if (msg.key) reply({action:'connected',origin:location.origin,project:'Demo'})
      if (msg.action === 'allow' || msg.action==='reader-allow') {
        grant = msg.request
        reply({action:'allowed',request:grant,ok:true,until:now+300000,reader:msg.action==='reader-allow',links:msg.links})
      }
      if (msg.action === 'share') reply({action:'shared',request:msg.request,ok:true})
      if (msg.action==='studio-allow') {
        grant=msg.request
        reply({action:'studio-allowed',request:grant,ok:true,channel:msg.channel,until:now+18000000,...page.override})
      }
    }
  }
  const worker = vm.createContext({
    chrome, WebSocket:Socket, URL, Date:clock,
    crypto:{randomUUID:() => '00000000-0000-4000-8000-' + String(++serial).padStart(12,'0')},
    setTimeout(callback: ()=>void,delay: number) { timers.set(++serial,{callback,due:now+delay}); return serial },
    clearTimeout:(id: number) => timers.delete(id), setInterval:() => 0, clearInterval:() => {},
    importScripts(name: string) { vm.runInContext(read(name), worker, {filename:name}) }
  })
  vm.runInContext(read(workerName), worker, {filename:workerName})
  const popup = {id:runtime.id,url:runtime.getURL(popupName)}
  const send = (kind: string,params: Message={}) => new Promise<unknown>(resolve => {
    const accepted = events.message({kind,id:tabId,...params}, popup, resolve)
    assert.equal(accepted,true)
  }).then(record)
  async function pair() {
    assert.equal((await send('pair',{code})).paired,true)
    assert.equal(socket.address,'ws://127.0.0.1:45291/pair')
    assert.deepEqual(sent.at(-1),{key:code.split('.')[1],origin:location.origin})
  }
  const request = (operation: string,extra: Message={}) => socket.receive({
    action:'local',origin:location.origin,grant,request:'operation',operation,...extra
  })
  const readStep = (operation: string,extra: Message={}) => request(operation,{action:'reader',...extra})
  const permitRead = (extra: Message={}) => send('reader-allow',{authorised:true,project:'Demo',site:location.origin,...extra})
  const studio=(operation: string,extra: Message={})=>socket.receive({
    action:'studio',operation,origin:location.origin,channel:location.pathname.split('/')[2],
    job:'JOB_A',request:'REQ_'+(++serial),grant,payload:operation==='abort'?{}:{visibility:'Unlisted'},...extra
  })
  return {events, page, window, sent, injections, pair, send, advance, request, studio,readStep,permitRead,
    receive:(msg: Message) => socket.receive(msg), closed:() => socket.readyState === 3}
}

test('pairing requires the extension popup and a correctly formatted code',async () => {
  assert(Array.isArray(manifest.permissions))
  assert.deepEqual([...manifest.permissions].sort(),['activeTab','scripting'])
  assert.equal(manifest.host_permissions,undefined)
  const f = fixture()
  assert.equal(f.events.message({kind:'pair',code},{id:'other',url:'https://fixture.test'},unregistered),undefined)
  assert.ok((await f.send('pair',{code:'not-a-code'})).error)
  assert.equal(f.sent.length,0)
  await f.pair()
  await f.request('inspect',{grant:'invented'})
  assert.equal(f.sent.length,1)
  assert.equal(f.injections.length,1)
})

test('text requires preview and fresh confirmation, with no automatic sharing',async () => {
  const f = fixture()
  await f.pair()
  const preview = () => f.send('preview',{mode:'selection'})
  const first = await preview()
  assert.equal(first.text,f.page.text)
  f.page.text = 'Changed since preview'
  assert.ok((await f.send('share',{previewId:first.previewId})).error)
  assert.equal(f.sent.length,1)
  const next = await preview()
  assert.ok((await f.send('share',{previewId:next.previewId})).message)
  assert.equal(required(f.sent.at(-1)).text,f.page.text)
  assert.ok((await f.send('share',{previewId:next.previewId})).error)
  for (const sample of ['session data','passcode 123456','٩٨٧٦٥٤','https://fixture.test/?key=abc']) {
    f.page.text = sample
    assert.ok((await preview()).error)
  }
  assert.equal(f.sent.filter(msg => msg.action==='share').length,1)
})

test('private pages and external origins reject local automation',async () => {
  for (const url of ['https://localhost.example.test/', 'http://127.0.0.1/login', 'http://localhost:3000/checkout']) {
    const f = fixture(url)
    await f.pair()
    assert.ok((await f.send('allow')).error)
    assert.equal(f.sent.length,1)
  }
  const f = fixture()
  f.page.password = true
  await f.pair()
  assert.ok((await f.send('preview',{mode:'page'})).error)
  assert.ok((await f.send('allow')).error)
  assert.equal(f.sent.length,1)
})

test('local inspection returns measurements only and accepts direction-only scrolling',async () => {
  const f = fixture()
  await f.pair()
  assert.equal((await f.send('allow')).automation,true)
  await f.request('inspect')
  const {action,ok,report:raw} = required(f.sent.at(-1))
  const report=record(raw)
  assert.equal(action,'layout')
  assert.equal(ok,true)
  assert.equal(report.headings,1)
  assert.equal(report.overflow,true)
  assert.ok(Object.values(report).every(v => ['number','boolean'].includes(typeof v)))
  assert.ok(!JSON.stringify(f.sent).includes(f.page.text))
  await f.request('scroll-down')
  assert.equal(f.window.scrollY,720)
  await f.request('scroll-up')
  assert.equal(f.window.scrollY,0)
  const count = f.injections.length
  for (const op of ['click','text','submit','scroll-down 100','javascript']) await f.request(op)
  await f.request('scroll-down',{origin:'http://localhost:4000'})
  await f.request('inspect',{grant:'invalid'})
  assert.equal(f.injections.length,count)
  for (const call of f.injections) {
    assert.equal(call.id,tabId)
    assert.equal(call.mode,'ISOLATED')
    if (call.name!=='identifyPage') assert.equal(call.doc,f.page.documentId)
  }
})

test('popup and host revocation, expiry and a new private form stop further access',async () => {
  const f = fixture()
  await f.pair()
  for (const event of ['revoke','host','expire','password']) {
    assert.equal((await f.send('allow')).automation,true)
    if (event==='revoke') await f.send('revoke')
    if (event==='host') await f.receive({action:'revoked'})
    if (event==='expire') f.advance(300001)
    if (event==='password') {
      f.page.password = true
      await f.request('scroll-down')
      assert.equal(required(f.sent.at(-1)).action,'revoke')
    }
    assert.equal((await f.send('status')).automation,false)
    const count = f.injections.length
    await f.request('scroll-down')
    assert.equal(f.injections.length,count)
    assert.equal(f.window.scrollY,0)
  }
})

test('navigation, tab replacement and closure invalidate the grant and socket',async () => {
  for (const event of ['update','replace','remove']) {
    const f = fixture()
    await f.pair()
    await f.send('allow')
    if (event==='update') f.events.update(tabId,{status:'loading'})
    if (event==='replace') f.events.replace(tabId+1,tabId)
    if (event==='remove') f.events.remove(tabId)
    assert.equal(f.closed(),true)
    assert.equal((await f.send('status')).paired,false)
    await f.request('scroll-down')
    assert.equal(f.window.scrollY,0)
  }
})

test('a different document at the same origin cannot inherit the grant',async () => {
  const f = fixture()
  await f.pair()
  await f.send('allow')
  f.page.documentId = 'document-2'
  await f.request('scroll-down')
  assert.equal(f.window.scrollY,0)
  assert.equal(required(f.sent.at(-1)).action,'revoke')
  assert.equal((await f.send('status')).automation,false)
})

const channel='UC'+'A'.repeat(22)
const article='https://news.example.test/story'
test('reader needs independent permission for the paired project and a safe document',async()=>{
  for(const route of ['https://studio.youtube.com/','https://mail.example.test/','https://news.example.test/checkout',article+'?ref=extra']){
    const f=fixture(route)
    await f.pair()
    assert.ok((await f.permitRead()).error)
    assert.equal(f.sent.length,1)
  }
  const f=fixture(article)
  await f.pair()
  for(const change of [{authorised:false},{site:'https://other.example.test'},{project:'Other'}]){
    assert.ok((await f.permitRead(change)).error)
  }
  await f.readStep('read')
  assert.equal(f.injections.length,1)
  f.page.password=true
  assert.ok((await f.permitRead()).error)
  assert.equal(f.sent.length,1)
})
test('research worker enforces action scope, evidence limits, document pin and takeover',async()=>{
  const f=fixture(article)
  await f.pair()
  f.page.readerStep=async()=>({text:'The story',path:'/other',raw:'Ignored'})
  assert.equal((await f.permitRead()).readerUntil,1700000300000)
  for(const command of ['submit','click 1','follow 1','find https://example.test','jump 20'])await f.readStep(command)
  await f.request('inspect')
  await f.readStep('read',{grant:'other'})
  assert.equal(f.injections.length,2)
  await f.readStep('read')
  assert.deepEqual(f.sent.at(-1),{action:'reader-report',origin:f.page.location.origin,request:'operation',ok:true,text:'The story'})
  assert.equal(required(f.injections.at(-1)).doc,'document-1')
  assert.equal(required(f.injections.at(-1)).mode,'ISOLATED')
  await f.send('revoke')
  await f.readStep('read')
  assert.equal(f.injections.length,4)
  assert.equal(required(f.injections.at(-1)).name,'forgetReader')
  assert.equal((await f.permitRead({links:true})).links,true)
  await f.readStep('follow 3')
  assert.deepEqual(f.sent.at(-1),{action:'reader-report',origin:f.page.location.origin,request:'operation',ok:true,path:'/other'})
  f.page.documentId='replaced'
  await f.readStep('read')
  assert.equal(required(f.sent.at(-1)).action,'revoke')
})
test('reader expires after five minutes or twelve commands and excludes layout grants',async()=>{
  const f=fixture()
  await f.pair()
  assert.ok((await f.permitRead({links:true})).error)
  await f.permitRead()
  assert.ok((await f.send('allow')).error)
  f.page.readerStep=async()=>({text:'Project'})
  for(let n=0;n<14;n++)await f.readStep('read')
  assert.equal(f.sent.filter(m=>m.action==='reader-report').length,12)
  f.advance(300001)
  assert.equal((await f.send('status')).readerUntil,undefined)
  assert.equal((await f.send('allow')).automation,true)
  assert.ok((await f.permitRead()).error)
})
const dashboard='https://studio.youtube.com/channel/'+channel
const allowStudio=(f: Fixture)=>f.send('studio-allow',{authorised:true,channel})
const studioReply=(f: Fixture)=>required(f.sent.findLast(msg=>msg.action==='studio-reply'))
async function pairedStudio() {
  const f=fixture(dashboard)
  f.page.dashboard=true
  f.page.step=async()=>({state:'ok'})
  await f.pair()
  const paired=await allowStudio(f)
  assert.equal(paired.channel,channel)
  assert.equal(paired.project,'Demo')
  assert.equal(paired.studioUntil,1700000000000+14400000)
  return f
}

test('Studio opt-in requires the exact dashboard, visible signed-in UI and explicit permission',async()=>{
  for(const url of [dashboard+'/videos',dashboard+'/videos/upload?d=ud',dashboard+'a',dashboard+'?access=1',dashboard+'#signin',
    'https://studio.youtube.com.example/channel/'+channel,'https://www.youtube.com/channel/'+channel]) {
    const f=fixture(url)
    await f.pair()
    assert.equal((await f.send('status')).channel,undefined)
    assert.ok((await allowStudio(f)).error)
    assert.equal(f.injections.length,1)
  }
  const f=fixture(dashboard)
  await f.pair()
  await f.studio('start')
  assert.equal(studioReply(f).state,'blocked')
  assert.ok((await f.send('studio-allow',{channel})).error)
  assert.ok((await f.send('studio-allow',{authorised:true,channel:'UC'+'B'.repeat(22)})).error)
  assert.equal(f.injections.length,1)
  assert.ok((await allowStudio(f)).error)
  f.page.dashboard=true
  f.page.password=true
  assert.ok((await allowStudio(f)).error)
  assert.equal(f.sent.filter(msg=>msg.action==='studio-allow').length,0)
  f.page.password=false
  f.page.override={channel:'UC'+'B'.repeat(22)}
  assert.ok((await allowStudio(f)).error)
  assert.equal(required(f.sent.at(-1)).action,'studio-revoke')
  f.page.location.pathname='/channel/UC'+'B'.repeat(22)
  assert.equal((await f.send('status')).paired,false)
  assert.equal(f.closed(),true)
})

test('Studio bridge binds the exact grant, origin, channel, upload and visibility',async()=>{
  for(const change of [
    {origin:'https://youtube.com'},{channel:'UC'+'B'.repeat(22)},{grant:'other'},
    {payload:{visibility:'Public'}},{payload:{}},{visibility:'Private'},
    {operation:'publish'},{operation:'click'},{operation:'stage'},{job:'../arbitrary'}
  ]) {
    const f=await pairedStudio()
    await f.studio('start',change)
    assert.equal(studioReply(f).state,'blocked')
    assert.equal(f.injections.length,2)
    assert.equal(required(f.sent.at(-1)).action,'studio-revoke')
  }
  const f=await pairedStudio()
  await f.studio('start')
  assert.equal(studioReply(f).state,'ok')
  await f.studio('start',{job:'JOB_B'})
  assert.equal(studioReply(f).state,'blocked')
  assert.equal(required(f.injections.at(-1)).args[1],'JOB_A')
  assert.equal(required(f.injections.at(-1)).args[2],'abort')
})

const uploadRoute=dashboard+'/videos/upload?d=ud'
const draftRoute=uploadRoute+'&udvid=A1b2c3D_9-0'
function changeRoute(f: Fixture,url: string,extra: Message={}) {
  f.page.location.href=url
  f.events.update(tabId,{url,...extra})
}
test('only an active job can follow Studio history in the pinned document',async()=>{
  const f=await pairedStudio()
  f.page.step=async()=>{changeRoute(f,uploadRoute);return {state:'working'}}
  await f.studio('start')
  assert.equal(f.closed(),false)
  assert.equal((await f.send('status')).uploading,true)
  f.page.step=async()=>({state:'ok'})
  await f.studio('start')
  await f.studio('chunk',{payload:{kind:'video',offset:0,data:'YQ=='}})
  f.page.step=async()=>{changeRoute(f,draftRoute);return {state:'ok'}}
  await f.studio('stage')
  assert.equal((await f.send('status')).uploading,true)
  f.page.step=async()=>({state:'saved',videoId:'A1b2c3D_9-0'})
  await f.studio('advance')
  assert.equal(studioReply(f).state,'saved')
  assert.ok(f.injections.slice(1).every(x=>x.doc==='document-1'))
})
test('Studio route changes reject idle grants, reloads, unknown parameters and document swaps',async()=>{
  const idle=await pairedStudio()
  changeRoute(idle,uploadRoute)
  assert.equal(idle.closed(),true)
  for (const url of [uploadRoute+'/other',uploadRoute+'&d=ud',uploadRoute+'&token=extra',
    uploadRoute.replace(channel,'UC'+'Z'.repeat(22)),uploadRoute+'#fragment',draftRoute,
    uploadRoute.replace('studio.youtube.com','other.test'),uploadRoute.replace('?d=ud','?d=other')]) {
    const f=await pairedStudio()
    await f.studio('start')
    changeRoute(f,url)
    assert.equal(f.closed(),true,url)
  }
  const reload=await pairedStudio()
  await reload.studio('start')
  changeRoute(reload,uploadRoute,{status:'loading'})
  assert.equal(reload.closed(),true)
  const swapped=await pairedStudio()
  await swapped.studio('start')
  changeRoute(swapped,uploadRoute)
  swapped.page.documentId='another'
  await swapped.studio('stage')
  assert.equal(studioReply(swapped).state,'blocked')
})

test('Studio transfer passes polling steps once and returns only the receipt ID',async()=>{
  const f=await pairedStudio()
  const script=[
    ['start',{state:'working'}],['start',{state:'ok'}],
    ['chunk',{state:'ok'}],['stage',{state:'ok'}],['advance',{state:'working'}],
    ['advance',{state:'saved',videoId:'A1b2c3D_9-0',page:'discard me'}]
  ] as const
  for(const [operation,result] of script) {
    f.page.step=async()=>result
    await f.studio(operation,operation==='chunk'?{payload:{kind:'video',offset:0,data:'YQ=='}}:{})
    assert.equal(studioReply(f).state,result.state)
  }
  assert.equal(studioReply(f).videoId,'A1b2c3D_9-0')
  assert.equal(studioReply(f).page,undefined)
  assert.equal((await f.send('status')).uploading,false)
  assert.deepEqual(f.injections.slice(2).map(x=>x.args[2]),script.map(x=>x[0]))
  for(const call of f.injections.slice(1)){
    assert.equal(call.mode,'ISOLATED')
    assert.equal(call.doc,'document-1')
    assert.equal(call.args[0],channel)
    assert.equal(call.name,'studioStep')
  }
  await f.studio('start')
  assert.equal(studioReply(f).state,'blocked')
})

test('Studio grant stops on expiry, disconnect, private fill, tab change or failed operation',async()=>{
  for(const event of ['expiry','revoke','disconnect','fill','channel','document','inactive','failed','navigation']) {
    const f=await pairedStudio()
    assert.ok((await f.send('preview',{mode:'page'})).error)
    await f.studio('start')
    if (event==='expiry') f.advance(14400001)
    else if (event==='revoke') await f.send('studio-revoke')
    else if (event==='disconnect') await f.send('stop')
    else if (event==='navigation') f.events.update(tabId,{status:'loading'})
    else if (event==='fill') await f.receive({action:'fill',request:'private',origin:'https://studio.youtube.com',username:'test',password:'fixture'})
    else {
      if (event==='channel') f.page.location.pathname='/channel/UC'+'B'.repeat(22)
      if (event==='document') f.page.documentId='document-2'
      if (event==='inactive') f.page.active=false
      if (event==='failed') f.page.step=async()=>({state:'blocked',reason:'Unsafe choice'})
      await f.studio('stage',{channel})
    }
    assert.equal((await f.send('status')).studioUntil,undefined,event)
    assert.equal(required(f.injections.at(-1)).args[2],'abort',event)
    assert.equal(required(f.injections.at(-1)).doc,'document-1')
    assert.equal(f.injections.some(x=>x.name==='privateFill'),false)
    const count=f.injections.length
    await f.studio('advance')
    assert.equal(f.injections.length,count)
  }
})

test('Studio abort discards a pending step and does not accept a late response',async()=>{
  const f=await pairedStudio()
  await f.studio('start')
  const {promise:gate,resolve:release}=Promise.withResolvers<{state:string}>()
  f.page.step=async(_channel,_job,operation)=>operation==='stage'?gate:{state:'ok'}
  const staged=f.studio('stage')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(required(f.injections.at(-1)).args[2],'stage')
  await f.studio('abort')
  release({state:'ok'})
  await staged
  assert.equal(required(f.injections.at(-1)).args[2],'abort')
  assert.equal(f.sent.filter(m=>m.action==='studio-reply').length,2)
  assert.equal((await f.send('status')).uploading,false)
})

type PopupMessage = Message & {kind:string, id:number}
type PopupField = {
  id: string
  hidden: boolean
  checked: boolean
  textContent: string
  value: string
  className?: string
  onclick: ()=>Promise<void>
  onsubmit: (event:{preventDefault():void})=>void
}

function popupFields() {
  const fields = new Map<string, PopupField>()
  for (const [,id] of read('pair.html').matchAll(/\bid="([^"]+)"/g)) {
    assert(id)
    fields.set(id,{id,hidden:true,checked:false,textContent:'',value:'',onclick:unregistered,onsubmit:unregistered})
  }
  return (id: string) => required(fields.get(id))
}

test('Studio popup shows the paired project, requires fresh consent and resets on expiry or revocation',async()=>{
  const f=fixture(dashboard)
  f.page.dashboard=true
  await f.pair()
  const fields = popupFields()
  let refresh: (()=>void) | undefined
  const settle=()=>new Promise(resolve=>setImmediate(resolve))
  const submit=()=>fields('studioGrant').onsubmit({preventDefault(){}})
  vm.runInNewContext(read('pair.js'),{
    URL,document:{getElementById:fields,querySelectorAll:()=>[]},
    chrome:{
      tabs:{query:async()=>[{id:tabId,url:dashboard}]},
      runtime:{sendMessage:({kind,id,...params}: PopupMessage)=>f.send(kind,params)}
    },
    setTimeout(callback: ()=>void){refresh=callback;return 1},clearTimeout(){refresh=undefined}
  })
  await settle()
  assert.equal(fields('studio').hidden,false)
  assert.equal(fields('channel').textContent,channel)
  assert.equal(fields('project').textContent,'Demo')
  for(const action of ['revoke','expire']) {
    const count=f.sent.length
    submit()
    await settle()
    assert.equal(f.sent.length,count)
    fields('permission').checked=true
    submit()
    await settle()
    assert.equal(fields('studioActive').hidden,false)
    assert.equal(fields('studioGrant').hidden,true)
    assert.equal(fields('read').hidden,true)
    assert.match(fields('studioExpiry').textContent,/Access ends/)
    assert.equal(fields('permission').checked,false)
    if(action==='revoke') await fields('studioRevoke').onclick()
    else {
      f.advance(14400001)
      await required(refresh)()
    }
    assert.equal(required(f.sent.at(-1)).action,'studio-revoke')
    assert.equal(fields('studioActive').hidden,true)
    assert.equal(fields('studioGrant').hidden,false)
    assert.equal(fields('read').hidden,false)
  }
  await fields('stop').onclick()
  assert.equal(f.closed(),true)
  assert.equal(fields('paired').hidden,true)
})

async function openArticlePopup(sendMessage: (message: PopupMessage)=>Promise<Message>) {
  const fields = popupFields()
  vm.runInNewContext(read('pair.js'),{
    URL,document:{getElementById:fields,querySelectorAll:()=>[]},
    chrome:{tabs:{query:async()=>[{id:tabId,url:article}]},runtime:{sendMessage}},
    setTimeout:()=>1,clearTimeout:()=>{}
  })
  await new Promise(resolve=>setImmediate(resolve))
  return fields
}

test('popup refuses a malformed paired tab or preview instead of offering to share it',async()=>{
  const f = fixture(article)
  await f.pair()
  const status = await f.send('status')
  const invalid = await openArticlePopup(async({kind})=>kind==='stop' ? f.send('stop') : {...status,private:'false'})
  assert.equal(invalid('paired').hidden,true)
  assert.equal(invalid('result').className,'error')
  assert.equal(invalid('pair').hidden,true)
  assert.equal(invalid('stop').hidden,false)
  await invalid('stop').onclick()
  assert.equal(f.closed(),true)
  assert.equal(invalid('stop').hidden,true)
  assert.equal(invalid('pair').hidden,false)

  const fields = await openArticlePopup(async({kind})=>kind==='status' ? status : {text:'Missing preview ID'})
  await fields('selection').onclick()
  assert.equal(fields('preview').hidden,true)
  assert.equal(fields('text').textContent,'')
  assert.equal(fields('result').className,'error')
})

test('reader popup binds fresh consent to the displayed project, site and linked articles',async()=>{
  const f = fixture(article)
  await f.pair()
  const sent: PopupMessage[] = []
  const fields = await openArticlePopup(({kind,id,...params})=>{
    sent.push({kind,id,...params})
    return f.send(kind,params)
  })
  assert.equal(fields('reader').hidden,false)
  fields('articleLinks').checked=true
  const submit = async()=>{
    fields('readerGrant').onsubmit({preventDefault(){}})
    await new Promise(resolve=>setImmediate(resolve))
  }
  await submit()
  assert.equal(sent.length,1)
  fields('readerConsent').checked=true
  await submit()
  assert.deepEqual(sent.at(-1),{
    id:tabId,kind:'reader-allow',site:'https://news.example.test',project:'Demo',authorised:true,links:true
  })
  assert.equal(fields('readerActive').hidden,false)
  assert.match(fields('readerInfo').textContent,/Includes public articles/)
  assert.equal(fields('readerConsent').checked,false)
  assert.equal(fields('articleLinks').checked,false)
  await fields('revokeReader').onclick()
  assert.equal(fields('readerActive').hidden,true)
  await submit()
  assert.equal(required(sent.at(-1)).kind,'revoke')
})
