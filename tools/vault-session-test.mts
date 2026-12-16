import test from 'node:test'
import assert from 'node:assert/strict'
import {required} from './fixture-data.mts'
import {setImmediate as settle} from 'node:timers/promises'

test('a session lock clears forms and rejects an earlier open response', async t => {
  let confirmations = 0
  const root: {page?: {innerHTML: string}} = {}
  const pending = Promise.withResolvers<Response>()
  const window = new EventTarget()
  const document = Object.assign(new EventTarget(), {
    getElementById: () => new EventTarget(),
    createElement: () => ({
      dataset: {}, isConnected: true, innerHTML: '',
      replaceChildren() { this.innerHTML = '' },
      querySelector() { return null },
      setAttribute() {}, removeAttribute() {}
    })
  })
  for (const [key,value] of Object.entries({window,document})) {
    const existing = Object.getOwnPropertyDescriptor(globalThis,key)
    t.after(() => {
      if (existing) Object.defineProperty(globalThis,key,existing)
      else Reflect.deleteProperty(globalThis,key)
    })
    Object.defineProperty(globalThis,key,{configurable:true,value})
  }
  t.mock.method(globalThis,'fetch', async (path: string, options: RequestInit) => {
    assert.equal(path, '/api/vault')
    if (options.method === 'GET') return pending.promise
    assert(typeof options.body === 'string')
    assert.deepEqual(JSON.parse(options.body), {op:'lock'})
    confirmations++
    return Response.json({open:false,exists:true})
  })
  // The fixture implements only the DOM operations used by the generated view.
  const url = new URL('../web/vault.js',import.meta.url)
  const {renderVault}: {renderVault: unknown} = await import(url.href)
  assert(typeof renderVault === 'function')
  const ready: unknown = renderVault({replaceChildren(node: {innerHTML:string}) {root.page=node}},null)
  const mountedPage = () => required(root.page)
  mountedPage().innerHTML = 'synthetic login draft'
  window.dispatchEvent(new Event('harness-vault-locked'))
  assert.equal(mountedPage().innerHTML, '')
  await settle()
  assert.match(mountedPage().innerHTML,/Unlock your vault/)
  pending.resolve(Response.json({open:true,exists:true,expires:Date.now()+60000,logins:[{label:'stale',site:'https://example.test'}]}))
  const dispose = await ready
  await settle()
  assert.match(mountedPage().innerHTML,/Unlock your vault/)
  assert.doesNotMatch(mountedPage().innerHTML,/stale/)
  assert.equal(confirmations,2)
  assert(typeof dispose === 'function')
  dispose()
})
