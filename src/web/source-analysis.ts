import {api,btn,modal,closeModal,toast,required as $} from './ui.js'
import {isRecord} from './transport.js'
import type {MediaSource, SourceNote, StartTask} from './media-contract.js'

interface AnalysisContext {
 projectId: string
 root: HTMLElement
 chosen: Set<string>
 refresh: ()=>void
}

function isSourceNote(value: unknown): value is SourceNote {
 return isRecord(value) && typeof value.sourceId==='string' && typeof value.text==='string' &&
  typeof value.token==='string' && typeof value.expires==='number' && Number.isFinite(value.expires)
}

// Notes stay in this view until sent, deselected or discarded. Do not store
// them in the project, a saved workflow, browser storage or the composer.
export function sourceAnalysis({projectId,root,chosen,refresh}: AnalysisContext){
 const pending=new Map<string,SourceNote>()
 const strip=document.createElement('div')
 strip.className='cr-studio-report'
 strip.hidden=true
 strip.setAttribute('role','status')
 $('.cr-input',root).before(strip)
 function sync(list: MediaSource[]){
  for(const id of pending.keys()){
   if(!chosen.has(id)||!list.some(s=>s.id===id))pending.delete(id)
  }
  strip.replaceChildren()
  strip.hidden=!pending.size
  if(!pending.size)return
  strip.append('Sharing notes with the next planner request ')
  for(const s of list){
   if(!pending.has(s.id))continue
   const b=document.createElement('button')
   b.className='btn sm'
   b.textContent='Remove · '+s.name
   b.onclick=()=>{pending.delete(s.id);sync(list)}
   strip.append(b)
  }
 }
 function bind(request: StartTask){
  const notes=[...pending.values()]
  if(notes.length){
   if(request.kind==='image'||request.youtube)throw Error('Remove source notes before generating an image or requesting automatic upload.')
   if(notes.some(n=>n.expires*1000<=Date.now()||!request.sourceIds.includes(n.sourceId)))throw Error('A source changed or a note expired. Rescan or remove it.')
   request.sourceNotes=notes
  }
  return ()=>{
   for(const note of notes)if(note===pending.get(note.sourceId))pending.delete(note.sourceId)
  }
 }
 function open(s: MediaSource,player: string){
  const m=modal(s.name,`<section data-sensitive>
   <div class="cr-inspect">${player}</div>
   <p class="hint">Scan up to five minutes for scene changes and quiet intervals. All analysis runs on this device with FFmpeg.</p>
   <label class="field">Start in seconds<input type="number" value="0" min="0" max="86400" step="1" required></label>
   <label><input type="checkbox"> Include speech using the local Dictation model</label>
   <footer class="actions">${btn('Use playhead','','seek')}${btn('Scan locally','search','scan','btn primary')}</footer>
   <div data-result hidden>
    <label class="field">Private preview · edit or remove sensitive details<textarea dir="auto" rows="7" autocomplete="off" spellcheck="false"></textarea></label>
    <p class="hint">Attach these notes to your next video or brief. The planner and approved fallbacks may run in the cloud. Generated versions are saved and may include these details. Notes expire after 15 minutes.</p>
    <footer class="actions"><button type="button" class="btn" data-close>Cancel</button>${btn('Attach notes to next task','plus','attach','btn primary')}</footer>
   </div>
  </section>`,720)
  const find=<T extends HTMLElement=HTMLElement>(q:string)=>$<T>(q,m)
  const start=find<HTMLInputElement>('[type=number]'),speech=find<HTMLInputElement>('[type=checkbox]'),scan=find<HTMLButtonElement>('[data-do=scan]'),seek=find<HTMLButtonElement>('[data-do=seek]')
  const result=find('[data-result]'),text=find<HTMLTextAreaElement>('textarea'),playerNode=find<HTMLMediaElement>('video,audio')
  const controller=new AbortController()
  m.addEventListener('close',()=>controller.abort(),{once:true})
  // Reopening an attached preview pauses sharing while the user edits.
  // Closing or cancelling must never leave the earlier text attached.
  let note=pending.get(s.id)??null
  if(note){pending.delete(s.id);refresh()}
  function show(data: SourceNote|null){
   note=data
   text.value=data?.text||''
   result.hidden=!note
  }
  show(note)
  speech.onchange=start.oninput=()=>show(null)
  seek.onclick=()=>{start.value=String(Math.floor(playerNode.currentTime||0));show(null)}
  scan.onclick=async()=>{
   if(!start.reportValidity())return
   playerNode.pause()
   scan.disabled=seek.disabled=start.disabled=speech.disabled=true
   show(null)
   scan.textContent='Scanning…'
   try{
    const data=await api('/api/media/analysis',{projectId,sourceId:s.id,start:start.valueAsNumber,speech:speech.checked},controller.signal)
    if(!result.isConnected||!root.isConnected||controller.signal.aborted)return
    if(!isSourceNote(data)||data.sourceId!==s.id)throw Error('Unable to verify this scan. Scan the source again.')
    show(data)
    text.focus()
   }finally{
    scan.disabled=seek.disabled=start.disabled=speech.disabled=false
    scan.textContent='Scan again'
   }
  }
  find<HTMLButtonElement>('[data-do=attach]').onclick=()=>{
   if(!note||!strip.isConnected||note.sourceId!==s.id||note.expires*1000<=Date.now())return toast('Scan the source again.')
   if(pending.size>=4&&!pending.has(s.id))return toast('Attach up to four source notes at a time.')
   if(!text.value.trim()||new TextEncoder().encode(text.value).length>16000)return toast('Include some text and keep it under 16 KB.')
   pending.set(s.id,{...note,text:text.value})
   chosen.add(s.id)
   closeModal()
   refresh()
  }
 }
 return {open,sync,bind}
}
