// Generated from src/web/studio-grant.ts by npm run generate.
import { api } from './transport.js';
export async function activeStudioGrant(projectId, signal) {
    const status = await api('/api/browser', { projectId, action: 'status' }, signal);
    return studioGrantFromStatus(status);
}
function invalidStatus() {
    return new TypeError('Could not verify the Studio permission. Check the paired tab and try again.');
}
// /api/browser returns a string map. The extension's socket messages use a
// different format and never confer permission through this interface.
export function studioGrantFromStatus(status, now = Date.now()) {
    if (typeof status !== 'object' || status === null || Array.isArray(status))
        throw invalidStatus();
    const fields = new Map();
    for (const [key, value] of Object.entries(status)) {
        if (typeof value !== 'string')
            throw invalidStatus();
        fields.set(key, value);
    }
    if (fields.size === 0)
        return null;
    const origin = fields.get('origin');
    const privateTab = fields.get('private');
    if (!origin || (privateTab !== undefined && privateTab !== 'true'))
        throw invalidStatus();
    if (privateTab === 'true' || origin !== 'https://studio.youtube.com')
        return null;
    const id = fields.get('studioGrant');
    const channel = fields.get('studioChannel');
    const until = fields.get('studioUntil');
    if (id === undefined && channel === undefined && until === undefined)
        return null;
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !channel || !/^UC[A-Za-z0-9_-]{22}$/.test(channel) || !until) {
        throw invalidStatus();
    }
    // Date.parse alone can silently roll impossible dates into the next month.
    const expiry = Date.parse(until);
    if (!Number.isFinite(expiry) || !Number.isFinite(now))
        throw invalidStatus();
    const utc = new Date(expiry).toISOString();
    if (until !== utc && until !== utc.replace('.000Z', 'Z'))
        throw invalidStatus();
    return expiry > now ? { id, channel, until } : null;
}
