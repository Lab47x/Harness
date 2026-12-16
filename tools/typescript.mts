// The Go host embeds web/ verbatim. Only compiled, checked-in JavaScript goes there.
import {execFileSync} from 'node:child_process'
import {lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const mode = process.argv[2]
if (mode !== '--write' && mode !== '--check') throw Error('Use npm run generate or npm run typecheck')

// Remove a filename here when moving its implementation to src/web/.
const legacy = new Set([
  'app.js', 'creative.js', 'image-settings.js', 'reviews.js', 'social.js', 'source-analysis.js',
  'tools.js', 'ui.js', 'vault.js', 'voice.js', 'workflows.js'
])
const icons = 'icons.js' // owned by assets.mjs

function generate(stage: string): void {
  execFileSync(process.execPath, [
    'node_modules/typescript/bin/tsc', '-p', 'src/web', '--noEmit', 'false', '--outDir', stage
  ], {stdio: 'inherit'})

  const outputs = new Map<string, string>()
  for (const file of readdirSync(stage)) {
    if (!/^[a-z][a-z0-9-]*\.js$/.test(file) || legacy.has(file) || file === icons) {
      throw Error(`Unexpected TypeScript output ${file}. Check the source name and legacy list.`)
    }
    const source = file.slice(0, -3) + '.ts'
    const header = `// Generated from src/web/${source} by npm run generate.\n`
    outputs.set(file, header + readFileSync(join(stage, file), 'utf8'))
  }

  const installed = new Set(readdirSync('web', {recursive: true, encoding: 'utf8'}))
  for (const file of legacy) {
    if (!installed.has(file)) throw Error(`Missing web/${file}. Check the legacy list.`)
  }
  for (const file of installed) {
    if (file === icons || legacy.has(file) || outputs.has(file)) continue
    if (/\.(?:[cm]?[jt]sx?|map|tsbuildinfo)$/i.test(file)) {
      throw Error(`Unexpected web/${file}. Remove obsolete outputs or add the source to src/web/.`)
    }
  }

  const stale: string[] = []
  for (const [file, text] of outputs) {
    const path = join('web', file)
    const current = lstatSync(path, {throwIfNoEntry: false})
    if (current && !current.isFile()) throw Error(`Expected a regular file at ${path}`)
    if (current && readFileSync(path, 'utf8') === text) continue
    if (mode === '--write') writeFileSync(path, text)
    else stale.push(path)
  }
  if (stale.length) throw Error(`Run npm run generate to update ${stale.join(', ')}`)
  console.log(`Verified web modules · ${outputs.size} TypeScript, ${legacy.size} JavaScript`)
}

const stage = mkdtempSync(join(tmpdir(), 'harness-ts-'))
try {
  generate(stage)
} finally {
  rmSync(stage, {recursive: true, force: true})
}
