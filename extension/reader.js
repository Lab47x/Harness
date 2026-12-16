// Generated from src/extension/reader.ts by npm run generate.
"use strict";
// Injected as a standalone function into the original isolated world.
// Page controls are never clicked. Only headings, native disclosures and
// public article paths observed in the preceding report are addressable.
function readerStep(origin, command, grant, until, links) {
    const key = Symbol.for('Harness.Reader.v1');
    const isolated = globalThis;
    const current = isolated[key];
    const local = /^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(location.hostname);
    const privateSite = /(^|\.)(accounts?|admin|auth|banking|billing|checkout|console|dashboard|drive|inbox|login|mail|payments?|secure|studio|vault|wallet|webmail)\./i;
    const privatePath = /(account|admin|auth|billing|cart|challenge|checkout|confirm|delete|draft|download|inbox|invite|login|logout|message|oauth|password|payment|private|profile|purchase|recover|remove|reset|secret|session|settings|signin|signout|signup|subscribe|token|unsubscribe|upload|verify|wallet)/i;
    const risky = /password|passphrase|passcode|recovery|verification|authenticat|one[ -]?time|api[ _-]?key|access[ _-]?token|private[ _-]?key|authorization|bearer|secret|session|cookie|otpauth|\b(otp|pin|cvv|cvc|token|totp|security code|backup code)\b|https?:\/\/|@|[a-z0-9_+/=-]{24,}|\p{N}{4,}|(?:\p{N}[ -]?){6,}|[a-f0-9]{8}-[a-f0-9]{4}-|[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/iu;
    const sensitive = [
        'input[type=password]', 'input[type=email]', 'input[autocomplete*="username" i]',
        'input[autocomplete*="password" i]', 'input[autocomplete*="one-time-code" i]',
        'input[autocomplete*="cc-" i]', 'input[name*="otp" i]', 'input[name*="token" i]',
        'input[name*="secret" i]', 'input[name*="pass" i]', 'input[name*="login" i]',
        'form[action*="auth" i]', 'form[action*="login" i]', 'form[action*="signin" i]',
        '[data-private]', '[data-sensitive]', 'iframe[src*="signin"]', 'iframe[src*="captcha"]'
    ].join(',');
    const blocked = 'form,input,button,select,textarea,output,option,label,[contenteditable],[role=textbox],[role=combobox],[role=searchbox],[aria-hidden=true],[hidden],[inert],script,style,template,pre,code,canvas,svg,iframe,object,embed,dialog';
    const privateName = /pass(word|code|phrase)|secret|session|cookie|token|authenticat|backup[-_ ]?code|recovery|credit[-_ ]?card|api[-_ ]?key|\botp\b|\bcvv\b/i;
    const valid = () => window === window.top && location.origin === origin && !document.hidden &&
        document.body && document.designMode !== 'on' && !('username' in location && location.username) && !('password' in location && location.password) &&
        !location.search && !location.hash && Number.isSafeInteger(until) && Date.now() < until &&
        (local ? !links : location.protocol === 'https:' && !location.port && !privateSite.test(location.hostname)) &&
        !location.pathname.includes('%') && !privatePath.test(location.pathname.replace(/[-_ ]/g, '')) &&
        !document.querySelector(sensitive);
    if (!valid() || typeof command !== 'string' || !grant)
        return null;
    // Keep account signals inside this document. Never forward account labels.
    const account = '[data-account-id],[aria-label*="account" i],[aria-label*="profile" i],img[alt*="avatar" i]';
    const identity = () => JSON.stringify(Array.from(document.querySelectorAll(account))
        .slice(0, 16).map(el => ['aria-label', 'data-account-id', 'alt', 'title', 'src'].map(k => el.getAttribute(k))));
    if (command === 'probe') {
        isolated[key] = { grant, href: location.href, identity: identity(), actions: [], links };
        return { safe: true };
    }
    const authorised = () => valid() && current && current === isolated[key] &&
        current.grant === grant && current.href === location.href && current.links === links && identity() === current.identity;
    if (!current || !authorised())
        return null;
    const onScreen = (r) => r.width >= 1 && r.height >= 1 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
    const eligible = (el) => {
        if (!el?.isConnected || el.closest(blocked + ',' + account))
            return false;
        let depth = 0;
        for (let n = el; n; n = n.parentElement) {
            if (++depth > 64)
                return false;
            if (n.matches('details:not([open])') && !n.querySelector(':scope > summary')?.contains(el))
                return false;
            if (privateName.test(n.id + ' ' + n.className))
                return false;
            const style = getComputedStyle(n);
            if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) < .15 ||
                style.contentVisibility === 'hidden' || 'webkitTextSecurity' in style && style.webkitTextSecurity && style.webkitTextSecurity !== 'none')
                return false;
        }
        return true;
    };
    const clean = (raw) => {
        if (raw.length > 8192)
            return '';
        const text = raw.normalize('NFKC').replace(/\s+/gu, ' ').trim();
        return text && !risky.test(text) ? text : '';
    };
    const articlePath = (el) => {
        if (!links || local || !(el instanceof HTMLAnchorElement) || el.hasAttribute('download') || el.hasAttribute('ping'))
            return '';
        let u;
        try {
            u = new URL(el.href);
        }
        catch {
            return '';
        }
        const path = u.pathname;
        return u.origin === origin && !u.search && !u.hash && !u.username && !u.password && path.length <= 220 &&
            /^\/[a-zA-Z0-9_-]{1,64}(\/[a-zA-Z0-9_-]{1,64}){0,6}\/?$/.test(path) &&
            !privatePath.test(path.replace(/[-_]/g, '')) && !risky.test(path) ? path : '';
    };
    const content = (node) => {
        if (!node?.isConnected || !eligible(node.parentElement))
            return '';
        const range = document.createRange();
        range.selectNodeContents(node);
        const bounds = range.getBoundingClientRect();
        if (bounds.width < 1 || bounds.height < 1)
            return '';
        return clean(node.textContent ?? '');
    };
    const catalogued = (obj) => {
        const { el, node, kind, path, text } = obj;
        if (!eligible(el) || !el.contains(node) || content(node) !== text)
            return false;
        if (kind === 'expand')
            return el.matches('details:not([open]) > summary') && el.parentElement === obj.parent;
        if (kind === 'follow')
            return el.matches('a[href]') && articlePath(el) === path;
        return kind === 'jump' && el.matches('h1,h2,h3,h4');
    };
    const numbered = command.match(/^(jump|expand|follow) ([1-9]|1[0-2])$/);
    const find = command.match(/^find ([\p{L}\p{N}][\p{L}\p{M}\p{N} '.,-]{0,59})$/u);
    if (numbered) {
        const obj = current.actions[Number(numbered[2]) - 1];
        if (!obj || obj.kind !== numbered[1] || !catalogued(obj) || !authorised())
            return null;
        if (obj.kind === 'follow')
            return { path: obj.path };
        if (obj.kind === 'expand') {
            if (!(obj.parent instanceof HTMLDetailsElement))
                return null;
            obj.parent.open = true;
        }
        obj.el.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    else if (command === 'scroll-up' || command === 'scroll-down') {
        const step = Math.max(1, Math.floor(innerHeight * .8));
        window.scrollBy({ top: command === 'scroll-up' ? -step : step, behavior: 'instant' });
    }
    else if (command !== 'read' && (!find?.[1] || !clean(find[1])))
        return null;
    if (!authorised())
        return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const lines = [], actions = [], seen = new Set();
    let size = 0, found = !find;
    for (let n = 0; n < 2500; n++) {
        const node = walker.nextNode();
        if (!node)
            break;
        if (!node.textContent?.trim())
            continue;
        const text = content(node);
        if (!text)
            continue;
        const el = node.parentElement;
        if (!el)
            continue;
        if (!found && find?.[1] && text.toLowerCase().includes(find[1].toLowerCase())) {
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            if (!authorised())
                return null;
            found = true;
        }
        if (!found)
            continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const visible = onScreen(range.getBoundingClientRect());
        const control = el.closest('h1,h2,h3,h4,details:not([open]) > summary,a[href]');
        if (control && !seen.has(control) && actions.length < 12 && text.length <= 120) {
            const kind = control.matches('a') ? 'follow' : control.matches('summary') ? 'expand' : 'jump';
            const path = kind === 'follow' ? articlePath(control) : '';
            if (kind === 'jump' || visible && (kind === 'expand' || path)) {
                actions.push({ kind, path, text, el: control, node, parent: control.parentElement });
                seen.add(control);
            }
        }
        if (visible && size < 1100) {
            const part = text.slice(0, Math.min(360, 1100 - size));
            lines.push(part);
            size += part.length + 1;
        }
        if (size >= 1100 && actions.length >= 12)
            break;
    }
    if (!authorised())
        return null;
    current.actions = actions;
    const list = actions.map((a, i) => a.kind + ' ' + (i + 1) + ' · ' + a.text.slice(0, 48)).join('\n');
    const text = (lines.join(' ') || (found ? 'No readable text in this view.' : 'No match in the inspected text.')) + (list ? '\n' + list : '');
    return risky.test(text.replace(/\n/g, ' ')) ? null : { text };
}
// Forget the isolated world's references to the last action list and labels.
// Never clear a newer approval if the teardown runs after a fresh grant.
function forgetReader(grant) {
    const key = Symbol.for('Harness.Reader.v1');
    const isolated = globalThis;
    if (isolated[key]?.grant === grant)
        delete isolated[key];
}
