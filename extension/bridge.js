// Generated from src/extension/bridge.ts by npm run generate.
"use strict";
function isMessage(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isStudioOperation(value) {
    return value === 'start' || value === 'chunk' || value === 'stage' ||
        value === 'advance' || value === 'abort';
}
importScripts('page.js');
importScripts('studio.js');
importScripts('reader.js');
const peers = new Map();
const localHost = (host) => /^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(host);
const codePattern = /^([1-9]\d{3,4})\.([A-Z2-7]{52})$/;
const expired = 'The page changed. Request a fresh code and pair this tab again.';
const stopped = 'Disconnected. Your browser stays signed in.';
const studioOrigin = 'https://studio.youtube.com';
const studioTTL = 4 * 60 * 60 * 1000;
const studioID = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const studioChannel = (url) => url.origin === studioOrigin && !url.username && !url.password && !url.search && !url.hash ?
    url.pathname.match(/^\/channel\/(UC[a-zA-Z0-9_-]{22})\/?$/)?.[1] : undefined;
// Studio can update history twice without replacing the dashboard document.
// The dialog route is never eligible for pairing, a probe or an idle grant.
function studioRoute(peer, url) {
    const session = peer.studio;
    if (!peer.channel || url.origin !== studioOrigin || url.username || url.password || url.hash)
        return false;
    if (studioChannel(url) === peer.channel)
        return true;
    if (!session?.job || Date.now() >= session.until ||
        url.pathname !== '/channel/' + peer.channel + '/videos/upload')
        return false;
    const match = url.search.match(/^\?d=ud(?:&udvid=([\w-]{11}))?$/);
    if (!match)
        return false;
    if (match[1]) {
        if (session.busy !== 'stage' && session.phase !== 'advance')
            return false;
        if (session.draft && session.draft !== match[1])
            return false;
        session.draft = match[1];
    }
    return true;
}
function unpair(id, peer = peers.get(id)) {
    if (!peer || peer !== peers.get(id))
        return;
    if (peer.reader)
        revoke(id, peer, false);
    if (peer.studio)
        revokeStudio(id, peer, false);
    peers.delete(id);
    clearInterval(peer.timer);
    clearTimeout(peer.expiry);
    peer.pending?.resolve({ error: expired });
    peer.connect?.({ error: 'Pairing failed. Check the code or request a new one.' });
    peer.socket.close();
    chrome.action.setBadgeText({ tabId: id, text: '' }).catch(() => { });
}
chrome.tabs.onUpdated.addListener((id, info) => {
    if (info.status === 'loading' || info.discarded)
        return unpair(id);
    if (!info.url)
        return;
    const peer = peers.get(id);
    try {
        if (peer?.studio?.job && studioRoute(peer, new URL(info.url)))
            return;
    }
    catch { }
    unpair(id, peer);
});
chrome.tabs.onRemoved.addListener(id => unpair(id));
chrome.tabs.onReplaced.addListener((_added, removed) => unpair(removed));
async function currentTab(id) {
    const tab = await chrome.tabs.get(id);
    if (!tab.active || tab.pendingUrl || !tab.url)
        throw Error();
    const url = new URL(tab.url);
    if (url.username || url.password || (!localHost(url.hostname) && url.protocol !== 'https:') ||
        !['http:', 'https:'].includes(url.protocol))
        throw Error();
    return url;
}
// Validate both the currently active tab and its original document identifier
// for every operation, including a second check when confirming a preview.
async function run(id, peer, func, args, localGrant) {
    const url = await currentTab(id);
    if (peers.get(id) !== peer || url.origin !== peer.origin || peer.socket.readyState !== 1)
        throw Error();
    if (Object.is(func, localLayout)) {
        const grant = localGrant;
        if (peer.private || peer.reader || (grant ? peer.grant !== grant || args[2] !== peer.until : args[1] !== 'inspect'))
            throw Error();
    }
    if (Object.is(func, readerStep)) {
        const [origin, operation, grant, until, links] = args;
        if (origin !== peer.origin || peer.private || peer.studio || typeof until !== 'number' || Date.now() >= until ||
            (operation === 'probe' ? peer.grant || peer.pending : !peer.reader || grant !== peer.grant ||
                until !== peer.until || links !== peer.links))
            throw Error();
    }
    if (Object.is(func, studioStep)) {
        const [channel, job, operation, , until] = args;
        const session = peer.studio;
        if (peer.private || !channel || peer.channel !== channel || !studioRoute(peer, url) ||
            typeof until !== 'number' || Date.now() >= until || (operation === 'probe' ? session || job !== '' :
            !session || session.job !== job || session.until !== until || session.busy !== operation))
            throw Error();
    }
    const [result] = await chrome.scripting.executeScript({
        target: { tabId: id, documentIds: [peer.doc] }, world: 'ISOLATED', func, args
    });
    if (peers.get(id) !== peer || result?.frameId !== 0 || result.documentId !== peer.doc)
        throw Error();
    return result.result;
}
// Always target the previously paired document, even if a different tab is
// now active. Teardown can only discard the isolated transfer buffers.
function revokeStudio(id, peer, notify = true) {
    const session = peer.studio;
    peer.studio = null;
    if (session) {
        clearTimeout(session.timer);
        if (session.job && peer.channel) {
            chrome.scripting.executeScript({
                target: { tabId: id, documentIds: [peer.doc] }, world: 'ISOLATED', func: studioStep,
                args: [peer.channel, session.job, 'abort', {}]
            }).catch(() => { });
        }
    }
    if (peer.pending?.kind === 'studio-allow') {
        peer.pending.resolve({ error: 'Studio access was cancelled.' });
        peer.pending = null;
    }
    if (notify && peer.socket.readyState === 1)
        peer.socket.send(JSON.stringify({ action: 'studio-revoke', origin: peer.origin }));
    if (peers.get(id) === peer)
        chrome.action.setBadgeText({ tabId: id, text: 'ON' }).catch(() => { });
}
async function allowStudio(id, peer, channel, authorised) {
    if (authorised !== true || typeof channel !== 'string' || !channel || channel !== peer.channel || peer.origin !== studioOrigin ||
        peer.studio || peer.pending || peer.private)
        return { error: 'Confirm permission and the exact Studio channel first.' };
    const result = await run(id, peer, studioStep, [channel, '', 'probe', {}, Date.now() + 5000]);
    if (result?.state !== 'ok' || peer.private || peer.pending || peer.studio)
        return { error: 'Use the English channel dashboard. Finish any sign-in or open upload first.' };
    peer.preview = null;
    return new Promise(resolve => {
        const request = crypto.randomUUID();
        peer.pending = { request, kind: 'studio-allow', resolve, at: Date.now() };
        peer.socket.send(JSON.stringify({ action: 'studio-allow', origin: peer.origin, channel, request }));
        setTimeout(() => {
            if (peer.pending?.request === request)
                revokeStudio(id, peer);
        }, 5000);
    });
}
function studioAllowed(id, peer, msg) {
    const pending = peer.pending;
    if (pending?.kind !== 'studio-allow' || pending.request !== msg.request)
        return;
    if (!peer.channel || peer.private || msg.ok !== true || msg.channel !== peer.channel ||
        typeof msg.until !== 'number' || !Number.isSafeInteger(msg.until) || Date.now() >= msg.until ||
        (msg.origin !== undefined && msg.origin !== peer.origin))
        return revokeStudio(id, peer);
    const until = Math.min(msg.until, pending.at + studioTTL);
    const session = { until, grant: pending.request, used: new Set() };
    peer.studio = session;
    session.timer = setTimeout(() => { if (peer.studio === session)
        revokeStudio(id, peer); }, until - Date.now());
    peer.pending = null;
    chrome.action.setBadgeText({ tabId: id, text: 'YT' }).catch(() => { });
    pending.resolve(peerStatus(peer));
}
async function studioRequest(id, peer, msg) {
    const { operation, grant, channel, request, job, payload } = msg;
    const session = peer.studio;
    const reply = (state, reason, videoId) => {
        if (studioID(request) && peer.socket.readyState === 1 && peers.get(id) === peer)
            peer.socket.send(JSON.stringify({ action: 'studio-reply', origin: peer.origin, request, state, reason, videoId }));
    };
    const block = (reason) => {
        reply('blocked', reason);
        if (session && session === peer.studio)
            revokeStudio(id, peer);
    };
    const valid = () => session && session === peer.studio && !peer.private &&
        peer.origin === studioOrigin && msg.origin === peer.origin && peer.channel === channel &&
        session.grant === grant && Date.now() < session.until && peers.get(id) === peer;
    if (!session || !valid() || typeof channel !== 'string' || !studioID(job) || !studioID(request) ||
        !isMessage(payload) || !isStudioOperation(operation) ||
        (msg.visibility !== undefined && msg.visibility !== 'Unlisted') ||
        (['start', 'stage', 'advance'].includes(operation) && payload.visibility !== 'Unlisted') ||
        (payload.visibility !== undefined && payload.visibility !== 'Unlisted'))
        return block('Studio access or upload settings changed.');
    if (operation === 'start' && !session.job && !session.used.has(job)) {
        session.job = job;
        session.draft = null;
        session.used.add(job);
        session.phase = 'start';
    }
    if (session.job !== job || (operation !== 'abort' &&
        (session.busy || !(operation === session.phase || (session.phase === 'chunk' && operation === 'stage')))))
        return block('Unexpected Studio operation or upload identifier.');
    session.busy = operation;
    let result;
    try {
        result = await run(id, peer, studioStep, [channel, job, operation, payload, session.until]);
    }
    catch { }
    if (!valid() || session.busy !== operation || session.job !== job)
        return;
    session.busy = null;
    if (result?.state === 'blocked')
        return block(typeof result.reason === 'string' ? result.reason.slice(0, 180) : 'Check the draft in Studio.');
    if (result?.state === 'saved' && operation === 'advance' &&
        typeof result.videoId === 'string' && /^[\w-]{11}$/.test(result.videoId)) {
        if (session.draft && session.draft !== result.videoId)
            return block('Studio draft and receipt differ.');
        session.job = null;
        session.phase = null;
        return reply('saved', undefined, result.videoId);
    }
    if (result?.state === 'working' && (operation === 'start' || operation === 'advance'))
        return reply('working');
    if (result?.state !== 'ok' || operation === 'advance')
        return block('Cannot verify this upload step. Check the Studio tab.');
    if (operation === 'abort') {
        session.job = null;
        session.phase = null;
    }
    else
        session.phase = operation === 'stage' ? 'advance' : 'chunk';
    reply('ok');
}
function revoke(id, peer, notify = true) {
    clearTimeout(peer.expiry);
    if (peer.reader && peer.grant) {
        chrome.scripting.executeScript({
            target: { tabId: id, documentIds: [peer.doc] }, world: 'ISOLATED', func: forgetReader, args: [peer.grant]
        }).catch(() => { });
    }
    peer.grant = null;
    peer.reader = peer.links = false;
    peer.remaining = 0;
    peer.reading = null;
    peer.until = 0;
    if (notify && peer.socket.readyState === 1)
        peer.socket.send(JSON.stringify({ action: 'revoke', origin: peer.origin }));
    if (peers.get(id) === peer)
        chrome.action.setBadgeText({ tabId: id, text: peer.private ? 'LOCK' : 'ON' }).catch(() => { });
}
async function localRequest(id, peer, msg) {
    const { operation, grant, request } = msg;
    if (typeof operation !== 'string' || typeof grant !== 'string')
        return;
    const valid = () => grant && peer.grant === grant && !peer.reader && !peer.private && msg.origin === peer.origin &&
        localHost(new URL(peer.origin).hostname) && Date.now() < peer.until &&
        ['inspect', 'scroll-up', 'scroll-down'].includes(operation);
    if (!valid())
        return;
    let report = null;
    try {
        report = await run(id, peer, localLayout, [peer.origin, operation, peer.until], grant);
    }
    catch { }
    if (!valid() || peers.get(id) !== peer)
        return;
    if (peer.socket.readyState === 1)
        peer.socket.send(JSON.stringify({ action: 'layout', origin: peer.origin, request, ok: !!report, report }));
    if (!report)
        revoke(id, peer);
}
async function readerRequest(id, peer, msg) {
    const { operation, grant, request } = msg;
    const valid = () => grant && peer.grant === grant && peer.reader && !peer.private && !peer.studio &&
        msg.origin === peer.origin && Date.now() < peer.until && peers.get(id) === peer && peer.socket.readyState === 1;
    if (!valid() || typeof grant !== 'string' || !studioID(request) || peer.reading || !peer.remaining || peer.remaining <= 0 || typeof operation !== 'string' ||
        !/^(read|scroll-up|scroll-down|find [\p{L}\p{N}][\p{L}\p{M}\p{N} '.,-]{0,59}|(jump|expand|follow) ([1-9]|1[0-2]))$/u.test(operation) ||
        operation.startsWith('follow ') && !peer.links)
        return;
    peer.reading = request;
    peer.remaining--;
    let result;
    try {
        result = await run(id, peer, readerStep, [peer.origin, operation, grant, peer.until, peer.links ?? false]);
    }
    catch { }
    if (!valid() || peer.reading !== request)
        return;
    peer.reading = null;
    const follow = operation.startsWith('follow ');
    const value = result && (follow
        ? 'path' in result && result.path
        : 'text' in result && result.text);
    const ok = typeof value === 'string' && value.length > 0 && value.length <= (follow ? 220 : 2000);
    peer.socket.send(JSON.stringify({ action: 'reader-report', origin: peer.origin, request, ok,
        text: ok && !follow ? value : undefined, path: ok && follow ? value : undefined }));
    if (!ok)
        revoke(id, peer);
}
function peerStatus(peer) {
    if (!peer?.active)
        return { paired: false };
    return { paired: true, automation: !!peer.grant && !peer.reader && peer.until > Date.now(), project: peer.project, origin: peer.origin, private: peer.private,
        readerUntil: peer.reader ? peer.until : undefined, remaining: peer.remaining, links: peer.links,
        channel: peer.channel, studioUntil: peer.studio?.until, uploading: !!peer.studio?.job,
        local: localHost(new URL(peer.origin).hostname) };
}
async function pair(id, code) {
    if (typeof code !== 'string')
        return { error: 'Paste a valid code from the project browser.' };
    const match = codePattern.exec(code);
    if (!match || Number(match[1]) > 65535)
        return { error: 'Paste a valid code from the project browser.' };
    const url = await currentTab(id), { origin } = url;
    const [probe] = await chrome.scripting.executeScript({
        target: { tabId: id, frameIds: [0] }, world: 'ISOLATED', func: identifyPage
    });
    if (!probe?.documentId || probe.frameId !== 0 || probe.result !== origin)
        return { error: expired };
    unpair(id);
    return new Promise(resolve => {
        const socket = new WebSocket('ws://127.0.0.1:' + match[1] + '/pair');
        const peer = { socket, origin, channel: studioChannel(url), doc: probe.documentId, active: false, connect: resolve, until: 0 };
        peers.set(id, peer);
        const timeout = setTimeout(() => { if (!peer.active)
            unpair(id, peer); }, 6500);
        socket.onclose = () => { clearTimeout(timeout); unpair(id, peer); };
        socket.onopen = () => socket.send(JSON.stringify({ key: match[2], origin }));
        socket.onmessage = async (event) => {
            if (peers.get(id) !== peer)
                return;
            let msg;
            if (typeof event.data !== 'string')
                return unpair(id, peer);
            try {
                msg = JSON.parse(event.data);
            }
            catch {
                unpair(id, peer);
                return;
            }
            if (!isMessage(msg))
                return unpair(id, peer);
            if (!peer.active) {
                if (msg.action !== 'connected' || msg.origin !== origin || typeof msg.project !== 'string')
                    return unpair(id, peer);
                clearTimeout(timeout);
                peer.connect = null;
                peer.active = true;
                peer.project = msg.project;
                peer.timer = setInterval(() => {
                    if (socket.readyState === 1)
                        socket.send(JSON.stringify({ action: 'alive' }));
                }, 20000);
                chrome.action.setBadgeText({ tabId: id, text: 'ON' }).catch(() => { });
                resolve(peerStatus(peer));
                return;
            }
            if (msg.action === 'studio-allowed')
                return studioAllowed(id, peer, msg);
            if (msg.action === 'studio')
                return studioRequest(id, peer, msg);
            if (msg.action === 'local')
                return localRequest(id, peer, msg);
            if (msg.action === 'reader')
                return readerRequest(id, peer, msg);
            if (msg.action === 'revoked')
                return revoke(id, peer, false);
            if (msg.action === 'allowed') {
                if (peer.pending?.request !== msg.request || peer.pending?.kind !== 'allow')
                    return;
                const { reader, links, at } = peer.pending;
                if (msg.ok === true && !peer.private && !peer.studio && !peer.grant && typeof msg.until === 'number' && Number.isSafeInteger(msg.until) &&
                    reader === !!msg.reader && links === !!msg.links && Date.now() < msg.until) {
                    peer.grant = peer.pending.request;
                    peer.reader = reader;
                    peer.links = links;
                    peer.remaining = reader ? 12 : 0;
                    peer.until = Math.min(msg.until, at + 300000);
                    peer.expiry = setTimeout(() => revoke(id, peer), peer.until - Date.now());
                    chrome.action.setBadgeText({ tabId: id, text: reader ? 'READ' : 'TEST' }).catch(() => { });
                    peer.pending.resolve(peerStatus(peer));
                }
                else
                    peer.pending.resolve({ error: expired });
                peer.pending = null;
                return;
            }
            if (msg.action === 'shared' && peer.pending?.kind === 'share' && peer.pending.request === msg.request) {
                peer.pending.resolve(msg.ok ? { message: 'Shared. Review it in the project browser.' } :
                    { error: 'Nothing shared. Select a shorter, non-sensitive passage.' });
                peer.pending = null;
                return;
            }
            // A host may request exactly one private sign-in, then this
            // document is sealed. Revoke the preview grant before filling.
            if (msg.action !== 'fill' || peer.private || peer.studio || peer.pending || msg.origin !== origin || !origin.startsWith('https://') ||
                !msg.request || typeof msg.username !== 'string' || typeof msg.password !== 'string')
                return unpair(id, peer);
            peer.private = true;
            revoke(id, peer, false);
            peer.preview = null;
            chrome.action.setBadgeText({ tabId: id, text: 'LOCK' }).catch(() => { });
            let ok = false;
            try {
                ok = (await run(id, peer, privateFill, [origin, msg.username, msg.password])) === true;
            }
            catch { }
            if (socket.readyState === 1)
                socket.send(JSON.stringify({ action: 'filled', ok, origin, request: msg.request }));
        };
    });
}
async function handle(message) {
    if (!isMessage(message))
        throw Error();
    const { id, kind, code, mode, previewId, channel, authorised, links = false, site, project } = message;
    if (typeof id !== 'number' || !Number.isInteger(id))
        throw Error();
    if (kind === 'pair')
        return pair(id, code);
    const peer = peers.get(id);
    if (kind === 'status') {
        if (peer?.grant && peer.until <= Date.now())
            revoke(id, peer);
        if (peer?.channel) {
            let valid = false;
            try {
                valid = studioRoute(peer, await currentTab(id));
            }
            catch { }
            if (!valid)
                unpair(id, peer);
            else if (peer.studio && peer.studio.until <= Date.now())
                revokeStudio(id, peer);
        }
        return peerStatus(peers.get(id));
    }
    if (kind === 'stop') {
        unpair(id);
        return { message: stopped };
    }
    if (kind === 'studio-revoke' && (peer?.studio || peer?.pending?.kind === 'studio-allow')) {
        revokeStudio(id, peer);
        return peerStatus(peer);
    }
    if (!peer?.active || peer.private || peer.pending)
        return { error: expired };
    if (kind === 'studio-allow')
        return allowStudio(id, peer, channel, authorised);
    if (peer.studio)
        return { error: 'Revoke Studio access before sharing page text.' };
    if (kind === 'revoke') {
        revoke(id, peer);
        return peerStatus(peer);
    }
    if (kind === 'allow' || kind === 'reader-allow') {
        const reader = kind === 'reader-allow';
        const local = localHost(new URL(peer.origin).hostname);
        if (peer.grant || typeof links !== 'boolean' || (reader ?
            authorised !== true || site !== peer.origin || project !== peer.project || peer.origin === studioOrigin || (links && local) :
            !local || links))
            return { error: expired };
        const request = crypto.randomUUID(), at = Date.now();
        const report = reader ? await run(id, peer, readerStep, [peer.origin, 'probe', request, at + 3000, links]) :
            await run(id, peer, localLayout, [peer.origin, 'inspect', at + 3000], null);
        const safe = report && (!reader || ('safe' in report && report.safe));
        if (!safe || peer.private || peer.pending || peer.grant || peer.studio || peers.get(id) !== peer)
            return { error: 'Access is blocked on this page. Use a public article or a trusted local preview without private inputs or URL parameters.' };
        return new Promise(resolve => {
            peer.pending = { request, kind: 'allow', reader, links, at, resolve };
            peer.socket.send(JSON.stringify({ action: kind, origin: peer.origin, request, links }));
            setTimeout(() => {
                if (peer.pending?.request === request) {
                    peer.pending = null;
                    revoke(id, peer);
                    resolve({ error: 'Access could not be confirmed. Try again.' });
                }
            }, 4000);
        });
    }
    if (kind === 'preview') {
        peer.preview = null;
        if (mode !== 'selection' && mode !== 'page' && mode !== 'layout')
            return { error: expired };
        const text = await run(id, peer, previewPage, [peer.origin, mode]);
        if (peer.private || peer.pending || peer.studio || typeof text !== 'string' || !text) {
            return { error: 'No shareable text. Choose visible text outside forms, private pages, codes and sign-in screens.' };
        }
        const previewId = crypto.randomUUID();
        const preview = peer.preview = { previewId, text, mode };
        setTimeout(() => { if (peer.preview === preview)
            peer.preview = null; }, 60000);
        return { previewId, text };
    }
    if (kind === 'share') {
        const preview = peer.preview;
        peer.preview = null;
        if (!preview || preview.previewId !== previewId)
            return { error: 'Preview expired. Review the text again.' };
        // Compare the exact text again so a stale approval cannot share new page content.
        const text = await run(id, peer, previewPage, [peer.origin, preview.mode]);
        if (text !== preview.text || peer.private || peer.pending || peer.studio)
            return { error: 'The page changed. Preview the selection again.' };
        return new Promise(resolve => {
            const request = crypto.randomUUID();
            peer.pending = { request, kind: 'share', resolve };
            peer.socket.send(JSON.stringify({ action: 'share', request, origin: peer.origin, text }));
            setTimeout(() => {
                if (peer.pending?.request === request) {
                    peer.pending = null;
                    resolve({ error: 'Could not confirm sharing. Check the project browser.' });
                }
            }, 4000);
        });
    }
    throw Error();
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('pair.html'))
        return;
    handle(message).then(reply, () => reply({ error: 'Use the active HTTPS or localhost tab. Restricted browser pages cannot be paired.' }));
    return true;
});
