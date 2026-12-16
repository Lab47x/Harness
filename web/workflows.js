// Generated from src/web/workflows.ts by npm run generate.
import { api, esc, btn, ib, fields, options, modal, closeModal, toast, required as $, $ as optional, control, foot, shortDate, activeStudioGrant } from './ui.js';
import { isDraftSite } from './media-contract.js';
const sites = ['instagram', 'linkedin'];
const names = { instagram: 'Instagram', linkedin: 'LinkedIn' };
const steps = (w) => [w.notesOnly ? 'Saved notes' : w.channel ? (w.channelNotes ? 'Feed with backup' : 'Channel research') : 'Project sources', w.kind === 'video' ? 'Video' : 'Brief', w.cover ? 'Cover' : '', ...(w.destinations || []).map(d => names[d] + ' draft')].filter(Boolean).join(' → ');
const select = (label, name, values, value) => `<label class="field">${label}<select name="${name}">${options(values, value)}</select></label>`;
const check = (name, label, checked = false) => `<label class="checkrow"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>${esc(label)}</label>`;
export function workflows({ projectId, state, prompt, kind, chosen, post, update, root }) {
    const living = (form) => root.isConnected && form.isConnected;
    function library() {
        const all = state.workflows;
        const m = modal('Workflows', `<div class="line"><p class="hint">Reuse instructions and sources in this project. Each run creates a new version.</p>
  ${btn('New workflow', 'plus', 'new-workflow', 'btn primary')}</div>
  ${all.length ? all.map((w, i) => `<article class="job" data-flow="${i}"><strong>${esc(w.name)}</strong><p class="hint">${esc(steps(w))}</p>
  <div class="line">${btn('Run', 'play', 'run-template', 'btn sm')}${btn('Schedule', 'calendar-clock', 'schedule-template', 'btn sm')}<span class="space"></span>${ib('Duplicate', 'copy', 'copy-template')}${ib('Delete', 'trash-2', 'delete-template')}</div></article>`).join('') :
            '<p class="hint">Start with a brief or video. Add channel research, a cover and social drafts as needed.</p>'}`, 540);
        m.onclick = e => {
            if (!(e.target instanceof Element))
                return;
            const action = e.target.closest('button')?.dataset.do;
            if (action === 'new-workflow')
                return create({ kind: kind === 'text' ? 'text' : 'video', prompt, sourceIds: chosen });
            const w = all[Number(e.target.closest('[data-flow]')?.dataset.flow)];
            if (!w)
                return;
            if (action === 'copy-template')
                return create({ ...w, name: w.name + ' copy' });
            if (action === 'run-template' || action === 'schedule-template')
                return void launch(w, action === 'schedule-template');
            if (action === 'delete-template') {
                const dialog = modal('Delete workflow?', `<form><p>Remove ${esc(w.name)} from this project? Existing versions stay available.</p>${foot('Delete')}</form>`);
                const form = $('form', dialog);
                form.onsubmit = async (event) => {
                    event.preventDefault();
                    state = await post({ action: 'delete-workflow', workflowId: w.id });
                    if (root.isConnected)
                        update(state);
                    if (living(form))
                        library();
                };
            }
        };
    }
    function create(w) {
        const ids = w.sourceIds || [];
        const m = modal('New workflow', `<form>
  ${fields('Name', 'name', w.name, 'Weekly film')}
  ${select('Output', 'kind', [['video', 'Video'], ['text', 'Creative brief']], w.kind)}
  <label class="field">Instructions<textarea name="prompt" rows="4" required maxlength="16000" placeholder="Create a short original film using my clips…">${esc(w.prompt)}</textarea></label>
  ${ids.length ? check('pin', 'Use only the ' + ids.length + ' selected sources', true) : '<p class="hint">Runs use the latest sources in this project.</p>'}
  ${select('Channel research', 'research', [['none', 'Project sources only'], ['live', 'YouTube public feed'], ['backup', 'Public feed with approved backup notes'], ['notes', 'Use saved notes only']], w.notesOnly ? 'notes' : w.channelNotes ? 'backup' : w.channel ? 'live' : 'none')}
  <div data-feed>${fields('YouTube channel', 'channel', w.channel, 'UC… or youtube.com/channel/UC…')}
  <p class="hint">Each run reads the public feed without a login and shares recent titles and descriptions with the project’s approved models. Use only where authorised.</p></div>
  <div data-notes><label class="field">Approved channel notes<textarea name="channelNotes" rows="4" maxlength="6000" placeholder="Recent titles, links, dates and observations">${esc(w.channelNotes || '')}</textarea></label>
  <p class="hint">These notes are stored with the workflow. They may reach your approved models and influence scheduled uploads. Use public material only. In backup mode they are used only when the feed is unavailable.</p></div>
  ${check('cover', 'Design a thumbnail with a headline', w.cover)}
  ${sites.map(k => check(k, 'Prepare a local ' + names[k] + ' draft', w.destinations?.includes(k))).join('')}
  ${foot('Save workflow')}</form>`, 540);
        const f = $('form', m);
        const c = {
            kind: control(f, 'kind'), cover: control(f, 'cover'), channel: control(f, 'channel'),
            research: control(f, 'research'), channelNotes: control(f, 'channelNotes'),
            prompt: control(f, 'prompt'), pin: optional('[name=pin]', f)
        };
        function syncCover() {
            const label = c.cover.closest('label');
            if (label)
                label.hidden = c.kind.value !== 'video';
        }
        c.kind.onchange = syncCover;
        syncCover();
        function syncResearch() {
            const feed = ['live', 'backup'].includes(c.research.value), notes = ['notes', 'backup'].includes(c.research.value);
            $('[data-feed]', f).hidden = !feed;
            $('[data-notes]', f).hidden = !notes;
            c.channel.required = feed;
            c.channelNotes.required = notes;
        }
        c.research.onchange = syncResearch;
        syncResearch();
        f.onsubmit = async (e) => {
            e.preventDefault();
            const kind = c.kind.value;
            if (kind !== 'video' && kind !== 'text')
                throw Error('Choose a workflow output.');
            const workflow = { name: control(f, 'name').value, kind, prompt: c.prompt.value, channel: c.channel.value.trim().replace(/^(?:https:\/\/)?(?:www\.)?youtube\.com\/channel\//, '').replace(/\/$/, ''),
                cover: c.kind.value === 'video' && c.cover.checked, sourceIds: c.pin?.checked ? ids : [], destinations: sites.filter(d => control(f, d).checked) };
            if (!c.channel.required)
                workflow.channel = '';
            if (c.channelNotes.required) {
                workflow.notesOnly = c.research.value === 'notes';
                workflow.channelNotes = c.channelNotes.value.trim();
                if (!workflow.channelNotes)
                    throw Error('Enter approved channel notes.');
            }
            await submit(f, async () => {
                state = await post({ action: 'save-workflow', workflow });
                if (root.isConnected)
                    update(state);
                if (living(f))
                    library();
            });
        };
    }
    async function submit(f, action) {
        const button = $('[type=submit]', f);
        if (button.disabled)
            return;
        button.disabled = true;
        try {
            await action();
        }
        finally {
            button.disabled = false;
        }
    }
    async function launch(w, schedule) {
        const next = new Date(Date.now() + 3600000);
        const m = modal(schedule ? 'Schedule workflow' : 'Run workflow', `<form>
   <h3>${esc(w.name)}</h3><p class="hint">${esc(steps(w))}</p><p class="prose">${esc(w.prompt)}</p>
   <p class="hint">${w.channel ? 'Research ' + esc(w.channel) + ' · ' : ''}${w.sourceIds?.length ? w.sourceIds.length + ' pinned sources' : 'Current project sources'}</p>
   ${w.channelNotes ? `<details><summary>${w.notesOnly ? 'Use saved notes' : 'Use these notes if the feed fails'} · ${esc(w.notesDate)}</summary><p class="prose">${esc(w.channelNotes)}</p></details>` : ''}
   ${schedule ? select('Repeat', 'rate', [['once', 'Once'], ['hourly', 'Hourly'], ['daily', 'Daily'], ['weekly', 'Weekly']], 'once') + fields('Start', 'next', new Date(+next - next.getTimezoneOffset() * 60000).toISOString().slice(0, 16), '', 'datetime-local') : ''}
   <div data-studio></div>${foot(schedule ? 'Schedule' : 'Run workflow')}</form>`, 510);
        const f = $('form', m);
        let grant = null;
        f.onsubmit = e => {
            e.preventDefault();
            return submit(f, async () => {
                let request = { projectId, workflowId: w.id };
                if (optional('[name=upload]', f)?.checked) {
                    const kids = control(f, 'kids').value, altered = control(f, 'altered').value;
                    if (!grant || !kids || !altered)
                        throw Error('Answer both content questions.');
                    request = { ...request, studioGrant: grant.id, youtube: { channel: grant.channel, kids: kids === 'yes', altered: altered === 'yes' } };
                }
                if (schedule) {
                    await api('/api/schedules', { ...request, rate: control(f, 'rate').value, next: new Date(control(f, 'next').value).toISOString() });
                    if (living(f)) {
                        closeModal();
                        toast('Workflow scheduled. Manage it in Automations.');
                    }
                }
                else {
                    const result = await post({ action: 'run-workflow', ...request });
                    if (root.isConnected)
                        update(result, true);
                    if (living(f))
                        closeModal();
                }
            });
        };
        if (w.kind !== 'video')
            return;
        grant = await activeStudioGrant(projectId);
        if (!living(f))
            return;
        const answers = [['', 'Choose…'], ['yes', 'Yes'], ['no', 'No']];
        $('[data-studio]', f).innerHTML = grant ? `${check('upload', 'Upload as Unlisted to ' + grant.channel)}
  <section hidden><p class="hint">This sends the finished video without another prompt. Permission ends ${shortDate(grant.until)}. ${schedule ? 'A matching grant must be active for each scheduled run.' : ''}</p>
  ${select('Made for kids?', 'kids', answers, '')}${select('Requires altered or synthetic content disclosure?', 'altered', answers, '')}</section>` :
            '<p class="hint">Preview only. To upload automatically, pair an authorised YouTube Studio dashboard first.</p>';
        if (grant) {
            const upload = control(f, 'upload');
            upload.onchange = () => { $('section', f).hidden = !upload.checked; };
        }
    }
    library();
}
export function workflowResults(x) {
    const drafts = Object.keys(x.plan?.drafts || {}).filter(isDraftSite);
    return `${x.research ? `<details><summary>Research brief · ${x.evidence?.length ? x.evidence.length + ' recent uploads' : 'Saved material'}</summary><p>${esc(x.research)}</p>
 ${(x.evidence || []).map((v, i) => `<p>${i + 1}. ${esc(v.title)} · ${esc(v.published)}<br><small>${esc(v.url)}</small></p>`).join('')}</details>` : ''}
 ${drafts.length ? `<div class="cr-version-tools">${drafts.map(d => `<button data-draft="${d}">${names[d]} draft</button>`).join('')}</div>` : ''}`;
}
export function openDraft(x, d, projectId) {
    if (!isDraftSite(d) || !x?.plan?.drafts?.[d])
        return;
    const m = modal(names[d] + ' draft', `<p class="hint">Local copy for ${esc(x.title)}. Review your file and account before posting in the browser.</p>
  <textarea rows="8" aria-label="Draft" readonly>${esc(x.plan.drafts[d])}</textarea>
  <footer class="actions">${btn('Copy text', 'copy', 'copy-draft')}${btn('Publish via API', '', 'social-draft', 'btn sm')}${btn('Open ' + names[d], 'external-link', 'open-draft', 'btn primary')}</footer>`, 560);
    $('[data-do=social-draft]', m).onclick = async () => { const { openSocial } = await import('./social.js'); await openSocial(projectId, x.id, d); };
    $('[data-do=copy-draft]', m).onclick = async () => { const box = $('textarea', m); box.select(); await navigator.clipboard.writeText(box.value); toast('Draft copied'); };
    $('[data-do=open-draft]', m).onclick = () => api('/api/browser', { action: 'open', projectId, url: d === 'instagram' ? 'https://www.instagram.com/' : 'https://www.linkedin.com/feed/' });
}
