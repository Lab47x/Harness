import assert from 'node:assert/strict'
import test from 'node:test'
import {api, openSession, setBackground} from '#web/transport'
import {firstProvider, providerSettings} from '#web/provider-settings'
import {mediaClient} from '#web/media-contract'

test('Creative reads and updates require the requested project and an explicit image policy', async t => {
  const items = {sources: [], items: []}
  const valid = {...items, projectId: 'film', imageLocalOnly: true}
  const replies = [{...items, imageLocalOnly: true}, {...valid, projectId: 'other'}, {...items, projectId: 'film'}, valid]
  t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()))
  const media = mediaClient('film')
  await assert.rejects(media.read(), /Unexpected Creative project/)
  await assert.rejects(media.post({action: 'import', sourceIds: []}), /Unexpected Creative project/)
  await assert.rejects(media.read(), /Unexpected Creative response/)
  assert.equal((await media.read()).imageLocalOnly, true)
})

test('loading partial provider settings keeps unassigned model roles disabled', async t => {
  const base = {
    name: 'Local', kind: 'local', url: '', enabled: true, available: true, hasKey: false,
    maxRequests: 0, used: 0
  }
  const thread = {model: 'test', effort: '', rank: 1, disabled: false, supported: null}
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    projectId: 'fixture', parallelism: 3, localOnly: true, history: null,
    providers: [{...base, id: 'first', roles: {thread}}, {...base, id: 'second', roles: null}]
  }))
  const {providers} = await providerSettings('fixture')
  assert.deepEqual(providers[0]?.roles.thread, {...thread, supported: []})
  assert.equal(providers[0]?.roles.orchestrator.disabled, true)
  assert.equal(providers[0]?.roles.reviewer.disabled, true)
  assert.equal(providers[1]?.roles.thread.disabled, true)
  await assert.rejects(providerSettings('unrelated'), /Unexpected provider settings project/)
})

test('composer respects local-only mode, stable ties and the original position for rank zero', () => {
  const provider = (kind: string, rank: number) => ({
    kind, name: kind, enabled: true, roles: {orchestrator:{rank}, thread:{disabled:true}, reviewer:{disabled:true}}
  })
  const remote=provider('openai',1), unranked=provider('local',0), tied=provider('local',2)
  const settings={providers:[remote,unranked,tied],localOnly:true}
  assert.equal(firstProvider(settings,'orchestrator'),unranked)
  assert.equal(firstProvider({...settings,localOnly:false},'orchestrator'),remote)
  assert.equal(firstProvider(settings,'thread'),undefined)
  assert.equal(firstProvider({...settings,providers:[remote]},'orchestrator'),undefined)
  tied.roles.orchestrator.rank=1
  assert.equal(firstProvider(settings,'orchestrator'),tied)
})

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
