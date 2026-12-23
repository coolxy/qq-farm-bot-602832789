import { readdirSync, statSync, readFileSync } from 'node:fs'
import path from 'node:path'
const dir = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57/qq-farm-evolution/core/src/controllers'
const want = /(festival|pet-travel|qingmei|game-update|emails|dog-state|collection-state|dog\/feed)/
function walk(d) {
  for (const n of readdirSync(d)) {
    const p = path.join(d, n)
    if (statSync(p).isDirectory()) { walk(p); continue }
    if (!/\.js$/.test(n)) continue
    const s = readFileSync(p, 'utf8')
    for (const m of s.matchAll(/app\.(get|post|use)\(\s*['`]([^'`]+)['`]/g)) {
      if (want.test(m[2])) console.log(m[1].toUpperCase().padEnd(4), m[2].padEnd(40), '<=', path.relative(dir, p))
    }
  }
}
walk(dir)
