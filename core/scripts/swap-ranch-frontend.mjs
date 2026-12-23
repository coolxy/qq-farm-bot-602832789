import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const root = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57'
const evo = `${root}/qq-farm-evolution`
const webSrc = `${root}/qq-farm-bot/web/src`
const bak = `${root}/_ehead/localbaks`
mkdirSync(bak, { recursive: true })

function eHead(rel) {
  return execFileSync('git', ['-C', evo, 'show', `HEAD:web/src/${rel}`]).toString('utf8')
}
function backup(p) {
  if (!existsSync(p)) return
  const name = p.replace(webSrc + '/', '').replaceAll('/', '__')
  const dest = path.join(bak, name)
  if (!existsSync(dest)) copyFileSync(p, dest)
}

// Rewrites for ranch components: E lives in components/activity/, store is useRanchStore.
function rewriteRanch(t) {
  return t
    .replaceAll("'@/components/activity/RanchPanel.vue'", "'@/components/ranch/RanchPanel.vue'")
    .replaceAll("'@/components/activity/RanchStats.vue'", "'@/components/ranch/RanchStats.vue'")
    .replaceAll("'@/components/activity/RanchAlbum.vue'", "'@/components/ranch/RanchAlbum.vue'")
    .replaceAll("'@/components/activity/RanchAutomationSettings.vue'", "'@/components/ranch/RanchAutomationSettings.vue'")
    .replaceAll("'@/stores/ranch'", "'@/stores/ranch-console'")
    .replaceAll('useRanchStore', 'useRanchConsoleStore')
}

const jobs = [
  ['components/activity/RanchPanel.vue', 'components/ranch/RanchPanel.vue'],
  ['components/activity/RanchStats.vue', 'components/ranch/RanchStats.vue'],
  ['components/activity/RanchAlbum.vue', 'components/ranch/RanchAlbum.vue'],
  ['components/activity/RanchAutomationSettings.vue', 'components/ranch/RanchAutomationSettings.vue'],
]
for (const [eRel, lRel] of jobs) {
  const dest = `${webSrc}/${lRel}`
  backup(dest)
  mkdirSync(path.dirname(dest), { recursive: true })
  writeFileSync(dest, rewriteRanch(eHead(eRel)), 'utf8')
  console.log('wrote', lRel)
}

// Ranch view: E views/Ranch.vue -> local views/RanchOverview.vue
const viewDest = `${webSrc}/views/RanchOverview.vue`
backup(viewDest)
writeFileSync(viewDest, rewriteRanch(eHead('views/Ranch.vue')), 'utf8')
console.log('wrote views/RanchOverview.vue (from E views/Ranch.vue)')
