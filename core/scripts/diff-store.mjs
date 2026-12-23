import { readFileSync } from 'node:fs'
const root = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57'
const e = readFileSync(`${root}/_ehead/ranch.ts`, 'utf8')
const l = readFileSync(`${root}/qq-farm-bot/web/src/stores/ranch-console.ts`, 'utf8')
const ids = s => { const set = new Set(); for (const m of s.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]{3,})\b/g)) set.add(m[1]); return set }
const ei = ids(e); const li = ids(l)
const onlyE = [...ei].filter(x => !li.has(x)).filter(x => /rake|clean|feed|option|automation|quote|friend|receipt|boundary|gift|shine|album|slot/i.test(x))
const onlyL = [...li].filter(x => !ei.has(x)).filter(x => /rake|clean|feed|option|automation|quote|friend|receipt|boundary|gift|shine|album|slot/i.test(x))
console.log('E-only:', onlyE.sort().join(', '))
console.log('LOCAL-only:', onlyL.sort().join(', '))
