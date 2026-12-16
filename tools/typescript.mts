// Go embeds web/ and the packager copies extension/ verbatim. Compile elsewhere.
import {execFileSync} from 'node:child_process'
import {lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Script} from 'node:vm'

const mode = process.argv[2]
if (mode !== '--write' && mode !== '--check') throw Error('Use npm run generate or npm run typecheck')

// Remove a filename here when moving its implementation to src/<target>/.
const legacy = {
  web: new Set([
    'app.js', 'creative.js', 'image-settings.js', 'reviews.js', 'social.js', 'source-analysis.js',
    'tools.js', 'ui.js', 'vault.js', 'voice.js', 'workflows.js'
  ]),
  extension: new Set(['bridge.js', 'page.js', 'reader.js', 'studio.js'])
}

function compile(root: string, target: keyof typeof legacy): Map<string, string> {
  const stage = join(root, target)
  const project = `src/${target}`
  execFileSync(process.execPath, [
    'node_modules/typescript/bin/tsc', '-p', project, '--noEmit', 'false', '--outDir', stage
  ], {stdio: 'inherit'})

  const reserved = new Set(legacy[target])
  if (target === 'web') reserved.add('icons.js') // owned by assets.mts

  const outputs = new Map<string, string>()
  for (const file of readdirSync(stage)) {
    if (!/^[a-z][a-z0-9-]*\.js$/.test(file) || reserved.has(file)) {
      throw Error(`Unexpected TypeScript output ${file}. Check the source name and legacy list.`)
    }
    const source = `${project}/${file.slice(0, -3)}.ts`
    const path = join(target, file)
    const current = lstatSync(path, {throwIfNoEntry: false})
    if (current && !current.isFile()) throw Error(`Expected a regular file at ${path}`)
    const js = readFileSync(join(stage, file), 'utf8')
    // Parse without executing. The popup and importScripts workers are classic scripts.
    if (target === 'extension') new Script(js, {filename: path})
    const text = `// Generated from ${source} by npm run generate.\n${js}`
    outputs.set(path, text)
  }

  const installed = new Set(readdirSync(target, {recursive: true, encoding: 'utf8'}))
  for (const file of legacy[target]) {
    if (!installed.has(file)) throw Error(`Missing ${target}/${file}. Check the legacy list.`)
  }
  for (const file of installed) {
    if (reserved.has(file) || outputs.has(join(target, file))) continue
    if (/\.(?:[cm]?[jt]sx?|map|tsbuildinfo)$/i.test(file)) {
      throw Error(`Unexpected ${target}/${file}. Remove obsolete outputs or add the source to ${project}/.`)
    }
  }
  return outputs
}

const root = mkdtempSync(join(tmpdir(), 'harness-ts-'))
try {
  // A failure in either target must leave both checked-in builds alone.
  const outputs = new Map([...compile(root, 'web'), ...compile(root, 'extension')])
  const stale: string[] = []
  for (const [path, text] of outputs) {
    if (lstatSync(path, {throwIfNoEntry: false}) && readFileSync(path, 'utf8') === text) continue
    if (mode === '--write') writeFileSync(path, text)
    else stale.push(path)
  }
  if (stale.length) throw Error(`Run npm run generate to update ${stale.join(', ')}`)
  console.log(`Verified ${outputs.size} TypeScript outputs for the desktop and browser extension.`)
} finally {
  rmSync(root, {recursive: true, force: true})
}
