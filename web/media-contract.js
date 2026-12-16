// Generated from src/web/media-contract.ts by npm run generate.
import { api, isRecord } from './transport.js';
export function isDraftSite(value) {
    return value === 'instagram' || value === 'linkedin';
}
export function isDestination(value) {
    return isDraftSite(value) || value === 'youtube';
}
export function isMediaMode(value) {
    return value === 'auto' || value === 'video' || value === 'image' || value === 'text';
}
export function isImageKind(value) {
    return value === 'openai' || value === 'compatible' || value === 'local';
}
function strings(value) {
    return Array.isArray(value) && value.every(v => typeof v === 'string');
}
function optionalText(data, keys) {
    return keys.every(k => data[k] === undefined || typeof data[k] === 'string');
}
function source(value) {
    return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
        typeof value.url === 'string' && (value.duration === undefined || typeof value.duration === 'number') &&
        optionalText(value, ['excerpt']) &&
        (value.kind === 'video' || value.kind === 'audio' || value.kind === 'link' || value.kind === 'image');
}
function workflow(value) {
    return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
        typeof value.prompt === 'string' && (value.kind === 'video' || value.kind === 'text') &&
        optionalText(value, ['channel', 'channelNotes', 'notesDate']) &&
        (value.cover === undefined || typeof value.cover === 'boolean') &&
        (value.notesOnly === undefined || typeof value.notesOnly === 'boolean') &&
        (value.sourceIds === undefined || strings(value.sourceIds)) &&
        (value.destinations === undefined || (Array.isArray(value.destinations) && value.destinations.every(isDraftSite)));
}
function provider(value) {
    return isRecord(value) && isImageKind(value.kind) && typeof value.id === 'string' &&
        typeof value.enabled === 'boolean' && typeof value.hasKey === 'boolean' &&
        typeof value.url === 'string' && typeof value.model === 'string' &&
        typeof value.used === 'number' && typeof value.maxRequests === 'number';
}
function handoff(value) {
    return isRecord(value) && isDestination(value.destination) && typeof value.id === 'string' &&
        typeof value.channel === 'string' && typeof value.visibility === 'string' &&
        typeof value.createdAt === 'string' && typeof value.title === 'string' &&
        typeof value.description === 'string' && (value.tags === null || strings(value.tags)) &&
        optionalText(value, ['resultUrl', 'recordedAt', 'publicConfirmedAt', 'changed']);
}
function mediaItem(value) {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.createdAt !== 'string' ||
        !isMediaMode(value.kind) || (value.status !== 'complete' && value.status !== 'running' &&
        value.status !== 'paused' && value.status !== 'stopped'))
        return false;
    const { plan, evidence, handoffs, youtube, youtubeStatus } = value;
    return optionalText(value, ['prompt', 'parentId', 'title', 'description', 'thumbnail', 'path', 'url',
        'answer', 'step', 'error', 'memoryError', 'workflowId', 'workflowName', 'research', 'youtubeMessage', 'youtubeUrl']) &&
        (value.playhead === undefined || typeof value.playhead === 'number') &&
        (value.needsReview === undefined || typeof value.needsReview === 'boolean') &&
        (value.tags == null || strings(value.tags)) && (value.workflowSources == null || strings(value.workflowSources)) &&
        (handoffs === undefined || (Array.isArray(handoffs) && handoffs.every(handoff))) &&
        (youtube === undefined || (isRecord(youtube) && typeof youtube.channel === 'string')) &&
        (youtubeStatus === undefined || youtubeStatus === 'uploading' || youtubeStatus === 'blocked' ||
            youtubeStatus === 'uncertain' || youtubeStatus === 'saved') &&
        (plan === undefined || (isRecord(plan) && optionalText(plan, ['coverText']) &&
            (plan.drafts === undefined || (isRecord(plan.drafts) && Object.values(plan.drafts).every(d => typeof d === 'string'))))) &&
        (evidence === undefined || (Array.isArray(evidence) && evidence.every(v => isRecord(v) && typeof v.title === 'string' && typeof v.url === 'string' && typeof v.published === 'string')));
}
function readItem(value) {
    // A failed auto plan can persist the model's unsupported kind on the paused
    // item. Keep its error and prompt available for a retry in Auto mode.
    if (isRecord(value) && (value.status === 'paused' || value.status === 'stopped') &&
        typeof value.kind === 'string' && !isMediaMode(value.kind)) {
        value = { ...value, kind: 'auto' };
    }
    if (!mediaItem(value))
        throw Error('Unexpected Creative item. Refresh to try again.');
    return value;
}
function stateFrom(value, projectId) {
    if (!isRecord(value) || (value.projectId !== undefined && value.projectId !== projectId)) {
        throw Error('Unexpected Creative project. Refresh to try again.');
    }
    const { sources, items, imageProviders = [], workflows, ffmpeg, imageReady, imageLocalOnly } = value;
    if (!Array.isArray(sources) || !sources.every(source) ||
        !Array.isArray(items) ||
        !Array.isArray(imageProviders) || !imageProviders.every(provider) ||
        (workflows != null && (!Array.isArray(workflows) || !workflows.every(workflow))) ||
        (ffmpeg !== undefined && typeof ffmpeg !== 'boolean') ||
        (imageReady !== undefined && typeof imageReady !== 'boolean') ||
        (imageLocalOnly !== undefined && typeof imageLocalOnly !== 'boolean')) {
        throw Error('Unexpected Creative response. Refresh to try again.');
    }
    return { sources, items: items.map(readItem), imageProviders, workflows: workflows ?? [],
        ffmpeg: ffmpeg ?? false, imageReady: imageReady ?? false, imageLocalOnly: imageLocalOnly ?? false };
}
// Export is the sole /api/media operation that returns a path instead of state.
export function mediaClient(projectId) {
    const read = async () => stateFrom(await api(`/api/media?projectId=${encodeURIComponent(projectId)}`), projectId);
    const post = async (action) => stateFrom(await api('/api/media', { ...action, projectId }), projectId);
    async function exportTo(itemId, folder) {
        const result = await api('/api/media', { projectId, action: 'export', itemId, folder });
        if (!isRecord(result) || typeof result.path !== 'string')
            throw Error('Unexpected export response.');
        return result.path;
    }
    return { read, post, exportTo };
}
