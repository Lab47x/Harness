// Run after playwright-core install --no-shell chromium. Use full Chromium so
// Chrome's toolbar action grants activeTab to the unmodified packaged extension.
import assert from 'node:assert/strict'
import {EventEmitter, on, once} from 'node:events'
import {createServer, type IncomingMessage, type Server} from 'node:http'
import {createRequire} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {record, required, stringField} from './fixture-data.mts'

// Use the websocket implementation already shipped with playwright-core.
type Socket = EventEmitter & {send(text: string): void, terminate(): void}
type Bridge = EventEmitter & {clients: Set<Socket>, close(): void}
const {wsServer}: {wsServer: new (options: {server: Server, path: string}) => Bridge} =
  createRequire(import.meta.url)('playwright-core/lib/utilsBundle')

declare const chrome: {extension: {getViews(options: {type: 'popup'}): Window[]}}

test('the packaged popup grants reading for one document only', {timeout: 30000}, async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html')
    if (req.url === '/first') res.end('<main>Growing spring bulbs</main>')
    else if (req.url === '/second') res.end('<main>Choosing autumn seeds</main>')
    else res.writeHead(404).end()
  })
  const bridge = new wsServer({server, path: '/pair'})
  t.after(() => {
    for (const socket of bridge.clients) socket.terminate()
    bridge.close()
    server.closeAllConnections()
    server.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address === 'object')
  const origin = 'http://127.0.0.1:' + address.port
  t.diagnostic('Synthetic fixture at ' + origin)

  // An empty userDataDir gives this run a disposable Playwright profile.
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  })
  t.after(() => context.close())
  context.setDefaultTimeout(5000)
  const browser = await required(context.browser()).newBrowserCDPSession()
  const {id} = await browser.send('Extensions.loadUnpacked', {
    path: fileURLToPath(new URL('../extension/', import.meta.url))
  })
  const tab = required(context.pages()[0])
  // Toolbar popups aren't Playwright pages. A background view of the extension
  // can inspect its real popup DOM while the selected tab stays active.
  const view = await context.newPage()
  await view.goto('chrome-extension://' + id + '/manifest.json')
  await tab.bringToFront()
  await tab.goto(origin + '/first')
  const {targetInfos} = await browser.send('Target.getTargets', {filter: [{type: 'tab'}]})
  const {targetId} = required(targetInfos.find(info => info.url === tab.url()))

  const visible = (selector: string) => view.waitForFunction(selector => {
    const doc = chrome.extension.getViews({type: 'popup'})[0]?.document
    const error = doc?.querySelector('#result.error')
    if (error) throw Error(error.textContent ?? 'Popup failed')
    return doc?.querySelector(selector)?.getClientRects().length ? doc : null
  }, selector, {polling: 25})

  const pair = async (key: string) => {
    await browser.send('Extensions.triggerAction', {id, targetId})
    const popup = await visible('#code')
    const options = {signal: AbortSignal.timeout(8000)}
    // Subscribe before submitting. A fast worker can send the handshake while
    // the popup click is still returning to Playwright.
    const connected = once(bridge, 'connection', options).then(([client, request]) => {
      const socket: Socket = client
      const handshake: IncomingMessage = request
      return {socket, handshake, messages: on(socket, 'message', options)}
    })
    const [{socket, handshake, messages}] = await Promise.all([connected, popup.evaluate((doc, code) => {
      const input = doc?.querySelector<HTMLInputElement>('#code')
      const button = doc?.querySelector<HTMLButtonElement>('#pair button')
      if (!input || !button) throw Error('Pairing form missing')
      input.value = code
      button.click()
    }, address.port + '.' + key)])
    assert.equal(handshake.headers.origin, 'chrome-extension://' + id)
    const receive = async () => {
      const {value} = await messages.next()
      return record(JSON.parse(String(value[0])))
    }
    const send = (message: Record<string, unknown>) => socket.send(JSON.stringify({origin, ...message}))
    assert.deepEqual(await receive(), {key, origin})
    send({action: 'connected', project: 'Garden'})
    await visible('#readerConsent')
    await popup.evaluate(doc => {
      const consent = doc?.querySelector<HTMLInputElement>('#readerConsent')
      const button = doc?.querySelector<HTMLButtonElement>('#readerGrant button')
      if (!consent || !button) throw Error('Reader form missing')
      consent.click()
      button.click()
    })
    const allow = await receive()
    assert.equal(allow.action, 'reader-allow')
    assert.equal(allow.origin, origin)
    assert.equal(allow.links, false)
    const grant = stringField(allow.request)
    assert.equal(grant.length, 36)
    send({action: 'allowed', request: grant, ok: true, reader: true, links: false, until: Date.now() + 60000})
    await visible('#readerActive')
    await popup.evaluate(doc => doc?.defaultView?.close())
    const read = (grant: string, request: string) => send({action: 'reader', operation: 'read', grant, request})
    return {socket, grant, read, receive}
  }

  const first = await pair('A'.repeat(52))
  first.read(first.grant, 'before')
  assert.deepEqual(await first.receive(), {
    action: 'reader-report', origin, request: 'before', ok: true, text: 'Growing spring bulbs'
  })

  const disconnected = once(first.socket, 'close', {signal: AbortSignal.timeout(5000)})
  await tab.goto(origin + '/second')
  await disconnected
  // Re-pair the same tab. Sending both commands in order gives us a positive
  // control for the stale grant check without relying on a silence timeout.
  const second = await pair('B'.repeat(52))
  assert.notEqual(second.grant, first.grant)
  second.read(first.grant, 'stale')
  second.read(second.grant, 'fresh')
  assert.deepEqual(await second.receive(), {
    action: 'reader-report', origin, request: 'fresh', ok: true, text: 'Choosing autumn seeds'
  })
})
