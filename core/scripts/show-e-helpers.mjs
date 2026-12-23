import { readFileSync } from 'node:fs'
const s = readFileSync('C:/Users/60283/WorkBuddy/2026-11-02-04-05-57/qq-farm-evolution/core/src/controllers/admin-ranch-routes.js', 'utf8')
const lines = s.split('\n')
for (const fn of ['nextFeedChange', 'nextShineChange', 'function nextFeedChange', 'function nextShineChange']) {
  const idx = lines.findIndex(l => l.includes(fn) && (l.includes('function') || l.includes('=>')))
  if (idx >= 0) {
    console.log(`=== ${fn} @ ${idx + 1} ===`)
    console.log(lines.slice(idx, idx + 22).map(l => l).join('\n'))
    console.log()
  }
}
