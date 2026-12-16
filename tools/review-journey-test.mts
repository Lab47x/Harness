// Run the same embedded journey on synthetic pages only. Product reviews
// always run in offline containers. No checkout is served by this fixture.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import test from 'node:test'
import {record, stringField} from './fixture-data.mts'
import {chromium} from 'playwright-core'

test('local static journey and guided review playback',async t=>{
 const cwd=await mkdtemp(join(tmpdir(),'review-fixture-'))
 t.after(()=>rm(cwd,{recursive:true,force:true}))
 await mkdir(join(cwd,'site'))
 await writeFile(join(cwd,'site','index.html'),`<button id="next">Next</button><p>Start</p><script src="test.js"></script>`)
 await writeFile(join(cwd,'site','test.js'),`document.querySelector('button').onclick=()=>document.querySelector('p').textContent='Welcome'`)
 const modulePath=createRequire(import.meta.url).resolve('playwright-core')
 const runner=(await readFile(new URL('../review_journey.cjs',import.meta.url),'utf8'))
   .replace(/require\(\s*['"]playwright['"]\s*\)/,()=>'require('+JSON.stringify(modulePath)+')')
   .replace(/launch\(\s*\{\s*headless:\s*true\s*\}\s*\)/,"launch({channel:'chrome',headless:true})")
 assert.ok(runner.includes(JSON.stringify(modulePath)) && runner.includes("channel:'chrome'"))
 const journey={page:'index.html',steps:['click #next','expect Welcome'],record:true}
 // Include the malformed recording flag exercised by the rejection case.
 const run=async(extra: Partial<typeof journey> | {record:string})=>{
  const {stdout}=await promisify(execFile)(process.execPath,['-e',runner,JSON.stringify({...journey,...extra})],{cwd,timeout:20000,maxBuffer:2300000})
  const evidence=record(JSON.parse(stdout))
  assert(Array.isArray(evidence.frames))
  return {...evidence,passed:evidence.passed,completed:evidence.completed,frames:evidence.frames.map(stringField)}
 }
 const evidence=await run({})
 assert.equal(evidence.passed,true)
 assert.equal(evidence.completed,2)
 assert.equal(evidence.frames.length,3)
 assert.ok(evidence.frames.every(frame=>frame.startsWith('/9j/')))
 assert.notEqual(evidence.frames[0],evidence.frames[1])
 const failed=await run({page:'absent.html'})
 assert.equal(failed.passed,false)
 assert.equal(failed.frames.length,0)
 const unrecorded=await run({record:false})
 assert.equal(unrecorded.passed,true)
 assert.equal(unrecorded.frames.length,0)
 await assert.rejects(run({record:'false'}),{code:1,stdout:''})

 const browser=await chromium.launch({channel:'chrome',headless:true})
 t.after(()=>browser.close())
 const context=await browser.newContext({serviceWorkers:'block'})
 const project={id:'demo',name:'Client',kind:'coding',repos:['/app','/other']}
 const grant={provider:'GitHub',server:'',slug:'fixture/project',branch:'',author:'',label:'',file:'',
  monitor:true,outside:true,drafts:true,push:false,create:false,publish:false,report:true,merge:false,protect:true}
 const grants={'/app':grant,'/other':{...grant,slug:'fixture/other'}}
 const rules={required:['Classification'],block:['P1'],journey,tests:[],minimum:0,risk:'Critical',attempts:2,
   image:'test-image',standards:'',threat:'',related:null,strictness:'Standard'}
 const seen: string[]=[]
 const review={id:'review',project:project.id,repo:'/app',version:'version',state:'Ready',rules,number:1,
   base:'base',author:'Tester',branch:'feature',target:'main',baseRef:'HEAD',headRef:'feature',
   summary:'',reason:'',risk:'Low',confidence:5,created:'2026-01-02T13:00:00Z',host:'',own:true,outside:false,
   draft:false,attempts:0,findings:null,notes:null,history:null,title:'Check onboarding',head:'0123456789',seen,
   checks:[{name:'Browser journey',state:'Passed',frames:3,evidence:'Completed',confidence:0}],
   impact:{limited:false,trees:[{repo:'/client',commit:'987654321'}],matches:[{tree:0,path:'home.js',line:42,symbol:'Onboard',caller:'Home',snippet:'Onboard()'}]},
   diff:'diff --git a/a.js b/a.js\n@@ -1 +1 @@\n-before\n+after\ndiff --git a/z.js b/z.js\n@@ -1 +1 @@\n-before\n+Onboard()'}
 const files=new Set(['/ui.js','/icons.js','/reviews.js','/transport.js','/studio-grant.js'])
 const delayedLookup=Promise.withResolvers<void>(),delayedStart=Promise.withResolvers<void>()
 const delayedInbox=Promise.withResolvers<void>(),delayedSync=Promise.withResolvers<void>()
 const syncStarted=Promise.withResolvers<void>()
 const synced: unknown[]=[]
 const opened: string[]=[]
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url())
  if(u.origin!=='https://fixture.invalid')return route.abort()
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<dialog id="modal"></dialog><div id="toast"></div><main></main>'})
  if(files.has(u.pathname))return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../web'+u.pathname,import.meta.url),'utf8')})
  if(u.pathname!=='/api/reviews')return route.abort()
  if(req.method()==='GET'){
   const pid=u.searchParams.get('project')
   if(synced.length&&pid===project.id)await delayedInbox.promise
   const item=pid==='second'?{...review,project:pid,title:'Second project'}:review
   if(u.searchParams.get('id'))opened.push(item.project)
   return route.fulfill({json:u.searchParams.get('id')?item:{items:[item],policies:{'/app':rules},grants}})
  }
  const data=record(req.postDataJSON())
  if(data.action==='sync'){
   synced.push([data.project,data.repo])
   syncStarted.resolve()
   await delayedSync.promise
   return route.fulfill({json:true})
  }
  if(data.action==='start'){
   await delayedStart.promise
   return route.fulfill({json:review.id})
  }
  if(data.version!==review.version)return route.abort()
  if(data.action==='protection'){
   await delayedLookup.promise
   return route.fulfill({json:'Checks for the first project'})
  }
  if(data.action==='replay')return route.fulfill({json:{version:review.version,head:review.head,frames:evidence.frames}})
  if(data.action==='viewed'){review.seen.push(stringField(data.value));return route.fulfill({json:true})}
  return route.abort()
 })
 const page=await context.newPage()
 page.setDefaultTimeout(4000)
 const errors: string[]=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto('https://fixture.invalid/')
 await page.evaluate(async p=>{
  const url=new URL('/reviews.js',location.href)
  const {renderReviews}: {renderReviews: unknown}=await import(url.href)
  if(typeof renderReviews!=='function')throw Error('Missing review view')
  await renderReviews(document.querySelector('main'),p,[p,{...p,id:'second',name:'Other'}])
 },project)
 const click=(name: string)=>page.getByRole('button',{name,exact:true}).first().click()
 await page.locator('[data-rv=detail]').click()
 await click('Replay 3 steps')
 await click('Next')
 assert.match(await page.locator('.rv-player p').innerText(),/click #next/)
 await click('Close')
 await click('Impact')
 assert.match(await page.locator('.rv-flow-edge').innerText(),/home\.js/)
 await click('Changes 2')
 assert.equal(await page.locator('.rv-patch header b').innerText(),'z.js')
 await click('Viewed · next')
 await page.locator('.rv-patch header b').filter({hasText:'a.js'}).waitFor()
 assert.deepEqual(review.seen,['z.js'])
 // Two projects share a checkout. Late responses from the first project
 // must neither offer a confirmation for the second nor reopen the first.
 const posted=()=>page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/reviews')
 const switchProject=async(id:string)=>{
  await page.selectOption('[name=project]',id)
  await page.locator('[data-rv=detail][data-project="'+id+'"]').waitFor()
 }
 await click('Overview')
 const check=await page.locator('[data-rv=protection]').elementHandle()
 const lookup=posted()
 await click('Check protection')
 await lookup
 await click('Inbox')
 await switchProject('second')
 await page.locator('[data-rv=detail]').click()
 await page.locator('[data-rv=protection]').waitFor()
 delayedLookup.resolve()
 await page.waitForFunction(button=>!button.hasAttribute('disabled'),check)
 assert.equal(await page.locator('dialog[open]').count(),0)
 await click('Inbox')
 await switchProject(project.id)
 await click('New review')
 const confirm=await page.locator('dialog button[type=submit]').elementHandle()
 const start=posted()
 await click('Start review')
 await start
 await page.keyboard.press('Escape')
 await switchProject('second')
 const before=opened.length
 delayedStart.resolve()
 await page.waitForFunction(button=>!button.hasAttribute('disabled'),confirm)
 assert.equal(opened.length,before)
 assert.equal(await page.locator('select[name=project]').inputValue(),'second')
 const sync=await page.locator('[data-rv=sync]').elementHandle()
 const syncing=posted()
 await click('Sync requests')
 await Promise.all([syncing,syncStarted.promise])
 const loading=page.waitForRequest(r=>new URL(r.url()).searchParams.get('project')===project.id)
 await page.selectOption('[name=project]',project.id)
 await loading
 assert.equal(await page.locator('.rv').evaluate(el=>el.hasAttribute('inert')),true)
 delayedInbox.resolve()
 await page.locator('[data-rv=detail][data-project=demo]').waitFor()
 delayedSync.resolve()
 await page.waitForFunction(button=>!button.hasAttribute('disabled'),sync)
 assert.deepEqual(synced,[['second','/app']])
 assert.equal(await page.locator('.rv').evaluate(el=>el.hasAttribute('inert')),false)
 assert.deepEqual(errors,[])
})
