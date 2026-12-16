import {api,esc,icon,btn,ib,fields,options,modal,closeModal,toast,$,$$,foot,shortDate} from './ui.js'

const glyph={image:'image',video:'clapperboard',audio:'audio-lines',link:'globe',text:'file-text',auto:'sparkles'}
const timecode=t=>[Math.floor(t/60),Math.floor(t%60)].map(x=>String(x).padStart(2,'0')).join(':')
const types=[['auto','Auto'],['video','Video'],['image','Image'],['text','Brief']]
const playback=(item,kind=item.kind)=>kind==='image'?`<img src="${esc(item.url)}" alt="${esc(item.title||item.name||'Image preview')}">`:
 kind==='audio'?`<audio controls preload="metadata" src="${esc(item.url)}"></audio>`:
 `<video controls playsinline preload="metadata" ${item.thumbnail?'poster="'+esc(item.thumbnail)+'"':''} src="${esc(item.url)}"></video>`

export async function creative(root,{project,account,showProject},composer,selected){
 const projectId=project.id,endpoint='/api/media',read=()=>api(endpoint+'?projectId='+encodeURIComponent(projectId))
 const post=params=>api(endpoint,{projectId,...params})
 let state=await read(),timer,current='',lastPreview='',kind='auto',playhead=0
 if(!root.isConnected)return
 const chosen=new Set()
 const versions=()=>state.items.filter(x=>x.status==='complete')
 const active=()=>state.items.find(x=>x.status==='running')
 const currentItem=()=>versions().find(x=>x.id===current)
 const byId=id=>state.items.find(x=>x.id===id)
 const ordinal=id=>versions().length-versions().findIndex(x=>x.id===id)
 if(selected!=='new'){
  const old=byId(selected)
  current=old?.status==='complete'?old.id:old?.parentId||versions()[0]?.id||''
  playhead=old?.playhead||0
  if(currentItem()?.kind==='image')kind='image'
 }
 root.innerHTML=`<div class="creative">
 <section class="cr-left" aria-label="Media preview">
  <div class="cr-head" data-tools></div>
  <div class="cr-preview"></div>
  <div class="cr-head cr-sourcehead"><strong>Sources</strong><span data-count></span><span class="cr-spacer"></span>
  ${ib('Refresh sources','refresh-cw','cr-refresh')}${btn('Add sources','plus','cr-add','btn sm')}</div>
  <div class="cr-sources" aria-label="Project sources"></div>
 </section>
 <section class="cr-right" aria-label="Creative conversation">
  <div class="cr-head"><img src="/mark.svg" width="20" alt=""><strong>Orchestrator</strong><span class="cr-spacer"></span>${ib('Image model and key','settings-2','cr-settings')}</div>
  <div class="cr-log" role="log" aria-live="polite"></div>
  <div class="cr-compose"><div class="cr-modes"></div><div class="cr-input"></div></div>
 </section></div>`
 const el=q=>$(q,root)
 const input=composer('Describe an edit or ask for a new version…',async prompt=>{
  if(active())throw Error('Wait for the current version or stop it first.')
  if(kind==='image'&&!state.hasImageKey){imageSettings();throw Error('Connect your image model to continue.')}
  const sourceIds=[...chosen].filter(id=>state.sources.some(s=>s.id===id))
  const player=el('.cr-preview video')
  if(player){player.pause();playhead=player.currentTime||0}
  const next=await post({prompt,kind,sourceIds,parentId:current,fresh:!current,playhead})
  if(!root.isConnected)return
  state=next
  if(state.items[0]?.status==='complete')current=state.items[0].id
  redraw();schedule()
 })
 $('.cr-input',root).append(input)
 const prompt=$('textarea',input)
 function setMode(next){
  kind=next;input.dataset.directImage=String(kind==='image')
  prompt.placeholder=kind==='image'?'Describe the image or what to change…':kind==='text'?'Describe the brief or ask about your sources…':current?'Describe an edit or ask for a new version…':'Describe what you want to make…'
  el('.cr-modes').innerHTML=types.map(([k,v])=>`<button data-mode="${k}" aria-pressed="${kind===k}">${icon(glyph[k],14)}${v}</button>`).join('')+`<span class="cr-time"></span>`
  const existing=el('.cr-note')
  if(existing)existing.remove()
  let msg=''
  if(kind==='image'){
   const count=state.sources.filter(s=>chosen.has(s.id)&&s.kind==='image').length+(currentItem()?.kind==='image'?1:0)
   msg=`OpenAI Images · ${count?count+' image'+(count===1?'':'s')+' and prompt':'Prompt only'} · API charges apply`
  }else if(!state.ffmpeg&&kind==='video')msg='Install FFmpeg and ffprobe for local video previews.'
  if(msg)el('.cr-modes').insertAdjacentHTML('afterend',`<p class="cr-note">${esc(msg)} ${kind==='video'?btn('Setup guide','','cr-ffmpeg','link'):''}</p>`)
  showTime()
 }
 function showTime(){
  const node=el('.cr-time')
  if(node)node.textContent=currentItem()?.kind==='video'?timecode(playhead):''
 }
 function preview(){
  const item=currentItem(),list=versions()
  el('[data-tools]').innerHTML=`<strong>Preview</strong>${list.length?`<select aria-label="Preview version" class="cr-version">${options([['','New task'],...list.map(x=>[x.id,'Version '+ordinal(x.id)+' · '+(x.kind==='text'?'Brief':x.kind)])],current)}</select>`:''}
   <span class="cr-spacer"></span>
   ${item?.needsReview?'<span class="cr-warning">Source changed</span>':''}
   ${item?.url?account.native?ib('Export package','download','cr-export'):`<a class="icon-btn" title="Download preview" aria-label="Download preview" href="${esc(item.url)}" download="${esc((item.title||project.name).slice(0,90))}${item.kind==='video'?'.mp4':'.png'}">${icon('download')}</a>`:''}
   ${item?btn('Prepare post','share-2','cr-package','btn sm'):''}`
  if(el('.cr-version'))el('.cr-version').onchange=e=>switchVersion(e.target.value)
  const key=current||'empty'
  if(lastPreview===key)return
  lastPreview=key
  const canvas=el('.cr-preview')
  canvas.classList.toggle('cr-film',!!item?.url)
  canvas.classList.toggle('cr-paper',item?.kind==='text')
  if(!item){
   canvas.innerHTML=`<div class="cr-begin"><div class="cr-illustration" aria-hidden="true"><i>${icon('audio-lines',21)}</i><i>${icon('clapperboard',28)}</i><i>${icon('image',22)}</i></div>
    <h1>What will you create?</h1><p>Bring your footage, images and references together.<br>Describe the result in your own words.</p>
    ${btn('Add sources','folder-plus','cr-add','btn')}</div>`
  }else if(item.kind==='text'){
   canvas.innerHTML=`<article><small>CREATIVE BRIEF</small><h1>${esc(item.title||project.name)}</h1><p>${esc(item.answer)}</p></article>`
  }else{
   canvas.innerHTML=playback(item)
   const player=$('video',canvas)
   if(player){
    player.onloadedmetadata=()=>{if(playhead>0)player.currentTime=Math.min(playhead,player.duration||playhead)}
    player.ontimeupdate=()=>{playhead=player.currentTime;showTime()}
   }
  }
 }
 function switchVersion(id){
  current=id;playhead=currentItem()?.playhead||0
  setMode(currentItem()?.kind==='image'?'image':'auto')
  preview();conversation()
 }
 function sources(){
  const list=state.sources
  for(const id of chosen)if(!list.some(s=>s.id===id))chosen.delete(id)
  el('[data-count]').textContent=chosen.size?chosen.size+' selected':list.length||''
  el('.cr-sources').innerHTML=list.length?list.map((s,i)=>{
   const link=s.kind==='link',picked=chosen.has(s.id)
   const label=link?(s.excerpt?'Imported':'Reference'):s.duration?timecode(s.duration):s.kind
   return `<div class="cr-source" data-source="${esc(s.id)}">
    <button class="cr-thumb" data-open title="Preview ${esc(s.name)}" aria-label="Preview ${esc(s.name)}">
     ${s.kind==='image'?`<img loading="lazy" src="${esc(s.url)}" alt="">`:s.kind==='video'&&i<10?`<video muted preload="metadata" playsinline src="${esc(s.url)}#t=0.1"></video>`:icon(glyph[s.kind],26)}
     <small>${esc(label)}</small>
    </button>
    <button class="cr-mark" aria-pressed="${picked}" title="Use ${esc(s.name)}" aria-label="Use ${esc(s.name)}" data-pick>${picked?icon('check',13):''}</button>
    <span class="truncate" title="${esc(s.name)}">${esc(s.name)}</span></div>`
  }).join(''):`<button class="cr-add" data-do="cr-add">${icon('plus',18)}Add a folder, file or link</button>`
 }
 function conversation(){
  const log=el('.cr-log')
  const items=selected==='new'&&!current&&!active()&&!state.items[0]?.error?[]:state.items
  log.innerHTML=items.length?[...items].reverse().map(x=>`<article data-entry="${esc(x.id)}" class="cr-entry">
   <p class="cr-you">${esc(x.prompt)}</p>
   <div class="cr-response"><div><small>${shortDate(x.createdAt)}${x.playhead?' · '+timecode(x.playhead):''}</small></div>
   ${x.status==='running'?`<div class="cr-working">${icon('loader-circle',15)}Preparing your version…${btn('Stop','','cr-stop','btn sm')}</div>`:x.status==='complete'?
    `<p>${esc(x.kind==='text'?x.title||'Your brief is ready.':x.answer||'Ready to preview.')}</p>
     ${x.memoryError?`<p class="hint">${esc(x.memoryError)}</p>`:""}<div class="cr-version-tools"><button class="cr-jump" data-version="${esc(x.id)}" aria-pressed="${x.id===current}">${icon(glyph[x.kind],15)}Version ${ordinal(x.id)}${icon(x.id===current?'check':'arrow-up-right',14)}</button>
     <button data-schedule="${esc(x.id)}" title="Schedule this prompt">${icon('calendar-clock',14)}Schedule prompt</button></div>`:
    `<p>${esc(x.error||'Task stopped.')}</p><button class="link" data-retry="${esc(x.id)}">Edit request</button>`}</div>
   </article>`).join(''):`<div class="cr-intro"><h3>Start with an idea</h3><p>Add your sources or describe a new image. You can ask for changes at any point in a preview.</p>
    ${[['video','Edit a short video'],['image','Create an image'],['text','Write a creative brief']].map(([k,v])=>`<button data-suggest="${k}">${icon(glyph[k],17)}${v}${icon('arrow-up-right',14)}</button>`).join('')}</div>`
  const entry=current&&el('[data-entry="'+CSS.escape(current)+'"]')
  if(entry&&!active()&&current===selected)entry.scrollIntoView({block:'nearest'})
  else log.scrollTop=log.scrollHeight
 }
 function redraw(){sources();preview();conversation();setMode(kind)}
 function schedule(){
  clearTimeout(timer)
  if(!active()||!root.isConnected)return
  timer=setTimeout(async()=>{
   if(!root.isConnected)return
   const id=active()?.id
   try{
    state=await read()
    if(!root.isConnected)return
    if(byId(id)?.status==='complete'){current=id;playhead=byId(id).playhead||0;if(byId(id).kind==='image')kind='image'}
    if(!active())redraw()
   }catch(e){toast(e.message)}
   schedule()
  },1300)
 }
 function imageSettings(){
  const m=modal('Image generation',`<form data-sensitive>${fields('OpenAI image model','imageModel',state.imageModel)}
    ${fields('API key','imageKey','',state.hasImageKey?'Saved in system keychain':'Enter an OpenAI API key','password')}
    <p class="hint">Image requests send the prompt and selected reference images to OpenAI. Local-only projects block this connection.</p>${foot('Save settings')}</form>`)
  $('form',m).onsubmit=async e=>{e.preventDefault();state=await post({action:'settings',...Object.fromEntries(new FormData(e.target))});closeModal();toast('Image settings saved')}
 }
 function ffmpegGuide(){
  const m=modal('Set up local video rendering',`<p>Install a build of FFmpeg that includes ffprobe, H.264 encoding and the drawtext filter for captions. Add both executables to your system PATH and restart Harness.</p>
   <p class="hint">Check the installation in a terminal with <code>ffmpeg -version</code> and <code>ffprobe -version</code>. Your original footage stays on disk.</p>
   <footer class="actions">${btn('Check again','refresh-cw','recheck')}${btn('FFmpeg downloads','external-link','download','btn primary')}</footer>`)
  $('[data-do=download]',m).onclick=()=>api('/api/browser',{projectId,action:'open',url:'https://ffmpeg.org/download.html'})
  $('[data-do=recheck]',m).onclick=async()=>{state=await read();setMode(kind);if(state.ffmpeg)closeModal();toast(state.ffmpeg?'Video tools available':'FFmpeg or ffprobe is still missing.')}
 }
 function inspectSource(s){
  if(s.kind!=='link'){
   modal(s.name,`<div class="cr-inspect">${playback(s)}</div>`,720);return
  }
  const m=modal(s.name,`<p class="cr-copytext">${esc(s.url)}</p>${s.excerpt?`<p class="cr-excerpt">${esc(s.excerpt)}</p>`:''}
   <p class="hint">Import reads this public URL once without cookies. The project can use imported text and media in future tasks.</p>
   <footer class="actions">${btn('Open in browser','globe','open')}${btn('Import source','import','import','btn primary')}</footer>`)
  $('[data-do=open]',m).onclick=async()=>{await api('/api/browser',{projectId,action:'open',url:s.url});closeModal()}
  $('[data-do=import]',m).onclick=async e=>{
   const b=e.currentTarget;b.disabled=true
   try{state=await post({action:'import',sourceIds:[s.id]});closeModal();sources();toast('Source imported')}finally{b.disabled=false}
  }
 }
 root.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return
  const d=b.dataset,s=state.sources.find(s=>s.id===b.closest('[data-source]')?.dataset.source)
  if(d.mode){setMode(d.mode);prompt.focus();return}
  if(d.version){switchVersion(d.version);return}
  if(d.schedule){
   const x=byId(d.schedule)
   if(x?.status==='complete')window.dispatchEvent(new CustomEvent('harness-schedule',{detail:{projectId,prompt:x.prompt}}))
   return
  }
  if(d.retry||d.suggest){
   const item=byId(d.retry)
   setMode(item?.kind||d.suggest||'auto')
   prompt.value=item?.prompt||({video:'Edit the supplied footage into a short video about ',image:'Create an image of ',text:'Write a creative brief using my references for '})[kind]
   prompt.oninput();prompt.focus();return
  }
  if(s&&'open' in d)return inspectSource(s)
  if(s&&'pick' in d){
   if(chosen.has(s.id))chosen.delete(s.id);else chosen.add(s.id)
   sources();setMode(kind);return
  }
  switch(d.do){
   case 'cr-add':showProject('creative',project);break
   case 'cr-refresh':state=await read();sources();setMode(kind);toast('Sources refreshed');break
   case 'cr-settings':imageSettings();break
   case 'cr-ffmpeg':ffmpegGuide();break
   case 'cr-export':await exportPackage(currentItem(),b);break
   case 'cr-package':preparePost(currentItem());break
   case 'cr-stop':state=await post({action:'stop'});redraw();schedule();break
  }
 })
 async function exportPackage(x,b,save){
  if(!account.native||!x?.url||x.status!=='complete')return
  b.disabled=true
  try{
   const folder=await api('/api/pick',{export:true})
   if(!folder||!root.isConnected||x.id!==current)return
   if(save)await save()
   const result=await post({action:'export',itemId:x.id,folder})
   if(!root.isConnected)return
   const text='Package saved in '+result.path
   toast(text)
   const output=$('[data-export-location]',document.getElementById('modal'))
   if(output&&save)output.textContent=text
  }finally{b.disabled=false}
 }
 function preparePost(x){
  if(!x)return
  const channels={
   youtube:{name:'YouTube Studio',url:'https://studio.youtube.com/',visibility:['Unlisted','Private','Public']},
   instagram:{name:'Instagram',url:'https://www.instagram.com/',visibility:['Draft','Public']},
   linkedin:{name:'LinkedIn',url:'https://www.linkedin.com/feed/',visibility:['Draft','Public']}
  }
  const itemId=x.id,version=ordinal(x.id),prior=x.handoffs?.[0]
  const copyField=(name,label,value)=>`<div class="cr-copyline">${fields(label,name,value)}${ib('Copy '+label,'copy','copy-'+name)}</div>`
  const m=modal('Prepare post · Version '+version,`<form class="cr-package"><fieldset>
   <div class="cr-destination">
    <label class="field">Destination<select name="site">${options(Object.entries(channels).map(([k,v])=>[k,v.name]),prior?.destination||'youtube')}</select></label>
    <label class="field">Visibility<select name="visibility"></select></label>
   </div>
   ${fields('Account or channel','channel',prior?.channel||'','Exact account, channel or page name')}
   ${copyField('title','Title',x.title)}
   <div class="cr-copyline"><label class="field">Description<textarea name="description" rows="3">${esc(x.description)}</textarea></label>${ib('Copy description','copy','copy-description')}</div>
   ${copyField('tags','Tags',(x.tags||[]).join(', '))}
   ${x.path?copyField('path','File path',x.path):''}
   <div class="cr-copy-actions">${btn('Save copy','save','save-copy','btn sm')}
   ${account.native&&x.url?btn('Export package','download','export','btn sm'):x.thumbnail?`<a class="link" href="${esc(x.thumbnail)}" download="thumbnail.jpg">Download thumbnail</a>`:''}</div>
   <div class="hint" role="status" data-export-location></div>
   <div class="cr-handoff" data-handoff></div>
   <div class="cr-history" data-history></div>
  </fieldset></form>`,540)
  const f=$('form',m),field=f.elements,fieldset=$('fieldset',f)
  if(field.path)field.path.readOnly=true
  field.channel.autocomplete='off'
  field.channel.maxLength=200
  f.onsubmit=e=>e.preventDefault()
  const destination=()=>channels[field.site.value]
  const copy=()=>({title:field.title.value,description:field.description.value,tags:field.tags.value.split(',').map(x=>x.trim()).filter(Boolean)})
  const target=()=>({destination:field.site.value,channel:field.channel.value.trim(),visibility:field.visibility.value})
  const matches=h=>{
   const packageData={...copy(),...target()}
   return Object.keys(packageData).every(k=>k==='tags'?JSON.stringify(packageData.tags)===JSON.stringify(h.tags||[]):packageData[k]===h[k])
  }
  function status(){
   const h=x.handoffs?.[0],dirty=h&&!matches(h),ready=h&&!dirty&&!h.changed
   const summary=h?`${esc(h.channel)} · ${esc(channels[h.destination]?.name)} · ${esc(h.visibility)}`:''
   let body
   if(!ready){
    const reason=h?.changed|| (dirty?'Package or destination changed':'')
    body=`<strong>${reason?esc(reason)+' · prepare again':'Local handoff'}</strong>
     <p class="hint">Check the account and visibility in the browser. You control the upload.${field.visibility.value==='Public'?' Public requires another confirmation.':''}</p>
     ${btn('Prepare handoff','check','handoff-prepare','btn primary')}`
   }else if(h.resultUrl){
    body=`<strong>${icon('circle-check',15)} Link recorded by you</strong><p>${summary}</p>
     <p class="hint">${shortDate(h.recordedAt)} · Upload and visibility unverified</p><div class="cr-record">${esc(h.resultUrl)}</div>`
   }else if(h.visibility==='Public'&&!h.publicConfirmedAt){
    body=`<strong>Confirm public intent</strong><p>${summary}</p>
     <p class="hint">This records your decision for version ${version} only. You still upload and publish in the browser.</p>
     ${btn('Confirm public intent','check','handoff-confirm','btn primary')}`
   }else{
    body=`<strong>Ready for manual upload</strong><p>${summary}${h.publicConfirmedAt?' · Public intent confirmed':''}</p>
     <p class="hint">Check the signed-in account and choose ${esc(h.visibility)}. Harness cannot verify the upload.</p>
     ${btn('Open project browser','external-link','handoff-open','btn primary')}
     <div class="cr-copyline">${fields('After uploading, paste the post link','resultUrl','','https://…','url')}${btn('Record link','','handoff-record','btn sm')}</div>`
   }
   $('[data-handoff]',f).innerHTML=body
   const past=(x.handoffs||[]).filter(y=>y.changed)
   const history=$('[data-history]',f)
   history.innerHTML=past.length?`<details><summary>Earlier handoffs (${past.length})</summary>${past.map(y=>`<details><summary>${esc(y.channel)} · ${esc(y.visibility)} · ${shortDate(y.createdAt)}</summary>
    <p class="hint">${esc(channels[y.destination]?.name)} · ${esc(y.changed)}${y.publicConfirmedAt?' · Public intent confirmed':''}</p>
    <p>${esc(y.title)}</p><p>${esc(y.description)}</p><p>${esc((y.tags||[]).join(', '))}</p>${y.resultUrl?`<div class="cr-record">${esc(y.resultUrl)}</div>`:''}</details>`).join('')}</details>`:''
  }
  field.visibility.innerHTML=options(destination().visibility,prior?.visibility)
  field.site.onchange=()=>{field.channel.value='';field.visibility.innerHTML=options(destination().visibility);status()}
  f.oninput=e=>{if(!['site','resultUrl'].includes(e.target.name))status()}
  status()
  for(const b of $$('[data-do^="copy-"]',f))b.onclick=async()=>{
   const control=field[b.dataset.do.slice(5)]
   try{await navigator.clipboard.writeText(control.value);toast('Copied')}catch{control.select();toast('Use your copy shortcut to copy the selected text.')}
  }
  function update(data){
   state=data;x=byId(itemId)
   if(f.isConnected&&x)status()
   if(root.isConnected)conversation()
  }
  const save=async()=>update(await post({action:'package',itemId,...copy()}))
  $('[data-do=save-copy]',f).onclick=async()=>{await save();toast('Copy saved for this version')}
  const exportButton=$('[data-do=export]',f)
  if(exportButton)exportButton.onclick=()=>exportPackage(x,exportButton,save)
  $('[data-handoff]',f).onclick=async e=>{
   const action=e.target.closest('button')?.dataset.do
   if(!action||fieldset.disabled)return
   const h=x.handoffs?.[0]
   if(action==='handoff-prepare'&&!field.channel.value.trim()){field.channel.focus();toast('Enter the intended account or channel.');return}
   if(action!=='handoff-prepare'&&(!h||h.changed||!matches(h))){status();return}
   const request={itemId,handoffId:h?.id}
   fieldset.disabled=true
   try{
    if(action==='handoff-prepare'){
     const settings=target()
     await save()
     update(await post({action:'prepare-handoff',...settings,itemId}))
    }else if(action==='handoff-confirm'){
     update(await post({action:'confirm-handoff',...request,confirmPublic:true}))
    }else if(action==='handoff-record'){
     update(await post({action:'record-handoff',...request,resultUrl:field.resultUrl.value.trim()}))
    }else if(action==='handoff-open'){
     update(await post({action:'check-handoff',...request}))
     if(!f.isConnected||!root.isConnected)return
     await api('/api/browser',{projectId,action:'open',url:channels[h.destination].url})
     toast('Browser opened. Keep this copy beside your upload.')
    }
   }catch(err){
    const fresh=await read()
    if(fresh.items.find(v=>v.id===itemId)?.handoffs?.[0]?.changed)update(fresh)
    throw err
   }finally{fieldset.disabled=false}
  }
 }
 redraw();schedule()
 return ()=>{clearTimeout(timer);for(const player of $$('video,audio',root))player.pause()}
}
