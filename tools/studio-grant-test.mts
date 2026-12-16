import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {activeStudioGrant, studioGrantFromStatus} from '#web/studio-grant'

const status: Record<string, unknown> = JSON.parse(readFileSync(new URL('../testdata/studio-grant.json', import.meta.url), 'utf8'))
const expiry = Date.parse('2099-06-01T12:00:00Z')

test('each check asks for the selected project and observes a revoked grant immediately', async t => {
  const replies = [status, {}]
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    assert.equal(path, '/api/browser')
    assert.equal(init.method, 'POST')
    assert.equal(init.body, JSON.stringify({projectId: 'demo', action: 'status'}))
    return Response.json(replies.shift())
  })
  assert.equal((await activeStudioGrant('demo'))?.id, 'grant1')
  assert.equal(await activeStudioGrant('demo'), null)
})

test('a paired Studio tab exposes only the approval ID, channel and deadline', () => {
  assert.deepEqual(studioGrantFromStatus(status, expiry - 1), {
    id: 'grant1',
    channel: 'UCaaaaaaaaaaaaaaaaaaaaaa',
    until: '2099-06-01T12:00:00Z'
  })
})

test('expiry is exclusive with either second or millisecond precision', () => {
  assert.equal(studioGrantFromStatus(status, expiry), null)
  const precise = {...status, studioUntil: '2099-06-01T12:00:00.123Z'}
  assert.equal(studioGrantFromStatus(precise, expiry)?.until, '2099-06-01T12:00:00.123Z')
  assert.equal(studioGrantFromStatus(precise, expiry + 123), null)
})

test('an unpaired, unauthorised, private or navigated tab offers no grant', () => {
  for (const tab of [
    {},
    {origin: status.origin},
    {...status, private: 'true'},
    {...status, origin: 'https://studio.youtube.com.example.org'},
    {...status, origin: 'http://studio.youtube.com'}
  ]) assert.equal(studioGrantFromStatus(tab, expiry - 1), null)
})

test('invalid wire data is distinguishable from an absent grant', () => {
  for (const invalid of [
    null, [], 'signed in', {error: 'unavailable'},
    {...status, private: false},
    {...status, private: 'false'},
    {...status, studioGrant: ' '},
    {...status, studioGrant: 42},
    {...status, studioChannel: ['UCaaaaaaaaaaaaaaaaaaaaaa']},
    {...status, studioChannel: 'UCshort'},
    {origin: status.origin, studioGrant: 'grant1'},
    {...status, studioUntil: expiry},
    {...status, studioUntil: '2099'},
    {...status, studioUntil: '2099-02-30T12:00:00Z'},
    {...status, studioUntil: 'invalid'}
  ]) assert.throws(() => studioGrantFromStatus(invalid, expiry - 1), TypeError)
})
