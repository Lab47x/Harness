// Generated from src/web/vault.ts by npm run generate.
import { api, icon, esc, toast, problem } from './ui.js';
import { record, rows, stringValue, numeric, strings, flag } from './transport.js';
function decodeVault(value) {
    const v = record(value);
    const open = flag(v.open);
    const preview = v.preview ? record(v.preview) : null;
    return {
        open, exists: flag(v.exists), expires: open ? numeric(v.expires) : 0,
        imported: numeric(v.imported ?? 0),
        logins: rows(v.logins, l => ({
            id: stringValue(l.id ?? ''), site: stringValue(l.site), label: stringValue(l.label ?? ''),
            manager: stringValue(l.manager ?? ''), user: stringValue(l.user ?? ''), projects: strings(l.projects)
        })),
        events: rows(v.events, e => ({
            event: stringValue(e.event), time: stringValue(e.time),
            login: stringValue(e.login ?? ''), project: stringValue(e.project ?? '')
        })),
        preview: preview && {
            id: stringValue(preview.id),
            rows: rows(preview.rows, row => ({
                row: numeric(row.row), site: stringValue(row.site ?? ''), user: stringValue(row.user ?? ''),
                error: stringValue(row.error ?? ''), duplicate: numeric(row.duplicate ?? 0), existing: flag(row.existing ?? false)
            }))
        }
    };
}
const endpoint = '/api/vault';
const action = async (op, data = {}) => decodeVault(await api(endpoint, { op, ...data }));
const text = (value) => esc(String(value ?? ''));
const btn = (id, label, glyph = '', style = '') => `<button type="button" class="btn ${style}" data-op="${id}">${glyph ? icon(glyph, 15) : ''}${label}</button>`;
let current, timer, lockRevision = 0;
function arm(page, reply) {
    clearTimeout(timer);
    timer = undefined;
    if (!reply.open)
        return;
    timer = setTimeout(() => lock(page), Math.max(0, reply.expires - Date.now()));
}
async function lock(page) {
    const revision = ++lockRevision;
    clearTimeout(timer);
    timer = undefined;
    if (page?.element.isConnected)
        page.erase();
    try {
        const reply = await action('lock');
        if (revision === lockRevision && page?.element.isConnected && current === page)
            page.draw(reply);
    }
    catch {
        if (revision === lockRevision && page?.element.isConnected)
            page.element.textContent = 'Could not confirm lock. Reopen Logins.';
    }
}
window.addEventListener('harness-vault-locked', () => {
    // Native code has already cleared the key. Clear the form immediately,
    // then confirm the lock in case an unlock request was still in flight.
    if (current)
        lock(current);
});
window.addEventListener('harness-suspended', () => {
    if (current && timer)
        lock(current);
});
document.addEventListener('visibilitychange', () => {
    if (document.hidden && current)
        lock(current);
});
const info = (message) => `<p class="secure-note">${message}</p>`;
const passwordField = (title, name = 'password', min = 1) => `<label>${title}<input type="password" name="${name}" minlength="${min}" required autocomplete="new-password" spellcheck="false"></label>`;
const submit = (label) => `<button class="btn primary" type="submit">${label}</button>`;
const submitBar = (label) => `<div class="secure-row">${btn('back', 'Cancel')}${submit(label)}</div>`;
const managers = ['1Password', 'Bitwarden', 'Browser', 'Other'];
function welcome(exists) {
    return `<div class="secure-locked">
      <span class="secure-mark">${icon(exists ? 'lock-keyhole' : 'shield-check', 25)}</span>
      <h2>${exists ? 'Unlock your vault' : 'Set up a private vault'}</h2>
      ${info(exists ? 'Enter your vault passphrase to manage logins and project access.' :
        'Store website logins on this device or connect an external manager. Only projects you choose can use each login.')}
      <form autocomplete="off">
        ${passwordField('Vault passphrase', 'passphrase', 12)}
        ${exists ? '' : passwordField('Confirm passphrase', 'confirm', 12)}
        ${submit(exists ? 'Unlock vault' : 'Create vault')}
        ${info(exists ? 'Locks after 5 minutes of inactivity or when the app is hidden.' :
        'Use at least 12 characters. You need both your passphrase and this device’s key store to recover access.')}
      </form>
    </div>`;
}
function addLogin(external) {
    return `<section class="secure-box"><h3>${external ? 'External sign-in' : 'Add login'}</h3>
    <form autocomplete="off">
      <label>Website<input type="url" name="site" required placeholder="https://example.com" spellcheck="false"></label>
      ${info('Access is limited to this HTTPS origin, including its port. Paths do not limit access.')}
      <label>Account label<input name="label" maxlength="128" placeholder="Studio account" ${external ? 'required' : ''}></label>
      ${external ? `<label>Sign in with<select name="manager">${managers.map(x => `<option>${x}</option>`).join('')}</select></label>
      ${info('Use the extension or an existing session in a paired Chrome or Edge tab. Only the label and site are saved here.')}` :
        `<label>Username<input name="username" autocomplete="off" spellcheck="false" required maxlength="1024"></label>${passwordField('Password')}`}
      ${submitBar('Save login')}
    </form></section>`;
}
function importLogins(preview) {
    const guidance = info('Chrome, Edge, Firefox, Apple Passwords, 1Password and Bitwarden CSV exports are supported. Exported passwords are readable by anyone with the file. Select it here only.');
    if (!preview)
        return `<section class="secure-box"><h3>Import from a CSV</h3>${guidance}
    <form><label>Password export<input type="file" name="file" required accept=".csv,text/csv"></label>
    ${info('Only HTTPS sites, usernames and passwords are imported. Passkeys and browser sessions cannot be transferred. Notes and one-time codes are ignored.')}
    ${submitBar('Preview logins')}</form></section>`;
    const rows = preview.rows;
    const errors = rows.filter(r => r.error).length;
    const duplicates = rows.filter(r => r.existing || r.duplicate).length;
    return `<section class="secure-box"><h3>Choose logins</h3>
    ${info(`${rows.length} rows · ${errors} errors · ${duplicates} duplicates. Choose one entry for each site and username. Replacements remove existing project grants.`)}
    <form><label class="secure-check"><input type="checkbox" id="select-fresh"> Select all new logins</label>
    <div class="secure-scroll"><table><thead><tr><th>Row</th><th>Website</th><th>Username</th><th>Import</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${r.row}</td>${r.error ? `<td colspan="3">${text(r.error)}</td>` : `
      <td>${text(r.site)}</td><td>${text(r.user)}</td><td>
        <label class="secure-check"><input type="checkbox" name="${r.existing ? 'replace' : 'rows'}" value="${r.row}" ${r.duplicate ? 'data-duplicate' : ''}>${r.existing ? 'Replace saved' : 'Import'}</label>
        ${r.duplicate ? `<small>Duplicates row ${r.duplicate}</small>` : ''}</td>`}</tr>`).join('')}
    </tbody></table></div>${submitBar('Import selection')}</form></section>`;
}
function access(login, project, projects) {
    const grants = login.projects || [];
    return `<section class="secure-box"><div class="secure-row">${btn('back', 'Logins', 'arrow-left', 'sm')}</div>
    <h3>${text(login.label || login.site)}</h3>
    ${info(`${text(login.site)} · ${text(login.manager || login.user)}`)}
    <h4>Project access</h4>
    ${info('These grants allow sign-in only. Publishing needs separate approval. Revoking blocks further access through this login. Sign out in your browser separately.')}
    ${projects.map(p => `<div class="secure-item" data-project="${text(p.id)}">
      <strong>${text(p.name)}</strong>
      ${grants.includes(p.id) ? `<span class="secure-status">Allowed</span>${btn('revoke', 'Revoke', '', 'sm')}` : btn('grant', 'Allow sign-in', 'plus', 'sm')}
    </div>`).join('') || info('Create a project to grant access.')}
    ${project && grants.includes(project.id) ? `<div class="secure-sub">
      ${login.manager ? info('Pause sharing in the project browser. Complete sign-in privately using your manager or an existing session. Verify the site and account before returning control.') :
        `${info(`Pair the matching tab in Browser for ${text(project.name)}. Check the site before filling. Review and submit the form yourself.`)}
        ${btn('fill', 'Fill paired tab', 'key-round', 'primary')}`}</div>` : ''}
    <div class="secure-row">${login.manager ? '' : btn('update', 'Change password')}${btn('delete', 'Delete login', 'trash-2')}</div>
    </section>`;
}
function list(reply) {
    const items = reply.logins || [];
    return `<div class="secure-row">
      ${btn('add', 'Add login', 'plus', 'primary')}${btn('external', 'External manager', 'puzzle')}${btn('import', 'Import CSV', 'file-up')}
    </div>
    ${items.length ? `<div class="secure-box">
      ${items.map(l => `<div class="secure-item" data-account="${text(l.id)}">
        <span class="secure-mark">${icon(l.manager ? 'puzzle' : 'key-round', 17)}</span>
        <div><strong>${text(l.label || l.site)}</strong>
        ${info([l.label ? text(l.site) : '', text(l.manager || l.user), `${l.projects?.length || 0} projects`].filter(Boolean).join(' · '))}</div>
        ${btn('access', 'Manage', 'chevron-right', 'sm')}</div>`).join('')}</div>` :
        `<div class="secure-empty">${icon('key-round', 24)}<h3>No saved logins</h3>${info('Add a login, pair a manager or import a selection. Each login starts with no project access.')}</div>`}
    <details><summary>Recent activity</summary>
      ${(reply.events || []).slice(-25).reverse().map(e => `<div class="secure-item"><span>${text(e.event)} ${text(e.login?.slice(0, 7))} ${text(e.project?.slice(0, 7))}</span><small>${new Date(e.time).toLocaleString()}</small></div>`).join('')}
    </details>`;
}
export async function renderVault(root, project, projects = []) {
    const page = document.createElement('div');
    page.className = 'secure-page';
    page.dataset.sensitive = '';
    root.replaceChildren(page);
    let data = null, mode = '', id = '', busy = false;
    let operationRevision = lockRevision;
    function erase() {
        page.replaceChildren();
        data = null;
        id = mode = '';
    }
    function draw(reply, next = '', selected = id) {
        if (reply.open && operationRevision !== lockRevision) {
            void lock(current);
            return;
        }
        if (!page.isConnected)
            return;
        data = reply;
        mode = next;
        id = selected;
        arm(view, reply);
        const login = reply.logins?.find(x => x.id === id);
        let html;
        if (!reply.open)
            html = welcome(reply.exists);
        else if (mode === 'add' || mode === 'external')
            html = addLogin(mode === 'external');
        else if (mode === 'import')
            html = importLogins(reply.preview);
        else if (mode === 'access' && login)
            html = access(login, project, projects);
        else if (mode === 'delete' && login)
            html = `<section class="secure-box"><h3>Delete this login?</h3>
      ${info(`Remove the login for ${text(login.site)} and all its project grants. Existing browser sessions stay signed in.`)}
      <form>${submitBar('Delete login')}</form></section>`;
        else if (mode === 'update')
            html = `<section class="secure-box"><h3>Change password</h3>
      ${info('Changing the saved password clears all project grants.')}
      <form autocomplete="off">${passwordField('New password')}${submitBar('Save password')}</form></section>`;
        else
            html = list(reply);
        page.innerHTML = `<div class="secure-title"><div><h1>Logins</h1>${info(reply.open ? 'Encrypted on this device · Locks after 5 minutes' : 'Manage project access to saved accounts.')}</div>
      ${reply.open ? btn('lock', 'Lock vault', 'lock-keyhole') : ''}</div>${html}<p class="secure-error" role="alert"></p>`;
        const all = page.querySelector('#select-fresh');
        if (all)
            all.onchange = () => page.querySelectorAll('input[name="rows"]:not([data-duplicate])').forEach(el => { el.checked = all.checked; });
    }
    const view = { element: page, erase, draw };
    current = view;
    const run = async (task) => {
        if (busy)
            return;
        busy = true;
        operationRevision = lockRevision;
        page.setAttribute('aria-busy', 'true');
        try {
            await task();
        }
        catch (err) {
            if (operationRevision !== lockRevision)
                return;
            const alert = page.querySelector('[role=alert]');
            if (alert)
                alert.textContent = problem(err);
            else
                page.textContent = problem(err);
        }
        finally {
            busy = false;
            page.removeAttribute('aria-busy');
        }
    };
    page.onclick = e => {
        if (!(e.target instanceof Element))
            return;
        const button = e.target.closest('button[data-op]');
        if (!button)
            return;
        run(async () => {
            if (!data)
                return;
            const op = button.dataset.op;
            switch (op) {
                case 'lock': return lock(view);
                case 'back': return draw(data.preview ? await action('discard') : data);
                case 'access': return draw(data, 'access', button.closest('[data-account]')?.dataset.account);
                case 'grant':
                case 'revoke':
                    return draw(await action(op, { projectId: button.closest('[data-project]')?.dataset.project, loginId: id }), 'access');
                case 'fill':
                    if (!project)
                        return;
                    await api('/api/browser/fill', { projectId: project.id, loginId: id });
                    toast('Check the paired tab and complete sign-in privately.');
                    return;
                default: draw(data, op);
            }
        });
    };
    page.onsubmit = e => {
        e.preventDefault();
        run(async () => {
            if (!(e.target instanceof HTMLFormElement) || !data)
                return;
            const form = e.target, fd = new FormData(form);
            if (!data.open) {
                if (!data.exists && fd.get('confirm') !== fd.get('passphrase'))
                    throw Error('The passphrases don’t match.');
                form.reset();
                return draw(await action(data.exists ? 'unlock' : 'create', { passphrase: fd.get('passphrase') }));
            }
            if (mode === 'import') {
                if (!data.preview) {
                    const file = fd.get('file');
                    if (!(file instanceof File))
                        throw Error('Choose a CSV export.');
                    if (file.size > 8 * 1024 * 1024)
                        throw Error('Choose a CSV under 8 MB.');
                    form.reset();
                    const csv = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
                    return draw(await action('preview', { csv }), 'import');
                }
                const replace = fd.getAll('replace').map(Number);
                const reply = await action('import', { previewId: data.preview.id, rows: [...fd.getAll('rows').map(Number), ...replace], replace });
                draw(reply);
                if (operationRevision !== lockRevision)
                    return;
                page.querySelector('.secure-title')?.insertAdjacentHTML('afterend', info(`Imported ${reply.imported}. Verify the logins, then remove the original CSV and any copies.`));
                return;
            }
            const op = mode === 'external' ? 'add' : mode;
            form.querySelectorAll('input[type=password]').forEach(input => { input.value = ''; });
            draw(await action(op, { ...Object.fromEntries(fd), loginId: id }));
        });
    };
    await run(async () => draw(decodeVault(await api(endpoint))));
    return () => {
        page.replaceChildren();
        if (data?.preview)
            action('discard').catch(() => { });
        data = null;
    };
}
