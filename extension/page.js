// Generated from src/extension/page.ts by npm run generate.
"use strict";
// These functions run in an isolated world in the main frame of a single,
// user-selected document. They never run code received over the socket.
function identifyPage() {
    if (window !== window.top || document.hidden)
        return null;
    return location.origin;
}
function previewPage(origin, mode) {
    if (window !== window.top || location.origin !== origin || document.hidden)
        return null;
    const local = /^(localhost|127(?:\.\d+){3}|\[::1\])$/i.test(location.hostname);
    const privateRoute = /(?:log[\s_-]?in|sign[\s_-]?(in|up)|password|recovery|checkout|payments?|auth|token|secret|challenge|verif|one[\s_-]?time|[?&](?:code|key|session)=)/i;
    const sensitive = 'input[type=password],input[autocomplete*="password" i],input[autocomplete*="one-time-code" i],input[autocomplete*="cc-" i],input[name*="otp" i],input[name*="passcode" i],input[name*="token" i],input[name*="secret" i],input[name*="cvv" i]';
    if (privateRoute.test(location.pathname + location.search + location.hash) ||
        document.querySelector(sensitive) || document.designMode === 'on')
        return null;
    if (mode === 'layout') {
        if (!local)
            return null;
        // These are structural checks only. Never send HTML, field values, URLs
        // or text. A missing-label candidate still needs a human review.
        const count = (selector) => {
            const n = document.querySelectorAll(selector).length;
            return n > 999 ? '999+' : n;
        };
        const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
        return [
            'Local layout checks',
            'Horizontal overflow · ' + (overflow ? 'yes' : 'no'),
            'Main landmarks · ' + count('main,[role=main]'),
            'Top-level headings · ' + count('h1'),
            'Images missing alt attributes · ' + count('img:not([alt])'),
            'Empty links without labels · ' + count('a[href]:empty:not([aria-label]):not([aria-labelledby])'),
            'Empty buttons without labels · ' + count('button:empty:not([aria-label]):not([aria-labelledby])')
        ].join('\n');
    }
    if (mode !== 'selection' && mode !== 'page')
        return null;
    let range;
    if (mode === 'selection') {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount !== 1 || selection.isCollapsed)
            return null;
        range = selection.getRangeAt(0);
    }
    const excluded = 'input,textarea,button,form,label,select,option,output,details:not([open]),[contenteditable],[role=textbox],[role=combobox],[role=searchbox],[role=spinbutton],[aria-hidden=true],[hidden],[inert],[data-private],script,template,noscript,style,iframe,object,embed,canvas,svg,pre,code,kbd,samp';
    const privateName = /pass(word|code|phrase)|secret|session|cookie|token|authenticat|backup[-_ ]?code|recovery|credit[-_ ]?card|api[-_ ]?key|\botp\b|\bcvv\b/i;
    if (!document.body || document.body.matches(excluded))
        return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            if (range && !range.intersectsNode(node))
                return NodeFilter.FILTER_REJECT;
            if (node.nodeType === Node.TEXT_NODE)
                return NodeFilter.FILTER_ACCEPT;
            if (!(node instanceof Element) || node.matches(excluded) || privateName.test(node.id + ' ' + node.className))
                return NodeFilter.FILTER_REJECT;
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0 ||
                style.contentVisibility === 'hidden' || 'webkitTextSecurity' in style && style.webkitTextSecurity && style.webkitTextSecurity !== 'none')
                return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_SKIP;
        }
    });
    let result = '', visited = 0;
    const visible = document.createRange();
    for (let node; (node = walker.nextNode()) && visited++ < 10000;) {
        visible.selectNodeContents(node);
        if (node === range?.startContainer)
            visible.setStart(node, range.startOffset);
        if (node === range?.endContainer)
            visible.setEnd(node, range.endOffset);
        const rect = visible.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1 || rect.right < 0 || rect.left > innerWidth ||
            rect.bottom < 0 || rect.top > innerHeight)
            continue;
        const part = visible.toString().replace(/\s+/gu, ' ').trim();
        if (!part)
            continue;
        result += (result ? ' ' : '') + part;
        if (result.length >= 2200)
            break;
    }
    // Fail closed if a sampled passage looks private, even before it reaches
    // the extension popup. The host independently checks the approved excerpt.
    const risky = /password|passphrase|passcode|recovery|verification|authenticat|one[ -]?time|api[ _-]?key|access[ _-]?token|private[ _-]?key|authorization|bearer|secret|session|cookie|otpauth|\b(otp|pin|cvv|cvc|token|totp|security code|backup code)\b|https?:\/\/|[a-z0-9_+/=-]{24,}|\p{N}{4,}|(?:\p{N}[ -]?){6,}|[a-f0-9]{8}-[a-f0-9]{4}-|[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/iu;
    if (!result || risky.test(result.normalize('NFKC')))
        return null;
    return Array.from(result).slice(0, 2000).join('');
}
function privateFill(origin, username, password) {
    if (window !== window.top || location.origin !== origin || document.hidden ||
        !window.isSecureContext || location.protocol !== 'https:' || !username || !password)
        return false;
    const usable = (el) => {
        if (el.disabled || el.readOnly || el.matches(':disabled') || el.closest('[hidden],[inert],[aria-hidden=true]'))
            return false;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.top < 0 || r.left < 0 || r.right > innerWidth || r.bottom > innerHeight)
            return false;
        for (let n = el; n; n = n.parentElement) {
            const style = getComputedStyle(n);
            if (style.visibility !== 'visible' || Number(style.opacity) < .1 || style.display === 'none')
                return false;
        }
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
    };
    const fields = document.querySelectorAll('input[type=password]');
    if (fields.length !== 1)
        return false;
    const pw = fields[0], form = pw?.form;
    if (!pw || !form || !usable(pw) || pw.value || /new-password|one-time-code/.test(pw.autocomplete))
        return false;
    const names = Array.from(form.elements).filter((n) => n instanceof HTMLInputElement &&
        ['email', 'text', 'tel'].includes(n.type) && !n.matches('[autocomplete*="one-time-code" i],[autocomplete*="cc-" i]'));
    const name = names[0];
    if (names.length !== 1 || !name || !usable(name))
        return false;
    const valid = () => {
        if (!name.isConnected || !pw.isConnected || pw.type !== 'password' || pw.form !== form || name.form !== form ||
            (name.value && name.value !== username) || document.hidden || location.origin !== origin)
            return false;
        // Reject forms posting to a different site, leaking through GET or
        // overriding the destination with a submit button.
        const action = new URL(form.getAttribute('action') || location.href, document.baseURI);
        if (action.origin !== origin || action.username || action.password ||
            form.getAttribute('method')?.toLowerCase() !== 'post')
            return false;
        return !Array.from(form.elements).some(n => n.hasAttribute('formaction') || n.hasAttribute('formmethod'));
    };
    if (!valid())
        return false;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!set)
        return false;
    if (!name.value) {
        set.call(name, username);
        name.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (!valid() || name.value !== username || !usable(pw) || pw.value)
        return false;
    set.call(pw, password);
    pw.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}
// Sole entry point for local agent requests. The entire result is a fixed
// object of bounded counts and booleans. No DOM text or values are read.
function localLayout(origin, operation, until) {
    if (window !== window.top || location.origin !== origin || document.hidden ||
        !/^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(location.hostname) ||
        !['http:', 'https:'].includes(location.protocol) ||
        !['inspect', 'scroll-up', 'scroll-down'].includes(operation) ||
        !Number.isSafeInteger(until) || Date.now() >= until)
        return null;
    const route = decodeURIComponent(location.pathname + location.search + location.hash);
    if (/log[-_ ]?in|sign[-_ ]?(in|up)|password|account|recover|auth|checkout|payment|billing|secret|token|challenge|verif|one[-_ ]?time|[?&](?:code|key|session)=/i.test(route))
        return null;
    if (document.designMode === 'on' || document.querySelector([
        'iframe', 'object', 'embed', '[data-sensitive]', '[data-private]', 'input[type=password]',
        'input[type=email]', 'input[autocomplete*="username" i]', 'input[autocomplete*="password" i]',
        'input[autocomplete*="one-time-code" i]', 'input[autocomplete*="cc-" i]',
        'input[name*="otp" i]', 'input[name*="token" i]', 'input[name*="secret" i]',
        'input[name*="pin" i]', 'input[name*="pass" i]', 'input[name*="login" i]',
        'form[action*="auth" i]', 'form[action*="login" i]', 'form[action*="signin" i]'
    ].join(',')))
        return null;
    const before = window.scrollY;
    if (operation !== 'inspect') {
        const step = Math.max(1, Math.floor(innerHeight * .8));
        window.scrollBy({ top: operation === 'scroll-up' ? -step : step, behavior: 'instant' });
    }
    const count = (selector) => Math.min(999, document.querySelectorAll(selector).length);
    const root = document.documentElement;
    return {
        width: innerWidth, height: innerHeight, overflow: root.scrollWidth > root.clientWidth + 1,
        mains: count('main,[role=main]'), headings: count('h1'),
        missingAlt: count('img:not([alt])'),
        emptyLinks: count('a[href]:empty:not([aria-label]):not([aria-labelledby])'),
        emptyButtons: count('button:empty:not([aria-label]):not([aria-labelledby])'),
        moved: window.scrollY !== before, atTop: window.scrollY <= 0,
        atBottom: window.scrollY + innerHeight >= root.scrollHeight - 1
    };
}
