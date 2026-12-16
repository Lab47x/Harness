const el = id => document.getElementById(id)
let previewId, tabId, studioExpiry, readerExpiry, consentSite, consentProject
function report(message='',error=false) {
  el('result').textContent=message
  el('result').className=error?'error':''
}
function resetPreview() {
  previewId=null
  el('text').textContent=''
  el('preview').hidden=true
  el('read').hidden=false
}
function render(peer) {
  resetPreview()
  clearTimeout(studioExpiry)
  clearTimeout(readerExpiry)
  el('pair').hidden=!!peer.paired
  el('paired').hidden=!peer.paired
  el('project').textContent=peer.project||''
  el('private').hidden=!peer.private
  el('read').hidden=!!peer.private || !!peer.studioUntil
  el('studio').hidden=!peer.channel || !!peer.private
  el('channel').textContent=peer.channel||''
  el('permission').checked=false
  el('studioGrant').hidden=!!peer.studioUntil
  el('studioActive').hidden=!peer.studioUntil
  if (peer.studioUntil) {
    const end=new Date(peer.studioUntil).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})
    el('studioExpiry').textContent=(peer.uploading?'Upload in progress. ':'')+'Access ends at '+end+' or when you leave this page.'
    studioExpiry=setTimeout(()=>act(async()=>render(await send('status'))),Math.max(1000,peer.studioUntil-Date.now()+300))
  }
  el('layout').hidden=!peer.local
  el('automation').hidden=!peer.local || peer.private || !!peer.readerUntil
  consentSite=peer.origin
  consentProject=peer.project
  el('reader').hidden=!peer.paired || peer.private || peer.automation || peer.origin==='https://studio.youtube.com'
  el('readerGrant').hidden=!!peer.readerUntil
  el('readerActive').hidden=!peer.readerUntil
  el('readerConsent').checked=el('articleLinks').checked=false
  el('articleOption').hidden=!!peer.local
  if(peer.readerUntil) {
    el('readerInfo').textContent=peer.remaining+' steps left until '+new Date(peer.readerUntil).toLocaleTimeString()+
      (peer.links?' · Includes public articles.':' · This document only.')
    readerExpiry=setTimeout(()=>act(async()=>render(await send('status'))),Math.max(1000,peer.readerUntil-Date.now()+300))
  }
  el('allow').hidden=!!peer.automation
  el('revoke').hidden=!peer.automation
}
async function send(kind,params={}) {
  const reply=await chrome.runtime.sendMessage({id:tabId,kind,...params})
  if (reply.error) throw Error(reply.error)
  return reply
}
async function act(task) {
  for (const button of document.querySelectorAll('button:not(#stop)')) button.disabled=true
  report()
  try {await task()} catch (err) {
    try {render(await send('status'))} catch {render({})}
    report(err.message,true)
  } finally {
    for (const button of document.querySelectorAll('button')) button.disabled=false
  }
}
el('pair').onsubmit=e=>{
  e.preventDefault()
  const code=el('code').value.trim()
  el('code').value=''
  act(async()=>render(await send('pair',{code})))
}
for (const mode of ['selection','page','layout']) {
  el(mode).onclick=()=>act(async()=>{
    const preview=await send('preview',{mode})
    previewId=preview.previewId
    el('text').textContent=preview.text
    el('read').hidden=true
    el('preview').hidden=false
  })
}
for (const action of ['allow','revoke']) {
  el(action).onclick=()=>act(async()=>render(await send(action)))
}
el('studioGrant').onsubmit=e=>{
  e.preventDefault()
  if (!el('permission').checked) return
  const channel=el('channel').textContent
  act(async()=>render(await send('studio-allow',{channel,authorised:true})))
}
el('studioRevoke').onclick=()=>act(async()=>render(await send('studio-revoke')))
el('readerGrant').onsubmit=e=>{
  e.preventDefault()
  if (!el('readerConsent').checked)return
  act(async()=>render(await send('reader-allow',{site:consentSite,project:consentProject,
    authorised:true,links:el('articleLinks').checked})))
}
el('revokeReader').onclick=()=>act(async()=>render(await send('revoke')))
el('cancel').onclick=resetPreview
el('share').onclick=()=>act(async()=>{
  const result=await send('share',{previewId})
  resetPreview()
  report(result.message)
})
el('stop').onclick=()=>act(async()=>{
  const result=await send('stop')
  render({})
  report(result.message)
})
act(async()=>{
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
  tabId=tab.id
  const url=new URL(tab.url)
  el('site').textContent=url.origin
  if (!['http:','https:'].includes(url.protocol)) {
    report('Select an HTTPS site or a local preview page.',true)
    return
  }
  render(await send('status'))
})
