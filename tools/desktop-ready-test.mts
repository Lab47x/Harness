// node --test tools/desktop-ready-test.mts
// Exercise the actual -verify-ui script without opening or controlling a desktop.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {runInNewContext} from 'node:vm'

const source = await readFile(new URL('../desktop.go', import.meta.url), 'utf8')
const script = source.match(/runtime\.WindowExecJS\(ctx, `([^`]*checkReady[^`]*)`\)/)?.[1]
assert.ok(script, 'No desktop verification script found')

test('a covered composer signals readiness without waiting for animation frames', async () => {
  type Entry = {clientWidth: number, clientHeight: number, visibility: string}
  type ReadyEvent = [name: string, capabilities: {video: boolean}]
  type Retry = () => Promise<void>
  const pending: Retry[] = []
  const events: ReadyEvent[] = []
  const fonts = Promise.withResolvers<void>()
  let entry: Entry | undefined
  const window: {runtime?: {EventsEmit: (...args: ReadyEvent) => void}} = {}
  const environment = {
    window,
    navigator: {},
    document: {
      fonts: {ready: fonts.promise},
      querySelector(selector: string) {
        assert.equal(selector, '#prompt')
        return entry
      },
      createElement: () => ({canPlayType: () => 'probably'})
    },
    getComputedStyle: (node: Entry) => node,
    requestAnimationFrame: () => assert.fail('A covered window can suspend animation frames'),
    setTimeout: (callback: Retry) => pending.push(callback)
  }
  function retry() {
    assert.equal(events.length, 0)
    assert.equal(pending.length, 1)
    const next = pending.shift()
    assert(next)
    return next()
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
  const [event] = events
  assert(event)
  assert.equal(event[0], 'harness:ready')
  assert.equal(event[1].video, true)
})
