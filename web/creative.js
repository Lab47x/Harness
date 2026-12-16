// Generated from src/web/creative.ts by npm run generate.
import { sourceAnalysis } from './source-analysis.js';
import { api, esc, icon, btn, ib, fields, options, modal, closeModal, toast, required as $, $ as optional, $$, control, foot, shortDate, activeStudioGrant, problem } from './ui.js';
import { workflows, workflowResults, openDraft } from './workflows.js';
import { openImageSettings, imageRouteLabel } from './image-settings.js';
import { mediaClient, isDestination, isMediaMode } from './media-contract.js';
const glyph = { image: 'image', video: 'clapperboard', audio: 'audio-lines', link: 'globe', text: 'file-text', auto: 'sparkles' };
const timecode = (t) => [Math.floor(t / 60), Math.floor(t % 60)].map(x => String(x).padStart(2, '0')).join(':');
const types = [['auto', 'Auto'], ['video', 'Video'], ['image', 'Image'], ['text', 'Brief']];
const uploadable = (x) => x?.kind === 'video' && x.status === 'complete' && !x.needsReview && (!x.youtubeStatus || x.youtubeStatus === 'blocked');
const studioLink = (url) => /^https:\/\/(?:(?:www\.)?youtube\.com\/watch\?v=|youtu\.be\/)[A-Za-z0-9_-]{11}$/.test(url || '');
const playback = (item, kind = item.kind) => kind === 'image' ? `<img src="${esc(item.url)}" alt="${esc(('name' in item ? item.name : item.title) || 'Image preview')}">` :
    kind === 'audio' ? `<audio controls preload="metadata" src="${esc(item.url)}"></audio>` :
        `<video controls playsinline preload="metadata" ${'thumbnail' in item && item.thumbnail ? 'poster="' + esc(item.thumbnail) + '"' : ''} src="${esc(item.url)}"></video>`;
export async function creative(root, workspace, composer, selected = '') {
    const { project, account, showProject } = workspace;
    if (!project)
        return;
    const projectId = project.id, projectName = project.name;
    const { read, post, exportTo } = mediaClient(projectId);
    let state = await read(), timer, current = '', lastPreview = '', kind = 'auto', playhead = 0, attach = null;
    if (!root.isConnected)
        return;
    const chosen = new Set();
    const versions = () => state.items.filter(x => x.status === 'complete');
    const active = () => state.items.find(x => x.status === 'running' || x.youtubeStatus === 'uploading');
    const currentItem = () => versions().find(x => x.id === current);
    let selectionVersion = '';
    function revision() {
        const x = currentItem();
        return x?.workflowId && (kind === 'auto' || kind === x.kind) ? x : null;
    }
    function selectRevisionSources() {
        const x = revision(), id = x?.id || '';
        if (id === selectionVersion)
            return false;
        selectionVersion = id;
        chosen.clear();
        for (const source of x?.workflowSources || [])
            chosen.add(source);
        return true;
    }
    function activate(x) {
        current = x.id;
        playhead = x.playhead || 0;
        if (x.workflowId)
            kind = 'auto';
        else if (x.kind === 'image')
            kind = 'image';
    }
    const byId = (id) => state.items.find(x => x.id === id);
    const ordinal = (id) => versions().length - versions().findIndex(x => x.id === id);
    if (selected !== 'new') {
        const old = byId(selected);
        current = old?.status === 'complete' ? old.id : old?.parentId || versions()[0]?.id || '';
        playhead = old?.playhead || 0;
        if (currentItem()?.kind === 'image')
            kind = 'image';
    }
    root.innerHTML = `<div class="creative">
 <section class="cr-left" aria-label="Media preview">
  <div class="cr-head" data-tools></div>
  <div class="cr-preview"></div>
  <div class="cr-head cr-sourcehead"><strong>Sources</strong><span data-count></span><span class="cr-spacer"></span>
  ${ib('Refresh sources', 'refresh-cw', 'cr-refresh')}${btn('Workflows', 'workflow', 'cr-workflows', 'btn sm')}${btn('Add sources', 'plus', 'cr-add', 'btn sm')}</div>
  <div class="cr-sources" aria-label="Project sources"></div>
 </section>
 <section class="cr-right" aria-label="Creative conversation">
  <div class="cr-head"><img src="/mark.svg" width="20" alt=""><strong>Orchestrator</strong><span class="cr-spacer"></span>${btn('YouTube', 'upload', 'cr-youtube', 'btn sm cr-youtube')}${ib('Image model and key', 'settings-2', 'cr-settings')}</div>
  <div class="cr-log" role="log" aria-live="polite"></div>
  <div class="cr-compose"><div class="cr-modes"></div><div class="cr-attached" role="status" hidden></div><div class="cr-input"></div></div>
 </section></div>`;
    const el = (q) => $(q, root);
    const analysis = sourceAnalysis({ projectId, root, chosen, refresh: sources });
    const input = composer('Describe an edit or ask for a new version…', async (prompt) => {
        if (active())
            throw Error('Wait for the current version or stop it first.');
        if (kind === 'image' && !state.imageReady) {
            imageSettings();
            throw Error('Connect your image model to continue.');
        }
        const sourceIds = [...chosen].filter(id => state.sources.some(s => s.id === id));
        if (revision()?.workflowSources?.length && !sourceIds.length)
            throw Error('Choose sources for this revision or start a new task.');
        const player = optional('.cr-preview video', root);
        if (player) {
            player.pause();
            playhead = player.currentTime || 0;
        }
        let request = { prompt, kind, sourceIds, parentId: current, fresh: !current, playhead };
        if (attach) {
            const approval = attach;
            const grant = await studioGrant();
            if (!root.isConnected || attach !== approval)
                throw Error('The upload request changed. Review the task before sending.');
            setAttachment(null);
            if (kind !== 'video' || !sameGrant(grant, approval))
                throw Error('The Studio channel or permission changed. Open YouTube to approve a new upload.');
            request = { ...request, youtube: approval.target, studioGrant: approval.id };
        }
        const consume = analysis.bind(request);
        const next = await post(request);
        consume();
        if (!root.isConnected)
            return;
        state = next;
        if (state.items[0]?.status === 'complete')
            activate(state.items[0]);
        redraw();
        schedule();
    });
    $('.cr-input', root).append(input);
    const prompt = $('textarea', input);
    function setMode(next) {
        if (next !== 'video')
            setAttachment(null);
        kind = next;
        input.dataset.directImage = String(kind === 'image');
        if (selectRevisionSources())
            sources();
        prompt.placeholder = kind === 'image' ? 'Describe the image or what to change…' : kind === 'text' ? 'Describe the brief or ask about your sources…' : current ? 'Describe an edit or ask for a new version…' : 'Describe what you want to make…';
        el('.cr-modes').innerHTML = types.map(([k, v]) => `<button data-mode="${k}" aria-pressed="${kind === k}">${icon(glyph[k], 14)}${v}</button>`).join('') + `<span class="cr-time"></span>`;
        const existing = optional('.cr-note', root);
        if (existing)
            existing.remove();
        let msg = '';
        if (kind === 'image') {
            const count = state.sources.filter(s => chosen.has(s.id) && s.kind === 'image').length + (currentItem()?.kind === 'image' ? 1 : 0);
            msg = `${imageRouteLabel(state)} · ${count ? count + ' image' + (count === 1 ? '' : 's') + ' and prompt' : 'Prompt only'} · Remote providers may charge`;
        }
        else if (!state.ffmpeg && kind === 'video')
            msg = 'Install FFmpeg and ffprobe for local video previews.';
        const x = revision();
        if (msg)
            el('.cr-modes').insertAdjacentHTML('afterend', `<p class="cr-note">${esc(msg)} ${kind === 'video' ? btn('Setup guide', '', 'cr-ffmpeg', 'link') : ''}</p>`);
        else if (x) {
            const outputs = ['metadata', x.plan?.coverText ? 'cover' : '', Object.keys(x.plan?.drafts || {}).length ? 'drafts' : ''].filter(Boolean);
            el('.cr-modes').insertAdjacentHTML('afterend', `<p class="cr-note">Revising ${esc(x.workflowName)} · Refresh ${outputs.join(', ')}${x.research ? ' using saved research' : ''}</p>`);
        }
        showTime();
    }
    function showTime() {
        const node = optional('.cr-time', root);
        if (node)
            node.textContent = currentItem()?.kind === 'video' ? timecode(playhead) : '';
    }
    function preview() {
        prompt.dataset.voiceContext = current || 'new';
        const item = currentItem(), list = versions();
        el('[data-tools]').innerHTML = `<strong>Preview</strong>${list.length ? `<select aria-label="Preview version" class="cr-version">${options([['', 'New task'], ...list.map(x => [x.id, 'Version ' + ordinal(x.id) + ' · ' + (x.kind === 'text' ? 'Brief' : x.kind)])], current)}</select>` : ''}
   <span class="cr-spacer"></span>
   ${item?.needsReview ? '<span class="cr-warning">Source changed</span>' : ''}
   ${item?.url ? account.native ? ib('Export package', 'download', 'cr-export') : `<a class="icon-btn" title="Download preview" aria-label="Download preview" href="${esc(item.url)}" download="${esc((item.title || projectName).slice(0, 90))}${item.kind === 'video' ? '.mp4' : '.png'}">${icon('download')}</a>` : ''}
   ${item ? btn('Prepare post', 'share-2', 'cr-package', 'btn sm') : ''}`;
        const select = optional('.cr-version', root);
        if (select)
            select.onchange = () => switchVersion(select.value);
        const key = current || 'empty';
        if (lastPreview === key)
            return;
        lastPreview = key;
        const canvas = el('.cr-preview');
        canvas.classList.toggle('cr-film', !!item?.url);
        canvas.classList.toggle('cr-paper', item?.kind === 'text');
        if (!item) {
            canvas.innerHTML = `<div class="cr-begin"><div class="cr-illustration" aria-hidden="true"><i>${icon('audio-lines', 21)}</i><i>${icon('clapperboard', 28)}</i><i>${icon('image', 22)}</i></div>
    <h1>What will you create?</h1><p>Bring your footage, images and references together.<br>Describe the result in your own words.</p>
    ${btn('Add sources', 'folder-plus', 'cr-add', 'btn')}</div>`;
        }
        else if (item.kind === 'text') {
            canvas.innerHTML = `<article><small>CREATIVE BRIEF</small><h1>${esc(item.title || projectName)}</h1><p>${esc(item.answer)}</p></article>`;
        }
        else {
            canvas.innerHTML = playback(item);
            const player = optional('video', canvas);
            if (player) {
                player.onloadedmetadata = () => { if (playhead > 0)
                    player.currentTime = Math.min(playhead, player.duration || playhead); };
                player.ontimeupdate = () => { playhead = player.currentTime; showTime(); };
            }
        }
    }
    function switchVersion(id) {
        setAttachment(null);
        current = id;
        playhead = currentItem()?.playhead || 0;
        setMode(currentItem()?.kind === 'image' ? 'image' : 'auto');
        sources();
        preview();
        conversation();
    }
    function sources() {
        selectRevisionSources();
        const list = state.sources;
        // Never silently drop a missing pinned source and submit a partial edit.
        if (selectionVersion && [...chosen].some(id => !list.some(s => s.id === id)))
            chosen.clear();
        for (const id of chosen)
            if (!list.some(s => s.id === id))
                chosen.delete(id);
        analysis.sync(list);
        el('[data-count]').textContent = chosen.size ? chosen.size + ' selected' : revision()?.workflowSources?.length ? 'Choose sources' : list.length ? String(list.length) : '';
        el('.cr-sources').innerHTML = list.length ? list.map((s, i) => {
            const link = s.kind === 'link', picked = chosen.has(s.id);
            const label = link ? (s.excerpt ? 'Imported' : 'Reference') : s.duration ? timecode(s.duration) : s.kind;
            return `<div class="cr-source" data-source="${esc(s.id)}">
    <button class="cr-thumb" data-open title="Preview ${esc(s.name)}" aria-label="Preview ${esc(s.name)}">
     ${s.kind === 'image' ? `<img loading="lazy" src="${esc(s.url)}" alt="">` : s.kind === 'video' && i < 10 ? `<video muted preload="metadata" playsinline src="${esc(s.url)}#t=0.1"></video>` : icon(glyph[s.kind], 26)}
     <small>${esc(label)}</small>
    </button>
    <button class="cr-mark" aria-pressed="${picked}" title="Use ${esc(s.name)}" aria-label="Use ${esc(s.name)}" data-pick>${picked ? icon('check', 13) : ''}</button>
    <span class="truncate" title="${esc(s.name)}">${esc(s.name)}</span></div>`;
        }).join('') : `<button class="cr-add" data-do="cr-add">${icon('plus', 18)}Add a folder, file or link</button>`;
    }
    function conversation() {
        const log = el('.cr-log');
        const items = selected === 'new' && !current && !active() && !state.items[0]?.error ? [] : state.items;
        log.innerHTML = items.length ? [...items].reverse().map(x => `<article data-entry="${esc(x.id)}" class="cr-entry">
   <p class="cr-you">${esc(x.prompt)}</p>
   <div class="cr-response"><div><small>${shortDate(x.createdAt)}${x.playhead ? ' · ' + timecode(x.playhead) : ''}</small></div>
   ${x.workflowName ? `<strong>${esc(x.workflowName)}</strong>` : ''}
   ${x.status === 'running' ? `<div class="cr-working">${icon('loader-circle', 15)}${esc(x.step || (x.youtube ? 'Rendering for YouTube · Unlisted…' : 'Preparing your version…'))}${btn('Stop', '', 'cr-stop', 'btn sm')}</div>` : x.status === 'complete' ?
            `<p>${esc(x.kind === 'text' ? x.title || 'Your brief is ready.' : x.answer || 'Ready to preview.')}</p>
     ${x.memoryError ? `<p class="hint">${esc(x.memoryError)}</p>` : ""}<div class="cr-version-tools"><button class="cr-jump" data-version="${esc(x.id)}" aria-pressed="${x.id === current}">${icon(glyph[x.kind], 15)}Version ${ordinal(x.id)}${icon(x.id === current ? 'check' : 'arrow-up-right', 14)}</button>
     <button data-schedule="${esc(x.id)}" title="Schedule this prompt">${icon('calendar-clock', 14)}Schedule prompt</button></div>${workflowResults(x)}${uploadStatus(x)}` :
            `<p>${esc(x.error || 'Task stopped.')}</p><button class="link" data-retry="${esc(x.id)}">Edit request</button>`}</div>
   </article>`).join('') : `<div class="cr-intro"><h3>Start with an idea</h3><p>Add your sources or describe a new image. You can ask for changes at any point in a preview.</p>
    ${[['video', 'Edit a short video'], ['image', 'Create an image'], ['text', 'Write a creative brief']].map(([k, v]) => `<button data-suggest="${k}">${icon(glyph[k], 17)}${v}${icon('arrow-up-right', 14)}</button>`).join('')}</div>`;
        const focus = active()?.id || current, entry = focus && optional('[data-entry="' + CSS.escape(focus) + '"]', root);
        if (entry && (active() || current === selected || currentItem()?.youtubeStatus))
            entry.scrollIntoView({ block: 'nearest' });
        else
            log.scrollTop = log.scrollHeight;
    }
    function redraw() {
        el('[data-do=cr-youtube]').disabled = !!active();
        sources();
        preview();
        conversation();
        setMode(kind);
    }
    function schedule() {
        clearTimeout(timer);
        // A settings save or source import can finish this job before the poll returns.
        const last = active();
        if (!last || !root.isConnected)
            return;
        timer = setTimeout(async () => {
            if (!root.isConnected)
                return;
            const id = last.id;
            try {
                if (active()) {
                    const before = state;
                    const fresh = await read();
                    if (!root.isConnected)
                        return;
                    const pending = active();
                    if (pending && pending.id !== id)
                        return;
                    if (state === before)
                        state = fresh;
                }
                const item = byId(id);
                if (item?.status === 'complete' && last.status === 'running' && !prompt.value.trim() && !attach) {
                    current = id;
                    playhead = item.playhead || 0;
                    if (item.workflowId)
                        kind = 'auto';
                    else if (item.kind === 'image')
                        kind = 'image';
                }
                if (!active() || item?.status !== last.status || item?.youtubeStatus !== last.youtubeStatus)
                    redraw();
                else if (item?.youtubeMessage !== last.youtubeMessage || item?.step !== last.step)
                    conversation();
            }
            catch (e) {
                toast(problem(e));
            }
            schedule();
        }, 1300);
    }
    function uploadStatus(x) {
        const { youtubeStatus: status, youtubeMessage: message, youtubeUrl: link } = x;
        if (!status)
            return '';
        const target = x.youtube?.channel ? `<small>${esc(x.youtube.channel)}</small>` : '';
        if (status === 'uploading')
            return `<div class="cr-studio-report"><div class="cr-working">${icon('loader-circle', 15)}Uploading as Unlisted…${btn('Stop', '', 'cr-stop', 'btn sm')}</div>${target}${message ? `<p>${esc(message)}</p>` : ''}</div>`;
        if (status === 'saved')
            return `<div class="cr-studio-report"><strong>${icon('circle-check', 15)} Saved as Unlisted</strong>${target}
    ${studioLink(link) ? `<div class="cr-studio-result"><input aria-label="Unlisted video link" value="${esc(link)}" readonly>${ib('Copy video link', 'copy', 'cr-youtube-copy')}</div>` : '<p>Check the video link in YouTube Studio.</p>'}</div>`;
        if (status === 'blocked' || status === 'uncertain')
            return `<div class="cr-studio-report cr-studio-issue">
   <strong>${status === 'uncertain' ? 'Check YouTube Studio' : 'Upload blocked'}</strong>${target}
   ${message ? `<p>${esc(message)}</p>` : ''}
   ${status === 'uncertain' ? '<p>Check the channel before taking further action. Uploading this version again is disabled to avoid duplicates.</p>' : ''}</div>`;
        return '';
    }
    function setAttachment(value) {
        attach = value;
        const banner = el('.cr-attached');
        banner.hidden = !value;
        banner.innerHTML = value ? `<div><strong>YouTube · Unlisted after render</strong><small>${esc(value.target.channel)}</small></div>${ib('Cancel automatic upload', 'x', 'cr-unattach')}` : '';
    }
    function studioGrant() { return activeStudioGrant(projectId); }
    function sameGrant(grant, approval) {
        return grant && grant.channel === approval.target.channel && grant.id === approval.id;
    }
    function openStudioUpload() {
        if (active())
            return;
        const item = currentItem(), existing = item && uploadable(item);
        const m = modal('Upload to YouTube', `<p class="hint">Use this only if you have YouTube’s permission to automate Studio.</p><div class="cr-studio" data-no-voice></div>`, 490);
        const panel = $('.cr-studio', m);
        const visible = () => panel.isConnected && root.isConnected && m.open;
        const unavailable = (message) => {
            panel.innerHTML = `<p>${esc(message)}</p>
    <ol><li>Open the YouTube Studio dashboard in English in your signed-in Chrome or Edge tab. Check the channel.</li>
    <li>In Harness, choose <strong>Browser</strong> and create a pairing code for this project. Enter the code in the Harness extension on the Studio tab.</li>
    <li>Choose <strong>Allow Unlisted uploads</strong> in the extension and grant the requested permission. Keep that tab open.</li></ol>
    <footer class="actions">${btn('Check again', 'refresh-cw', 'cr-studio-check')}${btn('Open Browser', 'globe', 'cr-studio-browser', 'btn primary')}</footer>`;
            $('[data-do=cr-studio-check]', panel).onclick = check;
            $('[data-do=cr-studio-browser]', panel).onclick = () => { closeModal(); optional('.appbar [data-do=browser]')?.click(); };
        };
        const check = async () => {
            panel.innerHTML = '<p class="hint" role="status">Checking the paired Studio channel…</p>';
            let grant;
            try {
                grant = await studioGrant();
            }
            catch (err) {
                if (visible())
                    unavailable(problem(err));
                return;
            }
            if (!visible())
                return;
            if (!grant) {
                unavailable('Pair your Studio tab to enable Unlisted uploads.');
                return;
            }
            const choices = existing ? [[item.id, 'Version ' + ordinal(item.id) + ' · ' + (item.title || 'Selected video')]] : [];
            choices.push(['next', 'Next video I send for rendering']);
            const declaration = (name, label) => `<label class="field">${label}<select name="${name}" required>
    <option value="" selected disabled>Choose an answer</option><option value="yes">Yes</option><option value="no">No</option>
   </select></label>`;
            panel.innerHTML = `<form>
    <div class="cr-target"><strong>YouTube Studio · Unlisted</strong><code>${esc(grant.channel)}</code>
     <span class="hint">Permission expires ${shortDate(grant.until)}</span></div>
    ${!existing && item?.kind === 'video' ? `<p class="hint">${item.youtubeStatus === 'saved' ? 'This version is already on YouTube.' : item.youtubeStatus === 'uncertain' ? 'This upload could not be verified. Check Studio before creating another version.' : 'This version cannot be uploaded. Check the sources and render it again.'}</p>` : ''}
    <label class="field">Video<select name="video">${options(choices, existing && !attach ? item.id : 'next')}</select></label>
    <p data-studio-plan class="hint"></p>
    ${declaration('kids', 'Is this video made for kids?')}
    ${declaration('altered', 'Does this video require the altered or synthetic content disclosure?')}
    <p class="hint">Up to 256 MiB. Harness will use your signed-in tab and save the video as Unlisted. Anyone with the link can watch it.</p>
    ${foot('Upload as Unlisted')}
   </form>`;
            const f = $('form', panel), submit = $('[type=submit]', f);
            const field = { video: control(f, 'video'), kids: control(f, 'kids'), altered: control(f, 'altered') };
            function updatePlan() {
                const next = field.video.value === 'next';
                field.kids.value = field.altered.value = '';
                $('[data-studio-plan]', f).textContent = next ? 'Sending your next video task will also upload its result and generated details without another prompt.' : 'Harness will use the saved video details. To change them first, cancel and choose Prepare post.';
                submit.textContent = next ? 'Attach to next video' : 'Upload as Unlisted';
            }
            field.video.onchange = updatePlan;
            updatePlan();
            f.onsubmit = async (e) => {
                e.preventDefault();
                if (submit.disabled || !f.reportValidity())
                    return;
                const next = field.video.value === 'next';
                const target = { channel: grant.channel, kids: field.kids.value === 'yes', altered: field.altered.value === 'yes' };
                const approval = { target, id: grant.id };
                const controls = [submit, field.video, field.kids, field.altered];
                controls.forEach(c => c.disabled = true);
                try {
                    const latest = await studioGrant();
                    if (!visible() || !f.isConnected)
                        return;
                    if (!sameGrant(latest, approval)) {
                        setAttachment(null);
                        unavailable('The channel or permission changed. Check the Studio tab and choose the video again.');
                        return;
                    }
                    if (active())
                        throw Error('Wait for the current task to finish first.');
                    if (next) {
                        setMode('video');
                        setAttachment(approval);
                        closeModal();
                        prompt.focus();
                        return;
                    }
                    if (!existing || current !== item.id || !uploadable(currentItem()))
                        throw Error('Select the finished video again.');
                    setAttachment(null);
                    closeModal();
                    try {
                        state = await post({ action: 'youtube', itemId: item.id, youtube: target, studioGrant: grant.id });
                    }
                    catch (err) {
                        state = await read();
                        if (root.isConnected) {
                            redraw();
                            schedule();
                        }
                        throw err;
                    }
                    if (root.isConnected) {
                        redraw();
                        schedule();
                    }
                }
                finally {
                    controls.forEach(c => c.disabled = false);
                }
            };
        };
        check();
    }
    function imageSettings() {
        openImageSettings(state, post, next => { state = next; setMode(kind); });
    }
    function ffmpegGuide() {
        const m = modal('Set up local video rendering', `<p>Install a build of FFmpeg that includes ffprobe, H.264 encoding and the drawtext filter for captions. Add both executables to your system PATH and restart Harness.</p>
   <p class="hint">Check the installation in a terminal with <code>ffmpeg -version</code> and <code>ffprobe -version</code>. Your original footage stays on disk.</p>
   <footer class="actions">${btn('Check again', 'refresh-cw', 'recheck')}${btn('FFmpeg downloads', 'external-link', 'download', 'btn primary')}</footer>`);
        $('[data-do=download]', m).onclick = () => api('/api/browser', { projectId, action: 'open', url: 'https://ffmpeg.org/download.html' });
        $('[data-do=recheck]', m).onclick = async () => { state = await read(); setMode(kind); if (state.ffmpeg)
            closeModal(); toast(state.ffmpeg ? 'Video tools available' : 'FFmpeg or ffprobe is still missing.'); };
    }
    function inspectSource(s) {
        if (["video", "audio"].includes(s.kind))
            return analysis.open(s, playback(s));
        if (s.kind !== 'link') {
            modal(s.name, `<div class="cr-inspect">${playback(s)}</div>`, 720);
            return;
        }
        const m = modal(s.name, `<p class="cr-copytext">${esc(s.url)}</p>${s.excerpt ? `<p class="cr-excerpt">${esc(s.excerpt)}</p>` : ''}
   <p class="hint">Import reads this public URL once without cookies. The project can use imported text and media in future tasks.</p>
   <footer class="actions">${btn('Open in browser', 'globe', 'open')}${btn('Import source', 'import', 'import', 'btn primary')}</footer>`);
        $('[data-do=open]', m).onclick = async () => { await api('/api/browser', { projectId, action: 'open', url: s.url }); closeModal(); };
        const b = $('[data-do=import]', m);
        b.onclick = async () => {
            b.disabled = true;
            try {
                state = await post({ action: 'import', sourceIds: [s.id] });
                closeModal();
                sources();
                toast('Source imported');
            }
            finally {
                b.disabled = false;
            }
        };
    }
    root.addEventListener('click', async (e) => {
        if (!(e.target instanceof Element))
            return;
        const b = e.target.closest('button');
        if (!b)
            return;
        const d = b.dataset, s = state.sources.find(s => s.id === b.closest('[data-source]')?.dataset.source);
        if (isMediaMode(d.mode)) {
            setMode(d.mode);
            prompt.focus();
            return;
        }
        if (d.version) {
            switchVersion(d.version);
            return;
        }
        if (d.draft)
            return openDraft(byId(b.closest('[data-entry]')?.dataset.entry), d.draft, projectId);
        if (d.schedule) {
            const x = byId(d.schedule);
            if (x?.status === 'complete')
                window.dispatchEvent(new CustomEvent('harness-schedule', { detail: { projectId, prompt: x.prompt } }));
            return;
        }
        if (d.retry || d.suggest) {
            setAttachment(null);
            const item = byId(d.retry);
            if (item?.parentId && byId(item.parentId)?.workflowId)
                switchVersion(item.parentId);
            setMode(item?.kind || (isMediaMode(d.suggest) ? d.suggest : 'auto'));
            prompt.value = item?.prompt || ({ auto: '', video: 'Edit the supplied footage into a short video about ', image: 'Create an image of ', text: 'Write a creative brief using my references for ' })[kind];
            prompt.dispatchEvent(new Event('input'));
            prompt.focus();
            return;
        }
        if (s && 'open' in d)
            return inspectSource(s);
        if (s && 'pick' in d) {
            if (chosen.has(s.id))
                chosen.delete(s.id);
            else
                chosen.add(s.id);
            sources();
            setMode(kind);
            return;
        }
        switch (d.do) {
            case 'cr-workflows':
                workflows({ projectId, state, prompt: prompt.value || currentItem()?.prompt || '', kind: kind === 'auto' ? currentItem()?.kind : kind, chosen: [...chosen], post, root,
                    update: (data, started) => { state = data; if (started) {
                        setAttachment(null);
                        if (data.items[0]?.status === 'complete')
                            activate(data.items[0]);
                    } redraw(); schedule(); } });
                break;
            case 'cr-youtube':
                openStudioUpload();
                break;
            case 'cr-unattach':
                setAttachment(null);
                prompt.focus();
                break;
            case 'cr-youtube-copy': {
                const link = byId(b.closest('[data-entry]')?.dataset.entry)?.youtubeUrl;
                if (studioLink(link)) {
                    try {
                        await navigator.clipboard.writeText(link);
                        toast('Video link copied');
                    }
                    catch {
                        b.parentElement?.querySelector('input')?.select();
                        toast('Use the copy shortcut to copy the link.');
                    }
                }
                break;
            }
            case 'cr-add':
                showProject('creative', project);
                break;
            case 'cr-refresh':
                await refreshJobs(true);
                break;
            case 'cr-settings':
                imageSettings();
                break;
            case 'cr-ffmpeg':
                ffmpegGuide();
                break;
            case 'cr-export':
                await exportPackage(currentItem(), b);
                break;
            case 'cr-package':
                preparePost(currentItem());
                break;
            case 'cr-stop':
                state = await post({ action: 'stop' });
                redraw();
                schedule();
                break;
        }
    });
    async function exportPackage(x, b, save) {
        if (!account.native || !x?.url || x.status !== 'complete')
            return;
        b.disabled = true;
        try {
            const folder = await api('/api/pick', { export: true });
            if (!folder || !root.isConnected || x.id !== current)
                return;
            if (typeof folder !== 'string')
                throw Error('Invalid export folder.');
            if (save)
                await save();
            const path = await exportTo(x.id, folder);
            if (!root.isConnected)
                return;
            const text = 'Package saved in ' + path;
            toast(text);
            const output = optional('#modal [data-export-location]');
            if (output && save)
                output.textContent = text;
        }
        finally {
            b.disabled = false;
        }
    }
    function preparePost(item) {
        if (!item)
            return;
        let x = item;
        const channels = {
            youtube: { name: 'YouTube Studio', url: 'https://studio.youtube.com/', visibility: ['Unlisted', 'Private', 'Public'] },
            instagram: { name: 'Instagram', url: 'https://www.instagram.com/', visibility: ['Draft', 'Public'] },
            linkedin: { name: 'LinkedIn', url: 'https://www.linkedin.com/feed/', visibility: ['Draft', 'Public'] }
        };
        const itemId = x.id, version = ordinal(x.id), prior = x.handoffs?.[0];
        const copyField = (name, label, value) => `<div class="cr-copyline">${fields(label, name, value)}${ib('Copy ' + label, 'copy', 'copy-' + name)}</div>`;
        const m = modal('Prepare post · Version ' + version, `<form class="cr-package"><fieldset>
   <div class="cr-destination">
    <label class="field">Destination<select name="site">${options(Object.entries(channels).map(([k, v]) => [k, v.name]), prior?.destination || 'youtube')}</select></label>
    <label class="field">Visibility<select name="visibility"></select></label>
   </div>
   ${fields('Account or channel', 'channel', prior?.channel || '', 'Exact account, channel or page name')}
   ${copyField('title', 'Title', x.title)}
   <div class="cr-copyline"><label class="field">Description<textarea name="description" rows="3">${esc(x.description)}</textarea></label>${ib('Copy description', 'copy', 'copy-description')}</div>
   ${copyField('tags', 'Tags', (x.tags || []).join(', '))}
   ${x.path ? copyField('path', 'File path', x.path) : ''}
   <div class="cr-copy-actions">${btn('Save copy', 'save', 'save-copy', 'btn sm')}
   ${account.native && x.url ? btn('Export package', 'download', 'export', 'btn sm') : x.thumbnail ? `<a class="link" href="${esc(x.thumbnail)}" download="thumbnail.jpg">Download thumbnail</a>` : ''}</div>
   <div class="hint" role="status" data-export-location></div>
   <div class="cr-handoff" data-handoff></div>
   <div class="cr-history" data-history></div>
  </fieldset></form>`, 540);
        const f = $('form', m), fieldset = $('fieldset', f);
        const field = {
            site: control(f, 'site'), visibility: control(f, 'visibility'),
            title: control(f, 'title'), description: control(f, 'description'),
            tags: control(f, 'tags'), path: optional('[name=path]', f), channel: control(f, 'channel')
        };
        if (field.path)
            field.path.readOnly = true;
        field.channel.autocomplete = 'off';
        field.channel.maxLength = 200;
        f.onsubmit = e => e.preventDefault();
        function site() {
            const value = field.site.value;
            if (!isDestination(value))
                throw Error('Choose a destination.');
            return value;
        }
        const destination = () => channels[site()];
        const copy = () => ({ title: field.title.value, description: field.description.value, tags: field.tags.value.split(',').map(x => x.trim()).filter(Boolean) });
        const target = () => ({ destination: site(), channel: field.channel.value.trim(), visibility: field.visibility.value });
        const matches = (h) => {
            const data = { ...copy(), ...target() };
            return data.destination === h.destination && data.channel === h.channel && data.visibility === h.visibility &&
                data.title === h.title && data.description === h.description && JSON.stringify(data.tags) === JSON.stringify(h.tags || []);
        };
        function status() {
            const h = x.handoffs?.[0], dirty = h && !matches(h), ready = h && !dirty && !h.changed;
            const summary = h ? `${esc(h.channel)} · ${esc(channels[h.destination]?.name)} · ${esc(h.visibility)}` : '';
            let body;
            if (!ready) {
                const reason = h?.changed || (dirty ? 'Package or destination changed' : '');
                body = `<strong>${reason ? esc(reason) + ' · prepare again' : 'Local handoff'}</strong>
     <p class="hint">Check the account and visibility in the browser. You control the upload.${field.visibility.value === 'Public' ? ' Public requires another confirmation.' : ''}</p>
     ${btn('Prepare handoff', 'check', 'handoff-prepare', 'btn primary')}`;
            }
            else if (h.resultUrl) {
                body = `<strong>${icon('circle-check', 15)} Link recorded by you</strong><p>${summary}</p>
     <p class="hint">${h.recordedAt ? shortDate(h.recordedAt) : ''} · Upload and visibility unverified</p><div class="cr-record">${esc(h.resultUrl)}</div>`;
            }
            else if (h.visibility === 'Public' && !h.publicConfirmedAt) {
                body = `<strong>Confirm public intent</strong><p>${summary}</p>
     <p class="hint">This records your decision for version ${version} only. You still upload and publish in the browser.</p>
     ${btn('Confirm public intent', 'check', 'handoff-confirm', 'btn primary')}`;
            }
            else {
                body = `<strong>Ready for manual upload</strong><p>${summary}${h.publicConfirmedAt ? ' · Public intent confirmed' : ''}</p>
     <p class="hint">Check the signed-in account and choose ${esc(h.visibility)}. Harness cannot verify the upload.</p>
     ${btn('Open project browser', 'external-link', 'handoff-open', 'btn primary')}
     <div class="cr-copyline">${fields('After uploading, paste the post link', 'resultUrl', '', 'https://…', 'url')}${btn('Record link', '', 'handoff-record', 'btn sm')}</div>`;
            }
            $('[data-handoff]', f).innerHTML = body;
            const past = (x.handoffs || []).filter(y => y.changed);
            const history = $('[data-history]', f);
            history.innerHTML = past.length ? `<details><summary>Earlier handoffs (${past.length})</summary>${past.map(y => `<details><summary>${esc(y.channel)} · ${esc(y.visibility)} · ${shortDate(y.createdAt)}</summary>
    <p class="hint">${esc(channels[y.destination]?.name)} · ${esc(y.changed)}${y.publicConfirmedAt ? ' · Public intent confirmed' : ''}</p>
    <p>${esc(y.title)}</p><p>${esc(y.description)}</p><p>${esc((y.tags || []).join(', '))}</p>${y.resultUrl ? `<div class="cr-record">${esc(y.resultUrl)}</div>` : ''}</details>`).join('')}</details>` : '';
        }
        field.visibility.innerHTML = options(destination().visibility, prior?.visibility);
        field.site.onchange = () => { field.channel.value = ''; field.visibility.innerHTML = options(destination().visibility, undefined); status(); };
        f.oninput = e => { if (e.target instanceof Element && !['site', 'resultUrl'].includes(e.target.getAttribute('name') || ''))
            status(); };
        status();
        for (const b of $$('[data-do^="copy-"]', f))
            b.onclick = async () => {
                const key = b.dataset.do?.slice(5);
                if (key !== 'title' && key !== 'description' && key !== 'tags' && key !== 'path')
                    return;
                const box = field[key];
                if (!box)
                    return;
                try {
                    await navigator.clipboard.writeText(box.value);
                    toast('Copied');
                }
                catch {
                    box.select();
                    toast('Use your copy shortcut to copy the selected text.');
                }
            };
        function update(data) {
            state = data;
            const updated = byId(itemId);
            if (!updated)
                throw Error('This version is no longer available.');
            x = updated;
            if (f.isConnected)
                status();
            if (root.isConnected)
                conversation();
        }
        const save = async () => update(await post({ action: 'package', itemId, ...copy() }));
        $('[data-do=save-copy]', f).onclick = async () => { await save(); toast('Copy saved for this version'); };
        const exportButton = optional('[data-do=export]', f);
        if (exportButton)
            exportButton.onclick = () => exportPackage(x, exportButton, save);
        $('[data-handoff]', f).onclick = async (e) => {
            if (!(e.target instanceof Element))
                return;
            const action = e.target.closest('button')?.dataset.do;
            if (!action || fieldset.disabled)
                return;
            const h = x.handoffs?.[0];
            if (action === 'handoff-prepare' && !field.channel.value.trim()) {
                field.channel.focus();
                toast('Enter the intended account or channel.');
                return;
            }
            fieldset.disabled = true;
            try {
                if (action === 'handoff-prepare') {
                    const settings = target();
                    await save();
                    update(await post({ action: 'prepare-handoff', ...settings, itemId }));
                    return;
                }
                if (!h || h.changed || !matches(h)) {
                    status();
                    return;
                }
                const request = { itemId, handoffId: h.id };
                if (action === 'handoff-confirm') {
                    update(await post({ action: 'confirm-handoff', ...request, confirmPublic: true }));
                }
                else if (action === 'handoff-record') {
                    update(await post({ action: 'record-handoff', ...request, resultUrl: control(f, 'resultUrl').value.trim() }));
                }
                else if (action === 'handoff-open') {
                    update(await post({ action: 'check-handoff', ...request }));
                    if (!f.isConnected || !root.isConnected)
                        return;
                    await api('/api/browser', { projectId, action: 'open', url: channels[h.destination].url });
                    toast('Browser opened. Keep this copy beside your upload.');
                }
            }
            catch (err) {
                const fresh = await read();
                if (fresh.items.find(v => v.id === itemId)?.handoffs?.[0]?.changed)
                    update(fresh);
                throw err;
            }
            finally {
                fieldset.disabled = false;
            }
        };
    }
    async function refreshJobs(manual = false) {
        if (!root.isConnected || (!manual && document.hidden))
            return;
        const before = state;
        try {
            const fresh = await read();
            if (!root.isConnected || state !== before)
                return;
            if (!manual && JSON.stringify(fresh.items) === JSON.stringify(state.items))
                return;
            state = fresh;
            const latest = state.items[0];
            if (latest?.status === 'complete' && !prompt.value.trim() && !attach &&
                (latest.id !== before.items[0]?.id || before.items[0]?.status === 'running')) {
                current = latest.id;
                playhead = latest.playhead || 0;
                if (latest.workflowId)
                    kind = 'auto';
            }
            redraw();
            schedule();
            if (manual)
                toast('Sources and versions refreshed');
        }
        catch (err) {
            if (root.isConnected)
                toast(problem(err));
        }
    }
    const wake = () => { if (!active())
        void refreshJobs(); };
    const unsubscribe = window.runtime?.EventsOn?.('harness:creative-started', id => { if (id === projectId)
        void refreshJobs(); });
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    redraw();
    schedule();
    return () => {
        unsubscribe?.();
        window.removeEventListener('focus', wake);
        document.removeEventListener('visibilitychange', wake);
        clearTimeout(timer);
        for (const player of $$('video,audio', root))
            player.pause();
    };
}
