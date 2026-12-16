// Intercept all requests. Run the actual extension function in a fresh
// isolated Chrome execution context with a synthetic page and account label.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {record, stringField} from './fixture-data.mts'
import {chromium} from 'playwright-core'
declare global { interface Window { activated: number } }

const source=readFileSync(new URL('../extension/reader.js',import.meta.url),'utf8')
const script=stringField(runInNewContext(source+'\nreaderStep.toString()'))
const origin='https://news.example.test'
const html=`<!doctype html><html><body>
<header><button aria-label="Account Example">Profile</button></header>
<main>
<h1>Urban gardening</h1>
<p>Choose native seeds for pollinators.</p>
<details><summary>Growing tips</summary><p>Add soft mulch.</p></details>
<p hidden>Never visible</p><div style="opacity:0">Ghost text</div>
<div aria-hidden="true">Hidden message</div><input value="Top secret">
<form><p>Private form</p><textarea>Private reply</textarea></form>
<p>Secret code</p><p>Example 123456</p><p>person@example.test</p>
<a href="/guides/soil">Learn about soil</a>
<a href="/checkout">Buy</a><a href="/offers?track=you">Offers</a>
<a href="https://other.example.test/">External</a>
<button id="danger">Send</button>
<div style="height:1300px"></div><h2>Seasonal care</h2><p>Winter bulbs</p>
</main>
<script>window.activated=0;document.addEventListener('click',()=>window.activated++)</script>
</body></html>`
test('approved research tab',async t=>{
  const browser=await chromium.launch(process.env.HARNESS_TEST_BROWSER?
    {executablePath:process.env.HARNESS_TEST_BROWSER,headless:true}:{channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const context=await browser.newContext({serviceWorkers:'block'})
  let blocked=0
  await context.route('**/*',route=>{
    if(route.request().isNavigationRequest() && route.request().url().startsWith(origin+'/'))
      return route.fulfill({body:html,contentType:'text/html'})
    blocked++
    return route.abort()
  })
  const page=await context.newPage(),cdp=await context.newCDPSession(page)
  const setup=async(path='/features',links=true)=>{
    await page.goto(origin+path)
    const tree=await cdp.send('Page.getFrameTree')
    const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:tree.frameTree.frame.id,worldName:'reader'})
    return async(command: string,grant='fixture',until=Date.now()+20000)=>{
      const response=await cdp.send('Runtime.callFunctionOn',{
        executionContextId,functionDeclaration:script,
        arguments:[origin,command,grant,until,links].map(value=>({value})),returnByValue:true
      })
      assert(!response.exceptionDetails,JSON.stringify(response.exceptionDetails))
      const result: unknown=response.result.value
      return result
    }
  }
  await t.test('filtered reading, disclosure, jump, find and optional article',async()=>{
    const call=await setup()
    assert.equal(await call('read'),null)
    assert.deepEqual(await call('probe'),{safe:true})
    const text=stringField(record(await call('read')).text)
    assert.match(text,/Choose native seeds/)
    assert.doesNotMatch(text,/Never visible|Hidden message|Ghost text|Private|Secret|secret|123456|@|https:|mulch|Winter bulbs|Account Example/)
    assert.match(text,/jump 1 · Urban gardening/)
    assert.match(text,/expand 2 · Growing tips/)
    assert.match(text,/follow 3 · Learn about soil/)
    assert.match(text,/jump 4 · Seasonal care/)
    assert.equal(text.match(/follow /g)?.length,1)
    assert.deepEqual(await call('follow 3'),{path:'/guides/soil'})
    assert.match(stringField(record(await call('expand 2')).text),/Add soft mulch/)
    assert.match(stringField(record(await call('jump 3')).text),/Winter bulbs/)
    assert.match(stringField(record(await call('find native seeds')).text),/pollinators/)
    assert.equal(await page.evaluate(()=>window.activated),0)
  })
  await t.test('no link collection without additional permission',async()=>{
    const call=await setup('/guide',false)
    assert.deepEqual(await call('probe'),{safe:true})
    assert.doesNotMatch(stringField(record(await call('read')).text),/follow /)
    assert.equal(await call('follow 2'),null)
  })
  await t.test('sensitive routes, URL credentials and query strings are rejected',async()=>{
    for(const path of ['/checkout','/sign-in','/account','/features?source=test','/news#headline']){
      const call=await setup(path)
      assert.equal(await call('probe'),null)
    }
  })
  await t.test('unknown actions, stale labels, replaced destinations and swapped accounts are denied',async()=>{
    const call=await setup()
    await call('probe');await call('read')
    for(const op of ['click 1','type password','submit','expand 1','follow 1','jump 13','find 123456'])assert.equal(await call(op),null,op)
    assert.equal(await call('read','other'),null)
    assert.equal(await call('read','fixture',Date.now()-10),null)
    await page.locator('a').first().evaluate(a=>a.setAttribute('href','/other-article'))
    assert.equal(await call('follow 3'),null)
    await page.locator('summary').evaluate(summary=>summary.textContent='Changed')
    assert.equal(await call('expand 2'),null)
    await page.locator('button').first().evaluate(button=>button.setAttribute('aria-label','Account New'))
    assert.equal(await call('read'),null)
    assert.equal(await page.evaluate(()=>window.activated),0)
  })
  await t.test('new sign-in fields immediately stop access',async()=>{
    const call=await setup('/article')
    await call('probe')
    await page.locator('input').first().evaluate(input=>input.setAttribute('type','password'))
    assert.equal(await call('read'),null)
    assert.equal(await call('probe'),null)
  })
  assert.equal(blocked,0)
})
