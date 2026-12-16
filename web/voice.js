// Generated from src/web/voice.ts by npm run generate.
import { cleanSpeech } from './voice-text.js';
import { api, flag, record, stringValue } from './transport.js';
import { control, icon, esc, problem, required, toast } from './ui.js';
export { cleanSpeech };
function cleanupMode(value) {
    if (value === 'verbatim' || value === 'light' || value === 'smart')
        return value;
    throw Error('Unexpected dictation cleanup mode.');
}
function connections(value) {
    return new Map(Object.entries(record(value)).map(([id, name]) => [id, stringValue(name)]));
}
function voiceStatus(value) {
    const s = record(value), c = record(s.config), p = record(s.project);
    return {
        config: {
            model: stringValue(c.model), language: stringValue(c.language), preferred: stringValue(c.preferred),
            cleanup: cleanupMode(c.cleanup), literal: flag(c.literal), hold: stringValue(c.hold), toggle: stringValue(c.toggle),
            dictionary: stringValue(c.dictionary), snippets: stringValue(c.snippets)
        },
        project: {
            provider: stringValue(p.provider), editor: stringValue(p.editor),
            dictionary: stringValue(p.dictionary), snippets: stringValue(p.snippets)
        },
        installed: flag(s.installed), native: flag(s.native), enginePath: stringValue(s.enginePath),
        selectedEngine: flag(s.selectedEngine), modelReady: flag(s.modelReady), localOnly: flag(s.localOnly),
        providers: connections(s.providers), editors: connections(s.editors)
    };
}
const endpoint = '/api/voice';
async function settings(id, change) {
    const value = change
        ? await api(endpoint, { ...change, projectId: id })
        : await api(`${endpoint}?projectId=${encodeURIComponent(id)}`);
    const state = voiceStatus(value);
    if (!id && (!state.localOnly || state.project.provider || state.providers.size || state.project.editor)) {
        throw Error('Personal dictation requires on-device speech.');
    }
    return state;
}
async function requestText(projectId, request, signal) {
    const reply = record(await api(endpoint, { ...request, projectId }, signal));
    return stringValue(reply.text);
}
const languages = 'auto en-GB en-US en-AU en fr fr-CA es es-MX de it pt-BR pt-PT ar he fa ur zh ja ko hi ta te tr nl pl uk ru bn id vi sv no da fi el cs hu ro th sw cy'.split(' ');
const defaultKeys = { hold: 'Ctrl+Shift+Space', toggle: 'Alt+Shift+D' };
const txt = (x) => esc(String(x ?? ''));
const opt = (value, label, selected) => `<option value="${txt(value)}"${value === selected ? ' selected' : ''}>${txt(label)}</option>`;
const button = (action, label, glyph = '', style = '') => `<button type="button" class="btn sm ${style}" data-speech="${action}">${glyph ? icon(glyph, 14) : ''}${label}</button>`;
const sensitive = '[data-sensitive], [data-no-voice], [inert], form:has(input[type="password"])';
const sensitiveName = /(pass(word|phrase|code)?|secret|token|api[-_ ]?key|private[-_ ]?key|cc-|card|cvc|cvv|payment|one.time|otp|pin.code|recovery|sign.in|log.in|authenticat|import)/i;
const privateScreen = () => document.hidden || !!document.querySelector('[data-sensitive],input[type="password"]:not([hidden])');
// Reviews and schedules can select another project without changing the shell.
// An explicitly empty scope uses only the on-device Personal settings.
const personal = { id: '', name: 'Personal' };
function voiceProject(field) {
    const scope = field.closest('[data-voice-project]');
    if (!scope)
        return window.currentProject ?? personal;
    const id = scope.dataset.voiceProject;
    return id ? { id, name: scope.dataset.voiceProjectName || id } : personal;
}
function canDictate(el) {
    if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement))
        return false;
    if (el.disabled || el.readOnly || el.closest(sensitive))
        return false;
    if (el.tagName === 'INPUT' && !['text', 'search', 'url', 'tel'].includes(el.type))
        return false;
    return !sensitiveName.test([el.name, el.id, el.autocomplete, el.placeholder, el.getAttribute('aria-label')].join(' '));
}
function langName(code) {
    if (code === 'auto')
        return 'Detect automatically';
    try {
        return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
    }
    catch {
        return code;
    }
}
function langOptions(c, full = false) {
    const preferred = c.preferred.split(',').map(x => x.trim()).filter(x => /^[a-z]{2,3}(-[A-Z]{2})?$/.test(x));
    return [...new Set(['auto', ...preferred, c.language, ...(full ? languages : [])])].map(x => opt(x, langName(x), c.language)).join('');
}
function shortcut(e) {
    const key = e.code.replace(/^(Key|Digit)/, '');
    if (!/^(Space|[A-Z0-9]|F\d+)$/.test(key) || !(e.ctrlKey || e.altKey || e.metaKey))
        return '';
    return [e.ctrlKey && 'Ctrl', e.metaKey && 'Meta', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}
let bound = false, keys = defaultKeys;
let mic;
let last = null;
let active = null;
let edit = null;
const drafts = [];
function ownsField({ field, id }) {
    return field.isConnected && voiceProject(field).id === id && canDictate(field);
}
function canRecord(s) {
    const dialog = document.querySelector('dialog[open]');
    return (!dialog || dialog.contains(s.field)) && s.bar.isConnected && document.hasFocus() && !privateScreen() && ownsField(s);
}
function clearEdit() {
    edit?.abort.abort();
    edit?.el.remove();
    edit = null;
}
function resetVoice() {
    stop(true);
    clearEdit();
    drafts.length = 0;
    last = null;
    mic?.remove();
}
export async function initVoice() {
    if (!bound) {
        bound = true;
        let previousTick = Date.now();
        const resumeCheck = () => {
            const now = Date.now();
            if (now - previousTick > 15000 || now < previousTick) {
                stop(true);
                clearEdit();
                window.dispatchEvent(new Event('harness-suspended'));
            }
            previousTick = now;
        };
        setInterval(resumeCheck, 3000);
        window.addEventListener('focus', resumeCheck, true);
        document.addEventListener('keydown', resumeCheck, true);
        mic = document.createElement('button');
        mic.type = 'button';
        mic.className = 'voice-launch icon-btn';
        mic.dataset.voice = '';
        mic.title = 'Dictate into this field';
        mic.setAttribute('aria-label', mic.title);
        mic.innerHTML = icon('mic', 16);
        mic.onclick = toggleVoice;
        document.addEventListener('focusin', e => {
            if (!(e.target instanceof Element))
                return;
            if (privateScreen() || e.target.closest('[data-sensitive]')) {
                last = null;
                mic?.remove();
                stop(true);
                clearEdit();
                return;
            }
            if (canDictate(e.target)) {
                if (active && active.phase.name !== 'transcribe' && voiceProject(e.target).id !== active.id)
                    stop(true);
                last = e.target;
                if (!active)
                    placeMic();
            }
            else if (!e.target.closest('[data-voice],.voice-strip'))
                mic?.remove();
        });
        document.addEventListener('pointerdown', e => {
            if (e.target instanceof Element && e.target.closest('[data-voice]'))
                e.preventDefault();
        }, true);
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && active) {
                e.preventDefault();
                e.stopPropagation();
                stop(true);
                return;
            }
            if (!canDictate(e.target) || privateScreen() || e.target.dataset.shortcut)
                return;
            const code = shortcut(e);
            if (!code || (code !== keys.hold && code !== keys.toggle))
                return;
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat)
                return;
            if (code === keys.hold) {
                if (!active)
                    start(e.target, e.code);
            }
            else
                toggleVoice();
        }, true);
        document.addEventListener('keyup', e => {
            if (active?.key && (e.code === active.key || /^(Alt|Meta|Control|Shift)/.test(e.code)))
                stop();
        }, true);
        document.addEventListener('visibilitychange', () => { if (document.hidden) {
            stop(true);
            clearEdit();
            mic?.remove();
        } });
        window.addEventListener('blur', () => { if (active && active.phase.name !== 'transcribe')
            stop(true); });
        window.addEventListener('resize', placeMic);
        document.addEventListener('scroll', placeMic, true);
        new MutationObserver(() => {
            if ((active || last || edit) && privateScreen()) {
                stop(true);
                clearEdit();
                last = null;
                mic?.remove();
            }
            else {
                if (last && (!last.isConnected || !canDictate(last)))
                    mic?.remove();
                if (edit && !ownsField(edit))
                    clearEdit();
                if (active && active.phase.name !== 'transcribe' && !canRecord(active))
                    stop(true);
            }
        }).observe(document.body, { childList: true, subtree: true, attributeFilter: ['data-voice-project', 'data-no-voice', 'data-sensitive', 'open'] });
    }
    resetVoice();
    keys = defaultKeys;
    try {
        const s = await settings('');
        keys = { hold: s.config.hold, toggle: s.config.toggle };
    }
    catch { /* keyboard input remains available offline */ }
}
function placeMic() {
    if (!mic)
        return;
    if (!last?.isConnected || document.activeElement !== last || !canDictate(last) || active || edit?.field === last ||
        last.parentElement?.querySelector('[data-voice]') || last.closest('form')?.querySelector('[data-voice]')) {
        mic.remove();
        return;
    }
    const r = last.getBoundingClientRect();
    if (r.width < 100 || r.bottom < 0 || r.top >= innerHeight)
        return mic.remove();
    mic.style.left = Math.min(innerWidth - 32, r.right - 32) + 'px';
    mic.style.top = r.top + Math.min(5, (r.height - 26) / 2) + 'px';
    const host = last.closest('dialog') || document.body;
    if (!host.contains(mic) || mic.parentNode !== host)
        host.append(mic);
}
function fieldTitle(field) {
    return (field.getAttribute('aria-label') || field.placeholder || field.name || 'Text field').slice(0, 70);
}
export function toggleVoice() {
    if (active) {
        stop();
        return;
    }
    if (privateScreen()) {
        toast('Dictation is off on private screens.');
        return;
    }
    const focused = document.activeElement;
    const field = canDictate(focused) ? focused : last;
    if (!field?.isConnected || !canDictate(field) || !field.getClientRects().length) {
        toast('Place the cursor in a text field first.');
        return;
    }
    field.focus({ preventScroll: true });
    start(field);
}
function strip(field) {
    const el = document.createElement('div');
    el.className = 'voice-strip';
    el.setAttribute('role', 'status');
    el.onpointerdown = e => { if (e.target instanceof Element && e.target.closest('button'))
        e.preventDefault(); };
    (field.closest('dialog') || document.body).append(el);
    return el;
}
function closeAudio(s) {
    clearInterval(s.interval);
    if (s.node) {
        s.node.onaudioprocess = null;
        s.node.disconnect();
    }
    s.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
    const { audio } = s.phase;
    if (audio && audio.state !== 'closed')
        audio.close().catch(() => { });
}
async function start(field, key) {
    if (active || privateScreen() || field.selectionStart === null || field.selectionEnd === null)
        return;
    const owner = voiceProject(field);
    mic?.remove();
    clearEdit();
    const bar = strip(field);
    const s = {
        field, key, id: owner.id, name: owner.name, label: fieldTitle(field),
        original: field.value, start: field.selectionStart, end: field.selectionEnd,
        bar, phase: { name: 'start' }, frames: [], abort: new AbortController(), level: 0,
        context: field.dataset.voiceContext,
        creative: field.id === 'prompt' && window.currentProject?.kind === 'creative'
    };
    active = s;
    bar.innerHTML = `${icon('mic', 16)} Preparing microphone ${button('cancel', 'Cancel')}`;
    bar.onclick = e => {
        if (!(e.target instanceof Element))
            return;
        const op = e.target.closest('[data-speech]')?.dataset.speech;
        if (op)
            stop(op === 'cancel');
    };
    try {
        const state = await settings(s.id);
        if (active !== s)
            return;
        if (!canRecord(s))
            return stop(true);
        const { config, project, providers } = state;
        const cloud = project.provider;
        if (cloud && (state.localOnly || !providers.get(cloud)))
            throw Error('Selected provider unavailable. Check Dictation settings.');
        if (!cloud && (!state.installed || !state.modelReady))
            throw Error('Open Dictation to choose whisper-cli and a local model.');
        if (!navigator.mediaDevices?.getUserMedia)
            throw Error('Microphone access is unavailable in this window.');
        const engine = cloud ? 'OpenAI · ' + providers.get(cloud) : 'On device';
        bar.innerHTML = `<span class="voice-dot"></span><strong>${txt(engine)}</strong>
      <select aria-label="Language">${langOptions(config)}</select>
      <meter min="0" max="1" value="0" aria-label="Microphone level"></meter>
      <span class="voice-time">0:00</span>${button('cancel', 'Cancel')}${button('stop', 'Done', 'square', 'primary')}`;
        const language = required('select', bar);
        language.onchange = () => field.focus({ preventScroll: true });
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (active !== s || !canRecord(s)) {
            stream.getTracks().forEach(t => t.stop());
            if (active === s)
                stop(true);
            return;
        }
        s.stream = stream;
        const track = stream.getAudioTracks()[0];
        if (!track)
            throw Error('No microphone audio track is available.');
        track.onended = () => { if (active === s) {
            stop(true);
            toast('Microphone disconnected. Recording discarded.');
        } };
        const Audio = window.AudioContext || window.webkitAudioContext;
        const audio = s.phase.audio = new Audio();
        await audio.resume();
        if (active !== s)
            return;
        if (!canRecord(s))
            return stop(true);
        const source = audio.createMediaStreamSource(stream);
        const node = s.node = audio.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = e => {
            const frame = e.inputBuffer.getChannelData(0).slice();
            s.frames.push(frame);
            let sum = 0;
            for (const x of frame)
                sum += x * x;
            s.level = Math.min(1, Math.sqrt(sum / frame.length) * 6);
        };
        source.connect(node);
        node.connect(audio.destination);
        s.phase = { name: 'record', audio, state, engine, language };
        const then = performance.now();
        s.interval = setInterval(() => {
            if (!canRecord(s)) {
                stop(true);
                return;
            }
            const n = Math.floor((performance.now() - then) / 1000);
            if (n >= 299) {
                stop();
                return;
            }
            required('meter', bar).value = s.level;
            required('.voice-time', bar).textContent = Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
        }, 100);
    }
    catch (err) {
        if (active !== s)
            return;
        stop(true);
        toast(err instanceof Error && err.name === 'NotAllowedError' ? 'Allow microphone access in system or browser settings.' : problem(err));
    }
}
function pcm64(frames, rate) {
    const first = frames[0];
    if (!first)
        return '';
    const width = first.length;
    const ratio = rate / 16000;
    const size = Math.floor(frames.length * width / ratio);
    const data = new Uint8Array(size * 2);
    const view = new DataView(data.buffer);
    for (let i = 0; i < size; i++) {
        let total = 0;
        const from = Math.floor(i * ratio), to = Math.max(from + 1, Math.floor((i + 1) * ratio));
        for (let j = from; j < to; j++) {
            const sample = frames[Math.floor(j / width)]?.[j % width];
            if (sample === undefined)
                throw Error('Incomplete microphone audio.');
            total += sample;
        }
        view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(total * 32767 / (to - from)))), true);
    }
    let binary = '';
    for (let i = 0; i < data.length; i += 16384)
        binary += String.fromCharCode(...data.subarray(i, i + 16384));
    return btoa(binary);
}
async function stop(cancel = false) {
    const s = active;
    if (!s)
        return;
    const { bar } = s;
    if (!cancel && s.phase.name === 'transcribe')
        return;
    if (cancel || s.phase.name === 'start' || !canRecord(s)) {
        active = null;
        s.abort.abort();
        closeAudio(s);
        s.frames.length = 0;
        bar.remove();
        return;
    }
    const { state, audio, engine, language } = s.phase;
    const lang = language.value;
    s.phase.name = 'transcribe';
    closeAudio(s);
    bar.innerHTML = `${icon('audio-lines', 16)} Transcribing · ${txt(engine)} ${button('cancel', 'Cancel')}`;
    try {
        const pcm = pcm64(s.frames, audio.sampleRate);
        s.frames.length = 0;
        const text = await requestText(s.id, { op: 'transcribe', project: { provider: state.project.provider }, language: lang, pcm }, s.abort.signal);
        if (s !== active || privateScreen())
            return;
        const clean = cleanSpeech(text, state, lang, { creative: s.creative, prior: s.original.slice(Math.max(0, s.start - 4096), s.start) });
        if (!unchanged(s))
            return keepDraft(s, clean, text);
        insert(s, state, clean, text);
    }
    catch (err) {
        if (s === active)
            toast(problem(err));
    }
    finally {
        if (s === active) {
            active = null;
            bar.remove();
        }
    }
}
function unchanged(s) {
    const f = s.field;
    return ownsField(s) && f === document.activeElement &&
        f.value === s.original && f.selectionStart === s.start && f.selectionEnd === s.end && f.dataset.voiceContext === s.context;
}
function keepDraft(s, text, raw) {
    drafts.push({ id: s.id, project: s.name, label: s.label, context: s.context, text, raw });
    toast('The field changed. Your draft is in Dictation for ' + s.name + '.');
}
function insert(s, state, clean, raw) {
    const f = s.field;
    const oldDir = f.getAttribute('dir');
    const before = s.original.slice(0, s.start), after = s.original.slice(s.end);
    const padded = (value) => (/[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(value) ? ' ' : '') + value +
        (/[\p{L}\p{N}]$/u.test(value) && /^[\p{L}\p{N}]/u.test(after) ? ' ' : '');
    const replacement = padded(clean);
    if (f.maxLength >= 0 && before.length + replacement.length + after.length > f.maxLength)
        return keepDraft(s, clean, raw);
    if (!document.execCommand?.('insertText', false, replacement)) {
        f.setRangeText(replacement, s.start, s.end, 'end');
        f.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (!f.hasAttribute('dir'))
        f.dir = 'auto';
    let value = f.value, polished = false;
    const el = strip(f);
    const abort = new AbortController();
    edit = { el, abort, field: f, id: s.id };
    const editor = state.project.editor;
    const ready = () => edit?.el === el && ownsField(s) && f.value === value && s.context === f.dataset.voiceContext && !privateScreen();
    const controls = () => {
        el.innerHTML = `${icon('check', 16)} Dictation inserted ${button('undo', 'Undo', 'undo-2')}${polished || clean !== raw ? button('raw', 'Use original') : ''}
      ${!polished && editor && state.editors.get(editor) ? button('edit', 'Polish locally') : ''}${button('dismiss', 'Dismiss')}`;
    };
    controls();
    let suggestion;
    el.onclick = async (e) => {
        if (!(e.target instanceof Element))
            return;
        const op = e.target.closest('[data-speech]')?.dataset.speech;
        if (!op)
            return;
        if (op === 'edit' && ready()) {
            el.innerHTML = `Preparing a suggestion… ${button('dismiss', 'Cancel')}`;
            try {
                const result = await requestText(s.id, { op: 'edit', project: { editor }, text: clean }, abort.signal);
                if (!ready()) {
                    if (edit?.el === el)
                        clearEdit();
                    return;
                }
                suggestion = result;
                el.innerHTML = `<div style="max-width:min(48vw,520px)"><small>Check wording, names, numbers and negations before replacing.</small>
          <div dir="auto" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:25vh;overflow:auto">${txt(suggestion)}</div></div>
          ${button('apply', 'Replace', '', 'primary')}${button('keep', 'Keep current')}`;
            }
            catch (err) {
                if (ready()) {
                    controls();
                    toast(problem(err));
                }
            }
            return;
        }
        if (op === 'keep') {
            controls();
            return;
        }
        if (op === 'apply' && ready() && suggestion) {
            const replacement = before + padded(suggestion) + after;
            if (f.maxLength >= 0 && replacement.length > f.maxLength)
                return toast('This suggestion is too long for the field.');
            f.focus();
            f.value = value = replacement;
            polished = true;
            const end = before.length + padded(suggestion).length;
            f.setSelectionRange(end, end);
            f.dispatchEvent(new Event('input', { bubbles: true }));
            controls();
            return;
        }
        const current = ready();
        clearEdit();
        if (op === 'dismiss')
            return;
        if (!current) {
            if (op === 'raw')
                keepDraft(s, raw, raw);
            else
                toast('The field has changed. Use its normal undo shortcut.');
            return;
        }
        f.focus();
        f.value = op === 'raw' ? before + padded(raw) + after : s.original;
        if (oldDir === null)
            f.removeAttribute('dir');
        const end = op === 'raw' ? s.start + padded(raw).length : s.end;
        f.setSelectionRange(op === 'raw' ? end : s.start, end);
        f.dispatchEvent(new Event('input', { bubbles: true }));
    };
    f.addEventListener('input', () => { if (edit?.el === el && f.value !== value)
        clearEdit(); }, { signal: abort.signal });
}
function dictionary(label, prefix, c) {
    return `<details><summary>${txt(label)}</summary>
    <p class="secure-note">One entry per line. Enter a preferred spelling alone or a pronunciation and its replacement separated by =&gt;. Snippets can contain \\n for line breaks.</p>
    <div class="secure-grid">
      <label>Vocabulary and substitutions<textarea dir="auto" rows="5" name="${prefix}dictionary" placeholder="GitHub&#10;type script =&gt; TypeScript">${txt(c.dictionary)}</textarea></label>
      <label>Spoken snippets<textarea dir="auto" rows="5" name="${prefix}snippets" placeholder="my sign off =&gt; Many thanks,">${txt(c.snippets)}</textarea></label>
    </div></details>`;
}
export async function renderVoice(root, project) {
    const id = project?.id || '';
    const page = document.createElement('div');
    page.className = 'secure-page';
    page.dataset.voiceProject = id;
    page.dataset.voiceProjectName = project?.name ?? '';
    root.replaceChildren(page);
    const state = await settings(id);
    if (!page.isConnected)
        return;
    const { config: c, project: p, installed, providers, editors, modelReady, localOnly } = state;
    const setup = /Mac/.test(navigator.platform)
        ? 'On macOS, run brew install whisper.cpp with Homebrew.'
        : /Win/.test(navigator.platform)
            ? 'On Windows, extract a Windows release from github.com/ggml-org/whisper.cpp/releases. Keep the DLLs with whisper-cli.exe.'
            : 'On Linux, install Git, CMake and a C++ compiler. Build the program below. The executable is in build/bin.';
    const localDrafts = drafts.filter(d => d.id === id);
    const personalDrafts = id ? drafts.filter(d => !d.id) : [];
    const visibleDrafts = localDrafts.concat(personalDrafts);
    const draftBox = (d, i) => `<section class="secure-box"><h3>Unsent draft · ${txt(d.label)}</h3><p class="secure-note">${txt(d.project)} ${txt(d.context)}</p>
    <textarea data-draft="${i}" dir="auto" rows="3">${txt(d.text)}</textarea>
    <div class="secure-row">${button('original', 'Use original')}${button('discard', 'Discard draft')}</div></section>`;
    page.innerHTML = `<div class="secure-title"><div><h1>Dictation</h1>
    <p class="secure-note">Speak into any ordinary text field. Review each insertion before you send.</p></div>${icon('audio-lines', 24)}</div>
    ${localDrafts.map(draftBox).join('')}
    ${personalDrafts.length ? `<details data-voice-project=""><summary>Personal drafts</summary>
      ${personalDrafts.map((d, i) => draftBox(d, localDrafts.length + i)).join('')}</details>` : ''}
    <form autocomplete="off">
      <section class="secure-box">
        <h3>Speech recognition</h3>
        <label>Process audio ${project ? 'in ' + txt(project.name) : ''}<select name="provider">
          ${opt('', 'On device · whisper.cpp', p.provider)}
          ${Array.from(providers, ([key, title]) => opt(key, 'OpenAI · ' + title, p.provider)).join('')}
          ${p.provider && !providers.get(p.provider) ? opt(p.provider, 'Cloud unavailable', p.provider) : ''}
        </select></label>
        <p class="secure-note">${localOnly ? 'This workspace is local only.' : 'Cloud options appear for enabled OpenAI connections with requests available. Providers never switch automatically.'} Audio is discarded after processing.</p>
        <div data-local>
          <details ${installed && modelReady ? '' : 'open'}>
            <summary>Set up local speech</summary>
            <p class="secure-note">${txt(setup)} ${state.native ? 'Choose a trusted executable below to run it for each local recording. Re-select it after any update.' : 'Set PATH and restart Harness to detect the command.'}</p>
            ${/Mac|Win/.test(navigator.platform) ? '' : '<pre>git clone https://github.com/ggml-org/whisper.cpp.git\ncd whisper.cpp\ncmake -B build\ncmake --build build -j --config Release</pre>'}
            <p class="secure-note" dir="ltr" data-engine></p>
            ${state.native ? `<div class="secure-row">${button('engine', 'Choose whisper-cli', 'folder-open')}${button('path', 'Use PATH')}</div>` : ''}
            <p class="secure-note">Download the multilingual Base model from Hugging Face or choose your own file below. Harness verifies the download before installation. The downloaded model becomes the default local model.</p>
            <div class="secure-row">${button('download', 'Download Base · 148 MB', 'download')}${button('check', 'Check installation', 'refresh-cw')}</div>
          </details>
          <label>Multilingual model path<div class="secure-row">
            <input name="model" placeholder="/path/to/ggml-base.bin" spellcheck="false" value="${txt(c.model)}">
            ${button('choose', 'Choose file', 'folder-open')}</div></label>
          <p class="secure-note" data-install-status role="status"></p>
        </div>
        <label data-cloud class="secure-check"><input type="checkbox" name="agree"> I approve sending audio to OpenAI for this project. Each recording uses one provider request.</label>
      </section>
      <section class="secure-box">
        <h3>Language and editing</h3>
        <div class="secure-grid">
          <label>Language<select name="language">${langOptions(c, true)}</select></label>
          <label>Quick switch languages<input name="preferred" value="${txt(c.preferred)}" placeholder="en-GB, ar, es"></label>
        </div>
        <p class="secure-note">Enter language codes separated by commas. Detection selects one language per recording. Mixed speech depends on the model. Light cleanup includes common US and UK spellings.</p>
        <div class="secure-grid">
          <label>Cleanup<select name="cleanup">${opt('verbatim', 'Verbatim', c.cleanup)}${opt('light', 'Light punctuation and fillers', c.cleanup)}${opt('smart', 'Contextual', c.cleanup)}</select></label>
          <label class="secure-check"><input type="checkbox" name="literal" ${c.literal ? 'checked' : ''}> Keep punctuation names literal</label>
        </div>
        <p class="secure-note">Contextual cleanup recognises corrections like “blue, scratch that, green”, keeps familiar identifiers and converts spoken times in Creative. Try “around one minute twenty”.</p>
        ${project ? `<label>Optional local editing<select name="editor">${opt('', 'Off', p.editor)}
          ${Array.from(editors, ([id, name]) => opt(id, name, p.editor)).join('')}
          ${p.editor && !editors.get(p.editor) ? opt(p.editor, 'Editor unavailable', p.editor) : ''}</select></label>
          <p class="secure-note">Enable a local orchestrator to see it here. After dictating, choose Polish locally to send just the inserted text to that server. Each suggestion uses one request and requires your approval.</p>` : ''}
        ${dictionary('Personal vocabulary and snippets', '', c)}
        ${project ? dictionary('Only in ' + project.name, 'project-', p) : ''}
        <details data-no-voice><summary>Try cleanup without recording</summary>
          <label>Sample transcript<textarea rows="2" name="sample" dir="auto">${project?.kind === 'creative' ? 'Around one minute twenty, change blue, scratch that, green' : 'Um, change blue, scratch that, green'}</textarea></label>
          <output style="display:block;white-space:pre-wrap" dir="auto" data-preview></output>
        </details>
      </section>
      <section class="secure-box">
        <h3>Keyboard shortcuts</h3>
        <div class="secure-grid">
          <label>Hold to talk<input readonly data-shortcut="hold" name="hold" value="${txt(c.hold)}"></label>
          <label>Hands-free toggle<input readonly data-shortcut="toggle" name="toggle" value="${txt(c.toggle)}"></label>
        </div>
        <p class="secure-note">Focus a shortcut and press a combination with Ctrl, Alt or Command. Escape cancels recording. System shortcuts may take priority.</p>
      </section>
      <p class="secure-error" role="alert"></p>
      <div class="secure-row"><button type="submit" class="btn primary">Save dictation settings</button>${button('keys', 'Reset shortcuts')}</div>
    </form>`;
    const form = required('form', page);
    const field = (name) => control(form, name);
    const warn = (message) => { required('[role=alert]', page).textContent = message; };
    const values = () => ({
        config: {
            model: field('model').value, language: field('language').value, preferred: field('preferred').value,
            cleanup: cleanupMode(field('cleanup').value), literal: control(form, 'literal').checked,
            hold: field('hold').value, toggle: field('toggle').value,
            dictionary: field('dictionary').value, snippets: field('snippets').value
        },
        project: {
            provider: field('provider').value, editor: project ? field('editor').value : '',
            dictionary: project ? field('project-dictionary').value : '',
            snippets: project ? field('project-snippets').value : ''
        }
    });
    const preview = () => {
        const prefs = values();
        required('[data-preview]', page).textContent = cleanSpeech(field('sample').value, prefs, prefs.config.language, { creative: project?.kind === 'creative' });
    };
    form.oninput = preview;
    preview();
    const report = (info) => {
        required('[data-engine]', page).textContent = info.enginePath || 'whisper-cli was not found.';
        required('[data-install-status]', page).textContent = (info.installed ? 'Engine detected. ' : info.selectedEngine ? 'Engine changed or missing. Choose it again. ' : 'Install whisper.cpp. ') +
            (info.modelReady ? 'Model file found. ' : 'Choose a multilingual GGML .bin file. ') + 'English-only models require English.';
        if (field('provider').value === '')
            required('[data-local] details', page).open = !info.installed || !info.modelReady;
    };
    report(state);
    const check = async () => report(await settings(id, { op: 'check', config: { model: field('model').value } }));
    const change = () => {
        const cloud = field('provider').value;
        required('[data-local]', page).hidden = !!cloud;
        required('[data-cloud]', page).hidden = !cloud;
        const agree = control(form, 'agree');
        agree.required = !!cloud;
        agree.checked = !!cloud && p.provider === cloud;
    };
    change();
    field('provider').onchange = change;
    page.querySelectorAll('[data-shortcut]').forEach(el => el.onkeydown = e => {
        if (e.key === 'Tab' || e.key === 'Escape')
            return;
        e.preventDefault();
        const code = shortcut(e);
        if (!code)
            return;
        if (code === field(el.name === 'hold' ? 'toggle' : 'hold').value || /^(Ctrl|Meta)\+(A|C|D|F|L|N|P|R|S|T|V|W|X|Y|Z|Space)$/.test(code)) {
            warn('This shortcut conflicts with an existing action. Choose another.');
            return;
        }
        warn('');
        el.value = code;
    });
    page.querySelectorAll('[data-draft]').forEach(el => el.oninput = () => {
        const draft = visibleDrafts[Number(el.dataset.draft)];
        if (draft)
            draft.text = el.value;
    });
    page.onclick = async (e) => {
        if (!(e.target instanceof Element))
            return;
        const op = e.target.closest('[data-speech]')?.dataset.speech;
        if (op === 'download') {
            const b = e.target.closest('button');
            if (!b)
                return;
            b.disabled = true;
            b.textContent = 'Downloading…';
            try {
                const reply = record(await api(endpoint, { op: 'install', projectId: id }));
                field('model').value = stringValue(reply.path);
                await check();
                toast('Local speech model installed.');
            }
            catch (err) {
                warn(problem(err));
            }
            finally {
                b.disabled = false;
                b.textContent = 'Download Base · 148 MB';
            }
        }
        else if (op === 'check' || op === 'engine' || op === 'path') {
            try {
                warn('');
                if (op !== 'check')
                    await settings(id, { op });
                await check();
            }
            catch (err) {
                warn(problem(err));
            }
        }
        else if (op === 'choose') {
            try {
                const file = await api('/api/pick', { file: true });
                if (file) {
                    field('model').value = stringValue(file);
                    await check();
                }
            }
            catch (err) {
                warn(problem(err));
            }
        }
        else if (op === 'keys') {
            for (const [name, value] of Object.entries(defaultKeys))
                field(name).value = value;
        }
        else if (op === 'discard' || op === 'original') {
            const box = e.target.closest('section'), el = box?.querySelector('textarea');
            if (!box || !el)
                return;
            const d = visibleDrafts[Number(el.dataset.draft)];
            if (!d)
                return;
            if (op === 'discard') {
                const index = drafts.indexOf(d);
                if (index !== -1)
                    drafts.splice(index, 1);
                box.remove();
            }
            else
                el.value = d.text = d.raw;
        }
    };
    form.onsubmit = async (e) => {
        e.preventDefault();
        const { config, project: projectSettings } = values();
        if (config.hold === config.toggle)
            return warn('Shortcuts must be different.');
        if (!config.preferred.split(',').every(k => !k.trim() || /^[a-z]{2,3}(-[A-Z]{2})?$/.test(k.trim())))
            return warn('Use language codes such as en-GB or ar.');
        try {
            await settings(id, { op: 'save', config, project: projectSettings });
            keys = { hold: config.hold, toggle: config.toggle };
            toast('Dictation settings saved.');
            if (page.isConnected)
                await renderVoice(root, project);
        }
        catch (err) {
            warn(problem(err));
        }
    };
}
