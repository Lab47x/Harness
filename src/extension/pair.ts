// Classic popup script. The worker owns permission checks and tab lifetime.
type PreviewMode = 'selection' | 'page' | 'layout'
type StatusRequest =
  | {kind: 'status' | 'allow' | 'revoke' | 'studio-revoke'}
  | {kind: 'pair', code: string}
  | {kind: 'studio-allow', channel: string, authorised: true}
  | {kind: 'reader-allow', site: string, project: string, authorised: true, links: boolean}
type NoticeRequest = {kind: 'stop'} | {kind: 'share', previewId: string}
type PopupRequest = StatusRequest | NoticeRequest | {kind: 'preview', mode: PreviewMode}

let selectedTab: {id: number, origin: string} | undefined
let previewId: string | null = null
let studioExpiry: number | undefined
let readerExpiry: number | undefined
let peer: ReturnType<typeof readStatus> = null

function el(id: string) {
  const element = document.getElementById(id)
  if (!element) throw Error('Missing popup element ' + id)
  return element
}

function isInput(element: HTMLElement): element is HTMLElement & Pick<HTMLInputElement, 'value' | 'checked'> {
  return 'value' in element && typeof element.value === 'string' &&
    'checked' in element && typeof element.checked === 'boolean'
}

function input(id: string) {
  const element = el(id)
  if (!isInput(element)) throw Error('Invalid popup input ' + id)
  return element
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function invalidReply() {
  return Error('Unexpected browser reply. Disconnect and pair the tab again.')
}

async function send(request: PopupRequest) {
  if (!selectedTab) throw Error('Select an HTTPS site or a local preview page.')
  const reply: unknown = await chrome.runtime.sendMessage({id: selectedTab.id, ...request})
  if (!isRecord(reply)) throw invalidReply()
  if ('error' in reply) {
    if (typeof reply.error !== 'string' || !reply.error) throw invalidReply()
    throw Error(reply.error)
  }
  return reply
}

async function notice(request: NoticeRequest) {
  const {message} = await send(request)
  if (typeof message !== 'string') throw invalidReply()
  return message
}

function isExpiry(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

// Worker status uses millisecond timestamps. Unset fields may be absent after
// Chrome serializes the reply, including private before the first sign-in.
function readStatus(reply: Record<string, unknown>) {
  if (reply.paired === false) return null
  const {project, origin, local, automation, channel, studioUntil, uploading, readerUntil, remaining, links} = reply
  if (reply.paired !== true || typeof project !== 'string' || !project ||
      typeof origin !== 'string' || origin !== selectedTab?.origin ||
      typeof local !== 'boolean' || typeof automation !== 'boolean' || typeof uploading !== 'boolean' ||
      (reply.private !== undefined && typeof reply.private !== 'boolean')) throw invalidReply()
  if (channel !== undefined && (typeof channel !== 'string' ||
      origin !== 'https://studio.youtube.com' || !/^UC[A-Za-z0-9_-]{22}$/.test(channel))) throw invalidReply()
  if (studioUntil !== undefined && (!channel || !isExpiry(studioUntil))) throw invalidReply()
  let reader: {until: number, remaining: number, links: boolean} | null = null
  if (readerUntil !== undefined) {
    if (!isExpiry(readerUntil) || typeof links !== 'boolean' || typeof remaining !== 'number' ||
        !Number.isInteger(remaining) || remaining < 0 || remaining > 12) throw invalidReply()
    reader = {until: readerUntil, remaining, links}
  }
  return {project, origin, private: reply.private === true, local, automation, channel, studioUntil, uploading, reader}
}

async function update(request: StatusRequest) {
  render(readStatus(await send(request)))
}

function refreshAt(until: number) {
  return setTimeout(() => act(() => update({kind: 'status'})), Math.max(1000, until - Date.now() + 300))
}

function report(message = '', error = false) {
  el('result').textContent = message
  el('result').className = error ? 'error' : ''
}

function resetPreview() {
  previewId = null
  el('text').textContent = ''
  el('preview').hidden = true
  el('read').hidden = false
}

function render(status: ReturnType<typeof readStatus> | 'unknown') {
  peer = status === 'unknown' ? null : status
  resetPreview()
  clearTimeout(studioExpiry)
  clearTimeout(readerExpiry)
  // A broken status reply does not mean the worker released its permissions.
  el('pair').hidden = status !== null
  el('stop').hidden = !selectedTab || status === null
  el('paired').hidden = !peer
  el('project').textContent = peer?.project || ''
  el('private').hidden = !peer?.private
  el('read').hidden = !!peer?.private || !!peer?.studioUntil
  el('studio').hidden = !peer?.channel || peer.private
  el('channel').textContent = peer?.channel || ''
  input('permission').checked = false
  el('studioGrant').hidden = !!peer?.studioUntil
  el('studioActive').hidden = !peer?.studioUntil
  if (peer?.studioUntil) {
    const end = new Date(peer.studioUntil).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
    el('studioExpiry').textContent = (peer.uploading ? 'Upload in progress. ' : '') + 'Access ends at ' + end + ' or when you leave this page.'
    studioExpiry = refreshAt(peer.studioUntil)
  }
  el('layout').hidden = !peer?.local
  el('automation').hidden = !peer?.local || peer.private || !!peer.reader
  el('reader').hidden = !peer || peer.private || peer.automation || peer.origin === 'https://studio.youtube.com'
  el('readerGrant').hidden = !!peer?.reader
  el('readerActive').hidden = !peer?.reader
  input('readerConsent').checked = input('articleLinks').checked = false
  el('articleOption').hidden = !!peer?.local
  if (peer?.reader) {
    const {until, remaining, links} = peer.reader
    el('readerInfo').textContent = remaining + ' steps left until ' + new Date(until).toLocaleTimeString() +
      (links ? ' · Includes public articles.' : ' · This document only.')
    readerExpiry = refreshAt(until)
  }
  el('allow').hidden = !!peer?.automation
  el('revoke').hidden = !peer?.automation
}

async function act(task: () => Promise<void>) {
  for (const button of document.querySelectorAll<HTMLButtonElement>('button:not(#stop)')) button.disabled = true
  report()
  try {
    await task()
  } catch (err) {
    try { await update({kind: 'status'}) } catch { render('unknown') }
    report(isRecord(err) && typeof err.message === 'string' ? err.message : 'Request failed.', true)
  } finally {
    for (const button of document.querySelectorAll('button')) button.disabled = false
  }
}

el('pair').onsubmit = e => {
  e.preventDefault()
  const code = input('code').value.trim()
  input('code').value = ''
  act(() => update({kind: 'pair', code}))
}

const modes: PreviewMode[] = ['selection', 'page', 'layout']
for (const mode of modes) {
  el(mode).onclick = () => act(async () => {
    const {previewId: id, text} = await send({kind: 'preview', mode})
    if (typeof id !== 'string' || !id || typeof text !== 'string' || !text) throw invalidReply()
    previewId = id
    el('text').textContent = text
    el('read').hidden = true
    el('preview').hidden = false
  })
}

el('allow').onclick = () => act(() => update({kind: 'allow'}))
el('revoke').onclick = () => act(() => update({kind: 'revoke'}))
el('studioGrant').onsubmit = e => {
  e.preventDefault()
  const channel = el('channel').textContent
  if (!input('permission').checked || !channel || channel !== peer?.channel) return
  act(() => update({kind: 'studio-allow', channel, authorised: true}))
}
el('studioRevoke').onclick = () => act(() => update({kind: 'studio-revoke'}))
el('readerGrant').onsubmit = e => {
  e.preventDefault()
  if (!input('readerConsent').checked || !peer) return
  const {origin: site, project} = peer
  act(() => update({kind: 'reader-allow', site, project, authorised: true, links: input('articleLinks').checked}))
}
el('revokeReader').onclick = () => act(() => update({kind: 'revoke'}))
el('cancel').onclick = resetPreview
el('share').onclick = () => act(async () => {
  if (!previewId) return
  const message = await notice({kind: 'share', previewId})
  resetPreview()
  report(message)
})
el('stop').onclick = () => act(async () => {
  const message = await notice({kind: 'stop'})
  render(null)
  report(message)
})

act(async () => {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true})
  if (tab?.id === undefined || !tab.url) throw Error('Select an HTTPS site or a local preview page.')
  const url = new URL(tab.url)
  el('site').textContent = url.origin
  if (!['http:', 'https:'].includes(url.protocol)) {
    report('Select an HTTPS site or a local preview page.', true)
    return
  }
  selectedTab = {id: tab.id, origin: url.origin}
  await update({kind: 'status'})
})
