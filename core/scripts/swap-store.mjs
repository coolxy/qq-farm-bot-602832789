import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
const root = 'C:/Users/60283/WorkBuddy/2026-11-02-04-05-57'
const srcStore = `${root}/qq-farm-bot/web/src/stores/ranch-console.ts`
const eHead = `${root}/_ehead/ranch.ts`

// backup local store
copyFileSync(srcStore, `${root}/_ehead/ranch-console.local.bak.ts`)

let t = readFileSync(eHead, 'utf8')
t = t.replaceAll("useRanchStore", "useRanchConsoleStore")
t = t.replaceAll("defineStore('ranch'", "defineStore('ranch-console'")
writeFileSync(srcStore, t, 'utf8')
console.log('store swapped: ranch.ts -> ranch-console.ts (E HEAD)')
console.log('lines:', t.split('\n').length)
