// Generated from src/web/social.ts by npm run generate.
import { api, esc, btn, modal, required as $, problem } from './ui.js';
import { isRecord } from './transport.js';
import { isDraftSite } from './media-contract.js';
const destinations = {
    linkedin: { name: 'LinkedIn', token: 'Member access token', requirements: 'Use a member token with OpenID profile access and permission to publish member posts. Only the text is shared.' },
    instagram: { name: 'Instagram', token: 'Facebook Page access token', requirements: 'Use Facebook Login for Business with a linked professional Instagram account and publishing permissions. Reels require a 3 second to 15 minute video up to 64 MiB.' }
};
const messages = {
    'needs-video': 'Instagram via API requires a completed workflow video. Use the browser for other formats.',
    disabled: 'API publishing is off for this project. Connect only to use your own developer credentials.',
    processing: 'Uploaded to Meta for processing. No public request has been sent. Wait about a minute between checks.',
    failed: 'Meta rejected the video or the upload expired. Check the file before staging it again.',
    unverified: 'The upload record or token changed. Review and upload this file again before publishing.',
    uncertain: 'Delivery is unconfirmed. Check the account directly. Harness has blocked repeat delivery of this content.',
    published: 'Published publicly. This content cannot be sent to the account again through Harness.'
};
function validResult(value, destination) {
    if (!isRecord(value) || !isRecord(value.account) || typeof value.account.id !== 'string' ||
        typeof value.account.name !== 'string' || typeof value.text !== 'string' || typeof value.status !== 'string' ||
        (value.account.page !== undefined && typeof value.account.page !== 'string') ||
        !['post', 'video', 'digest'].every(k => value[k] === undefined || typeof value[k] === 'string'))
        return false;
    if (!Object.hasOwn(messages, value.status) && value.status !== 'connected' && value.status !== 'ready')
        return false;
    if (value.action === undefined)
        return value.ticket === undefined;
    if (!value.account.id || typeof value.ticket !== 'string' || !value.ticket)
        return false;
    return value.action === 'stage' ? destination === 'instagram' && value.status === 'connected' :
        value.action === 'publish' && value.status === (destination === 'instagram' ? 'ready' : 'connected');
}
export async function openSocial(projectId, itemId, destination) {
    if (!isDraftSite(destination))
        return;
    const { name, token, requirements } = destinations[destination];
    const m = modal(name + ' via API', '<section data-sensitive><p role="status">Checking local settings…</p></section>', 560);
    const root = $('section', m);
    const call = (request) => api('/api/social', { projectId, itemId, destination, ...request });
    const active = () => root.isConnected && m.open;
    async function run(request) {
        const { action } = request;
        if (!active() || root.hasAttribute('aria-busy'))
            return;
        root.setAttribute('aria-busy', 'true');
        const note = $('[role=status]', root);
        for (const el of root.querySelectorAll('input, button'))
            el.disabled = true;
        note.textContent = action === 'publish' ? 'Requesting public delivery…' : action === 'stage' ? 'Uploading to Meta…' : 'Checking…';
        try {
            let s = await call(request);
            if (!active())
                return;
            if (action === 'connect' || action === 'disconnect')
                s = await call({ action: 'status' });
            if (!active())
                return;
            if (!validResult(s, destination))
                throw Error('Check the account and review the draft again.');
            render(s);
        }
        catch (error) {
            if (!active())
                return;
            root.innerHTML = `<p role="status">${esc(problem(error))}</p>
     ${action === 'publish' ? '<p class="hint">Check the delivery record and the account before taking further action.</p>' : ''}
     <footer class="actions">${btn('Check status', '', 'status')}</footer>`;
            $('[data-do=status]', root).onclick = () => run({ action: 'status' });
        }
        finally {
            root.removeAttribute('aria-busy');
        }
    }
    function render(s) {
        const { account: a, action } = s;
        const stage = action === 'stage', confirm = stage ? 'UPLOAD' : 'PUBLISH';
        const connected = !!a.id;
        const canPrepare = connected && ['connected', 'processing', 'failed', 'unverified'].includes(s.status);
        const label = stage ? 'Upload to Meta' : 'Publish publicly';
        const scope = destination === 'linkedin' ? 'Public member post · Text only' : 'Public Reel · Visible on your profile';
        root.innerHTML = `
   ${connected ? `<div class="line"><strong><bdi>${esc(a.name)}</bdi></strong>${btn('Disconnect', '', 'disconnect', 'btn sm')}</div>
     <p class="hint">${name} ID ${esc(a.id)}${a.page ? ' · Page ' + esc(a.page) : ''}</p>` : ''}
   <p role="status" class="hint">${esc(s.status === 'connected' || s.status === 'ready' ? '' : messages[s.status])}</p>
   ${s.post ? `<p>Receipt <code>${esc(s.post)}</code></p>` : ''}
   ${action ? `<p><strong>${stage ? 'Stage this Reel and caption at Meta' : scope}</strong></p>
     <p class="hint">${stage ? 'The upload goes to Meta now. Publishing requires a second approval.' : 'Anyone can see this post. Check the account and the exact copy before you publish.'}</p>` : ''}
   ${s.video ? `<video style="width:100%;max-height:36vh" aria-label="Reel preview" controls preload="metadata" src="${esc(s.video)}"></video>
     <details class="hint"><summary>Video fingerprint</summary>SHA-256 ${esc(s.digest)}</details>` : ''}
   <article class="job"><small>${destination === 'instagram' ? 'Caption' : 'Post text'}</small>
    <div dir="auto" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(s.text)}</div></article>
   ${!connected && s.status === 'disabled' ? `<p class="hint">${requirements} Your token is stored in the device keychain for this project and sent only to ${destination === 'instagram' ? 'Meta' : 'LinkedIn'}.</p>
     <label class="field">${token}<input type="password" autocomplete="off" spellcheck="false" maxlength="8192" data-token></label>
     <footer class="actions">${btn('Verify and connect', '', 'connect', 'btn primary')}</footer>` : ''}
   ${action ? `<label class="field">Type ${confirm} to confirm for <bdi>${esc(a.name)}</bdi>
    <input autocomplete="off" spellcheck="false" data-confirm></label>
    <footer class="actions">${btn('Cancel', '', 'status')}${btn(label, '', action, 'btn primary')}</footer>` : ''}
   ${canPrepare && !action ? `<footer class="actions">${btn(s.status === 'processing' ? 'Check processing' : destination === 'instagram' ? 'Review upload' : 'Review public post', '', 'prepare', 'btn primary')}</footer>` : ''}`;
        m.scrollTop = 0;
        if (action) {
            const input = $('[data-confirm]', root), submit = $('[data-do=' + action + ']', root);
            submit.disabled = true;
            input.oninput = () => { submit.disabled = input.value !== confirm; };
        }
        for (const button of root.querySelectorAll('[data-do]')) {
            button.onclick = () => {
                const intent = button.dataset.do;
                if (intent === 'connect') {
                    const field = $('[data-token]', root), value = field.value.trim();
                    field.value = '';
                    return run({ action: intent, token: value });
                }
                if (action && intent === action) {
                    const field = $('[data-confirm]', root), value = field.value;
                    field.value = '';
                    return run({ action, ticket: s.ticket, confirm: value });
                }
                if (intent === 'status' || intent === 'prepare' || intent === 'disconnect')
                    return run({ action: intent });
                return;
            };
        }
    }
    await run({ action: 'status' });
}
