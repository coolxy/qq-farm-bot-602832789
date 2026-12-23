import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const root = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57'
const src = path.join(root, 'qq-farm-bot/core/src')
const evo = path.join(root, 'qq-farm-evolution')
const stage = path.join(src, 'evolution-ranch-new')

// fresh stage
rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })

// copy local non-ranch support files (behavior, game-request-deferral, item-amounts, ...)
const localRanch = path.join(src, 'evolution-ranch')
for (const name of readdirSync(localRanch)) {
  if (name.startsWith('ranch-')) continue
  copyFileSync(path.join(localRanch, name), path.join(stage, name))
}

// copy E HEAD ranch-*.js via git show (raw stdout as buffer => no re-encoding)
const files = execFileSync('git', ['-C', evo, 'ls-tree', '--name-only', 'HEAD', 'core/src/services/'],
  { encoding: 'utf8' }).split('\n').filter(n => /^core\/src\/services\/ranch-.*\.js$/.test(n))

for (const rel of files) {
  const buf = execFileSync('git', ['-C', evo, 'show', `HEAD:${rel}`]) // buffer
  let text = buf.toString('utf8')
  text = text.replaceAll("require('../gameConfig/RanchManual.json')", "require('./RanchManual.json')")
  text = text.replaceAll("require('../utils/behavior')", "require('./behavior')")
  text = text.replaceAll("require('../utils/game-request-deferral')", "require('./game-request-deferral')")
  const name = path.basename(rel)
  writeFileSync(path.join(stage, name), text, 'utf8')
}

console.log(`staged ${files.length} E ranch files (utf8-safe)`)

// audit external requires
const srcRoot = src
const all = readdirSync(stage).filter(n => n.endsWith('.js'))
const reqs = new Set()
for (const n of all) {
  const t = readFileSync(path.join(stage, n), 'utf8')
  for (const m of t.matchAll(/require\('([^']+)'\)/g)) {
    if (m[1].startsWith('..')) reqs.add(m[1])
  }
}
for (const r of [...reqs].sort()) {
  const rel = r.replace(/^\.\.\//, '')
  const bases = [`${srcRoot}/${rel}.ts`, `${srcRoot}/${rel}.js`, `${srcRoot}/${rel}/index.ts`, `${srcRoot}/${rel}`]
  const ok = bases.some(b => { try { return readFileSync(b) } catch { return false } } )
  console.log(`${r.padEnd(40)} ${ok ? 'OK' : 'MISSING'}`)
}
