// Generated from src/web/image-settings.ts by npm run generate.
import { btn, ib, esc, modal, closeModal, toast, options, foot, required as $, problem } from './ui.js';
import { isImageKind } from './media-contract.js';
const types = [['openai', 'OpenAI'], ['local', 'Local server'], ['compatible', 'Compatible HTTPS']];
const defaults = {
    openai: 'https://api.openai.com/v1',
    local: 'http://127.0.0.1:8080/v1',
    compatible: ''
};
export function imageRouteLabel(state) {
    const eligible = state.imageProviders.filter(p => p.enabled && (!state.imageLocalOnly || p.kind === 'local') &&
        (!p.maxRequests || p.maxRequests > p.used) && (p.kind === 'local' || p.hasKey));
    const first = eligible[0];
    if (!first)
        return 'Choose an image provider';
    const label = first.kind === 'openai' ? 'OpenAI' : first.kind === 'local' ? 'Local server' : 'Compatible HTTPS';
    return label + (eligible.length > 1 ? ' + ' + (eligible.length - 1) + ' fallback' + (eligible.length > 2 ? 's' : '') : '');
}
export function openImageSettings(state, post, saved) {
    const m = modal('Image providers', `<form data-sensitive autocomplete="off">
   <p class="hint">Each enabled provider can receive your prompt and reference images. Harness tries them in the order shown. An uncertain response stops the request. Remote services may charge.</p>
   ${state.imageLocalOnly ? '<p class="hint">Local models only is on. Remote entries are skipped.</p>' : ''}
   <div data-image-list></div>
   <div class="line">${btn('Add provider', 'plus', 'add-image', 'btn sm')}<span class="hint">Up to eight · 0 requests means unlimited</span></div>
   <p class="hint">Use a base URL such as https://example.org/v1. Compatible servers need the OpenAI image generations and edits routes with a base64 PNG response. Keys stay in the system keychain. Removing a connection or changing its server removes its saved key.</p>
   <p class="secure-error" role="alert"></p>${foot('Save image providers')}
 </form>`, 600);
    const form = $('form', m), list = $('[data-image-list]', form), add = $('[data-do=add-image]', form);
    function numberRows() {
        const rows = [...list.children];
        add.disabled = rows.length >= 8;
        rows.forEach((row, i) => {
            $('strong', row).textContent = 'Provider ' + (i + 1);
            $('[data-do=image-up]', row).disabled = i === 0;
            $('[data-do=image-down]', row).disabled = i === rows.length - 1;
            $('[data-do=image-remove]', row).disabled = rows.length === 1;
        });
    }
    function append(p) {
        const row = document.createElement('section');
        row.dataset.provider = p.id || '';
        row.style.cssText = 'border-top:1px solid var(--line);margin:12px 0;padding:12px 0';
        row.innerHTML = `<div class="line">
    <strong></strong><label class="checkrow"><input name="enabled" type="checkbox" ${p.enabled ? 'checked' : ''}> Enabled</label>
    <span class="space"></span>${ib('Move earlier', 'arrow-up', 'image-up')}${ib('Move later', 'arrow-down', 'image-down')}${ib('Remove provider', 'trash-2', 'image-remove')}
   </div>
   <div class="line"><label class="field" style="flex:1">Connection<select name="kind">${options(types, p.kind)}</select></label>
    <label class="field" style="flex:1">Model ID<input name="model" maxlength="180" required value="${esc(p.model)}"></label></div>
   <label class="field" data-url>Server base URL<input type="url" required name="url" spellcheck="false" value="${esc(p.url)}"></label>
   <div class="line">
    <label class="field" style="flex:2">API key<input type="password" autocomplete="new-password" name="key"></label>
    <label class="field" style="flex:1">Request limit · ${Number(p.used) || 0} used<input type="number" name="cap" required min="0" step="1" value="${Number(p.maxRequests) || 0}"></label>
   </div>
   <label data-clear><input type="checkbox" name="clear"> Remove saved key</label>`;
        const kind = $('[name=kind]', row), url = $('[name=url]', row), key = $('[name=key]', row), clear = $('[name=clear]', row);
        const sync = () => {
            const builtIn = kind.value === 'openai';
            $('[data-url]', row).style.display = builtIn ? 'none' : '';
            url.disabled = builtIn;
            const existing = p.hasKey && kind.value === p.kind && url.value === p.url;
            $('[data-clear]', row).hidden = !existing;
            if (!existing)
                clear.checked = false;
            key.placeholder = existing && !clear.checked ? 'Saved in keychain' : kind.value === 'local' ? 'Optional' : 'Required when enabled';
        };
        kind.onchange = () => {
            if (!isImageKind(kind.value))
                return;
            url.value = defaults[kind.value];
            key.value = '';
            sync();
        };
        url.oninput = () => { key.value = ''; sync(); };
        clear.onchange = () => { key.value = ''; sync(); };
        key.oninput = () => { clear.checked = false; sync(); };
        $('[data-do=image-up]', row).onclick = () => { list.insertBefore(row, row.previousElementSibling); numberRows(); };
        $('[data-do=image-down]', row).onclick = () => { if (row.nextElementSibling)
            list.insertBefore(row.nextElementSibling, row); numberRows(); };
        $('[data-do=image-remove]', row).onclick = () => { row.remove(); numberRows(); };
        list.append(row);
        sync();
        numberRows();
        return row;
    }
    state.imageProviders.forEach(append);
    add.onclick = () => { const row = append({ kind: 'local', url: defaults.local, model: '', enabled: true }); $('[name=model]', row).focus(); };
    form.onsubmit = async (e) => {
        e.preventDefault();
        const save = $('[type=submit]', form);
        if (save.disabled)
            return;
        const imageProviders = [...list.children].map(row => {
            const field = (name) => $('[name=' + name + ']', row);
            const kind = $('[name=kind]', row).value;
            if (!isImageKind(kind))
                throw Error('Unknown image provider.');
            return { id: row.getAttribute('data-provider') || '', kind, url: field('url').value,
                model: field('model').value, key: field('key').value, enabled: field('enabled').checked,
                clearKey: field('clear').checked, maxRequests: Number(field('cap').value) };
        });
        save.disabled = true;
        const report = $('[role=alert]', form);
        report.textContent = '';
        try {
            const next = await post({ action: 'settings', imageProviders });
            if (!form.isConnected)
                return saved(next);
            closeModal();
            saved(next);
            toast('Image providers saved');
        }
        catch (err) {
            report.textContent = problem(err);
        }
        finally {
            save.disabled = false;
        }
    };
}
