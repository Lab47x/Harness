importScripts('page.js')

const peers = new Map()
const localHost = host => /^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(host)
const codePattern = /^([1-9]\d{3,4})\.([A-Z2-7]{52})$/
const expired = 'The page changed. Request a fresh code and pair this tab again.'
const stopped = 'Disconnected. Your browser stays signed in.'

function unpair(id,peer=peers.get(id)) {
  if (!peer || peer !== peers.get(id)) return
  peers.delete(id)
  clearInterval(peer.timer)
  clearTimeout(peer.expiry)
  peer.pending?.resolve({error:expired})
  peer.connect?.({error:'Pairing failed. Check the code or request a new one.'})
  peer.socket.close()
  chrome.action.setBadgeText({tabId:id,text:''}).catch(()=>{})
}
chrome.tabs.onUpdated.addListener((id,info)=>{
  if (info.status === 'loading' || info.url || info.discarded) unpair(id)
})
chrome.tabs.onRemoved.addListener(id=>unpair(id))
chrome.tabs.onReplaced.addListener((added,removed)=>unpair(removed))

async function currentTab(id) {
  const tab=await chrome.tabs.get(id)
  if (!tab.active || tab.pendingUrl || !tab.url) throw Error()
  const url=new URL(tab.url)
  if (url.username || url.password || (!localHost(url.hostname) && url.protocol !== 'https:') ||
      !['http:','https:'].includes(url.protocol)) throw Error()
  return url
}

// Validate both the currently active tab and its original document identifier
// for every operation, including a second check when confirming a preview.
async function run(id,peer,func,...args) {
  const url=await currentTab(id)
  if (peers.get(id)!==peer || url.origin!==peer.origin || peer.socket.readyState!==1) throw Error()
  if (func===localLayout) {
    const grant=args.pop()
    if (peer.private || (grant ? peer.grant!==grant || args[2]!==peer.until : args[1]!=='inspect')) throw Error()
  }
  const [result]=await chrome.scripting.executeScript({
    target:{tabId:id,documentIds:[peer.doc]},world:'ISOLATED',func,args
  })
  if (peers.get(id)!==peer || result?.frameId!==0 || result.documentId!==peer.doc) throw Error()
  return result.result
}

function revoke(id,peer,notify=true) {
  clearTimeout(peer.expiry)
  peer.grant=null
  peer.until=0
  if (notify && peer.socket.readyState===1)
    peer.socket.send(JSON.stringify({action:'revoke',origin:peer.origin}))
  if (peers.get(id)===peer)
    chrome.action.setBadgeText({tabId:id,text:peer.private?'LOCK':'ON'}).catch(()=>{})
}

async function localRequest(id,peer,msg) {
  const {operation,grant,request}=msg
  const valid=()=>grant && peer.grant===grant && !peer.private && msg.origin===peer.origin &&
    localHost(new URL(peer.origin).hostname) && Date.now()<peer.until &&
    ['inspect','scroll-up','scroll-down'].includes(operation)
  if (!valid()) return
  let report=null
  try {report=await run(id,peer,localLayout,peer.origin,operation,peer.until,grant)} catch {}
  if (!valid() || peers.get(id)!==peer) return
  if (peer.socket.readyState===1)
    peer.socket.send(JSON.stringify({action:'layout',origin:peer.origin,request,ok:!!report,report}))
  if (!report) revoke(id,peer)
}

function status(peer) {
  if (!peer?.active) return {paired:false}
  return {paired:true,automation:!!peer.grant&&peer.until>Date.now(),project:peer.project,origin:peer.origin,private:peer.private,
    local:localHost(new URL(peer.origin).hostname)}
}

async function pair(id,code) {
  const match=codePattern.exec(code)
  if (!match || Number(match[1])>65535) return {error:'Paste a valid code from the project browser.'}
  const {origin}=await currentTab(id)
  const [probe]=await chrome.scripting.executeScript({
    target:{tabId:id,frameIds:[0]},world:'ISOLATED',func:identifyPage
  })
  if (!probe?.documentId || probe.frameId!==0 || probe.result!==origin) return {error:expired}
  unpair(id)
  return new Promise(resolve=>{
    const socket=new WebSocket('ws://127.0.0.1:'+match[1]+'/pair')
    const peer={socket,origin,doc:probe.documentId,active:false,connect:resolve}
    peers.set(id,peer)
    const timeout=setTimeout(()=>{if(!peer.active)unpair(id,peer)},6500)
    socket.onclose=()=>{clearTimeout(timeout);unpair(id,peer)}
    socket.onopen=()=>socket.send(JSON.stringify({key:match[2],origin}))
    socket.onmessage=async event=>{
      if (peers.get(id)!==peer) return
      let msg
      try {msg=JSON.parse(event.data)} catch {unpair(id,peer);return}
      if (!peer.active) {
        if (msg.action!=='connected' || msg.origin!==origin || typeof msg.project!=='string') return unpair(id,peer)
        clearTimeout(timeout)
        peer.connect=null
        peer.active=true
        peer.project=msg.project
        peer.timer=setInterval(()=>{
          if (socket.readyState===1) socket.send(JSON.stringify({action:'alive'}))
        },20000)
        chrome.action.setBadgeText({tabId:id,text:'ON'}).catch(()=>{})
        resolve(status(peer))
        return
      }
      if (msg.action==='local') return localRequest(id,peer,msg)
      if (msg.action==='revoked') return revoke(id,peer,false)
      if (msg.action==='allowed') {
        if (peer.pending?.request!==msg.request || peer.pending?.kind!=='allow') return
        if (msg.ok && !peer.private && Date.now()<msg.until) {
          peer.grant=msg.request
          peer.until=Math.min(msg.until,Date.now()+300000)
          peer.expiry=setTimeout(()=>revoke(id,peer),peer.until-Date.now())
          chrome.action.setBadgeText({tabId:id,text:'TEST'}).catch(()=>{})
          peer.pending.resolve(status(peer))
        } else peer.pending.resolve({error:expired})
        peer.pending=null
        return
      }
      if (msg.action==='shared' && peer.pending?.request===msg.request) {
        peer.pending.resolve(msg.ok ? {message:'Shared. Review it in the project browser.'} :
          {error:'Nothing shared. Select a shorter, non-sensitive passage.'})
        peer.pending=null
        return
      }
      // Text reads require clicks in the extension popup. The host
      // may request exactly one private sign-in, then this document is sealed.
      if (msg.action!=='fill' || peer.private || msg.origin!==origin || !origin.startsWith('https://') ||
          !msg.request || typeof msg.username!=='string' || typeof msg.password!=='string') return unpair(id,peer)
      peer.private=true
      revoke(id,peer,false)
      peer.preview=null
      chrome.action.setBadgeText({tabId:id,text:'LOCK'}).catch(()=>{})
      let ok=false
      try {ok=(await run(id,peer,privateFill,origin,msg.username,msg.password))===true} catch {}
      if (socket.readyState===1) socket.send(JSON.stringify({action:'filled',ok,origin,request:msg.request}))
    }
  })
}

async function handle({id,kind,code,mode,previewId}) {
  if (!Number.isInteger(id)) throw Error()
  if (kind==='pair') return pair(id,code)
  const peer=peers.get(id)
  if (kind==='status') return status(peer)
  if (kind==='stop') {unpair(id);return {message:stopped}}
  if (!peer?.active || peer.private || peer.pending) return {error:expired}
  if (kind==='revoke') {
    revoke(id,peer)
    return status(peer)
  }
  if (kind==='allow') {
    if (!localHost(new URL(peer.origin).hostname) || peer.grant) return {error:expired}
    const safe=await run(id,peer,localLayout,peer.origin,'inspect',Date.now()+3000,null)
    if (!safe || peer.private) return {error:'Local checks are blocked on this page. Close sign-in forms or use a different preview.'}
    return new Promise(resolve=>{
      const request=crypto.randomUUID()
      peer.pending={request,kind:'allow',resolve}
      peer.socket.send(JSON.stringify({action:'allow',origin:peer.origin,request}))
      setTimeout(()=>{
        if (peer.pending?.request===request) {
          peer.pending=null
          revoke(id,peer)
          resolve({error:'Access could not be confirmed. Try again.'})
        }
      },4000)
    })
  }
  if (kind==='preview') {
    peer.preview=null
    const text=await run(id,peer,previewPage,peer.origin,mode)
    if (peer.private || typeof text!=='string' || !text) {
      return {error:'No shareable text. Choose visible text outside forms, private pages, codes and sign-in screens.'}
    }
    const previewId=crypto.randomUUID()
    const preview=peer.preview={previewId,text,mode}
    setTimeout(()=>{if(peer.preview===preview)peer.preview=null},60000)
    return {previewId,text}
  }
  if (kind==='share') {
    const preview=peer.preview
    peer.preview=null
    if (!preview || preview.previewId!==previewId) return {error:'Preview expired. Review the text again.'}
    // Compare the exact text again so a stale approval cannot share new page content.
    const text=await run(id,peer,previewPage,peer.origin,preview.mode)
    if (text!==preview.text || peer.private) return {error:'The page changed. Preview the selection again.'}
    return new Promise(resolve=>{
      const request=crypto.randomUUID()
      peer.pending={request,resolve}
      peer.socket.send(JSON.stringify({action:'share',request,origin:peer.origin,text}))
      setTimeout(()=>{
        if (peer.pending?.request===request) {
          peer.pending=null
          resolve({error:'Could not confirm sharing. Check the project browser.'})
        }
      },4000)
    })
  }
  throw Error()
}

chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('pair.html')) return
  handle(message).then(reply,()=>reply({error:'Use the active HTTPS or localhost tab. Restricted browser pages cannot be paired.'}))
  return true
})
