import {api,isRecord} from './transport.js'

export type MediaMode = 'auto' | 'video' | 'image' | 'text'
export type DraftSite = 'instagram' | 'linkedin'
export type Destination = DraftSite | 'youtube'
export type ImageKind = 'openai' | 'local' | 'compatible'

export interface MediaSource {
  id: string
  name: string
  kind: 'link' | 'video' | 'audio' | 'image'
  url: string
  duration?: number
  excerpt?: string
}

export interface Workflow {
  id: string
  name: string
  kind: 'video' | 'text'
  prompt: string
  sourceIds?: string[]
  cover?: boolean
  channel?: string
  channelNotes?: string
  notesOnly?: boolean
  notesDate?: string
  destinations?: DraftSite[]
}

export interface ImageProvider {
  id: string
  kind: ImageKind
  url: string
  model: string
  enabled: boolean
  hasKey: boolean
  used: number
  maxRequests: number
}

// Keys are write-only. Provider settings returned to a view carry only a flag.
type ProviderUpdate = Omit<ImageProvider, 'hasKey' | 'used'> & {key: string; clearKey: boolean}
type Copy = {title: string; description: string; tags: string[]}
type Audience = {destination: Destination; channel: string; visibility: string}
export interface Handoff extends Audience {
  id: string
  title: string
  description: string
  tags: string[] | null
  createdAt: string
  recordedAt?: string
  resultUrl?: string
  publicConfirmedAt?: string
  changed?: string
}

export interface MediaItem {
  id: string
  kind: MediaMode
  status: 'complete' | 'running' | 'paused' | 'stopped'
  createdAt: string
  prompt?: string
  parentId?: string
  playhead?: number
  title?: string
  description?: string
  tags?: string[] | null
  thumbnail?: string
  path?: string
  url?: string
  needsReview?: boolean
  answer?: string
  error?: string
  memoryError?: string
  step?: string
  handoffs?: Handoff[]
  workflowId?: string
  workflowName?: string
  workflowSources?: string[] | null
  research?: string
  evidence?: {title: string; url: string; published: string}[]
  plan?: {coverText?: string; drafts?: Partial<Record<DraftSite, string>>}
  youtube?: {channel: string}
  youtubeStatus?: 'saved' | 'uploading' | 'blocked' | 'uncertain'
  youtubeMessage?: string
  youtubeUrl?: string
}

export interface MediaState {
  items: MediaItem[]
  sources: MediaSource[]
  imageProviders: ImageProvider[]
  workflows: Workflow[]
  ffmpeg: boolean
  imageReady: boolean
  imageLocalOnly: boolean
}

export type SourceNote = {sourceId: string; text: string; token: string; expires: number}
export type YouTubeTarget = {channel: string; kids: boolean; altered: boolean}
export type Upload = {youtube: YouTubeTarget; studioGrant: string}
export type StartTask = {
  prompt: string
  kind: MediaMode
  sourceIds: string[]
  parentId: string
  fresh: boolean
  playhead: number
  sourceNotes?: SourceNote[]
} & ({youtube?: never; studioGrant?: never} | Upload)

export type WorkflowRun = {projectId: string; workflowId: string} &
  ({youtube?: never; studioGrant?: never} | Upload)

type MediaAction =
  | StartTask
  | {action: 'stop'}
  | {action: 'import'; sourceIds: string[]}
  | {action: 'settings'; imageProviders: ProviderUpdate[]}
  | {action: 'save-workflow'; workflow: Omit<Workflow, 'id'>}
  | {action: 'delete-workflow'; workflowId: string}
  | ({action: 'run-workflow'} & WorkflowRun)
  | ({action: 'youtube'; itemId: string} & Upload)
  | ({action: 'package'; itemId: string} & Copy)
  | ({action: 'prepare-handoff'; itemId: string} & Audience)
  | {action: 'confirm-handoff'; itemId: string; handoffId: string; confirmPublic: true}
  | {action: 'record-handoff'; itemId: string; handoffId: string; resultUrl: string}
  | {action: 'check-handoff'; itemId: string; handoffId: string}

export type MediaPost = (action: MediaAction) => Promise<MediaState>

export function isDraftSite(value: unknown): value is DraftSite {
  return value === 'instagram' || value === 'linkedin'
}

export function isDestination(value: unknown): value is Destination {
  return isDraftSite(value) || value === 'youtube'
}

export function isMediaMode(value: unknown): value is MediaMode {
  return value === 'auto' || value === 'video' || value === 'image' || value === 'text'
}

export function isImageKind(value: unknown): value is ImageKind {
  return value === 'openai' || value === 'compatible' || value === 'local'
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string')
}

function optionalText(data: Record<string, unknown>, keys: string[]) {
  return keys.every(k => data[k] === undefined || typeof data[k] === 'string')
}

function source(value: unknown): value is MediaSource {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
    typeof value.url === 'string' && (value.duration === undefined || typeof value.duration === 'number') &&
    optionalText(value, ['excerpt']) &&
    (value.kind === 'video' || value.kind === 'audio' || value.kind === 'link' || value.kind === 'image')
}

function workflow(value: unknown): value is Workflow {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
    typeof value.prompt === 'string' && (value.kind === 'video' || value.kind === 'text') &&
    optionalText(value, ['channel', 'channelNotes', 'notesDate']) &&
    (value.cover === undefined || typeof value.cover === 'boolean') &&
    (value.notesOnly === undefined || typeof value.notesOnly === 'boolean') &&
    (value.sourceIds === undefined || strings(value.sourceIds)) &&
    (value.destinations === undefined || (Array.isArray(value.destinations) && value.destinations.every(isDraftSite)))
}

function provider(value: unknown): value is ImageProvider {
  return isRecord(value) && isImageKind(value.kind) && typeof value.id === 'string' &&
    typeof value.enabled === 'boolean' && typeof value.hasKey === 'boolean' &&
    typeof value.url === 'string' && typeof value.model === 'string' &&
    typeof value.used === 'number' && typeof value.maxRequests === 'number'
}

function handoff(value: unknown): value is Handoff {
  return isRecord(value) && isDestination(value.destination) && typeof value.id === 'string' &&
    typeof value.channel === 'string' && typeof value.visibility === 'string' &&
    typeof value.createdAt === 'string' && typeof value.title === 'string' &&
    typeof value.description === 'string' && (value.tags === null || strings(value.tags)) &&
    optionalText(value, ['resultUrl', 'recordedAt', 'publicConfirmedAt', 'changed'])
}

function mediaItem(value: unknown): value is MediaItem {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.createdAt !== 'string' ||
      !isMediaMode(value.kind) || (value.status !== 'complete' && value.status !== 'running' &&
       value.status !== 'paused' && value.status !== 'stopped')) return false
  const {plan, evidence, handoffs, youtube, youtubeStatus} = value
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
    (evidence === undefined || (Array.isArray(evidence) && evidence.every(v =>
      isRecord(v) && typeof v.title === 'string' && typeof v.url === 'string' && typeof v.published === 'string')))
}

function readItem(value: unknown): MediaItem {
  // A failed auto plan can persist the model's unsupported kind on the paused
  // item. Keep its error and prompt available for a retry in Auto mode.
  if (isRecord(value) && (value.status === 'paused' || value.status === 'stopped') &&
      typeof value.kind === 'string' && !isMediaMode(value.kind)) {
    value = {...value, kind: 'auto'}
  }
  if (!mediaItem(value)) throw Error('Unexpected Creative item. Refresh to try again.')
  return value
}

function stateFrom(value: unknown, projectId: string): MediaState {
  if (!isRecord(value) || (value.projectId !== undefined && value.projectId !== projectId)) {
    throw Error('Unexpected Creative project. Refresh to try again.')
  }
  const {sources, items, imageProviders = [], workflows, ffmpeg, imageReady, imageLocalOnly} = value
  if (!Array.isArray(sources) || !sources.every(source) ||
      !Array.isArray(items) ||
      !Array.isArray(imageProviders) || !imageProviders.every(provider) ||
      (workflows != null && (!Array.isArray(workflows) || !workflows.every(workflow))) ||
      (ffmpeg !== undefined && typeof ffmpeg !== 'boolean') ||
      (imageReady !== undefined && typeof imageReady !== 'boolean') ||
      (imageLocalOnly !== undefined && typeof imageLocalOnly !== 'boolean')) {
    throw Error('Unexpected Creative response. Refresh to try again.')
  }
  return {sources, items: items.map(readItem), imageProviders, workflows: workflows ?? [],
    ffmpeg: ffmpeg ?? false, imageReady: imageReady ?? false, imageLocalOnly: imageLocalOnly ?? false}
}

// Export is the sole /api/media operation that returns a path instead of state.
export function mediaClient(projectId: string) {
  const read = async () => stateFrom(await api(`/api/media?projectId=${encodeURIComponent(projectId)}`), projectId)
  const post: MediaPost = async action => stateFrom(await api('/api/media', {...action, projectId}), projectId)
  async function exportTo(itemId: string, folder: string) {
    const result = await api('/api/media', {projectId, action: 'export', itemId, folder})
    if (!isRecord(result) || typeof result.path !== 'string') throw Error('Unexpected export response.')
    return result.path
  }
  return {read, post, exportTo}
}
