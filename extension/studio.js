// Generated from src/extension/studio.ts by npm run generate.
"use strict";
// This one function is re-injected in the same extension-isolated document on
// each step. No other script, selectors or code are accepted from the host.
async function studioStep(channel, job, op, payload, until) {
    const key = Symbol.for('Harness.Studio.v1');
    const identityKey = Symbol.for('Harness.Studio.identity.v1');
    const isolated = globalThis;
    let identity = '';
    let task = isolated[key];
    const ok = { state: 'ok' }, working = { state: 'working' };
    const clear = () => {
        if (!task || task.job !== job || task.channel !== channel || isolated[key] !== task)
            return;
        clearTimeout(task.expiry);
        task.listeners?.abort();
        task.video = task.thumbnail = task.cover = null;
        delete isolated[key];
    };
    function check(condition, reason) {
        if (!condition)
            throw { studioReason: reason };
    }
    const guard = () => {
        if (until !== undefined)
            check(Number.isSafeInteger(until) && Date.now() < until, 'Studio access expired. Review the draft.');
        check(window === window.top && window.isSecureContext && !document.hidden &&
            location.origin === 'https://studio.youtube.com' && !('username' in location && location.username) && !('password' in location && location.password) &&
            /^UC[\w-]{22}$/.test(channel) && !location.hash, 'Keep the approved YouTube Studio channel active.');
        // Recheck inside the pinned document, including after async file hashing.
        // A history update can occur between the worker's check and injection.
        const dashboard = '/channel/' + channel;
        if ((location.pathname !== dashboard && location.pathname !== dashboard + '/') || location.search) {
            const route = location.search.match(/^\?d=ud(?:&udvid=([\w-]{11}))?$/);
            check(op !== 'probe' && task?.opened && location.pathname === dashboard + '/videos/upload' && route, 'Unexpected Studio upload address.');
            if (route[1]) {
                check(['staged', 'submitted'].includes(task.phase) && (!task.draft || task.draft === route[1]) &&
                    (!task.videoId || task.videoId === route[1]), 'The Studio draft changed.');
                task.draft = route[1];
            }
        }
        check(!document.querySelector('input[type=password],input[autocomplete="one-time-code"],iframe[src*="/recaptcha/"],iframe[src*="accounts.google.com/signin"]') &&
            !/(challenge|sign[-_]?in|verification|reauth)/i.test(location.pathname.slice(33)), 'Finish verification privately in Studio.');
        // The URL can lag an account switch. Require independent evidence in
        // the active drawer, even while an upload dialog is open.
        let confirmed = false;
        for (const el of document.querySelectorAll('ytcp-navigation-drawer a[href*="/channel/"],ytcp-navigation-drawer [channel-id],ytcp-navigation-drawer[channel-id]')) {
            if (!displayed(el))
                continue;
            const href = el.getAttribute('href')?.match(/^\s*(?:https:\/\/studio\.youtube\.com)?\/channel\/(UC[\w-]{22})(?:[/?#]|$)/)?.[1];
            for (const id of [href, el.getAttribute('channel-id')]) {
                if (!id)
                    continue;
                check(id === channel, 'Studio channel changed.');
                confirmed = true;
            }
        }
        check(confirmed, 'Cannot confirm the active channel in Studio navigation.');
        // Labels stay in this document's isolated extension world. Only a new
        // permission probe can replace the approved identity.
        const labels = new Set();
        for (const el of document.querySelectorAll('ytcp-header :is(#avatar-btn,#account-button,#account-switcher-button),' +
            'ytcp-header :is(#avatar-btn,#account-button,#account-switcher-button) :is([aria-label],img[alt],[title]),' +
            'ytcp-header [aria-label^="Google Account" i],ytcp-navigation-drawer #channel-name')) {
            if (!displayed(el))
                continue;
            for (const value of [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt'), el.innerText]) {
                const text = value?.replace(/\s+/g, ' ').trim();
                if (text)
                    labels.add(text);
            }
        }
        identity = JSON.stringify([channel, ...Array.from(labels).sort()]);
        if (op !== 'probe')
            check(isolated[identityKey] === identity, 'Studio account changed. Confirm access again.');
        if (task && op !== 'probe')
            check(isolated[key] === task && task.job === job && task.channel === channel, 'The upload session changed.');
        if (task)
            check(!task.takeover, 'You took control of Studio. Check the draft before continuing.');
    };
    const displayed = (node) => {
        if (!node?.isConnected || node.closest('[hidden],[inert],[aria-hidden=true]'))
            return false;
        const style = getComputedStyle(node);
        return style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0 &&
            (!!node.getClientRects().length && node.getBoundingClientRect().height > 0 ||
                !!node.querySelector('button,[role=button],tp-yt-paper-dialog')?.getClientRects().length);
    };
    const one = (root, selector, filter = displayed) => {
        const nodes = Array.from(root.querySelectorAll(selector)).filter(filter);
        check(nodes.length < 2, 'More than one matching Studio control. Review the tab.');
        return nodes[0];
    };
    const label = (el) => (el?.innerText || el?.textContent || el?.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    const disabled = (el) => !el || el.matches('[disabled],[aria-disabled=true],:disabled') ||
        !!el.querySelector('button:disabled,button[aria-disabled=true]');
    const click = (el) => {
        guard();
        check(displayed(el) && !disabled(el), 'Studio control unavailable.');
        const button = one(el, 'button') || el;
        button.click();
    };
    const uploadHost = 'ytcp-uploads-dialog,ytcp-video-upload-dialog,ytcp-upload-dialog';
    const panel = () => {
        const host = one(document, uploadHost, n => displayed(n) || !!one(n, 'tp-yt-paper-dialog'));
        return host && (one(host, 'tp-yt-paper-dialog') || host);
    };
    const picker = () => {
        const input = one(document, 'ytcp-uploads-file-picker input[type=file],ytcp-upload-video-dialog input[type=file],ytcp-uploads-dialog input[type=file],ytcp-video-upload-dialog input[type=file],ytcp-upload-dialog input[type=file]', el => !el.disabled && (!el.accept || /video|\.mp4/i.test(el.accept)) && !el.closest('ytcp-thumbnail-uploader,ytcp-video-custom-thumbnail'));
        if (input?.files && !input.files.length && (panel() || one(document, 'ytcp-uploads-file-picker,ytcp-upload-video-dialog')))
            return input;
        return undefined;
    };
    const modal = () => one(document, 'ytcp-video-share-dialog', n => displayed(n) || !!one(n, 'tp-yt-paper-dialog'));
    const setFile = (input, file) => {
        guard();
        check(input.isConnected && !input.disabled && input.files && !input.files.length, 'File picker changed.');
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
        check(input.files.length === 1 && input.files[0]?.size === file.size, 'Studio did not accept the file.');
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    };
    const pack = (p) => JSON.stringify([p.title, p.description, p.tags, p.kids, p.altered,
        p.videoBytes, p.thumbnailBytes, p.videoHash, p.thumbnailHash]);
    function validate(p) {
        const validString = (s, max) => typeof s === 'string' && s.length <= max && !/[<>\x00]/u.test(s);
        const sha = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/i.test(s);
        check(validString(p.title, 100) && p.title.trim() && validString(p.description, 5000) &&
            Array.isArray(p.tags) && p.tags.every(t => validString(t, 100) && t.trim() === t && t && !/[\r\n,]/u.test(t)) &&
            p.tags.join(',').length <= 500 && new Set(p.tags).size === p.tags.length &&
            typeof p.kids === 'boolean' && typeof p.altered === 'boolean' &&
            typeof p.videoBytes === 'number' && Number.isSafeInteger(p.videoBytes) && p.videoBytes > 0 && p.videoBytes <= 256 * 1024 * 1024 &&
            typeof p.thumbnailBytes === 'number' && Number.isSafeInteger(p.thumbnailBytes) && p.thumbnailBytes >= 0 && p.thumbnailBytes <= 2 * 1024 * 1024 &&
            sha(p.videoHash) && (!p.thumbnailBytes || sha(p.thumbnailHash)) &&
            p.visibility === 'Unlisted', 'Check the video, copy, tags and audience declarations.');
    }
    const verify = async (task, approved, kind) => {
        const bytes = task[kind];
        check(bytes && bytes.length === task[`${kind}Offset`], 'Incomplete media transfer.');
        if (!bytes.length)
            return null;
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const hex = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
        const hash = approved[`${kind}Hash`];
        check(typeof hash === 'string' && hex === hash.toLowerCase(), 'Media checksum changed.');
        guard();
        const video = kind === 'video';
        const file = new File([bytes], video ? 'Harness.mp4' : 'thumbnail.jpg', { type: video ? 'video/mp4' : 'image/jpeg' });
        task[kind] = null;
        return file;
    };
    const fieldText = (el) => 'value' in el && typeof el.value === 'string' ? el.value : undefined;
    const textValue = (el) => (fieldText(el) ?? el.innerText ?? '').replace(/\r\n?/g, '\n').trim();
    const setText = (el, value) => {
        guard();
        check(el && displayed(el) && !disabled(el) && !('readOnly' in el && el.readOnly), 'Metadata field unavailable.');
        el.focus();
        if (el.isContentEditable) {
            el.replaceChildren(document.createTextNode(value));
        }
        else {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const set = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            check(set, 'Metadata field unavailable.');
            set.call(el, value);
        }
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
    };
    const checked = (el) => el.getAttribute('aria-checked') === 'true' ||
        (!el.hasAttribute('aria-checked') && (el.hasAttribute('checked') || ('checked' in el && el.checked === true)));
    const radios = 'tp-yt-paper-radio-button,[role=radio],input[type=radio]';
    const choices = (root) => Array.from(root.querySelectorAll(radios)).filter(displayed);
    const name = (el) => (el.getAttribute('name') || el.getAttribute('value') || '').toUpperCase();
    const choice = (root, type, yes) => {
        const list = choices(root);
        const value = type === 'kids' ? (yes ? 'VIDEO_MADE_FOR_KIDS_MFK' : 'VIDEO_MADE_FOR_KIDS_NOT_MFK') : '';
        const group = type === 'kids' ? '#made-for-kids-group,ytcp-video-metadata-made-for-kids' :
            '#altered-content-radio-group,#altered-content-group,#synthetic-content-radio-group,#ai-use-radio-group,ytcp-video-metadata-altered-content,ytcp-video-metadata-synthetic-content';
        const candidates = list.filter(el => {
            if (value && name(el) === value)
                return true;
            if (type === 'altered' && /(?:ALTERED|SYNTHETIC|AI_USE|GEN_AI_DISCLOSURE)/.test(name(el)) &&
                name(el).endsWith(yes ? '_YES' : '_NO'))
                return true;
            if (!el.closest(group))
                return false;
            return (yes ? /^Yes\b/i : /^No\b/i).test(label(el));
        });
        check(candidates.length < 2, 'Ambiguous audience or AI use control.');
        return candidates[0];
    };
    const choose = (task, el, mark) => {
        if (checked(el))
            return true;
        check(!task[mark], 'Studio did not keep the selected option.');
        task[mark] = true;
        click(el);
        return false;
    };
    // Accept links only from the upload preview or final share dialog. Never
    // capture links embedded by the user in the title or description.
    const linkID = (root, receipt = false) => {
        const selector = receipt ? 'a[href],input[readonly],#share-url,#video-url,input#share-url,input#video-url' :
            'ytcp-video-info a[href],ytcp-video-info input[readonly],#video-url a[href],a#video-url,#video-url,#video-link a[href],a#video-link,ytcp-video-thumbnail-with-info a[href],ytcp-video-info .video-url-fadeable';
        const ids = new Set();
        for (const el of root.querySelectorAll(selector)) {
            if (!displayed(el))
                continue;
            let u;
            try {
                u = new URL(el.getAttribute('href') || fieldText(el) || el.innerText);
            }
            catch {
                continue;
            }
            if (u.protocol !== 'https:' || u.username || u.password || u.port)
                continue;
            let id;
            if (u.hostname === 'youtu.be')
                id = u.pathname.slice(1);
            if (['www.youtube.com', 'youtube.com'].includes(u.hostname)) {
                if (u.pathname === '/watch')
                    id = u.searchParams.get('v');
                else
                    id = u.pathname.match(/^\/shorts\/([\w-]{11})\/?$/)?.[1];
            }
            if (id && /^[\w-]{11}$/.test(id))
                ids.add(id);
        }
        check(ids.size < 2, 'Studio returned conflicting video links.');
        return [...ids][0];
    };
    const details = (root, task, p) => {
        const title = one(root, '#title-textarea #textbox,ytcp-social-suggestions-textbox#title-textarea [contenteditable=true],input#title-textarea,[contenteditable=true][aria-label^="Add a title" i]');
        const description = one(root, '#description-textarea #textbox,ytcp-social-suggestions-textbox#description-textarea [contenteditable=true],textarea#description-textarea,[contenteditable=true][aria-label^="Tell viewers" i]');
        if (!title || !description)
            return false;
        if (!task.copySet) {
            task.copySet = true;
            setText(title, p.title);
            setText(description, p.description);
            return false;
        }
        check(textValue(title) === p.title.trim() && textValue(description) === p.description.trim(), 'Studio copy differs from the approved title or description.');
        const kids = choice(root, 'kids', p.kids);
        if (!kids || !choose(task, kids, 'kidsSet'))
            return false;
        const ai = choice(root, 'altered', p.altered);
        if (!ai) {
            const more = one(root, '#toggle-button,#show-more-button', el => displayed(el) && /^show more$/i.test(label(el)));
            if (more && !task.expanded) {
                task.expanded = true;
                click(more);
            }
            return false;
        }
        if (!choose(task, ai, 'aiSet'))
            return false;
        const tags = one(root, 'ytcp-form-input-container#tags-container,ytcp-video-metadata-editor-advanced #tags-container,#tags-container');
        const tagBox = tags || one(root, 'ytcp-chip-bar', el => !!one(el, 'input#text-input,input[aria-label*="tag" i]'));
        if (tagBox) {
            const read = () => Array.from(tagBox.querySelectorAll('ytcp-chip')).filter(displayed).map(el => label(el.querySelector('#chip-text,#text') || el));
            const values = read();
            if (JSON.stringify(values) !== JSON.stringify(p.tags)) {
                check(values.length <= p.tags.length && values.every((v, i) => v === p.tags[i]), 'Studio has different default tags. Check the draft.');
                const input = one(tagBox, 'input#text-input,input[aria-label*="tag" i],input[placeholder*="tag" i]');
                if (!input)
                    return false;
                if (task.tagIndex === values.length)
                    return false;
                task.tagIndex = values.length;
                guard();
                input.focus();
                const tag = p.tags[values.length];
                check(tag !== undefined, 'Check the approved tags.');
                input.value = tag;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
                input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
                input.blur();
                return false;
            }
        }
        else if (p.tags.length)
            return false;
        if (task.cover) {
            const thumb = one(root, 'ytcp-thumbnail-uploader input[type=file],ytcp-video-custom-thumbnail input[type=file],ytcp-video-thumbnail-editor input[type=file],input[type=file][accept*="image"]', el => !el.disabled && !el.closest('ytcp-subtitles-editor') && !/video/i.test(el.accept));
            if (!thumb)
                return false;
            task.thumbnailSent = true;
            setFile(thumb, task.cover);
            task.cover = null;
            return false;
        }
        if (task.thumbnailSent) {
            const image = root.querySelector('ytcp-thumbnail-uploader img,ytcp-video-custom-thumbnail img,ytcp-video-thumbnail-editor img[src^="blob:"],#custom-thumbnail img');
            if (!image || !displayed(image) || !image.complete || !image.naturalWidth)
                return false;
        }
        return true;
    };
    try {
        if (op === 'abort') {
            clear();
            return ok;
        }
        guard();
        if (op === 'probe') {
            check(!task && !panel() && !modal() && !picker(), 'Finish any open upload or draft first.');
            check(!!one(document, '#create-icon') ||
                !!one(document, '#upload-button,ytcp-button#upload-video-button'), 'Open the English YouTube Studio dashboard.');
            isolated[identityKey] = identity;
            return ok;
        }
        check(typeof job === 'string' && job.length > 0 && job.length <= 128, 'Invalid upload identifier.');
        if (op === 'start') {
            validate(payload);
            if (!task) {
                check(!panel() && !modal() && !picker(), 'An upload dialog is already open.');
                task = isolated[key] = { channel, job, signature: pack(payload), phase: 'opening', videoOffset: 0, thumbnailOffset: 0 };
                task.expiry = setTimeout(clear, 30 * 60 * 1000);
                // Stop on human interaction in the wizard. Do not inspect, save or
                // forward the input. Scripted actions dispatch untrusted events.
                task.listeners = new AbortController();
                const activeTask = task;
                const takeover = (e) => {
                    if (e.isTrusted && e.target instanceof Element && e.target.closest(uploadHost))
                        activeTask.takeover = true;
                };
                for (const type of ['pointerdown', 'keydown', 'paste', 'drop'])
                    document.addEventListener(type, takeover, { capture: true, passive: true, signal: task.listeners.signal });
                const launch = one(document, '#upload-button,ytcp-button#upload-video-button', el => displayed(el) && /^upload (?:videos?|shorts?)$/i.test(label(el) || el.getAttribute('aria-label') || ''));
                if (launch) {
                    task.opened = true;
                    click(launch);
                }
                else {
                    const create = one(document, '#create-icon');
                    check(create && /^create$/i.test(label(create) || create.getAttribute('aria-label') || ''), 'Use the English Studio dashboard.');
                    click(create);
                }
                return working;
            }
            check(task.signature === pack(payload) && task.phase === 'opening', 'Unexpected upload restart.');
            if (!task.opened) {
                const option = one(document, '#text-item-0,ytcp-text-menu tp-yt-paper-item,ytcp-text-menu [role=menuitem]', el => displayed(el) && /^upload videos?$/i.test(label(el)));
                if (!option)
                    return working;
                task.opened = true;
                click(option);
                return working;
            }
            const file = picker();
            if (!file)
                return working;
            task.picker = file;
            task.video = new Uint8Array(payload.videoBytes);
            task.thumbnail = new Uint8Array(payload.thumbnailBytes);
            task.phase = 'receiving';
            return ok;
        }
        check(task, 'Upload session expired.');
        if (op === 'chunk') {
            const { kind, data, offset } = payload;
            check(task.phase === 'receiving' && (kind === 'video' || kind === 'thumbnail') &&
                offset === task[`${kind}Offset`] && typeof data === 'string' && data.length > 0 &&
                data.length <= 8 * 1024 * 1024, 'Unexpected media chunk.');
            const bytes = atob(data);
            const buffer = task[kind];
            check(buffer && offset + bytes.length <= buffer.length, 'Unexpected media size.');
            for (let i = 0; i < bytes.length; i++)
                buffer[offset + i] = bytes.charCodeAt(i);
            task[`${kind}Offset`] += bytes.length;
            return ok;
        }
        validate(payload);
        check(payload.visibility === 'Unlisted' && task.signature === pack(payload), 'Upload settings changed.');
        if (op === 'stage') {
            check(task.phase === 'receiving', 'Media already staged.');
            task.phase = 'verifying';
            const file = await verify(task, payload, 'video');
            task.cover = await verify(task, payload, 'thumbnail');
            guard();
            check(file && task.picker && picker() === task.picker, 'The video picker changed.');
            task.phase = 'staged';
            setFile(task.picker, file);
            return ok;
        }
        check(op === 'advance' && ['staged', 'submitted'].includes(task.phase), 'Unexpected upload step.');
        const root = panel();
        if (task.phase === 'submitted') {
            // Never re-click Save. A receipt must identify this specific video.
            const receipt = modal();
            if (!receipt || root)
                return working;
            const resultID = linkID(receipt, true);
            if (!resultID)
                return working;
            check(resultID === task.videoId && (!task.draft || task.draft === resultID), 'Studio returned a different video link. Check the channel.');
            const state = one(receipt, '#visibility,.visibility,#video-visibility,[aria-label="Visibility" i]');
            check(state && /^(?:visibility\s*:?\s*)?unlisted$/i.test(label(state)), 'Studio did not confirm Unlisted. Check visibility in Studio.');
            const other = /\b(private|public|scheduled|premiere|members[- ]only)\b/i;
            const body = receipt.querySelector('tp-yt-paper-dialog') || receipt;
            check(!other.test(label(body)) && !Array.from(body.querySelectorAll('[aria-label],[title]')).some(n => displayed(n) && other.test([n.getAttribute('aria-label'), n.getAttribute('title')].join(' '))), 'Check the saved visibility and link in Studio.');
            const close = one(body, '#close-button', el => displayed(el) && /^close$/i.test(label(el) || el.getAttribute('aria-label') || ''));
            if (close && !disabled(close))
                click(close);
            clear();
            return { state: 'saved', videoId: resultID };
        }
        if (!root)
            return working;
        check(!modal(), 'An unexpected Studio dialog opened.');
        check(!one(root, '[role=alert],#error-message,ytcp-error-message', el => displayed(el) && !!label(el)), 'Resolve the Studio warning in the browser.');
        const id = linkID(root);
        if (id) {
            check((!task.videoId || task.videoId === id) && (!task.draft || task.draft === id), 'The video being edited changed.');
            task.videoId = id;
        }
        if (!task.detailsDone) {
            if (!details(root, task, payload) || !task.videoId)
                return working;
            task.detailsDone = true;
        }
        const radiosHere = choices(root);
        const unlisted = radiosHere.filter(el => name(el) === 'UNLISTED');
        check(unlisted.length < 2, 'Ambiguous Unlisted controls.');
        if (!unlisted.length) {
            // Only advance from a recognised step. Wait for a changed step before
            // allowing the next click, even if the wizard animates slowly.
            const next = one(root, '#next-button');
            if (!next || disabled(next))
                return working;
            check(/^next$/i.test(label(next)), 'Unexpected button in the upload wizard.');
            const current = one(root, '[id^=step-badge-]', el => displayed(el) &&
                el.matches('[active],[selected],[aria-selected=true],[aria-current=step],.active,.selected'));
            let step = current?.id.match(/^step-badge-([0-3])$/)?.[1];
            if (!step) {
                if (one(root, '#title-textarea #textbox,input#title-textarea'))
                    step = '0';
                else if (one(root, '#subtitles-button') || one(root, '#endscreens-button'))
                    step = '1';
                else if (one(root, 'ytcp-video-checks,ytcp-upload-checks,ytcp-checks,#checks'))
                    step = '2';
            }
            if (!step || task.lastStep === step)
                return working;
            check(Number(step) < 3 && Number(step) === Number(task.lastStep ?? -1) + 1, 'Studio upload steps changed.');
            task.lastStep = step;
            click(next);
            return working;
        }
        const target = unlisted[0];
        check(target, 'Studio did not identify the Unlisted control.');
        check(/^unlisted(?:\s|$)/i.test(label(target) || target.getAttribute('aria-label') || ''), 'Studio did not identify the Unlisted control.');
        if (!choose(task, target, 'unlistedSet'))
            return working;
        check(!target.matches('[aria-checked=false],[aria-selected=false]') && !disabled(target), 'Studio does not confirm the Unlisted choice.');
        const visibility = radiosHere.filter(el => ['PUBLIC', 'PRIVATE', 'UNLISTED', 'SCHEDULE', 'SCHEDULED', 'PREMIERE', 'MEMBERS_ONLY'].includes(name(el)));
        check(visibility.filter(checked).length === 1 && checked(target) &&
            !radiosHere.some(el => el !== target && (checked(el) || el.hasAttribute('checked') || el.matches('[aria-selected=true]')) &&
                /^(?:public|private|schedule|scheduled|premiere|members[- _]only)\b/i.test(name(el) || label(el))) &&
            !one(root, '[role=checkbox],input[type=checkbox]', el => displayed(el) && checked(el) &&
                /premiere|schedule/i.test(label(el) || el.getAttribute('aria-label') || '')), 'Conflicting visibility selections. Check Studio.');
        // Even a preselected value must survive a second observation. Studio
        // changes the final button asynchronously when it applies visibility.
        if (!task.confirmedTarget) {
            task.confirmedTarget = target;
            return working;
        }
        check(target === task.confirmedTarget, 'The Studio visibility controls changed.');
        const save = one(root, '#done-button');
        if (!save || disabled(save))
            return working;
        check(/^save$/i.test(label(save)) && !/publish|schedule|premiere/i.test(save.getAttribute('aria-label') || ''), 'Studio does not show a safe Save action.');
        // Recheck the selected radio and the same visible preview URL immediately
        // before the one commit. The general Publish control is never used.
        check(!!task.videoId && id === task.videoId && displayed(target) && checked(target), 'Cannot confirm the Unlisted upload and video ID.');
        task.phase = 'submitted';
        click(save);
        return working;
    }
    catch (err) {
        clear();
        const reason = typeof err === 'object' && err !== null && 'studioReason' in err &&
            typeof err.studioReason === 'string' && err.studioReason;
        return { state: 'blocked', reason: reason || 'Studio changed or could not verify the upload. Check the draft.' };
    }
}
