import { execFileSync } from 'node:child_process'
import { writeFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
const root = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57'
const evo = `${root}/qq-farm-evolution`
const dest = `${root}/qq-farm-bot/web/src/components/ui/AutomationSections.vue`
mkdirSync(path.dirname(dest), { recursive: true })
if (!existsSync(dest)) {
  const t = execFileSync('git', ['-C', evo, 'show', 'HEAD:web/src/components/ui/AutomationSections.vue']).toString('utf8')
  writeFileSync(dest, t, 'utf8')
  console.log('copied AutomationSections.vue', t.split('\n').length, 'lines')
} else {
  console.log('AutomationSections.vue already present')
}
