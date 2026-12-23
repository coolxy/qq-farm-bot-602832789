import { readFileSync } from 'node:fs'
const s = readFileSync('C:/Users/60283/WorkBuddy/2026-11-02-04-05-57/qq-farm-evolution/core/src/controllers/admin-ranch-routes.js', 'utf8')
const lines = s.split('\n')
// find lines mentioning feedChange / changeWindows / shine.nextChange and print a window
let anchor = lines.findIndex(l => l.includes('feedChange'))
if (anchor < 0) anchor = lines.findIndex(l => l.includes('changeWindows'))
console.log('anchor line ~', anchor + 1)
console.log(lines.slice(Math.max(0, anchor - 60), anchor + 20).map((l, i) => (Math.max(0, anchor - 60) + i + 1) + ': ' + l).join('\n'))
