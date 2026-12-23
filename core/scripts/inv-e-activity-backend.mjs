import { readFileSync } from 'node:fs'
const root = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57'
const e = (rel) => readFileSync(`${root}/qq-farm-evolution/core/src/${rel}`, 'utf8')
// E worker ops we need + their required services
const w = e('core/worker.js')
const ops = ['getEmailSnapshot','getGameUpdateEvidence','getDogReadPanel','getCollectionReadPanel','getQingmeiActivity','getQingmeiProgress','setQingmeiPolicy','feedDog','getPetTravel','getTravelCards','getPetDiaries','getTravelFriends','runPetTravelAction','setPetTravelPolicy','continueQingmeiBrew','settleQingmeiBrew','startQingmeiBrew','claimQingmeiDailySeed']
const services = new Set()
for (const op of ops) {
  const i = w.indexOf(`case '${op}'`)
  if (i < 0) continue
  const seg = w.slice(i, i + 260)
  for (const m of seg.matchAll(/require\('\.\.\/services\/([^']+)'\)/g)) services.add(m[1])
}
console.log('services referenced by needed worker ops:')
console.log([...services].sort().join('\n'))
console.log('\nneeded route files exist:')
for (const f of ['controllers/admin-game-update-routes.js','controllers/admin-solar-calendar-routes.js','controllers/admin-activity-route-helpers.js','controllers/activity-read-cache.js','services/update-catalog.js','services/game-panel-readonly.js','services/game-update-evidence.js','services/qingmei-activity.js','services/shop-travel-actions.js','services/manual-commerce.js','services/email.js']) {
  try { e(f); console.log('  OK', f) } catch { console.log('  --', f) }
}
