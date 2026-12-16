const el = id => document.getElementById(id)
let previewId, tabId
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
  el('pair').hidden=!!peer.paired
  el('paired').hidden=!peer.paired
  el('project').textContent=peer.project||''
  el('private').hidden=!peer.private
  el('read').hidden=!!peer.private
  el('layout').hidden=!peer.local
  el('automation').hidden=!peer.local || peer.private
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
