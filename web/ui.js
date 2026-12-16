import icons from './icons.js'
let session=''
export function setSession(value){session=value}
export async function api(path,data,signal){
 const res=await fetch(path,{method:data===undefined?'GET':'POST',headers:{'X-Harness':'1','X-Session':session,'Content-Type':'application/json'},body:JSON.stringify(data),signal})
 const text=await res.text()
 let result
 try{result=JSON.parse(text)}catch{if(res.ok)return text}
 if(!res.ok)throw Error(result?.error||text||'Request failed')
 return result
}
export async function activeStudioGrant(projectId){
 const s=await api('/api/browser',{projectId,action:'status'})
 if(!s.studioGrant||s.private==='true'||s.origin!=='https://studio.youtube.com'||!/^UC[A-Za-z0-9_-]{22}$/.test(s.studioChannel||'')||!(Date.parse(s.studioUntil)>Date.now()))return null
 return {id:s.studioGrant,channel:s.studioChannel,until:s.studioUntil}
}
export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
export function icon(name,size=17){
 return '<svg aria-hidden="true" width="'+Number(size)+'" height="'+Number(size)+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.72" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]||icons.box)+'</svg>'
}
const dialog=document.getElementById('modal')
let toastTimer
export function toast(message){
 const node=dialog.open?dialog.querySelector('.modal-status'):document.getElementById('toast')
 for(const n of document.querySelectorAll('#toast,.modal-status'))n.classList.remove('show')
 node.textContent=String(message);node.classList.add('show')
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.classList.remove('show'),4200)
}
export function modal(title,body,width=480){
 dialog.style.width=Number(width)+'px'
 dialog.onclick=null
 dialog.setAttribute('aria-labelledby','modal-heading')
 dialog.innerHTML='<div class="modal-title"><h2 id="modal-heading">'+esc(title)+'</h2><button type="button" class="icon-btn" aria-label="Close" data-close>'+icon('x')+'</button></div><div class="modal-body">'+body+'</div><div role="status" class="modal-status"></div>'
 if(!dialog.open)dialog.showModal()
 dialog.scrollTop=0
 return dialog
}
export function closeModal(){dialog.onclick=null;dialog.close();dialog.replaceChildren()}
dialog.addEventListener('click',e=>{if(e.target.closest('[data-close]'))closeModal()})
dialog.addEventListener('cancel',()=>dialog.replaceChildren())
window.addEventListener('unhandledrejection',e=>{if(e.reason?.name!=='AbortError')toast(e.reason?.message||e.reason)})
export const $=(query,root=document)=>root.querySelector(query)
export const $$=(query,root=document)=>[...root.querySelectorAll(query)]
export const btn=(label,glyph,act,css='btn')=>`<button type="button" class="${css}" data-do="${act}">${glyph?icon(glyph,16):""}${esc(label)}</button>`
export const ib=(label,glyph,act)=>'<button type="button" class="icon-btn" data-do="'+act+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+icon(glyph)+'</button>'
export const fields=(label,name,value='',ph='',type='text')=>'<label class="field">'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" placeholder="'+esc(ph)+'"></label>'
export const foot=(title='Save changes')=>'<footer class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">'+esc(title)+'</button></footer>'
export const options=(values,value)=>values.map(v=>{const [k,n]=Array.isArray(v)?v:[v,v];return '<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(n)+'</option>'}).join('')
export const shortDate=t=>new Date(t).toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
