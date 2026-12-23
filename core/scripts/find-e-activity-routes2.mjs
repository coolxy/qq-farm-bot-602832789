import { readdirSync, statSync, readFileSync } from 'node:fs'
import path from 'node:path'
const dir = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57/qq-farm-evolution/core/src'
const want = /activity\/(festival|pet-travel|qingmei|dog-state|collection-state)/g
function walk(d) {
  for (const n of readdirSync(d)) {
    if (n === 'node_modules') continue
    const p = path.join(d, n)
    if (statSync(p).isDirectory()) { walk(p); continue }
    if (!/\.(js|ts)$/.test(n)) continue
    const s = readFileSync(p, 'utf8')
    for (const m of s.matchAll(want)) {
      const line = s.slice(s.lastIndexOf('\n', m.index) + 1, s.indexOf('\n', m.index))
      console.log(path.relative(dir, p).padEnd(50), '::', line.trim().slice(0, 90))
    }
  }
}
walk(dir)
