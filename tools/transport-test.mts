import assert from 'node:assert/strict'
import test from 'node:test'
import {api, openSession, setBackground} from '#web/transport'

test('only the transport holds the session used for project and settings requests', async t => {
  const calls: Array<[string, RequestInit]> = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push([url, init])
    if (url === '/api/projects') return Response.json([])
    return Response.json({session: 'fixture', native: true, background: init.method === 'POST'})
  })
  assert.deepEqual(await openSession(), {native: true, background: false})
  assert.deepEqual(await api('/api/projects'), [])
  assert.deepEqual(await setBackground(true), {native: true, background: true})
  assert.deepEqual(calls.map(([url, init]) => [url, init.method, new Headers(init.headers).get('X-Session')]), [
    ['/api/session', 'GET', ''],
    ['/api/projects', 'GET', 'fixture'],
    ['/api/session', 'POST', 'fixture']
  ])
  for (const [, init] of calls) {
    const headers = new Headers(init.headers)
    assert.equal(headers.get('X-Harness'), '1')
    assert.equal(headers.get('Content-Type'), 'application/json')
  }
  assert.equal(calls[0]?.[1].body, undefined)
  assert.equal(calls[2]?.[1].body, JSON.stringify({action: 'background', background: true}))
})

test('invalid settings cannot replace an established session', async t => {
  const initial = {session: 'valid', native: true, background: false}
  const replies = [initial, {...initial, session: 'different'}, {...initial, background: 'true'}]
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (path === '/api/projects') {
      assert.equal(new Headers(init.headers).get('X-Session'), 'valid')
      return Response.json([])
    }
    return Response.json(replies.shift())
  })
  await openSession()
  await assert.rejects(setBackground(false), /Invalid desktop session/)
  await assert.rejects(openSession(), /Invalid desktop session/)
  await api('/api/projects')
})

test('handle text, JSON errors and plain HTTP errors without losing cancellation', async t => {
  const replies = [
    new Response('folder'),
    Response.json({error: 'choose a project first'}, {status: 400}),
    new Response('restart the app', {status: 401})
  ]
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    init.signal?.throwIfAborted()
    return replies.shift()
  })
  assert.equal(await api('/api/pick', {}), 'folder')
  await assert.rejects(api('/api/projects'), /choose a project first/)
  await assert.rejects(api('/api/session'), /restart the app/)
  await assert.rejects(api('/api/voice', {}, AbortSignal.abort()), {name: 'AbortError'})
})
