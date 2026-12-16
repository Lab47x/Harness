// Generated from src/web/transport.ts by npm run generate.
// One session per desktop window. Keep the token out of the UI's project state.
let session = '';
// Feature operations validate their own responses. These common decoders
// account for Go encoding empty slices as null and omitting optional values.
export function record(value) {
    if (!isRecord(value))
        throw Error('Expected a record from Harness');
    return value;
}
export function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function rows(value, read) {
    if (value == null)
        return [];
    if (!Array.isArray(value))
        throw Error('Expected a list from Harness');
    return value.map(item => read(record(item)));
}
export function stringValue(value) {
    if (typeof value !== 'string')
        throw Error('Expected text from Harness');
    return value;
}
export function strings(value) {
    if (value == null)
        return [];
    if (!Array.isArray(value))
        throw Error('Expected a list of strings from Harness');
    return value.map(stringValue);
}
export function flag(value) {
    if (typeof value !== 'boolean')
        throw Error('Expected a boolean from Harness');
    return value;
}
export function numeric(value) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        throw Error('Expected a number from Harness');
    return value;
}
export async function api(path, data, signal) {
    if (!path.startsWith('/api/'))
        throw Error('Expected a local application request');
    const request = {
        method: data === undefined ? 'GET' : 'POST',
        headers: { 'X-Harness': '1', 'X-Session': session, 'Content-Type': 'application/json' }
    };
    if (data !== undefined)
        request.body = JSON.stringify(data);
    if (signal)
        request.signal = signal;
    const response = await fetch(path, request);
    const text = await response.text();
    let result;
    try {
        result = JSON.parse(text);
    }
    catch {
        // File pickers and plain HTTP failures may return text.
        result = text;
    }
    if (!response.ok) {
        if (result && typeof result === 'object' && 'error' in result &&
            typeof result.error === 'string' && result.error) {
            throw Error(result.error);
        }
        throw Error(text || 'Request failed');
    }
    return result;
}
async function settings(background) {
    const change = background === undefined ? undefined : { action: 'background', background };
    const result = await api('/api/session', change);
    if (!result || typeof result !== 'object' ||
        !('session' in result) || typeof result.session !== 'string' || !result.session ||
        !('native' in result) || typeof result.native !== 'boolean' ||
        !('background' in result) || typeof result.background !== 'boolean' ||
        (change && result.session !== session)) {
        throw Error('Invalid desktop session. Restart Harness.');
    }
    session = result.session;
    return { native: result.native, background: result.background };
}
export function openSession() {
    return settings();
}
export function setBackground(enabled) {
    return settings(enabled);
}
