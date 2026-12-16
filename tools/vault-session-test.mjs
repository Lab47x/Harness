import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as settle} from 'node:timers/promises'

test('a session lock clears forms and rejects an earlier open response', async () => {
  let page, confirmations = 0
  const pending = Promise.withResolvers()
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), {
    getElementById: () => new EventTarget(),
    createElement: () => ({
      dataset: {}, isConnected: true, innerHTML: '',
      replaceChildren() { this.innerHTML = '' },
      querySelector() { return null },
      setAttribute() {}, removeAttribute() {}
    })
  })
  globalThis.fetch = async (path, options) => {
    assert.equal(path, '/api/vault')
    if (options.method === 'GET') return pending.promise
    assert.deepEqual(JSON.parse(options.body), {op:'lock'})
    confirmations++
    return Response.json({open:false,exists:true})
  }
  const {renderVault} = await import('../web/vault.js')
  const ready = renderVault({replaceChildren(node) {page=node}})
  page.innerHTML = 'synthetic login draft'
  window.dispatchEvent(new Event('harness-vault-locked'))
  assert.equal(page.innerHTML, '')
  await settle()
  assert.match(page.innerHTML,/Unlock your vault/)
  pending.resolve(Response.json({open:true,exists:true,expires:Date.now()+60000,logins:[{label:'stale',site:'https://example.test'}]}))
  const dispose = await ready
  await settle()
  assert.match(page.innerHTML,/Unlock your vault/)
  assert.doesNotMatch(page.innerHTML,/stale/)
  assert.equal(confirmations,2)
  dispose()
})
