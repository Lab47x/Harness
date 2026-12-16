// Run with node tools/extension-test.mjs. No browser, network, account or npm
// install is needed. The worker and each injected function use separate VMs.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = name => readFileSync(new URL('../extension/' + name, import.meta.url), 'utf8')
const manifest = JSON.parse(read('manifest.json'))
const code = '45291.' + 'A'.repeat(52)
const tabId = 7

function fixture(url='http://localhost:3000/preview') {
  const location = new URL(url)
  const page = {text:'Demo heading', password:false, documentId:'document-1'}
  const window = {
    scrollY:0,
    scrollBy({top}) { this.scrollY = Math.max(0, this.scrollY + top) },
    getSelection:() => ({rangeCount:1, isCollapsed:false, getRangeAt:() => ({intersectsNode:() => true})})
  }
  window.top = window
  const document = {
    hidden:false, body:{matches:() => false},
    documentElement:{scrollWidth:1200, clientWidth:1000, scrollHeight:2700},
    querySelector:selector => page.password && selector.includes('input[type=password]') ? {} : null,
    querySelectorAll:selector => selector === 'h1' ? [{}] : [],
    createTreeWalker(body, flags, filter) {
      const nodes = [{nodeType:3, text:page.text}]
      return {nextNode() {
        const node = nodes.pop()
        return node && filter.acceptNode(node) === 1 ? node : null
      }}
    },
    createRange() {
      return {
        selectNodeContents(node) { this.node = node },
        getBoundingClientRect:() => ({width:120,height:20,top:10,bottom:30,left:0,right:120}),
        toString() { return this.node.text }
      }
    }
  }

  let now = 1700000000000, serial = 0
  const timers = new Map()
  const clock = class extends Date { static now() { return now } }
  function advance(milliseconds) {
    now += milliseconds
    for (const [id,timer] of timers) if (timer.due <= now) {
      timers.delete(id)
      timer.callback()
    }
  }
  const world = vm.createContext({
    window, document, location, Date:clock, innerHeight:900, innerWidth:1000,
    Node:{TEXT_NODE:3}, NodeFilter:{FILTER_ACCEPT:1,FILTER_REJECT:2,FILTER_SKIP:3}
  })
  const events = {}, sent = [], injections = []
  const listener = key => ({addListener:fn => { events[key] = fn }})
  const runtime = {
    id:'a'.repeat(32), getURL:path => 'chrome-extension://' + runtime.id + '/' + path,
    onMessage:listener('message')
  }
  const chrome = {
    runtime, action:{setBadgeText:async () => {}},
    tabs:{
      onUpdated:listener('update'), onRemoved:listener('remove'), onReplaced:listener('replace'),
      get:async id => ({id,active:true,url:location.href})
    },
    scripting:{async executeScript({target,func,args=[],world:mode}) {
      injections.push({id:target.tabId, doc:target.documentIds?.[0], mode, name:func.name})
      if (target.documentIds && target.documentIds[0] !== page.documentId) throw Error('Document detached')
      // Chrome serializes the injected function without the worker's closures.
      const injected = vm.runInContext('(' + func.toString() + ')', world)
      return [{frameId:0,documentId:page.documentId,result:injected(...args)}]
    }}
  }

  let socket, grant
  class Socket {
    constructor(address) {
      this.address = address
      this.readyState = 1
      socket = this
      queueMicrotask(() => this.onopen())
    }
    close() { this.readyState = 3 }
    receive(msg) { return this.onmessage({data:JSON.stringify(msg)}) }
    send(data) {
      const msg = JSON.parse(data)
      sent.push(msg)
      const reply = response => queueMicrotask(() => this.receive(response))
      if (msg.key) reply({action:'connected',origin:location.origin,project:'Demo'})
      if (msg.action === 'allow') {
        grant = msg.request
        reply({action:'allowed',request:grant,ok:true,until:now+300000})
      }
      if (msg.action === 'share') reply({action:'shared',request:msg.request,ok:true})
    }
  }
  const worker = vm.createContext({
    chrome, WebSocket:Socket, URL, Date:clock,
    crypto:{randomUUID:() => '00000000-0000-4000-8000-' + String(++serial).padStart(12,'0')},
    setTimeout(callback,delay) { timers.set(++serial,{callback,due:now+delay}); return serial },
    clearTimeout:id => timers.delete(id), setInterval:() => 0, clearInterval:() => {},
    importScripts(name) { vm.runInContext(read(name), worker, {filename:name}) }
  })
  const script = manifest.background.service_worker
  vm.runInContext(read(script), worker, {filename:script})
  const popup = {id:runtime.id,url:runtime.getURL(manifest.action.default_popup)}
  const send = (kind,params={}) => new Promise(resolve => {
    const accepted = events.message({kind,id:tabId,...params}, popup, resolve)
    assert.equal(accepted,true)
  })
  async function pair() {
    assert.equal((await send('pair',{code})).paired,true)
    assert.equal(socket.address,'ws://127.0.0.1:45291/pair')
    assert.deepEqual(sent.at(-1),{key:code.split('.')[1],origin:location.origin})
  }
  const request = (operation,extra={}) => socket.receive({
    action:'local',origin:location.origin,grant,request:'operation',operation,...extra
  })
  return {events, page, window, sent, injections, pair, send, advance, request,
    receive:msg => socket.receive(msg), closed:() => socket.readyState === 3}
}

test('pairing requires the extension popup and a correctly formatted code',async () => {
  assert.deepEqual([...manifest.permissions].sort(),['activeTab','scripting'])
  assert.equal(manifest.host_permissions,undefined)
  const f = fixture()
  assert.equal(f.events.message({kind:'pair',code},{id:'other',url:'https://fixture.test'},assert.fail),undefined)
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
  assert.equal(f.sent.at(-1).text,f.page.text)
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
  const {action,ok,report} = f.sent.at(-1)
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
      assert.equal(f.sent.at(-1).action,'revoke')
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
  assert.equal(f.sent.at(-1).action,'revoke')
  assert.equal((await f.send('status')).automation,false)
})
