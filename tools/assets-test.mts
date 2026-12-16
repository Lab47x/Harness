import assert from 'node:assert/strict'
import {execSync} from 'node:child_process'
import {cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'

test('npm run assets restores a missing web/icons.js', t => {
  const root = join(import.meta.dirname, '..')
  const cwd = mkdtempSync(join(tmpdir(), 'harness-assets-'))
  t.after(() => rmSync(cwd, {recursive: true, force: true}))

  for (const path of ['package.json', 'tsconfig.base.json', 'src', 'tools', 'web', 'extension']) {
    cpSync(join(root, path), join(cwd, path), {recursive: true})
  }
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'junction')
  const icons = join(cwd, 'web/icons.js')
  rmSync(icons, {force: true})

  execSync('npm run assets', {cwd})
  assert.match(readFileSync(icons, 'utf8'), /"file-code-2":"<path/)
})
