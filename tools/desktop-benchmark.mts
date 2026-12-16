// node tools/desktop-benchmark.mts [--web] [--runs=3] [--seconds=22]
// Isolated performance probe. The native mode extends the existing verify-ui
// test hook in a temporary build. No executable in a release is modified.
import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir, release} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {parseArgs} from 'node:util'
import type {APIResponse, Browser, CDPSession, Page} from 'playwright-core'
import {required} from './fixture-data.mts'

type Counter = {id: number, cpu: number, rss: number}
type Sample = {time: number, counters: Counter[]}
type Measurement = {
 profile: 'empty' | 'populated'
 composerReadyMs: number
 host: ReturnType<typeof summarize>
 chrome?: ReturnType<typeof summarize>
 rejectedInvalidRequests?: number
}

const {values}=parseArgs({options:{web:{type:'boolean'},seconds:{type:'string',default:'22'},runs:{type:'string',default:'3'}}})
const native=!values.web,runs=Number(values.runs),seconds=Number(values.seconds)
assert(Number.isInteger(runs)&&runs>=1&&runs<=20,'--runs must be 1 through 20')
assert(Number.isInteger(seconds)&&seconds>=3&&seconds<=120,'--seconds must be 3 through 120')
const win=process.platform==='win32',mac=process.platform==='darwin'
const baseDir=mac&&native?join(process.cwd(),'dist'):tmpdir()
await mkdir(baseDir,{recursive:true})
const root=await mkdtemp(join(baseDir,'harness-benchmark-'))
const bundle=join(root,'Harness.app')
const binary=mac&&native?join(bundle,'Contents','MacOS','Harness'):join(root,win?'probe.exe':'probe')
const text=(exe: string,args: string[])=>execFileSync(exe,args,{encoding:'utf8',timeout:10000}).trim()
const path=process.cwd()
const launchEnv=(dir: string)=>{
 const env: Record<string,string>={HOME:dir,USERPROFILE:dir,APPDATA:dir,LOCALAPPDATA:dir,
   XDG_CONFIG_HOME:dir,XDG_DATA_HOME:dir,XDG_CACHE_HOME:dir,WEBVIEW2_USER_DATA_FOLDER:join(dir,'webview'),
   TMP:dir,TEMP:dir,TMPDIR:mac&&native?tmpdir():dir}
 for(const key of ['PATH','SystemRoot','WINDIR','LANG','LC_ALL','DISPLAY','XAUTHORITY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS','WEBKIT_DISABLE_DMABUF_RENDERER','LIBGL_ALWAYS_SOFTWARE']){
  const value=process.env[key]
  if(value)env[key]=value
 }
 return env
}

async function build(){
 const flags=['build','-trimpath','-buildvcs=false','-ldflags=-s -w','-o',binary]
 const env={...process.env}
 if(native){
  // Drive the production webview via its verification path. Point only the
  // probe at our synthetic data and delay its normal exit until sampled.
  const Replace: Record<string,string>={}
  for(const name of ['main.go','desktop.go']){
   const src=await readFile(join(path,name),'utf8')
   let probe
   if(name==='main.go'){
    probe=src.replace('*data = tmp','if *data == "" { *data = tmp }')
   } else {
    probe=src.replace('runtime.Quit(ctx)',`go func() {
                    time.AfterFunc(150*time.Second, func(){runtime.Quit(ctx)})
                    var signal string
                    fmt.Scanln(&signal)
                    runtime.Quit(ctx)
                  }()`)
    assert(probe.includes('time.AfterFunc(150*time.Second'),'verify-ui exit hook changed')
    // Fail closed if the populated profile shows an empty composer.
    probe=probe.replace('microphone:!!navigator','projects:document.querySelectorAll(".project-items [data-id]").length, threads:document.querySelectorAll(".run-body [data-act=steer]").length, microphone:!!navigator')
    assert(probe.includes('projects:document.querySelectorAll'),'verify-ui ready hook changed')
   }
   assert.notEqual(probe,src,name+' verification hook changed')
   Replace[join(path,name)]=join(root,name)
   await writeFile(join(root,name),probe)
  }
  const overlay=join(root,'overlay.json')
  await writeFile(overlay,JSON.stringify({Replace}))
  flags.push('-overlay',overlay,'-tags',process.platform==='linux'?'desktop,production,webkit2_41':'desktop,production')
  env.CGO_ENABLED=win?'0':'1'
  if(mac){
   await mkdir(join(bundle,'Contents','MacOS'),{recursive:true})
   const info=await readFile(join(path,'packaging','Info.plist'),'utf8')
   await writeFile(join(bundle,'Contents','Info.plist'),info.replace('app.harness.desktop','app.harness.benchmark'))
   env.MACOSX_DEPLOYMENT_TARGET='14.0'
   env.CGO_LDFLAGS=(env.CGO_LDFLAGS||'')+' -framework UniformTypeIdentifiers'
  }
 }
 execFileSync('go',[...flags,'.'],{env,stdio:['ignore','inherit','inherit']})
 if(mac&&native)execFileSync('codesign',['--force','--sign','-',bundle])
}

async function seed(dir: string){
 const save=(name: string,value: unknown)=>writeFile(join(dir,name+'.json'),JSON.stringify(value),{mode:0o600})
 const list=<T,>(n: number,fn: (i: number)=>T)=>Array.from({length:n},(_,i)=>fn(i))
 const createdAt='2026-01-01T12:00:00Z'
 const projects=list(24,i=>({id:'bench'+i,name:'Synthetic project '+i,kind:i<16?'coding':'creative',repos:[],sources:[],skills:[]}))
 await save('projects',projects)
 await save('schedules',projects.map(p=>({id:'plan'+p.id,projectId:p.id,prompt:'Future example',rate:'daily',enabled:true,next:'2099-01-01T00:00:00Z'})))
 for(const p of projects){
  await save('memory-'+p.id,list(20,i=>({id:'note'+i,text:'Synthetic project decision '+i,when:createdAt})))
  if(p.kind!=='coding')continue
  const ids=list(25,i=>p.id+'task'+i)
  await save('runs-'+p.id,ids)
  await Promise.all(ids.map((id,i)=>save('run-'+id,{
   id,projectId:p.id,prompt:'Synthetic coding task '+i,createdAt,status:'complete',answer:'Sample completion. '.repeat(32),
   threads:list(3,t=>({id:'thread'+t,task:'Worker '+t,status:'complete',summary:'Checked the fixture.',messages:[{role:'assistant',text:'Synthetic work. '.repeat(64)}]})),
   changes:[{branch:'example',diff:'- old line\n+ new line\n'.repeat(200)}],
   continue:i<15?{runId:ids[i+1]}:undefined
  })))
 }
 await save('reviews',{policies:{},grants:{},items:list(120,i=>({
  id:'review'+i,project:required(projects[i%16]).id,version:'revision'+i,title:'Sample change '+i,state:'Closed',created:createdAt,
  diff:'- old line\n+ new line\n'.repeat(500),checks:[],findings:[]
 }))})
}

// Restrict sampling to the exact process IDs from the child or disposable
// browser. Never collect process names, command lines or unrelated processes.
async function counters(ids: number[]): Promise<Counter[]>{
 assert(ids.length&&ids.every(n=>Number.isSafeInteger(n)&&n>0))
 if(win){
  const output=text('powershell.exe',['-NoProfile','-NonInteractive','-Command',
   'Get-Process -Id '+ids.join(',')+' -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.TotalProcessorTime.Ticks) $($_.WorkingSet64)" }'])
  return output.split(/\r?\n/).map(row=>{
   const [id,ticks,rss]=row.split(' ').map(Number)
   assert(id!==undefined && ticks!==undefined && rss!==undefined,'Invalid process counters')
   return {id,cpu:ticks/1e7,rss}
  })
 }
 if(mac){
  return text('ps',['-p',ids.join(','),'-o','pid=','-o','time=','-o','rss=']).split('\n').map(row=>{
   const [id,time,kb]=row.trim().split(/\s+/)
   assert(id && time && kb,'Invalid process counters')
   return {id:Number(id),cpu:time.split(':').reduce((s,x)=>s*60+Number(x),0),rss:Number(kb)*1024}
  })
 }
 const ticks=Number(text('getconf',['CLK_TCK']))
 return Promise.all(ids.map(async id=>{
  const stat=await readFile('/proc/'+id+'/stat','utf8')
  const fields=stat.slice(stat.lastIndexOf(')')+2).split(' ')
  const status=await readFile('/proc/'+id+'/status','utf8')
  return {id,cpu:(Number(fields[11])+Number(fields[12]))/ticks,rss:Number(required(status.match(/^VmRSS:\s+(\d+)/m))[1])*1024}
 }))
}

const round=(n: number)=>Math.round(n*100)/100
function summarize(samples: Sample[],ids: (id: number)=>boolean){
 const rows=samples.map(s=>s.counters.filter(p=>ids(p.id)))
 const elapsed=(required(samples.at(-1)).time-required(samples[0]).time)/1000
 const rss=rows.map(set=>set.reduce((sum,p)=>sum+p.rss/1048576,0))
 const stable=required(rows[0]).filter(p=>rows.every(group=>group.some(x=>x.id===p.id)))
 assert(stable.length,'No stable process IDs for sampling')
 const last=required(rows.at(-1))
 const cpu=stable.reduce((sum,p)=>sum+required(last.find(x=>x.id===p.id)).cpu-p.cpu,0)
 assert(Number.isFinite(cpu)&&cpu>=0&&rss.every(n=>Number.isFinite(n)&&n>0),'Invalid OS counters')
 return {idleSeconds:round(elapsed),stableProcesses:stable.length,meanRssMiB:round(rss.reduce((a,b)=>a+b)/rss.length),peakSampleMiB:round(Math.max(...rss)),cpuPercentOfOneCore:round(100*cpu/elapsed)}
}

async function measure(populated: boolean): Promise<Measurement>{
 const dir=await mkdtemp(join(root,'run-'))
 const data=join(dir,'workspace')
 await mkdir(data)
 if(populated)await seed(data)
 const env=launchEnv(dir)
 let browser: Browser | undefined
 let cdp: CDPSession | undefined
 let page: Page | undefined
 let host: string | undefined
 const errors: string[]=[]
 if(!native){
  const {chromium}=await import('playwright-core')
  browser=await chromium.launch({channel:'chrome',headless:true,env})
 }
 const start=performance.now()
 const app=spawn(binary,[...(native?['-verify-ui']:['-web','0']),'-data',data],{cwd:dir,env,stdio:['pipe','pipe','inherit']})
 const exited=once(app,'exit')
 let sampled=false
 const timer=setTimeout(()=>app.kill(),160000)
 try{
  const ready=await new Promise<string>((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('Startup timeout')),20000)
   const lines=createInterface({input:app.stdout})
   lines.on('line',line=>{
    if(line.startsWith(native?'Composer rendered in ':'Harness at ')){
     clearTimeout(timeout)
     resolve(line)
    }
   })
   app.once('error',reject)
   app.once('exit',()=>{clearTimeout(timeout);reject(Error('App exited before the composer was ready'))})
  })
  let composerReadyMs
  if(native){
   composerReadyMs=performance.now()-start
   assert.match(ready,new RegExp('projects:'+(populated?16:0)+'\\b'))
   assert.match(ready,new RegExp('threads:'+(populated?3:0)+'\\b'))
  }else{
   host=ready.slice('Harness at '.length)
   assert.match(host,/^http:\/\/127\.0\.0\.1:\d+$/)
   assert(browser)
   cdp=await browser.newBrowserCDPSession()
   const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1280,height:832}})
   await context.route('**/*',route=>{
    if(new URL(route.request().url()).origin===host)return route.continue()
    errors.push('Unexpected external page request')
    return route.abort()
   })
   page=await context.newPage()
   page.on('pageerror',()=>errors.push('UI exception'))
   await page.goto(host)
   await page.locator('#prompt').waitFor({state:'visible',timeout:15000})
   await page.evaluate(async()=>{await document.fonts.ready;await new Promise(done=>setTimeout(done,0))})
   composerReadyMs=performance.now()-start
   assert.equal(await page.locator('.project-items [data-id]').count(),populated?16:0)
   assert.equal(await page.locator('.run-body [data-act=steer]').count(),populated?3:0)
  }
  await delay(1500)
  assert(app.pid)
  const samples: Sample[]=[],baseline=performance.now()
  for(const offset of [0,seconds*500,seconds*1000]){
   await delay(Math.max(0,baseline+offset-performance.now()))
   const ids=[app.pid]
   if(cdp){
    const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
    ids.push(...processInfo.map(p=>p.id))
   }
   const begin=performance.now()
   const values=await counters([...new Set(ids)])
   samples.push({time:(begin+performance.now())/2,counters:values})
  }
  const result: Measurement={profile:populated?'populated':'empty',composerReadyMs:round(composerReadyMs),host:summarize(samples,id=>id===app.pid)}
  if(!native){
   assert(page && host)
   result.chrome=summarize(samples,id=>id!==app.pid)
   const request=page.context().request
   for(const [endpoint,headers,status] of [
    ['projects',{},403],
    ['projects',{'X-Harness':'1','X-Session':'wrong'},401],
    ['session',{'X-Harness':'1',Origin:'https://example.invalid'},403]
   ] as const){
    const response: APIResponse=await request.get(host+'/api/'+endpoint,{headers,maxRedirects:0})
    assert.equal(response.status(),status,'Expected denied read')
   }
   const invalid=await request.post(host+'/api/session',{headers:{'X-Harness':'1','X-Session':'wrong'},data:{background:true},maxRedirects:0})
   assert.equal(invalid.status(),403)
   assert.deepEqual(errors,[])
   result.rejectedInvalidRequests=4
  }
  assert.equal(app.exitCode,null,'App exited before sampling finished')
  sampled=true
  return result
 }finally{
  if(native&&app.exitCode===null)app.stdin.end('done\n')
  else app.kill()
  const stop=setTimeout(()=>app.kill('SIGKILL'),5000)
  const [code]=await exited.finally(()=>{clearTimeout(timer);clearTimeout(stop)})
  await browser?.close()
  if(native&&sampled)assert.equal(code,0,'Native app did not close cleanly')
 }
}

try{
 await build()
 const measurements: Measurement[]=[]
 for(let i=0;i<runs;i++){
  for(const populated of (i%2?[true,false]:[false,true])){
   const result=await measure(populated)
   measurements.push(result)
   console.error(result.profile+' · '+result.composerReadyMs+' ms · '+result.host.meanRssMiB+' MiB host')
  }
 }
 const medians: Record<string,number>={}
 for(const profile of ['empty','populated']){
  const sorted=measurements.filter(s=>s.profile===profile).map(s=>s.composerReadyMs).sort((a,b)=>a-b)
  medians[profile]=round((required(sorted[Math.floor((runs-1)/2)])+required(sorted[Math.floor(runs/2)]))/2)
 }
 console.log(JSON.stringify({os:process.platform,release:release(),arch:process.arch,mode:native?'native':'development web with disposable Chrome',runs,medianComposerReadyMs:medians,measurements},null,2))
}finally{await rm(root,{recursive:true,force:true,maxRetries:3})}
