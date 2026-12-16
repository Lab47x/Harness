// Generated from src/web/reviews.ts by npm run generate.
import { api, icon, esc, toast, modal, closeModal, required as $, control, problem } from './ui.js';
import { record, rows, strings, stringValue, flag, numeric } from './transport.js';
const optionalText = (value) => value === undefined ? '' : stringValue(value);
const optionalNumber = (value) => value === undefined ? 0 : numeric(value);
function policyFrom(p) {
    const journey = p.journey == null ? null : record(p.journey);
    return {
        required: strings(p.required), block: strings(p.block), minimum: numeric(p.minimum),
        risk: stringValue(p.risk), attempts: numeric(p.attempts), tests: strings(p.tests),
        image: stringValue(p.image), standards: stringValue(p.standards), threat: stringValue(p.threat),
        related: strings(p.related), strictness: stringValue(p.strictness),
        journey: journey && { page: stringValue(journey.page), steps: strings(journey.steps), record: flag(journey.record) }
    };
}
function grantFrom(g) {
    return {
        provider: stringValue(g.provider), server: stringValue(g.server), slug: stringValue(g.slug),
        branch: stringValue(g.branch), author: stringValue(g.author), label: stringValue(g.label),
        file: stringValue(g.file), lastError: optionalText(g.lastError),
        monitor: flag(g.monitor), outside: flag(g.outside), drafts: flag(g.drafts),
        push: flag(g.push), create: flag(g.create), publish: flag(g.publish),
        report: flag(g.report), merge: flag(g.merge), protect: flag(g.protect)
    };
}
function revisionFrom(r) {
    return {
        version: stringValue(r.version), head: stringValue(r.head), rules: policyFrom(record(r.rules)),
        summary: stringValue(r.summary), state: stringValue(r.state), reason: stringValue(r.reason),
        risk: stringValue(r.risk), confidence: numeric(r.confidence), created: stringValue(r.created),
        finished: optionalText(r.finished), merged: optionalText(r.merged),
        checks: rows(r.checks, c => ({
            name: stringValue(c.name), state: stringValue(c.state), evidence: stringValue(c.evidence),
            confidence: numeric(c.confidence), frames: optionalNumber(c.frames)
        })),
        findings: rows(r.findings, f => ({
            id: stringValue(f.id), check: stringValue(f.check), priority: stringValue(f.priority),
            file: stringValue(f.file), line: numeric(f.line), evidence: stringValue(f.evidence),
            impact: stringValue(f.impact), fix: stringValue(f.fix), state: stringValue(f.state),
            resolution: optionalText(f.resolution), feedback: optionalText(f.feedback), reopened: optionalNumber(f.reopened)
        }))
    };
}
function impactFrom(value) {
    const graph = value == null ? null : record(value);
    const trees = rows(graph?.trees, t => ({ repo: stringValue(t.repo), commit: stringValue(t.commit) }));
    const matches = rows(graph?.matches, m => {
        const tree = trees[numeric(m.tree)];
        if (!tree)
            throw Error('Unknown repository in the review reference map');
        return {
            tree, path: stringValue(m.path), line: numeric(m.line), symbol: stringValue(m.symbol),
            via: optionalText(m.via), caller: optionalText(m.caller), snippet: stringValue(m.snippet)
        };
    });
    return { trees, matches, limited: graph !== null && flag(graph.limited) };
}
function reviewFrom(r) {
    return {
        ...revisionFrom(r),
        id: stringValue(r.id), project: stringValue(r.project), repo: stringValue(r.repo),
        title: stringValue(r.title), description: optionalText(r.description), author: stringValue(r.author),
        branch: stringValue(r.branch), target: stringValue(r.target), baseRef: stringValue(r.baseRef),
        headRef: stringValue(r.headRef), diff: optionalText(r.diff), impact: impactFrom(r.impact),
        seen: strings(r.seen), number: optionalNumber(r.number), url: optionalText(r.url),
        delivery: optionalText(r.delivery), own: flag(r.own), outside: flag(r.outside), draft: flag(r.draft),
        notes: rows(r.notes, n => ({
            id: stringValue(n.id), parent: optionalText(n.parent), role: stringValue(n.role),
            text: stringValue(n.text), at: stringValue(n.at), resolved: n.resolved !== undefined && flag(n.resolved)
        })),
        remote: rows(r.remote, t => ({
            id: stringValue(t.id), resolvable: flag(t.resolvable), resolved: flag(t.resolved),
            notes: rows(t.notes, n => ({
                author: stringValue(n.author), text: stringValue(n.text), file: optionalText(n.file), line: optionalNumber(n.line)
            }))
        })),
        history: rows(r.history, revisionFrom)
    };
}
function byRepository(value, decode) {
    return new Map(Object.entries(record(value)).map(([path, entry]) => [path, decode(record(entry))]));
}
function inboxFrom(value) {
    const data = record(value);
    return {
        // Keep the original wire format for the filtered JSON download.
        items: rows(data.items, source => ({ ...reviewFrom(source), source })),
        policies: byRepository(data.policies, policyFrom),
        grants: byRepository(data.grants, grantFrom)
    };
}
function fields(form) {
    const values = new FormData(form);
    return {
        get: (key) => stringValue(values.get(key)),
        getAll: (key) => strings(values.getAll(key)),
        has: (key) => values.has(key)
    };
}
const filterKeys = ['author', 'branch', 'state', 'risk'];
const grantLabels = {
    monitor: 'Monitor every 3 minutes', outside: 'Other contributors', drafts: 'Include drafts',
    push: 'Push Harness branches', create: 'Open and edit requests', publish: 'Publish feedback',
    report: 'Report check results', merge: 'Allow manual merge', protect: 'Manage GitHub rules'
};
const grantFlags = ['monitor', 'outside', 'drafts', 'push', 'create', 'publish', 'report', 'merge', 'protect'];
const repoFilters = ['branch', 'author', 'label', 'file'];
const titles = {
    replyHost: 'Reply on host', ask: 'Ask reviewer', note: 'Add a local note', reply: 'Reply in Reviews',
    description: 'Replace description', changes: 'Request changes', comment: 'Publish comment'
};
const checks = ['Classification', 'Code review', 'Security review'];
const risks = ['Low', 'Medium', 'High', 'Critical'];
const levels = ['P0', 'P1', 'P2'];
const text = (s) => esc(String(s ?? ''));
const name = (p) => p.split(/[\\/]/).at(-1) || '';
const date = (d) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const abbrev = (s) => s.slice(0, 8);
const openFindings = (r) => r.findings.filter(f => f.state === 'Open');
const selected = (a, b) => a === b ? ' selected' : '';
const option = (v, t, v0) => `<option value="${text(v)}"${selected(v, v0)}>${text(t)}</option>`;
const options = (list, v) => list.map(o => option(o, o, v)).join('');
const check = (n, t, y, v = 'on') => `<label class="rv-check"><input type="checkbox" name="${n}" value="${text(v)}" ${y ? 'checked' : ''}>${text(t)}</label>`;
const input = (n, v, placeholder = '', type = 'text') => `<input type="${type}" name="${n}" value="${text(v)}" placeholder="${text(placeholder)}" autocomplete="off">`;
const area = (n, v, placeholder = '', rows = 3) => `<textarea name="${n}" rows="${rows}" placeholder="${text(placeholder)}">${text(v)}</textarea>`;
const field = (t, h) => `<label class="rv-field"><span>${text(t)}</span>${h}</label>`;
const button = (action, label, ico = '', kind = 'btn sm', value = '', disabled = false) => `<button type="button" class="${kind}" data-rv="${action}" data-value="${text(value)}" ${disabled ? 'disabled' : ''} title="${text(label)}">${ico ? icon(ico, 15) : ''}${kind === 'icon-btn' ? '' : text(label)}</button>`;
const badge = (s) => `<span class="rv-status" data-state="${text(s)}">${text(s || 'Pending')}</span>`;
const list = (s) => s.split('\n').map(x => x.trim()).filter(Boolean);
const durations = (items, key) => {
    const times = items.filter(r => r[key]).map(r => Date.parse(r[key]) - Date.parse(r.created));
    if (!times.length)
        return '—';
    const seconds = times.reduce((a, b) => a + b, 0) / times.length / 1000;
    return seconds < 60 ? Math.round(seconds) + 's' : Math.round(seconds / 60) + 'm';
};
function diffFiles(diff) {
    const files = [];
    let file, old = 0, line = 0, hunk = false;
    for (const raw of diff.split('\n')) {
        const entry = raw.match(/^diff --git a\/(.*?) b\/(.*)$/);
        if (entry?.[2]) {
            file = { name: entry[2], rows: [], added: 0, removed: 0 };
            files.push(file);
            hunk = false;
            continue;
        }
        if (!file)
            continue;
        const header = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (header) {
            old = Number(header[1]);
            line = Number(header[2]);
            hunk = true;
        }
        if (!hunk && !/^(old mode|new mode|rename|deleted file|new file)/.test(raw))
            continue;
        const prefix = raw[0];
        const kind = hunk && (prefix === '+' || prefix === '-' || prefix === ' ') ? prefix : 'meta';
        if (kind === '+')
            file.added++;
        if (kind === '-')
            file.removed++;
        file.rows.push({ raw, kind, old: kind !== '+' && kind !== 'meta' ? old++ : '', line: kind !== '-' && kind !== 'meta' ? line++ : '' });
    }
    return files;
}
function guidedFiles(r) {
    const files = diffFiles(r.diff), seen = new Set(r.seen);
    const findings = new Map();
    for (const f of openFindings(r)) {
        const weight = (r.rules.block.includes(f.priority) ? 6 : 3) - levels.indexOf(f.priority);
        if ((findings.get(f.file)?.weight || 0) < weight)
            findings.set(f.file, { weight, priority: f.priority });
    }
    const links = r.impact.matches;
    const refs = new Set(links.map(m => m.via || m.symbol));
    return files.map(f => {
        const found = findings.get(f.name), symbols = new Set();
        for (const row of f.rows) {
            if (row.kind === ' ')
                continue;
            for (const term of row.raw.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [])
                if (refs.has(term))
                    symbols.add(term);
        }
        return {
            ...f, references: links.filter(m => symbols.has(m.via || m.symbol)),
            priority: found?.priority, weight: found?.weight || 0, seen: seen.has(f.name)
        };
    }).sort((a, b) => b.weight - a.weight || b.references.length - a.references.length || (b.added + b.removed) - (a.added + a.removed));
}
function impact(r, files) {
    const { trees, matches: rows, limited } = r.impact;
    const groups = [...new Set(rows.map(m => m.via || m.symbol))];
    return `<div class="rv-overview"><div class="rv-heading"><h3>Reference map</h3><small>${rows.length} sampled matches</small></div>
 <p>Follow changed names to possible callers, then to their references. Matches are text-based and may include unrelated names.</p>
 ${limited ? '<p class="rv-delivery">Some trees or references were unavailable or exceeded the sample limit.</p>' : ''}
 <div class="rv-diagram">${trees.map(t => `<code title="${text(t.commit)}">${text(name(t.repo))} · ${text(abbrev(t.commit))}</code>`).join('')}</div>
 ${groups.map(symbol => `<section class="rv-flow">
 <div class="rv-diagram"><b>${text(symbol)}</b>${files.flatMap((f, i) => f.references.some(m => (m.via || m.symbol) === symbol) ? [button('file', f.name, 'file-code-2', 'rv-node', i)] : []).join('')}</div>
 ${rows.filter(m => (m.via || m.symbol) === symbol).map(m => {
        const tree = m.tree, path = tree.repo === r.repo && r.head === tree.commit ? files.findIndex(f => f.name === m.path) : -1;
        const label = name(tree.repo) + ' / ' + m.path + ' · ' + m.line;
        return `<div class="rv-flow-edge">${icon('arrow-right', 14)}${m.via ? `<code>${text(m.symbol)}</code>${icon('arrow-right', 14)}` : ''}
    ${m.caller ? `<b>${text(m.caller)}</b>` : ''}
    ${path < 0 ? `<small>${text(label)}</small>` : button('file', label, '', 'rv-link', path)}
    <pre>${text(m.snippet.trim())}</pre></div>`;
    }).join('')}</section>`).join('') || '<p>No matching references in the sampled commits.</p>'}</div>`;
}
export async function renderReviews(root, project, projects) {
    const base = '/api/reviews', available = projects.filter(p => p.kind === 'coding');
    let active = available.find(p => p.id === project?.id) || available[0], projectID = active?.id || '', section = 'Inbox', tab = 'Overview';
    let data = { items: [], policies: new Map(), grants: new Map() }, current = null;
    let files = [], file = 0, search = '', repo = '', filters = {}, showFilters = false;
    const selectedLines = new Set();
    let stopped = false, timer, sequence = 0;
    root.innerHTML = '<div class="rv"></div>';
    const page = $('.rv', root);
    const find = (s) => page.querySelector(s);
    function scopeVoice(element, id) {
        const owner = available.find(p => p.id === id);
        element.dataset.voiceProject = owner?.id ?? '';
        element.dataset.voiceProjectName = owner?.name ?? '';
        element.toggleAttribute('data-no-voice', !!id && !owner);
    }
    async function post(...[action, body]) {
        const value = await api(base, {
            project: current?.project || active?.id, repo: current?.repo || repo, id: current?.id, version: current?.version, action, ...body
        });
        switch (action) {
            // The caller decodes the recording, review ID or protection summary.
            case 'replay':
            case 'start':
            case 'import':
            case 'retry':
            case 'open':
            case 'protection': return value;
            default:
                if (!flag(value))
                    throw Error('Review action was not confirmed');
                return true;
        }
    }
    const get = (id, pid) => api(`${base}?${new URLSearchParams({ project: pid, id })}`);
    const inbox = async (pid = projectID) => inboxFrom(await get('', pid));
    const disconnected = () => stopped || !page.isConnected;
    function activeID() {
        if (!active)
            throw Error('Select a coding project first');
        return active.id;
    }
    function onError(e) { toast(problem(e)); }
    async function load(pid = projectID) {
        const seq = ++sequence;
        const next = await inbox(pid);
        if (disconnected() || seq !== sequence)
            return;
        // Switch the project and its policies together, including on shared checkouts.
        if (pid !== projectID) {
            projectID = pid;
            repo = '';
            filters = {};
            active = available.find(p => p.id === pid) || available[0];
        }
        data = next;
        current = null;
        selectedLines.clear();
        drawList();
        schedule();
    }
    async function detail(id, pid, keep = false) {
        if (disconnected() || (projectID && projectID !== pid))
            return;
        const seq = ++sequence;
        const next = reviewFrom(record(await get(id, pid)));
        if (disconnected() || seq !== sequence)
            return;
        if (next.id !== id || next.project !== pid)
            throw Error('Review does not match the selected project or change');
        if (!keep || current?.version !== next.version) {
            tab = 'Overview';
            file = 0;
            selectedLines.clear();
        }
        if (!projectID) {
            const list = await inbox(pid);
            if (disconnected() || seq !== sequence)
                return;
            active = available.find(p => p.id === pid);
            data = list;
        }
        const path = keep && current?.version === next.version ? files[file]?.name : null;
        current = next;
        files = guidedFiles(next);
        file = Math.max(0, files.findIndex(f => f.name === path));
        drawDetail();
        schedule();
    }
    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(async () => {
            if (disconnected())
                return;
            // A background refresh must not interrupt an explicit host operation.
            if (find('[data-rv=sync]:disabled,[data-rv=protection]:disabled')) {
                schedule();
                return;
            }
            if (document.querySelector('dialog[open]') || page.contains(document.activeElement) && document.activeElement?.matches('input,textarea,select') || find('.rv-diff') || find('details[open]') || find('input[name=chosen]:checked')) {
                schedule();
                return;
            }
            try {
                if (current) {
                    if (!['Merged', 'Closed'].includes(current.state))
                        await detail(current.id, current.project, true);
                    else
                        schedule();
                }
                else
                    await load();
            }
            catch (e) {
                onError(e);
                schedule();
            }
        }, (current ? current.state === 'Reviewing' : data.items.some(x => x.state === 'Reviewing')) ? 1800 : 12000);
    }
    const grant = (p = repo) => data.grants.get(p) ?? { provider: 'Local' };
    const repos = () => (projectID || current) ? active?.repos || [] : [];
    const repoOptions = (v) => repos().map(path => option(path, name(path), v)).join('');
    const settingsBtn = () => button('settings', 'Repository settings', 'settings-2', 'icon-btn', '', !repos().length);
    function filtered() {
        return data.items.filter(r => {
            if (repo && r.repo !== repo)
                return false;
            if (filters.open && !openFindings(r).length)
                return false;
            if (filters.age && Date.now() - Date.parse(r.created) > Number(filters.age) * 86400000)
                return false;
            for (const k of filterKeys)
                if (filters[k] && r[k] !== filters[k])
                    return false;
            return [r.title, r.author, r.branch, r.repo, ...r.findings.map(f => f.file + ' ' + f.evidence + ' ' + f.fix)].join(' ').toLowerCase().includes(search.toLowerCase());
        });
    }
    function drawList() {
        scopeVoice(page, projectID);
        page.innerHTML = `<div class="rv-bar">
  <div class="rv-nav">${['Inbox', 'Findings', 'Analytics'].map(s => button('section', s, '', s === section ? 'rv-tab active' : 'rv-tab', s)).join('')}</div>
  <span class="rv-spacer"></span>${repos().some(p => ['GitLab', 'GitHub'].includes(grant(p).provider)) ? button('import', 'Open request', 'git-pull-request') + button('sync', 'Sync requests', 'refresh-cw', 'icon-btn') : ''}
  ${settingsBtn()}${button('start', 'New review', 'plus', 'btn sm primary', '', !repos().length)}</div>
  <div class="rv-filters"><label class="rv-search">${icon('search', 15)}${input('search', search, 'Search reviews and findings')}</label>
  <select name="project" aria-label="Project">${option('', 'All projects', projectID)}${available.map(p => option(p.id, p.name, projectID)).join('')}</select>
  ${projectID ? `<select name="repo" aria-label="Repository">${option('', 'All repositories', repo)}${repoOptions(repo)}</select>` : ''}
  ${button('filters', Object.values(filters).filter(Boolean).length ? 'Filters · ' + Object.values(filters).filter(Boolean).length : 'Filters', 'list-filter')}</div>
  ${showFilters ? `<div class="rv-filters rv-extra">${filterKeys.map(k => `<select aria-label="${k}" name="filter-${k}">${option('', k.charAt(0).toUpperCase() + k.slice(1), filters[k])}${options([...new Set(data.items.map(r => r[k]).filter(Boolean))], filters[k])}</select>`).join('')}<select aria-label="Age" name="filter-age">${option('', 'Any age', filters.age)}${['1', '7', '30', '90'].map(n => option(n, 'Last ' + n + ' days', filters.age)).join('')}</select>${check('filter-open', 'Unresolved', filters.open)}${button('clear', 'Clear', '', 'rv-link')}</div>` : ''}
  <div class="rv-body"></div>`;
        drawRows();
    }
    function drawRows() {
        const rows = filtered(), findings = rows.flatMap(r => r.findings.map(f => ({ f, r })));
        let body = '';
        if (section === 'Analytics') {
            const measured = rows.filter(r => r.checks.slice(0, 3).every(c => ['Passed', 'Changes requested'].includes(c.state)));
            const metrics = [['Changes', rows.length], ['Review coverage', rows.length ? Math.round(measured.length * 100 / rows.length) + '%' : '—'], ['Avg. review', durations(rows, 'finished')], ['Avg. merge', durations(rows, 'merged')], ['Verified fixes', findings.filter(({ f }) => f.state === 'Fixed').length], ['Reopened', findings.reduce((n, { f }) => n + f.reopened, 0)], ['Feedback', findings.filter(({ f }) => f.feedback).length]];
            body = `<div class="rv-heading"><h3>Review activity</h3>${button('export', 'Export filtered data', 'download')}</div>
   <div class="rv-metrics">${metrics.map(([k, v]) => `<div><span>${k}</span><strong>${v}</strong></div>`).join('')}</div>
   <div class="rv-heading"><h3>Finding priority</h3></div>${levels.map(l => { const n = findings.filter(({ f }) => f.priority === l).length; return `<div class="rv-count">${badge(l)}<div><i style="width:${100 * n / Math.max(1, findings.length)}%"></i></div>${n}</div>`; }).join('')}`;
        }
        else if (section === 'Findings') {
            body = `<div class="rv-heading"><h3>${findings.length} findings</h3><select name="finding" aria-label="Check">${options(['All checks', ...checks], filters.finding)}</select></div>` +
                findings.filter(({ f }) => !filters.finding || filters.finding === 'All checks' || filters.finding === f.check).map(({ r, f }) => `<button class="rv-row" data-rv="finding" data-value="${text(r.id)}" data-project="${text(r.project)}" data-finding="${text(f.id)}">${badge(f.priority)}<div><strong>${text(f.impact)}</strong><small>${text(name(r.repo) + ' · ' + f.file + ' · ' + f.line + ' · ' + f.check)}</small></div>${badge(f.state)}</button>`).join('');
            if (!findings.length)
                body += '<div class="rv-empty">No findings match this view.</div>';
        }
        else if (rows.length) {
            body = rows.map(r => `<button class="rv-row" data-rv="detail" data-value="${text(r.id)}" data-project="${text(r.project)}">
   ${icon(r.number ? 'git-pull-request' : 'git-branch', 18)}
   <div><strong>${text(r.title)} ${r.number ? `<span>#${r.number}</span>` : ''}</strong><small>${text([name(r.repo), r.author, r.branch].filter(Boolean).join(' · '))}</small></div>
   <span class="rv-tiny">${r.risk ? text(r.risk) + ' risk' : ''}</span><span class="rv-tiny">${openFindings(r).length || '—'} ${icon('message-square', 13)}</span>${badge(r.state)}<time>${date(r.created)}</time></button>`).join('');
        }
        else if (data.items.length || search || repo || Object.values(filters).some(Boolean)) {
            body = `<div class="rv-empty"><h3>No matching reviews</h3>${button('clear', 'Clear filters')}</div>`;
        }
        else {
            body = `<div class="rv-empty"><div class="rv-glyph">${icon('git-pull-request', 27)}</div><h3>${repos().length ? 'Your review inbox is clear' : 'Connect a Git repository'}</h3>
   <p>${repos().length ? 'Start with a local branch or working tree. Changes from the orchestrator appear here automatically.' : 'Add a local checkout to a coding project to review changes and connect a Git host.'}</p>
   ${repos().length ? button('start', 'Review local changes', 'git-branch') : ''}</div>`;
        }
        if (section === 'Inbox' && projectID && repos().length)
            body += `<div class="rv-repos"><h4>Repositories</h4>${repos().filter(p => !repo || p === repo).map(p => `<button data-rv="settings" data-value="${text(p)}">${icon('folder-git-2', 16)}<span>${text(name(p))}</span><small>${text(grant(p).lastError || [grant(p).provider || 'Local', grant(p).monitor ? 'Monitoring' : '', ((data.policies.get(p)?.required || []).length) + ' required checks'].filter(Boolean).join(' · '))}</small>${icon('chevron-right', 14)}</button>`).join('')}</div>`;
        $('.rv-body', page).innerHTML = body;
    }
    function dialog(title, body, submit, save, width = 490) {
        const box = modal(title, `<form class="rv-form">${body}<footer>${button('close', 'Cancel')}<button type="submit" class="btn primary sm">${text(submit)}</button></footer></form>`, width);
        const form = $('.rv-form', box);
        // The shared dialog is outside the review page and needs its own scope.
        scopeVoice(form, current?.project ?? projectID);
        const owner = active, review = current, opened = sequence;
        const stillOpen = () => form.isConnected && box.open && !disconnected() &&
            active === owner && current === review && sequence === opened;
        $('[data-rv=close]', form).onclick = () => closeModal();
        form.onsubmit = async (event) => {
            event.preventDefault();
            const submit = $('[type=submit]', form);
            if (submit.disabled)
                return;
            submit.disabled = true;
            try {
                if (!stillOpen())
                    throw Error('Project or revision changed. Open this action again.');
                const after = await save(fields(form));
                // A dismissed request can finish after another project's inbox opens.
                if (!stillOpen())
                    return;
                closeModal();
                await (after ? after() : current ? detail(current.id, current.project, true) : load());
            }
            catch (e) {
                onError(e);
            }
            finally {
                submit.disabled = false;
            }
        };
        return form;
    }
    function newReview() {
        const form = dialog('New review', field('Repository', `<select name="repo">${repoOptions(repo)}</select>`) + field('Compare from', input('base', 'HEAD', 'Branch or commit')) + field('Review', `<select name="mode">${options(['Working tree', 'Branch or commit'])}</select>`) + `<div hidden>${field('Branch or commit', input('head', '', 'feature/my-change'))}</div><p>Working tree includes tracked changes and untracked files outside Git’s ignore rules. Commit the changes to run isolated tests or merge.</p>`, 'Start review', async (f) => {
            const head = f.get('mode') === 'Working tree' ? 'WORKTREE' : f.get('head').trim();
            if (!head)
                throw Error('Enter a branch or commit');
            const pid = activeID();
            const id = stringValue(await post('start', { repo: f.get('repo'), base: f.get('base'), head }));
            return () => detail(id, pid);
        });
        const mode = control(form, 'mode');
        const head = control(form, 'head').closest('div');
        mode.onchange = () => { if (head)
            head.hidden = mode.value === 'Working tree'; };
    }
    function configure(path, rule = '') {
        const p = data.policies.get(path), g = grant(path);
        if (!p)
            throw Error('Select a project repository first');
        const form = dialog('Repository settings', `<select name="repo" aria-label="Repository">${repoOptions(path)}</select>
   <div class="rv-policy">
    <h4>Required checks</h4><div class="rv-inline">${checks.map(c => check('required', c, p.required.includes(c), c)).join('')}</div>
    <h4>Blocking findings</h4><div class="rv-inline">${levels.map(l => check('block', l, p.block.includes(l), l)).join('')}</div>
    <div class="rv-grid">${field('Minimum confidence', `<select name="minimum">${options(['0', '1', '2', '3', '4', '5'], String(p.minimum))}</select>`)}
    ${field('Highest allowed risk', `<select name="risk">${options(risks, p.risk)}</select>`)}
    ${field('Automatic fixes', input('attempts', p.attempts, '0–10', 'number'))}${field('Review strictness', `<select name="strictness">${options(['Standard', 'Thorough', 'Extra'], p.strictness)}</select>`)}</div>
    <details ${rule ? 'open' : ''}><summary>Standards, related repositories and tests</summary>
    ${field('Standards and path rules', area('standards', [p.standards, rule].filter(Boolean).join('\n'), 'src/api/* · Check compatibility'))}
    ${field('Threat model', area('threat', p.threat, 'Data to protect and boundaries to consider'))}
    ${repos().filter(r => r !== path).map(r => check('related', 'Include ' + name(r), p.related.includes(r), r)).join('')}
    ${field('Approved tests, one per line', area('tests', p.tests.join('\n'), 'go test ./...'))}
    <p>For local commits these commands run in a temporary, offline Docker container. For hosted requests enter the exact CI job names.</p>
    ${field('Local Docker image', input('image', p.image, 'Preinstalled image, ideally pinned by digest'))}
    ${check('journey', 'Require a browser journey for local commits', !!p.journey)}
    <section class="rv-journey">
     <p>Run a static page from the reviewed commit in the offline Docker image. Requires Node, Playwright and Chromium in that image. Hosted changes use the CI tests above.</p>
     ${field('Page in repository', input('entry', p.journey?.page, 'public/index.html'))}
     ${field('Steps · up to eight, end with expect', area('steps', p.journey?.steps.join('\n'), 'click #continue\nexpect Welcome'))}
     <p>Use a CSS selector after click and exact visible text after expect. Use synthetic data only.</p>
     ${check('record', 'Save a local screenshot after each step', p.journey?.record)}
     <p>Screenshots may include sensitive content. They stay on this device until deleted or replaced by a fresh review.</p>
    </section>
    </details>
    <h4>Git host</h4><select name="provider">${options(['Local', 'GitHub', 'GitLab'], g.provider || 'Local')}</select>
    <section class="rv-remote">
    ${field('GitLab server', input('server', g.server || 'https://gitlab.com', 'https://gitlab.example.com'))}
    ${field('Repository path', input('slug', g.slug, 'owner/repository'))}
    ${field('Access token · stored in system keychain', input('token', '', 'Leave empty to keep current token', 'password'))}
    <div class="rv-grid">${grantFlags.map(k => check(k, grantLabels[k], g[k])).join('')}</div>
    <details><summary>Repository filters</summary><div class="rv-grid">${repoFilters.map(k => field(k === 'branch' ? 'Target branch' : k.charAt(0).toUpperCase() + k.slice(1), input(k, g[k], 'Any'))).join('')}</div><p>Use comma-separated glob patterns. A matching file triggers a full review.</p></details>
    <p>Posting grants publish results on completion. GitHub protection needs a separate decision. GitLab reports pipeline jobs. The host can enforce additional requirements.</p>
    </section>
   </div><div class="rv-effective"></div>`, 'Save rules', async (f) => {
            const pid = activeID();
            const policy = {
                required: f.getAll('required'), block: f.getAll('block'), minimum: Number(f.get('minimum')),
                risk: f.get('risk'), attempts: Number(f.get('attempts')), tests: list(f.get('tests')),
                image: f.get('image').trim(), standards: f.get('standards'), threat: f.get('threat'),
                related: f.getAll('related'), strictness: f.get('strictness')
            };
            if (f.has('journey'))
                policy.journey = { page: f.get('entry').trim(), steps: list(f.get('steps')), record: f.has('record') };
            const provider = f.get('provider'), grant = { provider };
            if (provider !== 'Local') {
                for (const k of grantFlags)
                    grant[k] = f.has(k);
                grant.slug = f.get('slug').trim();
                for (const k of repoFilters)
                    grant[k] = f.get(k).trim();
                if (provider === 'GitLab')
                    grant.server = f.get('server').trim();
            }
            await post('policy', { repo: path, policy, grant, token: provider === 'Local' ? '' : f.get('token').trim() });
            toast('Review rules saved');
            return async () => {
                if (!current)
                    return load();
                const seq = ++sequence;
                const updated = await inbox(pid);
                if (disconnected() || seq !== sequence)
                    return;
                data = updated;
                await detail(current.id, current.project, true);
            };
        }, 580);
        const refresh = () => {
            const f = fields(form);
            $('.rv-remote', form).hidden = f.get('provider') === 'Local';
            $('.rv-journey', form).hidden = !f.has('journey');
            $('label:has([name=server])', form).hidden = f.get('provider') !== 'GitLab';
            $('label:has([name=protect])', form).hidden = f.get('provider') !== 'GitHub';
            $('.rv-effective', form).textContent = `Requires ${f.getAll('required').join(', ') || 'no checks'} and ${list(f.get('tests')).length} tests${f.has('journey') ? ' plus a local browser journey' : ''}. Blocks ${f.getAll('block').join(', ') || 'no priorities'}. Saving invalidates existing results.`;
        };
        form.oninput = refresh;
        const select = control(form, 'repo');
        select.onchange = () => configure(select.value);
        refresh();
    }
    function drawDetail() {
        if (!current)
            return;
        scopeVoice(page, current.project);
        const r = current, g = grant(r.repo), open = openFindings(r), busy = r.state === 'Reviewing', stale = ['Stale', 'Closed', 'Merged'].includes(r.state);
        const blockers = open.filter(f => r.rules.block.includes(f.priority));
        const priority = levels.find(x => open.some(f => f.priority === x));
        const tabs = ['Overview', 'Changes', 'Impact', 'Findings', 'Discussion', 'History'];
        const viewed = files.filter(f => f.seen).length;
        const nextFile = files.findIndex(f => !f.seen);
        const frames = r.checks.find(c => c.name === 'Browser journey')?.frames;
        page.innerHTML = `<div class="rv-bar">${button('back', 'Inbox', 'arrow-left', 'rv-link')}<span class="rv-slash">/</span>${text(name(r.repo))}${r.number ? ' #' + r.number : ''}
  <span class="rv-spacer"></span>${settingsBtn()}
  ${!r.merged ? button(busy ? 'stop' : 'retry', busy ? 'Stop' : 'Re-review', busy ? 'square' : 'refresh-cw') : ''}
  ${!r.merged && r.headRef !== 'WORKTREE' ? button('merge', 'Merge', 'git-merge', 'btn sm primary', '', r.state !== 'Ready' || r.draft || !r.target || !!r.number && !g.merge) : ''}</div>
  <div class="rv-summary">
   <div class="rv-title">${badge(r.state)}<h2>${text(r.title)}</h2></div>
   <div class="rv-meta">${text(r.author)} <span>·</span> ${icon('git-branch', 14)} ${text(r.branch)} ${icon('arrow-right', 13)} ${text(abbrevTarget(r.target || r.baseRef))} <code>${text(abbrev(r.head))}</code></div>
   <div class="rv-stat"><span>Risk <b>${text(r.risk || '—')}</b></span><span>Priority <b>${text(priority || '—')}</b></span><span>Confidence <b>${r.finished ? r.confidence + '/5' : '—'}</b></span></div>
  </div>
  <div class="rv-nav rv-sub">${tabs.map(s => button('tab', s + (s === 'Changes' ? ' ' + files.length : s === 'Findings' ? ' ' + open.length : ''), '', tab === s ? 'rv-tab active' : 'rv-tab', s)).join('')}</div>
  <div class="rv-pane"></div>`;
        const checkRows = (items, rules = r.rules) => items.map(c => `<details class="rv-result"><summary>
  ${icon(c.state === 'Passed' ? 'circle-check' : c.state === 'Changes requested' ? 'circle-alert' : 'circle-dashed', 16)}
  <b>${text(c.name)}</b>${rules.required.includes(c.name) || c.name.startsWith('Test ·') || c.name === 'Browser journey' ? '<small>Required</small>' : ''}
  <span class="rv-spacer"></span>${badge(c.state)}</summary>
  <div>${text(c.evidence || 'Awaiting evidence')}${c.state === 'Passed' && checks.includes(c.name) ? '<br>Confidence ' + c.confidence + '/5' : ''}</div></details>`).join('');
        let pane = '';
        if (tab === 'Overview') {
            pane = `<div class="rv-overview">
    ${r.description ? `<details class="rv-result"><summary>Request description ${icon('chevron-down', 13)}</summary><div>${text(r.description)}</div></details>` : ''}
    <p>${text(r.summary || (busy ? 'Assessing this revision…' : r.reason))}</p>
    ${files.length ? `<div class="rv-heading"><h3>Guided review</h3><small>${viewed} of ${files.length} viewed</small></div>
    <div class="rv-diagram">${files.slice(0, 4).map((f, i) => button('file', f.name, f.seen ? 'check' : '', 'rv-node', i)).join('')}
    ${button('tab', r.impact.matches.length + ' references', 'arrow-right', 'rv-link', 'Impact')}</div>` : ''}
    <div class="rv-heading"><h3>Checks</h3><small>${text(r.summary ? r.reason : '')}</small></div>${checkRows(r.checks)}
    ${frames ? `<div class="rv-actions">${button('replay', 'Replay ' + frames + ' steps', 'play')}${button('deleteReplay', 'Delete recording', 'trash-2', 'rv-link')}</div>` : ''}
    ${r.draft ? '<p>Mark this request ready for review on the host before merging.</p>' : ''}
    ${r.number && !g.merge && !stale ? '<p>Enable Allow manual merge in repository settings to merge through Harness.</p>' : ''}
    ${!r.number && !r.target && !stale ? '<p>Check out the intended base branch and re-review before merging.</p>' : ''}
    ${r.delivery ? `<p class="rv-delivery">${text(r.delivery)}</p>` : ''}
    ${r.headRef === 'WORKTREE' ? '<p>Commit changes on a separate branch for merge review.</p>' : ''}
    <div class="rv-actions">${button('file', viewed && nextFile >= 0 ? 'Resume walkthrough' : 'Walk through changes', 'list-tree', 'btn sm', Math.max(0, nextFile))}
    ${blockers.length ? button('tab', 'Inspect blockers · ' + blockers.length, 'circle-alert', 'btn sm', 'Findings') : ''}
    ${!r.number && r.own && g.create && g.push && !stale ? button('open', 'Push and open request', 'git-pull-request') : ''}</div>
    ${r.number && !stale ? `<div class="rv-heading"><h3>${text(g.provider)} · In-app only</h3></div><p>${text(r.url)}</p>
     <div class="rv-actions">${button('protection', 'Check protection', 'shield-check')}
      ${g.publish || g.report ? button('publish', 'Publish results', 'send', 'btn sm', '', busy || stale) : ''}
      ${g.publish ? button('comment', 'Comment', 'message-square') + button('changes', 'Request changes') : ''}
      ${g.publish && g.create && !r.outside ? button('description', 'Edit description') : ''}
     </div>` : ''}
    </div>`;
        }
        else if (tab === 'Impact') {
            pane = impact(r, files);
        }
        else if (tab === 'Changes') {
            const f = files[file];
            if (f) {
                pane = `<div class="rv-diff"><aside>
     <h4>${viewed} of ${files.length} viewed</h4>
     ${files.map((item, i) => button('file', (item.priority ? item.priority + ' · ' : '') + item.name, item.seen ? 'circle-check' : 'file-code-2', item === f ? 'rv-file active' : 'rv-file', i)).join('')}</aside>
     <div class="rv-patch"><header><b>${text(f.name)}</b><small>+${f.added} −${f.removed}</small><span class="rv-spacer"></span>
      ${button('prev', 'Previous file · K', 'chevron-up', 'icon-btn', '', !file)}${file + 1}/${files.length}${button('next', 'Next file · J', 'chevron-down', 'icon-btn', '', file === files.length - 1)}</header>
      <div class="rv-actions"><small>${f.priority ? 'Open ' + text(f.priority) + ' finding' : f.references.length ? 'Possible callers' : 'Review the patch'}</small>
      ${f.references.length ? button('tab', f.references.length + ' references', 'arrow-right', 'rv-link', 'Impact') : ''}
      <span class="rv-spacer"></span>${button(f.seen ? 'unviewed' : 'viewed', f.seen ? 'Mark unviewed' : 'Viewed · next', 'check', 'btn sm', f.name)}</div>
      ${open.filter(v => v.file === f.name).map(v => button('showFinding', v.priority + ' · ' + v.line + ' · ' + v.impact, 'message-square', 'rv-inline-note', v.id)).join('')}
      <div class="rv-code">${f.rows.map(({ line, old, kind, raw }, i) => `<button class="rv-line ${selectedLines.has(i) ? 'selected' : ''}" data-line="${line}" data-kind="${kind}" data-rv="line" data-value="${i}"><span>${old}</span><span>${line}</span><code>${text(raw)}</code></button>`).join('')}</div>
      <div class="rv-actions"><small id="rv-select">${selectedLines.size} lines selected</small>${button('ask', 'Ask reviewer', 'messages-square')}${button('note', 'Add note', 'message-square')}</div>
     </div></div>`;
            }
            else
                pane = 'No text diff available.';
        }
        else if (tab === 'Findings') {
            pane = `<div class="rv-overview"><div class="rv-actions">${!r.outside && open.length && !busy && !stale ? button('send', 'Send selected', 'send') + button('blockers', 'Send all blockers', 'circle-alert', 'btn sm', '', !blockers.length) : ''}</div>
   ${r.findings.map(f => `<article class="rv-finding" id="rv-${text(f.id)}">
    <header>${f.state === 'Open' && !r.outside ? check('chosen', '', false, f.id) : ''}${badge(f.priority)}${button('evidence', f.file + ' · ' + f.line, '', 'rv-link', f.id)} <span class="rv-spacer"></span><small>${text(f.check)} · ${text(f.state)}</small></header>
    <h3>${text(f.impact)}</h3><p>${text(f.evidence)}</p><p><b>Suggested fix</b> · ${text(f.fix)}</p>
    ${f.feedback || f.resolution ? `<p>${text([f.feedback, f.resolution].filter(Boolean).join(' · '))}</p>` : ''}
    <div class="rv-actions">${(f.state === 'Open' ? ['Helpful', 'Incorrect', 'Already covered'] : ['Reopen']).map(k => button('feedback', k, '', 'rv-link', k + '|' + f.id)).join('')}
    ${button('reply', 'Reply', 'reply', 'rv-link', f.id)}${button('rule', 'Propose rule', 'book-open', 'rv-link', f.id)}</div></article>`).join('') || '<div class="rv-empty">No findings recorded.</div>'}</div>`;
        }
        else if (tab === 'Discussion') {
            pane = `<div class="rv-overview"><div class="rv-actions">${button('ask', 'Ask reviewer', 'messages-square')}${button('note', 'Add note', 'message-square')}</div>
   ${r.number && !stale ? `<div class="rv-heading"><h3>${text(g.provider)} discussion</h3>${button('threads', 'Refresh threads', 'refresh-cw')}</div>
   ${r.remote.map(t => `<article class="rv-finding">${t.notes.map(n => `<header><b>${text(n.author)}</b> <small>${text(n.file || '')}${n.line ? ' · ' + Number(n.line) : ''}</small></header><p>${text(n.text)}</p>`).join('')}
   ${g.publish ? button('replyHost', 'Reply on host', 'reply', 'rv-link', t.id) : ''}
   ${t.resolvable && g.publish ? button('resolveHost', t.resolved ? 'Reopen thread' : 'Resolve thread', '', 'rv-link', t.id) : ''}
   </article>`).join('') || '<p>Refresh to read hosted discussions.</p>'}<h3>Private discussion</h3>` : ''}
   ${r.notes.map(n => `<article class="rv-finding"><header><b>${text(n.role)}</b> · ${date(n.at)} · ${n.resolved ? 'Resolved' : 'Open'}</header>
    ${n.parent ? `<small>Reply to ${text(r.findings.find(f => f.id === n.parent)?.impact || r.notes.find(x => x.id === n.parent)?.text?.slice(0, 90) || 'earlier discussion')}</small>` : ''}
    <p>${text(n.text)}</p>${button('reply', 'Reply', 'reply', 'rv-link', n.id)} ${button('resolve', n.resolved ? 'Reopen' : 'Resolve', '', 'rv-link', n.id)}</article>`).join('') || '<div class="rv-empty">Ask about the change or select lines in Changes.</div>'}</div>`;
        }
        else {
            pane = `<div class="rv-overview">${[r, ...r.history.slice().reverse()].map(v => `<div class="rv-heading">${badge(v.state)}<b>${text(abbrev(v.head))}</b><small>${new Date(v.created).toLocaleString()}</small></div>
   <p>${text(v.summary || v.reason)}</p><p>Required · ${text(v.rules.required.join(', ') || 'None')} · ${v.findings.length} findings</p>${checkRows(v.checks, v.rules)}`).join('')}</div>`;
        }
        $('.rv-pane', page).innerHTML = pane;
    }
    async function replay() {
        if (!current)
            return;
        const { version, head } = current;
        const result = record(await post('replay'));
        if (disconnected() || current?.version !== version)
            return;
        const frames = strings(result.frames), j = current.rules.journey;
        if (!j || !frames.length || result.version !== version || result.head !== head)
            throw Error('Recording unavailable for this revision');
        const labels = ['Open ' + j.page, ...j.steps];
        const box = modal('Browser journey · ' + abbrev(current.head), `<section class="rv-player"><img alt="Recorded browser step"><p></p>
   <div class="rv-inline">${button('back', 'Previous')}${button('run', 'Play', 'play')}${button('forward', 'Next')}</div></section>`, 850);
        const player = $('.rv-player', box);
        const prev = $('[data-rv=back]', player);
        const run = $('[data-rv=run]', player);
        const next = $('[data-rv=forward]', player);
        const image = $('img', player), caption = $('p', player);
        let step = 0, tick;
        const stop = () => { clearInterval(tick); tick = undefined; run.textContent = 'Play'; };
        const show = (n) => {
            if (!box.open || !player.isConnected || current?.version !== version) {
                stop();
                return;
            }
            const frame = frames[n], label = labels[n];
            if (!frame || label === undefined) {
                stop();
                return;
            }
            step = n;
            image.src = 'data:image/jpeg;base64,' + frame;
            caption.textContent = (n + 1) + ' / ' + frames.length + ' · ' + label;
            prev.disabled = n === 0;
            next.disabled = n === frames.length - 1;
            if (next.disabled)
                stop();
        };
        prev.onclick = () => { stop(); show(step - 1); };
        next.onclick = () => { stop(); show(step + 1); };
        run.disabled = frames.length === 1;
        run.onclick = () => {
            if (tick) {
                stop();
                return;
            }
            if (next.disabled)
                show(0);
            run.textContent = 'Pause';
            tick = setInterval(() => show(step + 1), 1200);
        };
        box.addEventListener('close', stop, { once: true });
        show(0);
    }
    function abbrevTarget(s) { return /^[a-f\d]{40,64}$/.test(s) ? abbrev(s) : s; }
    function goFile(index) {
        selectedLines.clear();
        file = Math.max(0, Math.min(files.length - 1, index));
        tab = 'Changes';
        drawDetail();
    }
    function scrollFinding(id) {
        tab = 'Findings';
        drawDetail();
        find('#rv-' + CSS.escape(id))?.scrollIntoView({ block: 'center' });
    }
    function message(action, parent = '') {
        if (!current)
            return;
        const fileEntry = files[file];
        const selectedRows = [...selectedLines].map(i => {
            const row = fileEntry?.rows[i];
            if (!row)
                throw Error('Revision changed. Select the lines again.');
            return { i, row };
        });
        const lines = selectedRows.slice().sort((a, b) => a.i - b.i)
            .map(({ row }) => fileEntry?.name + ' · ' + (row.line || row.old) + ' ' + row.raw).join('\n');
        const external = ['replyHost', 'description', 'changes', 'comment'].includes(action);
        const version = current.version, id = current.id;
        const key = JSON.stringify([current.project, id, action, parent]);
        const form = dialog(titles[action], `<p>${text(current.title)} · ${text(abbrev(current.head))}</p>${area('text', drafts.get(key) ?? (action === 'description' ? current.description : lines && tab === 'Changes' ? lines + '\n\n' : ''), 'Write here…', 7)}${external ? `<p>Will publish to ${text(current.url)}</p>` : ''}`, external ? 'Publish' : action === 'ask' ? 'Ask' : 'Save', async (f) => {
            if (current?.id !== id || current.version !== version)
                throw Error('Revision changed. Open this action again.');
            await post(action === 'ask' ? 'chat' : action === 'reply' ? 'note' : action, { text: f.get('text'), parent });
            drafts.delete(key);
            if (!external)
                tab = 'Discussion';
        });
        const editor = control(form, 'text');
        editor.dataset.voiceContext = JSON.stringify([id, version, action, parent, tab === 'Changes' ? fileEntry?.name : '', ...selectedRows.map(({ row }) => [row.old, row.line])]);
        editor.oninput = () => drafts.set(key, editor.value);
        editor.focus();
    }
    async function act(action, value, target) {
        const r = current;
        switch (action) {
            case 'section':
                section = value;
                return drawList();
            case 'tab':
                tab = value;
                return drawDetail();
            case 'back': return load();
            case 'clear':
                repo = '';
                filters = {};
                search = '';
                return drawList();
            case 'filters':
                showFilters = !showFilters;
                return drawList();
            case 'settings': return configure(value || r?.repo || repo || repos()[0] || '');
            case 'start': return newReview();
            case 'import': {
                const connected = repos().filter(p => ['GitLab', 'GitHub'].includes(grant(p).provider));
                return dialog('Open hosted request', field('Repository', `<select name="repo">${connected.map(p => option(p, name(p), repo)).join('')}</select>`) + field('Pull or merge request number', input('number', '', '123', 'number')) + '<p>Review this specific request even if it falls outside the monitoring filters.</p>', 'Start review', async (f) => {
                    const pid = activeID();
                    const id = stringValue(await post('import', { repo: f.get('repo'), value: f.get('number') }));
                    return () => detail(id, pid);
                });
            }
            case 'sync': {
                const requested = sequence;
                for (const p of repos().filter(p => !repo || p === repo)) {
                    if (!['GitHub', 'GitLab'].includes(grant(p).provider))
                        continue;
                    await post('sync', { repo: p });
                    if (disconnected() || sequence !== requested)
                        return;
                }
                return load();
            }
            case 'detail':
            case 'finding':
                await detail(value, stringValue(target.dataset.project));
                if (target.dataset.finding)
                    scrollFinding(target.dataset.finding);
                return;
            case 'export': {
                const link = document.createElement('a');
                link.href = URL.createObjectURL(new Blob([JSON.stringify(filtered().map(r => r.source), null, 2)], { type: 'application/json' }));
                link.download = 'reviews-' + new Date().toISOString().slice(0, 10) + '.json';
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
                return;
            }
        }
        if (!r)
            return;
        switch (action) {
            case 'showFinding': return scrollFinding(value);
            case 'replay': return replay();
            case 'deleteReplay': return dialog('Delete local recording?', `<p>${text(r.title)} · ${text(abbrev(r.head))}. The test result will remain.</p>`, 'Delete recording', async () => { await post(action); });
            case 'viewed':
            case 'unviewed': {
                await post(action, { value });
                if (disconnected() || current?.version !== r.version)
                    return;
                const f = files.find(f => f.name === value);
                if (f)
                    f.seen = action === 'viewed';
                if (action === 'viewed') {
                    const next = files.findIndex((x, i) => i > file && !x.seen);
                    const unviewed = next < 0 ? files.findIndex(x => !x.seen) : next;
                    if (unviewed >= 0)
                        return goFile(unviewed);
                    selectedLines.clear();
                    tab = 'Overview';
                }
                return drawDetail();
            }
            case 'prev':
            case 'next': return goFile(file + (action === 'next' ? 1 : -1));
            case 'file': return goFile(Number(value));
            case 'line':
                if (selectedLines.has(+value))
                    selectedLines.delete(+value);
                else
                    selectedLines.add(+value);
                target.classList.toggle('selected', selectedLines.has(+value));
                $('#rv-select', page).textContent = selectedLines.size + ' lines selected';
                return;
            case 'threads':
                await post('threads');
                break;
            case 'resolveHost': {
                const thread = r.remote.find(t => t.id === value);
                if (!thread)
                    throw Error('Thread no longer available');
                const title = thread.resolved ? 'Reopen host thread' : 'Resolve host thread';
                return dialog(title, `<p>${text(thread.notes[0]?.text)}</p><p>${text(r.url)}</p>`, title, async () => { await post('resolveHost', { parent: value }); });
            }
            case 'ask':
            case 'note':
            case 'replyHost':
            case 'reply':
            case 'description':
            case 'changes':
            case 'comment': return message(action, value);
            case 'resolve':
                await post(action, { parent: value });
                break;
            case 'stop':
                await post(action);
                break;
            case 'retry': return detail(stringValue(await post(action)), r.project);
            case 'rule':
            case 'evidence': {
                const f = r.findings.find(x => x.id === value);
                if (!f)
                    throw Error('Finding no longer available');
                if (action === 'rule')
                    return configure(r.repo, f.file + ' · ' + f.fix);
                const index = files.findIndex(x => x.name === f.file);
                if (index < 0)
                    return toast('This file is absent on the current revision');
                goFile(index);
                const line = find('[data-line="' + Number(f.line) + '"]');
                if (line) {
                    line.scrollIntoView({ block: 'center' });
                    line.focus();
                }
                return;
            }
            case 'feedback': {
                const [v, parent] = value.split('|');
                if (!v || !parent)
                    throw Error('Invalid feedback selection');
                return dialog(v, area('text', '', 'Evidence or supporting details'), v, async (f) => { await post(action, { parent, value: v, text: f.get('text') }); });
            }
            case 'send':
            case 'blockers': {
                const ids = action === 'send' ? [...page.querySelectorAll('input[name=chosen]:checked')].map(c => c.value) : [];
                if (action === 'send' && !ids.length)
                    throw Error('Select at least one open finding');
                await post('send', { ids });
                toast('Sent to orchestrator');
                break;
            }
            case 'merge':
            case 'publish':
            case 'open': {
                const title = action === 'merge' ? 'Merge revision' : action === 'open' ? 'Push branch and open request' : 'Publish results';
                const fields = action === 'open' ? field('Target branch', input('base', r.target || 'main')) + field('Title', input('text', r.title)) + field('Description', area('value', r.summary)) : '';
                const digest = action === 'publish' ? `<p>${text(r.summary)}</p><p>${text(openFindings(r).map(f => f.check === 'Security review' ? 'Private security finding' : f.file + ' · ' + f.line + ' · ' + f.fix).join('\n'))}</p>` : '';
                const id = r.id, version = r.version;
                return dialog(title, `<p>${text(r.url || r.repo)}<br>${text(r.branch + ' → ' + abbrevTarget(r.target || r.baseRef))}<br>${text(r.head)}</p>${fields}${digest}`, title, async (f) => {
                    if (current?.id !== id || current.version !== version)
                        throw Error('Revision changed');
                    if (action === 'open') {
                        const openedID = stringValue(await post(action, { base: f.get('base'), text: f.get('text'), value: f.get('value') }));
                        return () => detail(openedID, r.project);
                    }
                    await post(action, { value: r.head });
                    return;
                });
            }
            case 'protection': {
                const requested = sequence;
                const summary = stringValue(await post('protection'));
                if (disconnected() || sequence !== requested || current !== r || document.querySelector('dialog[open]'))
                    return;
                const can = grant(r.repo).provider === 'GitHub' && grant(r.repo).protect && r.rules.required.length > 0 && !summary.includes('Merge queue');
                return dialog('Branch protection', `<p>${text(summary)}</p>${can ? `<p>Require ${text(r.rules.required.join(', '))} for all requests to ${text(r.target)}, including forks and drafts. The machine and reviewer must be available. Commit statuses from other publishers can satisfy these checks. Verify bypasses and expected sources in GitHub.</p>${field('Type the target branch to confirm', input('target', ''))}` : ''}`, can ? 'Create ruleset' : 'Done', async (f) => { if (can)
                    await post('protect', { value: f.get('target') }); });
            }
        }
        return detail(r.id, r.project, true);
    }
    page.addEventListener('click', async (e) => {
        if (!(e.target instanceof Element))
            return;
        const target = e.target.closest('[data-rv]');
        if (!(target instanceof HTMLButtonElement) || target.disabled)
            return;
        const { rv, value = '' } = target.dataset;
        if (!rv)
            return;
        target.disabled = true;
        try {
            await act(rv, value, target);
        }
        catch (error) {
            onError(error);
        }
        finally {
            target.disabled = false;
        }
    });
    page.addEventListener('change', async (e) => {
        if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement))
            return;
        const { name: n, value: v } = e.target;
        try {
            if (n === 'project') {
                const picker = e.target;
                page.inert = true;
                clearTimeout(timer);
                try {
                    await load(v);
                }
                finally {
                    page.inert = false;
                    if (picker.isConnected) {
                        picker.value = projectID;
                        schedule();
                    }
                }
            }
            else if (n === 'repo') {
                repo = v;
                drawRows();
            }
            else if (n.startsWith('filter-')) {
                const key = n.slice(7);
                if (key === 'open' && e.target instanceof HTMLInputElement)
                    filters.open = e.target.checked;
                else if (key === 'age')
                    filters.age = v;
                else
                    for (const k of filterKeys)
                        if (k === key)
                            filters[k] = v;
                drawList();
            }
            else if (n === 'finding') {
                filters.finding = v;
                drawRows();
            }
        }
        catch (err) {
            onError(err);
        }
    });
    page.addEventListener('input', e => { if (e.target instanceof HTMLInputElement && e.target.name === 'search') {
        search = e.target.value;
        drawRows();
    } });
    const key = (e) => {
        if (disconnected() || e.target instanceof Element && e.target.matches('input,textarea,select') || e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]'))
            return;
        if (current && tab === 'Changes' && ['j', 'k'].includes(e.key)) {
            e.preventDefault();
            goFile(file + (e.key === 'j' ? 1 : -1));
        }
    };
    await load();
    document.addEventListener('keydown', key);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('keydown', key); };
}
const drafts = new Map();
