import icons from './icons.js'
export {api} from './transport.js'
export {activeStudioGrant} from './studio-grant.js'
export const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c] ?? c)
export function icon(name:string,size=17){
 return '<svg aria-hidden="true" width="'+Number(size)+'" height="'+Number(size)+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.72" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]||icons.box)+'</svg>'
}
function modalElement(): HTMLDialogElement {
 const node=document.getElementById('modal')
 if(!node)throw Error('Missing dialog')
 return node as HTMLDialogElement
}
const dialog=modalElement()
let toastTimer: number | undefined
export function toast(message:unknown){
 const node=dialog.open?dialog.querySelector('.modal-status'):document.getElementById('toast')
 for(const n of document.querySelectorAll('#toast,.modal-status'))n.classList.remove('show')
 if(!node)return
 node.textContent=String(message);node.classList.add('show')
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.classList.remove('show'),4200)
}
export function modal(title:string,body:string,width=480){
 dialog.style.width=Number(width)+'px'
 dialog.onclick=null
 dialog.setAttribute('aria-labelledby','modal-heading')
 dialog.innerHTML='<div class="modal-title"><h2 id="modal-heading">'+esc(title)+'</h2><button type="button" class="icon-btn" aria-label="Close" data-close>'+icon('x')+'</button></div><div class="modal-body">'+body+'</div><div role="status" class="modal-status"></div>'
 if(!dialog.open)dialog.showModal()
 dialog.scrollTop=0
 return dialog
}
export function closeModal(){dialog.onclick=null;dialog.close();dialog.replaceChildren()}
dialog.addEventListener('click',e=>{if(e.target instanceof Element && e.target.closest('[data-close]'))closeModal()})
dialog.addEventListener('cancel',()=>dialog.replaceChildren())
window.addEventListener('unhandledrejection',e=>{if(e.reason?.name!=='AbortError')toast(e.reason?.message||e.reason)})
export function $<T extends HTMLElement = HTMLElement>(query:string,root:ParentNode=document):T|null {
 return root.querySelector<T>(query)
}
export function required<T extends HTMLElement = HTMLElement>(query:string,root:ParentNode=document):T {
 const node=$<T>(query,root)
 if(!node)throw Error('Missing element '+query)
 return node
}
export function $$<T extends HTMLElement = HTMLElement>(query:string,root:ParentNode=document):T[] {
 return [...root.querySelectorAll<T>(query)]
}
export function problem(error:unknown):string {
 return error instanceof Error ? error.message : String(error)
}
export function control<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement = HTMLInputElement>(form:HTMLFormElement,name:string):T {
 return required<T>('[name="'+name+'"]',form)
}
export const btn=(label:string,glyph:string|null,act:string,css='btn')=>`<button type="button" class="${css}" data-do="${act}">${glyph?icon(glyph,16):""}${esc(label)}</button>`
export const ib=(label:string,glyph:string,act:string)=>'<button type="button" class="icon-btn" data-do="'+act+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+icon(glyph)+'</button>'
export const fields=(label:string,name:string,value:unknown='',ph='',type='text')=>'<label class="field">'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" placeholder="'+esc(ph)+'"></label>'
export const foot=(title='Save changes')=>'<footer class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">'+esc(title)+'</button></footer>'
export const options=(values:readonly (string | readonly string[])[],value?:unknown)=>values.map(v=>{const [k,n]=Array.isArray(v)?v:[v,v];return '<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(n)+'</option>'}).join('')
export const shortDate=(t:string|number)=>new Date(t).toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
