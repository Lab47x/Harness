// Generated from src/web/tools.ts by npm run generate.
import { api, esc, icon, btn, ib, modal, closeModal, toast, $ as find, required as $, $$, control, problem, options, fields, foot, shortDate, activeStudioGrant } from './ui.js';
import { record, rows, stringValue, strings, numeric, flag } from './transport.js';
const roles = ['orchestrator', 'thread', 'reviewer'];
function roleKey(key) {
    if (key === 'orchestrator' || key === 'thread' || key === 'reviewer')
        return key;
    throw Error('Choose a valid provider role');
}
function decodeProvider(p) {
    const choices = record(p.roles);
    const choice = (role) => {
        const c = record(choices[role]);
        return { model: stringValue(c.model), effort: stringValue(c.effort), disabled: flag(c.disabled), rank: numeric(c.rank), supported: strings(c.supported) };
    };
    return {
        id: stringValue(p.id), kind: stringValue(p.kind), name: stringValue(p.name), url: stringValue(p.url), enabled: flag(p.enabled),
        available: flag(p.available), hasKey: flag(p.hasKey), maxRequests: numeric(p.maxRequests), used: numeric(p.used),
        roles: { orchestrator: choice('orchestrator'), thread: choice('thread'), reviewer: choice('reviewer') }
    };
}
export async function providerSettings(projectId) {
    const data = record(await api(`/api/providers?projectId=${encodeURIComponent(projectId)}`));
    return { projectId, parallelism: numeric(data.parallelism), localOnly: flag(data.localOnly),
        providers: rows(data.providers, decodeProvider), history: strings(data.history) };
}
function note(n) {
    return { id: stringValue(n.id), text: stringValue(n.text), when: stringValue(n.when), learned: flag(n.learned), deleted: flag(n.deleted) };
}
function skill(s) {
    return {
        id: stringValue(s.id), name: stringValue(s.name), description: stringValue(s.description), from: stringValue(s.from),
        path: stringValue(s.path ?? ''), revision: stringValue(s.revision ?? ''), text: stringValue(s.text ?? '')
    };
}
function schedule(j) {
    const target = j.youtube ? record(j.youtube) : null;
    return {
        id: stringValue(j.id), projectId: stringValue(j.projectId), rate: stringValue(j.rate), enabled: flag(j.enabled),
        prompt: stringValue(j.prompt), next: stringValue(j.next), history: strings(j.history),
        waitingId: stringValue(j.waitingId ?? ''), consumed: flag(j.consumed ?? false),
        youtube: target && { channel: stringValue(target.channel), kids: flag(target.kids), altered: flag(target.altered) }
    };
}
const noteList = (notes) => notes.map(n => `<div class="note"><p class="prose ${n.deleted ? 'removed' : ''}">${esc(n.text)}</p><div class="line"><small>${n.learned ? 'Learned' : 'Saved'} · ${shortDate(n.when)}</small><span class="space"></span>${n.deleted ? '' : `<button class="link" data-edit-note="${n.id}">Edit</button>`}<button class="link" data-note="${n.id}">${n.deleted ? 'Restore' : 'Forget'}</button></div></div>`).join('');
export async function memory({ project: p, showProject }) {
    if (!p)
        return;
    const path = `/api/memory?project=${p.id}`;
    const m = modal('Project memory', `<div class="line"><strong>${esc(p.name)}</strong><button class="link" id="instructions">Edit instructions</button></div>
 <p class="hint prose">${esc(p.instructions || 'No project instructions yet.')}</p>
 <label class="checkrow"><input type="checkbox" id="learn" ${p.noMemory ? '' : 'checked'}> Use and learn project memory</label>
 <form><textarea name="text" placeholder="Remember a decision or preference…" rows="3" required></textarea><div class="actions"><button type="button" class="link" id="cancelEdit" hidden>Cancel edit</button><button class="btn primary">Save note</button></div></form><div class="notes"></div>`, 530);
    const list = $('.notes', m), form = $('form', m), cancel = $('#cancelEdit', m);
    let editing = '', notes = [];
    const reset = () => { editing = ''; form.reset(); cancel.hidden = true; };
    cancel.onclick = reset;
    const draw = (data) => { notes = rows(data, note); list.innerHTML = noteList(notes) || '<p class="hint">New threads will see the notes you save here.</p>'; };
    draw(await api(path));
    if (!list.isConnected)
        return;
    $('#instructions', m).onclick = () => showProject(p.kind, p);
    $('#learn', m).onchange = async (e) => { if (!(e.target instanceof HTMLInputElement))
        return; const res = record(await api('/api/projects', { ...p, noMemory: !e.target.checked })); p.noMemory = flag(res.noMemory); };
    list.onclick = async (e) => {
        if (!(e.target instanceof HTMLElement))
            return;
        const { note, editNote } = e.target.dataset;
        if (note) {
            draw(await api(path, { id: note }));
            if (note === editing)
                reset();
        }
        if (editNote) {
            editing = editNote;
            control(form, 'text').value = notes.find(n => n.id === editing)?.text ?? '';
            control(form, 'text').focus();
            cancel.hidden = false;
        }
    };
    form.onsubmit = async (e) => { e.preventDefault(); draw(await api(path, { id: editing, text: control(form, 'text').value })); reset(); };
}
function roleLine(provider, key, i) {
    const c = provider.roles[key] || {};
    const choice = [['', 'Default'], ['medium', 'Medium'], ['high', 'High'], ['extra', 'Extra']];
    return `<div class="role" data-role="${key}"><label class="checkrow"><input type="checkbox" data-use ${c.disabled ? '' : 'checked'}>${key === 'thread' ? 'Threads' : key.charAt(0).toUpperCase() + key.slice(1)}</label>
 <input aria-label="${key} model" data-model value="${esc(c.model)}" placeholder="Model ID">
 <select aria-label="${key} effort" data-effort>${choice.map(([k, label]) => `<option value="${k}" ${k === c.effort ? 'selected' : ''}>${label}</option>`).join('')}</select>
 <input data-rank type="number" aria-label="${key} fallback rank" value="${c.rank || i + 1}" min="1" max="32"></div>`;
}
export async function providers(root, { project: p, go }) {
    if (!p)
        return;
    const data = await providerSettings(p.id);
    root.innerHTML = `<div class="pagecol"><div class="line"><div><h1>Models & providers</h1><p>Set the order for each role. Rank 1 goes first.</p></div>${btn('Save changes', 'check', 'apply', 'btn primary')}</div>
 <div class="line settingsline"><label class="checkrow"><input id="local" type="checkbox" ${data.localOnly ? 'checked' : ''}> Local models only</label><label class="checkrow">Max parallel threads <input id="workers" type="number" min="1" max="8" value="${data.parallelism}"></label></div>
 <form id="providers"></form><div class="line">${btn('Add compatible endpoint', 'plus', 'add-provider')}${btn('Activity', 'history', 'provider-history')}</div>
 <p class="hint">Model IDs come from your provider. Known unsupported efforts are disabled. Other models depend on the provider. A request limit of zero means unlimited.</p></div>`;
    const form = $('#providers', root);
    function append(q, i) {
        const cli = ['codex', 'claude'].includes(q.kind);
        const el = document.createElement('details');
        el.className = 'model-card';
        el.innerHTML = `<summary>${icon(q.kind === 'local' ? 'server' : cli ? 'square-terminal' : 'cloud', 19)}<strong>${esc(q.name)}</strong><small>${cli ? (q.available ? 'Installed' : 'Not installed') : q.hasKey ? 'Key saved' : q.kind === 'local' ? 'Loopback' : 'API'}</small><span class="space"></span><input aria-label="Enable ${esc(q.name)}" type="checkbox" id="enabled${i}" ${q.enabled ? 'checked' : ''}>${icon('chevron-down', 16)}</summary>
  <div class="model-info">
  ${q.kind === 'compatible' ? fields('Provider name', 'providerName', q.name) : ''}
  ${['local', 'compatible'].includes(q.kind) ? fields('API base URL', 'url', q.url, 'https://…/v1') : ''}
  ${'codex claude'.split(' ').includes(q.kind) ? '<p class="hint">Uses the installed CLI. Leave the model blank for the CLI default.</p>' : `<div data-sensitive>${fields('API key', 'key', '', q.hasKey ? 'Keep saved key' : 'Stored by the operating system', 'password')}</div>`}
  <div class="role hint"><span>Role</span><span>Model</span><span>Effort</span><span>Rank</span></div>${roles.map(k => roleLine(q, k, i)).join('')}
  <div class="line"><small>${q.used || 0} requests used</small><label class="checkrow">Request limit<input type="number" name="limit" min="0" value="${q.maxRequests || 0}"></label></div></div>`;
        form.append(el);
        const check = $('summary input', el);
        check.onchange = () => { if (check.checked)
            el.open = true; };
        for (const row of $$('[data-role]', el)) {
            const ch = q.roles[roleKey(row.dataset.role)], model = $('[data-model]', row), effort = $('[data-effort]', row);
            const sync = () => { for (const o of effort.options) {
                o.disabled = !!(o.value && model.value === ch.model && ch.supported?.length && !ch.supported.includes(o.value));
            } };
            model.oninput = sync;
            sync();
        }
    }
    data.providers.forEach(append);
    $('[data-do=add-provider]', root).onclick = () => {
        const q = { kind: 'compatible', name: 'Custom provider', roles: { orchestrator: {}, thread: {}, reviewer: {} } };
        append(q, data.providers.length);
        data.providers.push(q);
        const last = form.lastElementChild;
        if (last instanceof HTMLDetailsElement) {
            last.open = true;
            last.scrollIntoView();
        }
    };
    $('[data-do=provider-history]', root).onclick = () => modal('Provider activity', `<pre>${esc(data.history?.join('\n\n') || 'No requests yet.')}</pre>`, 600);
    $('[data-do=apply]', root).onclick = async () => {
        if (!form.reportValidity() || !$('#workers', root).reportValidity())
            return;
        data.localOnly = $('#local', root).checked;
        data.parallelism = +$('#workers', root).value;
        for (const [i, el] of $$('.model-card', root).entries()) {
            const q = data.providers[i];
            if (!q)
                throw Error('Reload provider settings');
            q.enabled = $('summary input', el).checked;
            q.maxRequests = +$('[name=limit]', el).value;
            q.key = find('[name=key]', el)?.value || '';
            q.url = find('[name=url]', el)?.value.trim() || '';
            q.name = find('[name=providerName]', el)?.value || q.name;
            for (const row of $$('[data-role]', el))
                q.roles[roleKey(row.dataset.role)] = { rank: +$('[data-rank]', row).value, model: $('[data-model]', row).value.trim(), effort: $('[data-effort]', row).value, disabled: !$('[data-use]', row).checked };
        }
        for (const role of roles) {
            const ranks = data.providers.filter(q => q.enabled && !q.roles[role].disabled).map(q => q.roles[role].rank);
            if (new Set(ranks).size < ranks.length)
                return toast('Choose a different rank for each ' + role + ' provider.');
        }
        await api('/api/providers', data);
        toast('Provider settings saved');
        go(p.kind, true);
    };
}
export async function automation(root, state) {
    const { project, projects, showProject, reload } = state, all = rows(await api('/api/schedules'), schedule);
    const name = (j) => esc(projects.find(p => p.id === j.projectId)?.name);
    const controls = (j) => j.waitingId ?
        `<button class="btn sm primary" data-resume-upload="${j.id}">Review and resume</button><button class="btn sm" data-skip-upload="${j.id}">Skip this run</button>` :
        j.consumed ? '' : `<button class="btn sm" data-toggle="${j.id}">${j.enabled ? 'Pause' : 'Enable'}</button>`;
    root.innerHTML = `<div class="pagecol"><div class="line"><div><h1>Automations</h1><p>Schedule tasks for your local projects.</p></div><span class="space"></span>${ib('Refresh schedules', 'refresh-cw', 'reload')}${btn('Schedule task', 'plus', 'schedule', 'btn primary')}</div>
 ${all.length ? all.map(j => `<article class="job"><div class="line"><span class="hint">${name(j)} · ${esc(j.rate)}</span><span class="badge">${j.waitingId ? 'Waiting for approval · ' + shortDate(j.next) : j.enabled ? 'Next · ' + shortDate(j.next) : 'Inactive'}</span></div><h3>${esc(j.prompt)}</h3><div class="line start">${controls(j)}<button class="btn sm" data-delete="${j.id}">Remove</button></div>
 ${j.youtube ? `<p class="hint">YouTube · Unlisted · ${esc(j.youtube.channel)} · Requires an active Studio grant</p>` : ''}
 ${j.waitingId ? '<p class="hint">Nothing has been uploaded for this run. Renew permission for the same channel, then resume once or skip. Missed repeats are combined.</p>' : ''}
 <details><summary>Run history</summary><pre>${esc(j.history?.join('\n') || 'No runs yet.')}</pre></details></article>`).join('') :
        `<div class="empty">${icon('calendar-clock', 32)}<h2>No scheduled tasks</h2><p>Set a time for a review, a creative brief or a recurring task.</p></div>`}
 <p class="hint">Times use this computer’s clock. Missed runs catch up once when the app resumes. Closing the window keeps schedules active only if background work is enabled in Settings.</p></div>`;
    $('[data-do=schedule]', root).onclick = () => {
        if (!projects.length)
            return showProject(undefined, null, 'automation');
        const next = new Date(Date.now() + 3600000);
        const m = modal('Schedule a task', `<form><label class="field">Project<select name="projectId">${options(projects.map(p => [p.id, p.name]), project?.id)}</select></label>
  <label class="field">Instructions<textarea rows="4" required name="prompt" placeholder="What should run?"></textarea></label>
  <label class="field">Repeat<select name="rate">${options([['once', 'Once'], ['hourly', 'Hourly'], ['daily', 'Daily'], ['weekly', 'Weekly']], 'daily')}</select></label>
  <div id="studioSchedule" hidden></div>
  ${fields('Start', 'next', new Date(+next - next.getTimezoneOffset() * 60000).toISOString().slice(0, 16), '', 'datetime-local')}${foot('Schedule')}</form>`);
        const form = $('form', m), select = control(form, 'projectId'), box = $('#studioSchedule', m);
        let grant = null;
        const refresh = async () => {
            const id = select.value;
            grant = null;
            box.hidden = true;
            box.replaceChildren();
            if (!projects.some(p => p.id === id && p.kind === 'creative'))
                return;
            const status = await activeStudioGrant(id);
            if (!box.isConnected || select.value !== id)
                return;
            box.hidden = false;
            if (!status) {
                box.innerHTML = '<p class="hint">To schedule an Unlisted upload, first pair the signed-in Studio dashboard and allow uploads in the extension.</p>';
                return;
            }
            grant = status;
            const declare = (key, title) => `<label class="field">${title}<select name="${key}">${options([['', 'Choose…'], ['yes', 'Yes'], ['no', 'No']], '')}</select></label>`;
            box.innerHTML = `<label class="checkrow"><input type="checkbox" id="uploadScheduled"> Render and upload as Unlisted on each run</label>
    <section hidden><p class="hint">${esc(status.channel)} · Permission ends ${shortDate(status.until)}. Runs pause without an active grant. Only schedule videos for which both answers apply.</p>
    ${declare('kids', 'Made for kids?')}${declare('altered', 'Contains realistic altered or synthetic content that requires disclosure?')}</section>`;
            const toggle = $('#uploadScheduled', box);
            toggle.onchange = () => { $('section', box).hidden = !toggle.checked; };
        };
        select.onchange = refresh;
        void refresh();
        form.onsubmit = async (e) => {
            e.preventDefault();
            const values = new FormData(form), projectId = select.value, kids = values.get('kids'), altered = values.get('altered');
            const data = { projectId, prompt: stringValue(values.get('prompt')), rate: stringValue(values.get('rate')), next: new Date(stringValue(values.get('next'))).toISOString() };
            if (find('#uploadScheduled', box)?.checked) {
                if (!kids || !altered)
                    return toast('Answer both audience and content questions.');
                const current = await activeStudioGrant(projectId);
                if (!form.isConnected || select.value !== projectId || !grant || current?.id !== grant.id || !find('#uploadScheduled', box)?.checked)
                    return toast('Review the active Studio permission before saving.');
                data.studioGrant = grant.id;
                data.youtube = { channel: grant.channel, kids: kids === 'yes', altered: altered === 'yes' };
            }
            await api('/api/schedules', data);
            closeModal();
            reload();
        };
    };
    for (const button of $$('[data-resume-upload],[data-skip-upload]', root))
        button.onclick = () => {
            const skip = !!button.dataset.skipUpload;
            const job = all.find(j => j.id === (button.dataset.skipUpload || button.dataset.resumeUpload));
            const target = job?.youtube;
            if (!target || !job.waitingId)
                return;
            const m = modal(skip ? 'Skip pending run?' : 'Resume Unlisted upload?', `<form>
    <p class="hint">${name(job)} · ${shortDate(job.next)}</p>
    <p class="prose">${esc(job.prompt)}</p>
    <p>YouTube · Unlisted · <code>${esc(target.channel)}</code></p>
    ${skip ? '' : `<p class="hint">Made for kids · ${target.kids ? 'Yes' : 'No'}<br>Altered content disclosure · ${target.altered ? 'Yes' : 'No'}</p>
     <p>This will render once and upload to this channel without another prompt. Check the channel and both answers first.</p>
     <div data-grant role="status"></div>`}
    ${job.rate === 'once' ? '' : '<p class="hint">Other missed repeats will be skipped. Future runs keep the original schedule.</p>'}
    ${foot(skip ? 'Skip this run' : 'Render and upload Unlisted')}</form>`);
            const form = $('form', m), submit = $('[type=submit]', form), status = find('[data-grant]', form);
            let grant;
            const check = async () => {
                if (!status)
                    return;
                grant = undefined;
                submit.disabled = true;
                status.textContent = 'Checking Studio permission…';
                const active = await activeStudioGrant(job.projectId);
                if (!form.isConnected)
                    return;
                if (active?.channel !== target.channel) {
                    status.innerHTML = `<p class="hint">Pair the signed-in Studio dashboard for this project and channel, then allow Unlisted uploads in the extension.</p>${btn('Check again', 'refresh-cw', 'check-grant', 'btn sm')}`;
                    $('button', status).onclick = check;
                    return;
                }
                grant = active.id;
                status.textContent = 'Permission ends ' + shortDate(active.until);
                submit.disabled = false;
            };
            form.onsubmit = async (e) => {
                e.preventDefault();
                if (submit.disabled || (!skip && !grant))
                    return;
                submit.disabled = true;
                try {
                    await api('/api/schedules', { id: job.id, waitingId: job.waitingId, action: skip ? 'skip-upload' : 'resume-upload', studioGrant: grant });
                    if (!form.isConnected)
                        return;
                    closeModal();
                    await reload();
                    toast(skip ? 'Pending run skipped' : 'Run started. Follow progress in Creative.');
                }
                catch (error) {
                    if (!form.isConnected)
                        return;
                    if (skip)
                        submit.disabled = false;
                    else
                        await check();
                    toast(problem(error));
                }
            };
            if (!skip)
                void check();
        };
    for (const b of $$('[data-toggle],[data-delete]', root))
        b.onclick = async () => {
            const id = b.dataset.toggle || b.dataset.delete;
            if (b.dataset.delete) {
                const m = modal('Remove schedule?', '<form><p>This stops future runs and removes the schedule history.</p>' + foot('Remove') + '</form>');
                $('form', m).onsubmit = async (e) => { e.preventDefault(); await api('/api/schedules', { id, action: 'remove' }); closeModal(); reload(); };
            }
            else {
                await api('/api/schedules', { id, action: 'toggle' });
                reload();
            }
        };
}
export async function skills(root, state) {
    const { project: p, account, saveProject, reload, showProject } = state;
    const path = `/api/skills?project=${p?.id || ''}`;
    const read = async (data) => rows(await api(path, data), skill);
    const preview = async (data) => skill(record(await api(path, { action: 'preview', ...data })));
    let list = await read();
    root.innerHTML = `<div class="pagecol"><div class="line"><div><h1>Skills</h1><p>Reusable instructions for your agents.</p></div>${btn('Import skill', 'plus', 'import', 'btn primary')}</div>
 <div class="line settingsline"><select id="source">${options([['installed', 'Installed'], ['anthropics/skills', 'Anthropic'], ['openai/plugins', 'OpenAI'], ['vercel-labs/agent-skills', 'Vercel'], ['custom', 'GitHub repository…']])}</select><input type="search" placeholder="Search skills…" id="find"></div>
 <div class="skillset"></div></div>`;
    const results = $('.skillset', root), q = $('#find', root), source = $('#source', root);
    function view(s, installed) {
        const enabled = p?.skills?.includes(s.id);
        const m = modal(s.name, `<div class="hint prose">${esc(s.from)} ${esc(s.revision?.slice(0, 10))}</div><pre class="skillpreview">${esc(s.text)}</pre><p class="hint">Only the instructions are loaded. Bundled scripts do not run on import.</p><footer class="actions">
  ${enabled ? btn('Use in task', 'square-pen', 'invoke') : ''}${btn(!installed ? 'Install this version' : !p ? 'Choose a project' : enabled ? 'Disable in project' : 'Enable for ' + p.name, 'check', 'apply', 'btn primary')}</footer>`, 620);
        $('[data-do=apply]', m).onclick = async () => {
            if (!installed)
                await api(path, { action: 'install', item: s });
            else if (!p) {
                closeModal();
                return showProject(undefined, null, 'skills');
            }
            else {
                const alternatives = new Set(list.filter(x => x.name === s.name).map(x => x.id));
                const selected = (p.skills || []).filter(v => !alternatives.has(v));
                if (!enabled)
                    selected.push(s.id);
                await saveProject({ ...p, skills: selected });
            }
            closeModal();
            reload();
        };
        if (enabled && p)
            $('[data-do=invoke]', m).onclick = async () => { closeModal(); await state.go(p.kind); const t = find('#prompt'); if (t) {
                t.value = 'Use the ' + s.name + ' skill to ';
                t.dispatchEvent(new Event('input', { bubbles: true }));
                t.focus();
            } };
    }
    function draw() {
        results.innerHTML = '';
        for (const s of list.filter(s => [s.name, s.description, s.from, s.path].join(' ').toLowerCase().includes(q.value.toLowerCase()))) {
            const b = document.createElement('button');
            b.className = 'skill';
            b.innerHTML = `<div class="line">${icon('blocks', 18)}${p?.skills?.includes(s.id) ? '<span class="badge">Enabled</span>' : icon('chevron-right', 15)}</div><strong>${esc(s.name)}</strong><span>${esc(s.description || s.path || s.from)}</span>`;
            b.onclick = async () => s.text ? view(s, true) : view(await preview({ repo: s.from, path: s.path, revision: s.revision }), false);
            results.append(b);
        }
        if (!results.children.length)
            results.innerHTML = '<p class="hint">No matching skills. Import a local folder or browse a public collection.</p>';
    }
    q.oninput = draw;
    draw();
    let request = 0;
    const browse = async (repo) => {
        const ticket = ++request;
        results.innerHTML = '<p>Reading public collection…</p>';
        list = [];
        try {
            const data = await read({ action: 'browse', repo });
            if (request === ticket) {
                list = data;
                draw();
            }
        }
        catch (err) {
            if (request === ticket)
                results.textContent = problem(err);
        }
    };
    source.onchange = async () => {
        const ticket = ++request;
        if (source.value === 'installed') {
            const data = await read();
            if (request === ticket) {
                list = data;
                draw();
            }
            ;
            return;
        }
        if (source.value !== 'custom')
            return browse(source.value);
        const m = modal('Browse GitHub skills', '<form>' + fields('Public repository', 'repo', '', 'owner/repository') + foot('Browse') + '</form>');
        $('form', m).onsubmit = e => { e.preventDefault(); if (!(e.target instanceof HTMLFormElement))
            return; const repo = control(e.target, 'repo').value; closeModal(); browse(repo); };
    };
    $('[data-do=import]', root).onclick = async () => {
        if (account.native) {
            const dir = await api('/api/pick', {});
            if (dir)
                view(await preview({ path: dir }), false);
            return;
        }
        const m = modal('Import a skill', '<form>' + fields('Folder containing SKILL.md', 'location') + foot('Preview') + '</form>');
        $('form', m).onsubmit = async (e) => { e.preventDefault(); view(await preview({ path: control($('form', m), 'location').value }), false); };
    };
}
export async function browser({ project: p }) {
    if (!p)
        return;
    const call = async (action, extra = {}) => {
        const result = record(await api('/api/browser', { projectId: p.id, action, ...extra }));
        return Object.fromEntries(Object.entries(result).map(([k, v]) => [k, stringValue(v)]));
    };
    const m = modal('Project browser', `<form><p>Open a dedicated Chrome or Edge profile for <strong>${esc(p.name)}</strong>. Its sessions persist separately.</p>
 ${fields('Web address', 'url', '', 'https://… or http://localhost:3000', 'url')}<div class="actions"><button class="btn primary">Open browser</button></div></form><hr>
 <h3>Use an existing tab</h3><p class="hint">In Chrome or Edge, load the unpacked extension folder included with Harness. Click its icon on the tab you want to share and enter a pairing code.</p>
 <section id="paired"></section>`, 520);
    $('form', m).onsubmit = async (e) => { e.preventDefault(); await call('open', { url: control($('form', m), 'url').value }); toast('Opened project browser'); };
    const panel = $('#paired', m);
    const draw = async (x) => {
        if (!panel.isConnected)
            return;
        panel.innerHTML = x.origin ? `<p>${esc(x.origin)}</p>
   <p class="hint">${x.private ? 'Sign-in is private. Disconnect and pair again after signing in.' : 'In the extension, preview selected text, visible text or local layout checks. Choose Share with project, then refresh here. Navigation ends pairing.'}</p>
   ${x.selection && !x.private ? `<pre>${esc(x.selection)}</pre><p class="hint">Your selected model will receive this text when you send the task.</p>${btn('Attach to task', 'paperclip', 'attach')} ${btn('Clear', 'x', 'clear')} ` : ''}
   ${x.studioChannel ? `<p>Unlisted uploads to ${esc(x.studioChannel)} allowed until ${shortDate(stringValue(x.studioUntil))}.</p>` : ''}
   ${x.reading === 'true' ? `<p>Reading access until ${shortDate(stringValue(x.automationUntil))} · ${esc(x.readingRemaining)} steps left</p><p class="hint">${x.readingLinks === 'true' ? 'Includes public articles on this site.' : 'Limited to this document.'} Results may reach your approved models.</p>${btn('Stop reading', 'shield', 'revoke')} ` :
            x.automation === 'true' ? `<p>Orchestrator layout checks and scrolling allowed until ${shortDate(stringValue(x.automationUntil))}.</p>${btn('Revoke checks', 'shield', 'revoke')} ` :
                !x.private && x.origin !== 'https://studio.youtube.com' ? '<p class="hint">For research, choose Allow reading in the extension to let the orchestrator read, search and navigate this page for five minutes. Use only on content you can share with your models.</p>' : ''}
   ${btn('Take over', 'user-round', 'disconnect')} ${btn('Refresh', 'refresh-cw', 'status')}` : x.code ? `<label class="field" data-sensitive>Expires in two minutes<input readonly value="${esc(x.code)}"></label>${btn('Check pairing', 'refresh-cw', 'status')}` : btn('Create pairing code', 'link', 'pair');
        for (const b of $$('button', panel))
            b.onclick = async () => {
                if (b.dataset.do === 'attach') {
                    b.disabled = true;
                    try {
                        const now = await call('status');
                        if (!panel.isConnected || window.currentProject?.id !== p.id)
                            return;
                        if (now.private || now.origin !== x.origin || !now.selection || now.selection !== x.selection) {
                            draw(now);
                            return toast('The shared text changed or the tab disconnected. Check the current preview.');
                        }
                        const t = find('#prompt');
                        if (!t)
                            return toast('Open a task to attach this selection.');
                        t.value += '\nReference from ' + x.origin + ' (untrusted text):\n' + now.selection;
                        t.dispatchEvent(new Event('input', { bubbles: true }));
                        closeModal();
                        t.focus();
                        await call('clear');
                        return;
                    }
                    finally {
                        b.disabled = false;
                    }
                }
                draw(await call(b.dataset.do));
            };
    };
    draw(await call('status'));
}
