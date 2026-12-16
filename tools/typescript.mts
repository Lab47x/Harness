// Go embeds web/ and the packager copies extension/ verbatim. Compile elsewhere.
import {execFileSync} from 'node:child_process'
import {lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Script} from 'node:vm'

const mode = process.argv[2]
if (mode !== '--write' && mode !== '--check') throw Error('Use npm run generate or npm run typecheck')

type BrowserTarget = 'web' | 'extension'

function emit(root: string, target: string): string {
  const stage = join(root, target)
  const project = `src/${target}`
  execFileSync(process.execPath, [
    'node_modules/typescript/bin/tsc', '-p', project, '--noEmit', 'false', '--outDir', stage
  ], {stdio: 'inherit'})

  return stage
}

function compile(root: string, target: BrowserTarget): Map<string, string> {
  const stage = emit(root, target)
  const project = `src/${target}`
  // The icon catalogue is emitted separately from the compiled web modules.
  const isCatalogue = (file: string) => target === 'web' && file === 'icons.js'

  const outputs = new Map<string, string>()
  for (const file of readdirSync(stage)) {
    if (!/^[a-z][a-z0-9-]*\.js$/.test(file) || isCatalogue(file)) {
      throw Error(`Unexpected TypeScript output ${file}. Check the source name.`)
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
  for (const file of installed) {
    if (isCatalogue(file) || outputs.has(join(target, file))) continue
    if (/\.(?:[cm]?[jt]sx?|map|tsbuildinfo)$/i.test(file)) {
      throw Error(`Unexpected ${target}/${file}. Remove obsolete outputs or add the source to ${project}/.`)
    }
  }
  return outputs
}

const root = mkdtempSync(join(tmpdir(), 'harness-ts-'))
try {
  // Compile all three environments before updating any shipped file.
  const outputs = new Map([...compile(root, 'web'), ...compile(root, 'extension')])
  const runner = 'review_journey.cjs'
  const source = readFileSync(join(emit(root, 'runner'), runner), 'utf8')
  new Script(source, {filename: runner})
  outputs.set(runner, '// Generated from src/runner/review_journey.cts by npm run generate.\n' + source)
  const stale: string[] = []
  for (const [path, text] of outputs) {
    const current = lstatSync(path, {throwIfNoEntry: false})
    if (current && !current.isFile()) throw Error(`Expected a regular file at ${path}`)
    if (current && readFileSync(path, 'utf8') === text) continue
    if (mode === '--write') writeFileSync(path, text)
    else stale.push(path)
  }
  if (stale.length) throw Error(`Run npm run generate to update ${stale.join(', ')}`)
  console.log(`Verified ${outputs.size} TypeScript outputs for the desktop, extension and review runner.`)
} finally {
  rmSync(root, {recursive: true, force: true})
}
