// Generated from src/web/app.ts by npm run generate.
import { api, esc, icon, btn, ib, modal, closeModal, toast, required as $, $ as find, $$, problem, control, fields, foot, shortDate } from './ui.js';
import { openSession, setBackground, record, rows, strings, stringValue, flag } from './transport.js';
import { firstProvider, providerSettings } from './provider-settings.js';
import { initVoice, toggleVoice, renderVoice } from './voice.js';
import { renderVault } from './vault.js';
import { renderReviews } from './reviews.js';
import { providers, automation, skills, memory, browser } from './tools.js';
import { creative } from './creative.js';
function projectFrom(row) {
    const kind = row.kind;
    if (kind !== 'creative' && kind !== 'coding')
        throw Error('Unknown project type');
    return {
        id: stringValue(row.id), name: stringValue(row.name), kind,
        repos: strings(row.repos), sources: strings(row.sources), skills: strings(row.skills),
        noMemory: flag(row.noMemory), instructions: stringValue(row.instructions)
    };
}
async function projectList() { return rows(await api('/api/projects'), projectFrom); }
function runFrom(row) {
    return {
        id: stringValue(row.id), prompt: stringValue(row.prompt), createdAt: stringValue(row.createdAt), status: stringValue(row.status),
        answer: stringValue(row.answer), error: stringValue(row.error), events: strings(row.events),
        parentId: row.continue ? stringValue(record(row.continue).runId) : '',
        threads: rows(row.threads, t => ({
            id: stringValue(t.id), task: stringValue(t.task), status: stringValue(t.status), branch: stringValue(t.branch),
            summary: stringValue(t.summary), error: stringValue(t.error),
            messages: rows(t.messages, m => ({ role: stringValue(m.role), text: stringValue(m.text) }))
        })),
        changes: rows(row.changes, c => ({ branch: stringValue(c.branch), diff: stringValue(c.diff) }))
    };
}
function isScreen(key) { return Object.hasOwn(sections, key); }
const app = $('#app'), mac = /Mac/.test(navigator.platform), mod = mac ? '⌘' : 'Ctrl+';
let account, projects = [], project = null;
let page = 'coding', work = 'coding', cleanup, selected = '', draft = '';
let prov = null;
const sections = { coding: ['Coding', 'code-xml'], creative: ['Creative', 'clapperboard'], reviews: ['Pull requests', 'git-pull-request'], automation: ['Automations', 'clock-3'], skills: ['Skills', 'blocks'], logins: ['Logins', 'key-round'], voice: ['Dictation', 'audio-lines'], models: ['Models', 'cpu'] };
async function start() {
    account = await openSession();
    projects = await projectList();
    const prev = projects.find(p => p.id === localStorage.getItem('previous'));
    project = prev || projects[0] || null;
    work = project?.kind || 'coding';
    await go(work);
    await initVoice();
}
function side() {
    const items = projects.filter(p => p.kind === work);
    return `<aside class="side"><div class="brand"><img src="/mark.svg" width="30" alt="">Harness${ib('Collapse sidebar', 'panel-left', 'collapse')}</div>
 <nav><button data-do="new" class="nav ${page === work ? 'chosen' : ''}">${icon('square-pen')}New task<kbd>${mod}N</kbd></button>
 <button data-do="search" class="nav">${icon('search')}Search<kbd>${mod}K</kbd></button>
 ${['reviews', 'automation', 'skills', 'logins'].map(k => `<button class="nav ${page === k ? 'chosen' : ''}" data-do="${k}">${icon(sections[k][1])}${sections[k][0]}</button>`).join('')}</nav>
 <div class="project-title">Projects${ib('New project', 'plus', 'project')}</div>
 <div class="project-items">${items.map(p => `<button data-id="${p.id}" class="nav ${project?.id === p.id ? 'active' : ''}">${icon(p.kind === 'creative' ? 'images' : 'folder')}<span class="truncate">${esc(p.name)}</span></button>`).join('') || btn('Create project', 'folder-plus', 'project', 'nav empty-nav')}</div>
 <div class="side-end"><button class="nav" data-do="voice">${icon('audio-lines')}Dictation</button><button class="nav" data-do="settings">${icon('settings')}Settings</button>
</div></aside>`;
}
function header() {
    const main = page === work;
    return `<header class="appbar"><div class="bar-left">${ib('Open sidebar', 'panel-left', 'expand')}${main ? `<div class="segment">${['coding', 'creative'].map(k => btn(sections[k][0], sections[k][1], k, k === work ? 'on' : '')).join('')}</div>` : `<h2>${sections[page][0]}</h2>`}</div><div class="bar-right">
 ${project ? `<button class="bar-project" data-do="edit">${icon('folder', 16)}<span class="truncate">${esc(project.name)}</span>${icon('chevron-down', 14)}</button>` : ''}
 ${main && project ? ib('Project memory', 'brain', 'memory') + ib('Task history', 'history', 'history') : ''}
 ${main ? btn('Browser', 'globe', 'browser', 'btn sm') : ''}${ib('Models and settings', 'sliders-horizontal', 'settings')}</div></header>`;
}
function active() { return { project, projects, go, showProject, account, reload, saveProject }; }
async function go(to, keep = false) {
    cleanup?.();
    cleanup = undefined;
    if (!keep) {
        draft = '';
        selected = '';
    }
    if (to === 'coding' || to === 'creative') {
        work = to;
        if (project?.kind !== work)
            project = projects.find(p => p.kind === work) || null;
    }
    page = to;
    window.currentProject = project;
    if (project)
        localStorage.setItem('previous', project.id);
    app.innerHTML = side() + `<main>${header()}<div id="screen"></div></main>`;
    const root = $('#screen');
    let dispose = undefined;
    try {
        if (page === 'coding' || page === 'creative') {
            const settings = project ? await providerSettings(project.id) : null;
            if (!root.isConnected)
                return;
            prov = settings;
            if (page === 'creative' && project)
                dispose = await creative(root, active(), composer, selected);
            else
                dispose = await coding(root);
        }
        else if (page === 'reviews')
            dispose = await renderReviews(root, project, projects);
        else if (page === 'logins')
            dispose = await renderVault(root, project, projects);
        else if (page === 'voice')
            dispose = await renderVoice(root, project);
        else if (page === 'automation')
            await automation(root, active());
        else if (page === 'models')
            await providers(root, active());
        else if (page === 'skills')
            await skills(root, active());
        if (root.isConnected)
            cleanup = dispose;
        else
            dispose?.();
    }
    catch (err) {
        root.innerHTML = `<div class="empty"><h2>Couldn’t open this view</h2><p>${esc(problem(err))}</p>${btn('Try again', 'refresh-cw', 'reload')}</div>`;
        console.error(err);
    }
}
async function reload() { projects = await projectList(); project = projects.find(p => p.id === project?.id) || null; return go(page, true); }
async function saveProject(p) {
    const saved = projectFrom(record(await api('/api/projects', p)));
    projects = await projectList();
    window.currentProject = project = saved;
    return saved;
}
function showProject(kind = work, old = null, next = kind) {
    const isCode = kind === 'coding';
    const m = modal(old ? 'Project settings' : 'Create ' + kind + ' project', `<form>
 ${fields('Project name', 'name', old?.name || '', isCode ? 'e.g. Mobile app' : 'e.g. Channel artwork')}
 <label class="field">${isCode ? 'Git repositories' : 'Folders, files and online resources'}<textarea name="paths" rows="3" placeholder="${isCode ? '/path/to/repository' : '/path/to/footage or https://…'}">${esc((isCode ? old?.repos : old?.sources)?.join('\n'))}</textarea></label>
 <div class="line start">${account.native ? btn('Add folder', 'folder-plus', 'pick', 'btn sm') + (isCode ? '' : btn('Add file', 'file-plus', 'pick-file', 'btn sm')) : ''}<span class="hint">One per line · optional</span></div>
 <label class="field">Project instructions<textarea name="instructions" placeholder="Preferences, conventions or constraints…" rows="3">${esc(old?.instructions)}</textarea></label>
 <label class="checkrow"><input type="checkbox" name="learn" ${old?.noMemory ? '' : 'checked'}> Remember project decisions across tasks</label>
 ${foot(old ? 'Save project' : 'Create project')}</form>`, 510);
    const f = $('form', m), name = control(f, 'name'), locations = control(f, 'paths');
    f.dataset.voiceProject = old?.id ?? '';
    f.dataset.voiceProjectName = old?.name ?? '';
    name.required = true;
    name.focus();
    for (const pick of $$('[data-do^=pick]', m))
        pick.onclick = async () => {
            const path = await api('/api/pick', { file: pick.dataset.do === 'pick-file' });
            if (!path)
                return;
            if (typeof path !== 'string')
                throw Error('Invalid file picker result');
            locations.value = [locations.value.trim(), path].filter(Boolean).join('\n');
            if (!name.value)
                name.value = path.split(/[\\/]/).at(-1) ?? '';
        };
    f.onsubmit = async (e) => {
        e.preventDefault();
        const paths = [...new Set(locations.value.split('\n').map(x => x.trim()).filter(Boolean))];
        await saveProject({ ...old, kind, name: name.value, repos: isCode ? paths : [], sources: isCode ? [] : paths, instructions: control(f, 'instructions').value, noMemory: !control(f, 'learn').checked, skills: old?.skills || [] });
        closeModal();
        if (!old)
            selected = 'new';
        await go(next, true);
    };
}
function chooser() {
    const list = projects.filter(p => p.kind === work);
    if (!list.length)
        return showProject();
    const m = modal('Choose project', list.map(p => `<button class="listrow" data-id="${p.id}">${icon('folder')}${esc(p.name)}${p === project ? icon('check') : ''}</button>`).join('') + btn('Create project', 'plus', 'project', 'listrow'));
    m.onclick = e => { if (!(e.target instanceof Element))
        return; const b = e.target.closest('button'); if (b?.dataset.id) {
        closeModal();
        project = projects.find(p => p.id === b.dataset.id) ?? null;
        selected = '';
        go(work, true);
    }
    else if (b?.dataset.do === 'project') {
        m.onclick = null;
        showProject();
    } };
}
function settings() {
    const m = modal('Settings', `<div class="settings-list">${[['models', 'cpu', 'Models & providers'], ['voice', 'audio-lines', 'Dictation'], ['memory', 'brain', 'Project memory'], ['edit', 'folder', 'Project settings'], ['logins', 'key-round', 'Password manager']].map(([k, i, label]) => `<button class="listrow" data-set="${k}">${icon(i)}${label}${icon('chevron-right', 15)}</button>`).join('')}</div>
 ${account.native ? `<label class="checkrow"><input type="checkbox" id="background" ${account.background ? 'checked' : ''}> Keep schedules running when the window closes</label><p class="hint">Reopen Harness to show the window. Turn this off before closing to quit completely.</p>` : ''}<p class="hint">Harness · Desktop 0.1.0-beta.2</p>`);
    for (const b of $$('[data-set]', m))
        b.onclick = () => { closeModal(); action(b.dataset.set); };
    const background = find('#background', m);
    if (background)
        background.onchange = async () => { account = await setBackground(background.checked); };
}
async function search(history = false) {
    const m = modal(history ? 'Task history' : 'Search Harness', `<input type="search" id="query" placeholder="Search projects and tasks…" autocomplete="off"><div id="hits"></div>`);
    const input = $('#query', m), list = $('#hits', m);
    if (!history || !project)
        input.dataset.voiceProject = '';
    input.focus();
    const hits = [];
    for (const p of history && project ? [project] : projects) {
        if (!history)
            hits.push({ p, text: p.name });
        const runs = p.kind === 'coding' ? await api(`/api/runs?summary=true&projectId=${p.id}`) : record(await api(`/api/media?projectId=${p.id}`)).items;
        for (const hit of rows(runs, r => ({ p, id: stringValue(r.id), text: stringValue(r.prompt) })))
            hits.push(hit);
    }
    function draw() {
        list.innerHTML = '';
        for (const h of hits.filter(h => h.text.toLowerCase().includes(input.value.toLowerCase())).slice(0, 80)) {
            const el = document.createElement('button');
            el.className = 'listrow';
            el.innerHTML = icon(h.id ? 'message-square' : 'folder') + '<span class="truncate">' + esc(h.text) + '</span>';
            el.onclick = () => { closeModal(); project = h.p; selected = h.id || ''; draft = ''; go(h.p.kind, true); };
            list.append(el);
        }
        if (!list.children.length)
            list.innerHTML = '<p class="hint">No matching projects or tasks.</p>';
    }
    ;
    input.oninput = draw;
    draw();
}
function roleSummary(role) {
    const p = firstProvider(prov, role);
    return p ? esc((p.roles[role].model || p.name) + (p.roles[role].effort ? ' · ' + p.roles[role].effort : '')) : role === 'thread' ? 'Threads' : 'Orchestrator';
}
function composer(label, onSend) {
    const c = document.createElement('div');
    c.className = 'composer';
    c.innerHTML = `<textarea id="prompt" aria-label="Task instructions" rows="2" placeholder="${esc(label)}">${esc(draft)}</textarea>
 <div class="composer-row">${ib('Add resources', 'plus', 'edit')}<button data-do="choose" class="pick">${icon('folder', 16)}<span class="truncate">${esc(project?.name || 'Select project')}</span>${icon('chevron-down', 13)}</button>
 <span class="space"></span><button class="icon-btn" aria-label="Dictate" title="Dictate" data-voice>${icon('mic', 18)}</button>
 <button class="submit" aria-label="Send task" title="Send task">${icon('arrow-up', 19)}</button></div>
 <div class="modelrow"><button data-do="models" title="Orchestrator model">${icon('cpu', 15)}${roleSummary('orchestrator')}${icon('chevron-down', 13)}</button>
 <button data-do="models" title="Thread model">${icon('git-fork', 15)}${roleSummary('thread')}${icon('chevron-down', 13)}</button></div>`;
    const t = $('textarea', c), send = $('.submit', c);
    t.oninput = () => { draft = t.value; t.style.height = 'auto'; t.style.height = Math.min(160, Math.max(62, t.scrollHeight)) + 'px'; };
    $('[data-voice]', c).onclick = () => { t.focus(); toggleVoice(); };
    t.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send.click();
    } };
    send.onclick = async () => {
        draft = t.value;
        if (!project)
            return showProject();
        if (!t.value.trim())
            return t.focus();
        if (c.dataset.directImage !== 'true' && !firstProvider(prov, 'orchestrator')) {
            toast('Choose an orchestrator model to run this task.');
            return go('models', true);
        }
        send.disabled = true;
        try {
            await onSend(t.value.trim());
            draft = '';
            t.value = '';
        }
        catch (err) {
            toast(problem(err) || 'Could not send task');
        }
        finally {
            send.disabled = false;
        }
    };
    return c;
}
function home(root, onSend) {
    const coding = work === 'coding';
    const prompts = coding ? [['code-xml', 'Explore code', 'Explain how this codebase is organised and identify the main entry points.'], ['bug', 'Fix a bug', 'Investigate and fix this bug: '], ['flask-conical', 'Write tests', 'Add regression tests for ']] : [['image', 'Create image', 'Create an image of '], ['clapperboard', 'Edit video', 'Edit the supplied footage into '], ['text-search', 'Research', 'Research the following topic: ']];
    root.innerHTML = `<div class="startbox"><div class="landscape"></div><h1>${coding ? 'What will you build?' : 'What will you create?'}</h1><div class="input-slot"></div><div class="prompts">${prompts.map(([i, n], k) => btn(n, i, 'prefill' + k, 'prompt-btn')).join('')}</div></div>`;
    $('.input-slot', root).append(composer(coding ? 'Describe a task for your orchestrator…' : 'Describe an image, video or edit…', onSend));
    $$('.prompt-btn', root).forEach((b, i) => b.onclick = () => { const t = $('#prompt'), prompt = prompts[i]; if (!prompt)
        return; t.value = prompt[2]; t.focus(); t.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function coding(root) {
    const projectId = project?.id;
    const send = async (prompt) => {
        if (!projectId || !root.isConnected)
            return;
        const runId = selected && selected !== 'new' ? selected : undefined;
        const r = record(await api('/api/runs', { projectId, prompt, runId }));
        if (root.isConnected) {
            draft = '';
            selected = stringValue(r.id);
            await go(work, true);
        }
    };
    if (!projectId || work === 'creative') {
        home(root, send);
        return;
    }
    const list = selected === 'new' ? [] : rows(await api(`/api/runs?projectId=${projectId}&focus=${encodeURIComponent(selected || 'latest')}`), runFrom);
    if (!root.isConnected)
        return;
    const current = list.find(x => x.id === selected) || list[0];
    if (!current) {
        home(root, send);
        return;
    }
    selected = current.id;
    const earlier = [], seen = new Set([current.id]);
    for (let r = current; r.parentId;) {
        const parent = list.find(x => x.id === r.parentId);
        if (!parent || seen.has(parent.id))
            break;
        earlier.unshift(parent);
        seen.add(parent.id);
        r = parent;
    }
    const history = earlier.length ? `<details class="thread" data-key="earlier"><summary>${icon('history')}${earlier.length} earlier ${earlier.length === 1 ? 'turn' : 'turns'}</summary>
  ${earlier.map(r => `<p class="hint">${shortDate(r.createdAt)}</p><strong class="prose">${esc(r.prompt)}</strong><p class="prose">${esc(r.answer || r.error)}</p>`).join('')}</details>` : '';
    root.innerHTML = '<div class="conversation"><div class="run-body"></div><div class="reply"></div></div>';
    $('.reply', root).append(composer('Follow up with your orchestrator…', send));
    let timer;
    function show(r) {
        if (!root.isConnected)
            return;
        const body = $('.run-body', root), open = new Set($$('details[open]', body).map(x => x.dataset.key));
        const busy = ['planning', 'running', 'combining', 'queued'].includes(r.status);
        body.innerHTML = `${history}<div class="line"><span class="hint">${shortDate(r.createdAt)}</span><span class="badge">${esc(r.status)}</span></div><h2>${esc(r.prompt)}</h2>
  <div class="line start"><img src="/mark.svg" width="22" alt=""><strong>Orchestrator</strong></div>
  <p class="prose">${esc(r.answer || r.events?.at(-1) || (busy ? 'Planning the work…' : ''))}</p>
  ${r.error ? `<p class="prose run-warning" role="alert">${esc(r.error)}</p>` : ''}
  ${r.events?.length ? `<details class="thread" data-key="events"><summary>${icon('list')} Activity</summary><p class="prose">${esc(r.events.join('\n'))}</p></details>` : ''}
  ${(r.threads || []).map(t => `<details class="thread" data-key="${t.id}"><summary>${icon('git-branch', 15)}<span>${esc(t.task)}</span><small>${esc(t.status)}</small></summary><p class="prose">${esc(t.summary || t.error || t.branch)}</p>
  ${(t.messages || []).map(m => `<p>${esc(m.role)} · ${esc(m.text)}</p>`).join('')}
  ${(busy && ['queued', 'running'].includes(t.status)) || (!busy && t.status === 'complete') ? `<button class="btn sm" data-act="steer" data-t="${t.id}">Steer</button>` : ''}
  ${busy && ['queued', 'running'].includes(t.status) ? `<button class="btn sm" data-act="stop" data-t="${t.id}">Stop</button>` : ''}</details>`).join('')}
  ${(r.changes || []).map((ch, i) => `<details class="thread" data-key="diff${i}"><summary>${icon('file-diff')}${esc(ch.branch)}</summary><pre>${esc(ch.diff)}</pre></details>`).join('')}
  <div class="line start">${busy ? '<button class="btn" data-act="stop">Stop task</button>' : ['paused', 'stopped', 'conflict'].includes(r.status) ? '<button class="btn" data-act="resume">Resume</button>' : ''}
  ${btn('Review changes', 'git-pull-request', 'reviews', 'btn sm')}
  ${busy ? '' : btn('Schedule task', 'calendar-clock', 'repeat', 'btn sm')}</div>`;
        const repeat = find('[data-do=repeat]', body);
        if (repeat)
            repeat.onclick = () => schedulePrompt(projectId, r.prompt);
        for (const d of $$('details', body))
            d.open = open.has(d.dataset.key);
        for (const b of $$('[data-act]', body))
            b.onclick = async () => {
                const run = async (prompt) => {
                    const next = record(await api('/api/runs', { action: b.dataset.act, projectId, runId: r.id, threadId: b.dataset.t, prompt }));
                    if (root.isConnected) {
                        selected = stringValue(next.id);
                        await go(work, true);
                    }
                };
                if (b.dataset.act !== 'steer')
                    return run('');
                const m = modal('Steer thread', '<form><textarea required name="text" rows="4"></textarea>' + foot('Send') + '</form>');
                const form = $('form', m);
                form.onsubmit = e => { e.preventDefault(); run(control(form, 'text').value); closeModal(); };
            };
        if (busy)
            timer = setTimeout(async () => {
                if (!root.isConnected)
                    return;
                const next = await api(`/api/runs?projectId=${projectId}&runId=${r.id}`);
                if (next)
                    show(runFrom(record(next)));
            }, 1400);
    }
    show(current);
    return () => clearTimeout(timer);
}
async function schedulePrompt(projectId, prompt) {
    if (!projectId || projectId !== project?.id || !prompt)
        return;
    await go('automation');
    if (page !== 'automation' || project?.id !== projectId)
        return;
    find('[data-do=schedule]')?.click();
    const input = find('dialog [name=prompt]');
    if (input) {
        input.value = prompt;
        input.focus();
    }
}
window.addEventListener('harness-schedule', e => schedulePrompt(e.detail?.projectId, e.detail?.prompt));
function action(key) {
    if (!key)
        return;
    if (key === 'collapse' || key === 'expand') {
        app.classList.toggle('collapsed', key === 'collapse');
        return;
    }
    if (key === 'settings')
        return settings();
    if (key === 'choose')
        return chooser();
    if (key === 'project' || key === 'edit')
        return showProject(work, key === 'edit' ? project : null);
    if (key === 'reload')
        return reload();
    if (key === 'search' || key === 'history')
        return search(key === 'history');
    if (key === 'new') {
        selected = 'new';
        draft = '';
        return go(work, true);
    }
    if (['memory', 'models', 'browser'].includes(key) && !project)
        return showProject(work, null, key === 'models' ? 'models' : work);
    if (key === 'memory')
        return memory(active());
    if (key === 'browser')
        return browser(active());
    if (isScreen(key))
        return go(key, key === 'models');
}
app.onclick = e => {
    if (!(e.target instanceof Element))
        return;
    const b = e.target.closest('button');
    if (!b || !app.contains(b))
        return;
    if (b.dataset.id && b.closest('.side')) {
        project = projects.find(p => p.id === b.dataset.id) ?? null;
        if (project)
            void go(project.kind);
        return;
    }
    action(b.dataset.do);
};
document.addEventListener('keydown', e => {
    if ($('#modal').open || (!e.metaKey && !e.ctrlKey))
        return;
    const k = e.key.toLowerCase();
    if (k === 'k' || k === 'n') {
        e.preventDefault();
        action(k === 'k' ? 'search' : 'new');
    }
});
start().catch(e => { app.textContent = 'Unable to open Harness. ' + e.message; console.error(e); });
