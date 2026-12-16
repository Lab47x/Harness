// node --test tools/desktop-ready-test.mjs
// Exercise the actual -verify-ui script without opening or controlling a desktop.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {runInNewContext} from 'node:vm'

const source = await readFile(new URL('../desktop.go', import.meta.url), 'utf8')
const script = source.match(/runtime\.WindowExecJS\(ctx, `([^`]*checkReady[^`]*)`\)/)?.[1]
assert.ok(script, 'No desktop verification script found')

test('a covered composer signals readiness without waiting for animation frames', async () => {
  const pending = []
  const events = []
  const fonts = Promise.withResolvers()
  let entry
  const window = {}
  const environment = {
    window,
    navigator: {},
    document: {
      fonts: {ready: fonts.promise},
      querySelector(selector) {
        assert.equal(selector, '#prompt')
        return entry
      },
      createElement: () => ({canPlayType: () => 'probably'})
    },
    getComputedStyle: node => node,
    requestAnimationFrame: () => assert.fail('A covered window can suspend animation frames'),
    setTimeout: callback => pending.push(callback)
  }
  function retry() {
    assert.equal(events.length, 0)
    assert.equal(pending.length, 1)
    return pending.shift()()
  }

  await runInNewContext(script, environment)
  entry = {clientWidth: 200, clientHeight: 40, visibility: 'visible'}
  await retry() // Missing desktop bridge.
  window.runtime = {EventsEmit: (...args) => events.push(args)}
  entry.clientWidth = 0
  await retry()
  entry.clientWidth = 200
  entry.clientHeight = 0
  await retry()
  entry.clientHeight = 40
  entry.visibility = 'hidden'
  await retry()
  entry.visibility = 'visible'
  const waiting = retry()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(events.length, 0, 'Composer signalled before fonts loaded')
  entry = {...entry} // A rerender changed the target while fonts loaded.
  fonts.resolve()
  await waiting
  await retry()
  assert.equal(pending.length, 0)
  assert.equal(events.length, 1)
  assert.equal(events[0][0], 'harness:ready')
  assert.equal(events[0][1].video, true)
})
