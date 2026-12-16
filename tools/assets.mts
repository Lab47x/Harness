import {lstatSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'

// Required UI glyphs include names chosen dynamically by controls.
const names = new Set([
  'arrow-down', 'arrow-left', 'arrow-right', 'arrow-up', 'arrow-up-right', 'audio-lines', 'audio-waveform', 'blocks', 'book-open',
  'book-open-text', 'bookmark', 'bot', 'bot-message-square', 'box', 'boxes', 'brain', 'brain-circuit', 'brush',
  'bug', 'calendar-clock', 'calendar-days', 'check', 'chevron-down', 'chevron-left', 'chevron-right', 'chevron-up', 'chevrons-up-down',
  'circle-alert', 'circle-check', 'circle-stop', 'circle-user-round', 'clapperboard', 'clock', 'clock-3', 'cloud', 'code-xml',
  'command', 'compass', 'copy', 'corner-down-left', 'cpu', 'download', 'earth', 'ellipsis', 'external-link',
  'eye', 'eye-off', 'file-code', 'file-code-2', 'file-diff', 'file-image', 'file-plus', 'file-text', 'files', 'flask-conical',
  'folder', 'folder-code', 'folder-git-2', 'folder-kanban', 'folder-open', 'folder-plus', 'folder-search', 'folders', 'git-branch',
  'git-commit-horizontal', 'git-fork', 'git-merge', 'git-pull-request', 'globe', 'grip-vertical',
  'hammer', 'headphones', 'history', 'image', 'images', 'key-round', 'keyboard', 'layers', 'layers-2',
  'layout-grid', 'lightbulb', 'link', 'list', 'list-filter', 'list-start', 'loader-circle', 'lock',
  'lock-keyhole', 'log-in', 'log-out', 'message-circle', 'message-square', 'mic', 'mic-off', 'minus', 'moon',
  'mountain', 'network', 'palette', 'panel-left', 'panel-left-close', 'panel-right', 'panel-right-open', 'paperclip', 'pause',
  'pencil', 'play', 'plus', 'redo-2', 'refresh-cw', 'rotate-ccw', 'rotate-ccw-clock', 'save',
  'search', 'server', 'settings', 'settings-2', 'share-2', 'shield', 'shield-check', 'sliders-horizontal', 'sparkle',
  'sparkles', 'square-pen', 'square-terminal', 'sun', 'test-tubes', 'text-search', 'trash-2',
  'tree-pine', 'undo-2', 'upload', 'user', 'user-round', 'video', 'wand-sparkles', 'workflow',
  'x', 'zap',
])
// Lucide exports these names as aliases without matching module files.
const aliases = new Map([
  ['circle-alert', 'circle-exclamation-point'],
  ['file-code-2', 'file-code-corner'],
  ['history', 'rotate-ccw-clock'],
  ['trash-2', 'trash'],
])
const source = readdirSync('web')
  .filter(file => file.endsWith('.js') && file !== 'icons.js')
  .map(file => readFileSync('web/' + file, 'utf8')).join('\n')

function renderNode(node: unknown): string {
  if (!Array.isArray(node) || node.length !== 2) throw Error('Invalid Lucide node')
  const tag: unknown = node[0]
  const attrs: unknown = node[1]
  if (typeof tag !== 'string' || !attrs || typeof attrs !== 'object' || Array.isArray(attrs)) {
    throw Error('Invalid Lucide tag or attributes')
  }
  const attributes = Object.entries(attrs).map(([key, value]) => {
    if (typeof value !== 'string' && typeof value !== 'number') throw Error('Invalid Lucide attribute')
    return `${key}="${value}"`
  })
  return `<${tag} ${attributes.join(' ')}/>`
}

const icons: Record<string, string> = {}
const directory = 'node_modules/lucide/dist/esm/icons'
const files = new Set(readdirSync(directory))
// Include literal references from shipped modules as well as required glyphs.
for (const file of files) {
  if (!file.endsWith('.mjs')) continue
  const key = file.slice(0, -4)
  if (source.includes(`'${key}'`) || source.includes(`"${key}"`)) names.add(key)
}

for (const key of [...names].sort()) {
  const file = `${aliases.get(key) ?? key}.mjs`
  if (!files.has(file)) throw Error(`Missing required Lucide icon ${key} (${file})`)
  const nodes: unknown = (await import(`../${directory}/${file}`)).default
  if (!Array.isArray(nodes) || !nodes.length) throw Error(`Invalid Lucide icon ${key}`)
  icons[key] = nodes.map(renderNode).join('')
}

const packages = ['lucide', '@fontsource-variable/inter', '@fontsource/newsreader']
const licences = packages.map(name => {
  const licence = readFileSync(`node_modules/${name}/LICENSE`, 'utf8')
  if (!licence.trim()) throw Error(`Missing licence for ${name}`)
  return name + '\n' + licence.replaceAll('\r\n', '\n')
}).join('\n')

const entries = new Map([
  ['web/icons.js', '// Lucide - ISC license, see THIRD_PARTY.txt\nexport default ' + JSON.stringify(icons) + '\n'],
  ['web/THIRD_PARTY.txt', licences]
])
const mode = process.argv[2]
if (mode !== '--check' && mode !== '--write') throw Error('Use npm run assets or npm run typecheck')
for (const path of entries.keys()) {
  const current = lstatSync(path, {throwIfNoEntry: false})
  if (current && !current.isFile()) throw Error(`Expected a regular file at ${path}`)
}
for (const [path, content] of entries) {
  if (mode === '--write') writeFileSync(path, content)
  else if (readFileSync(path, 'utf8') !== content) throw Error(`Run npm run assets to update ${path}`)
}
console.log(`Verified ${Object.keys(icons).length} icons and ${packages.length} licences.`)
