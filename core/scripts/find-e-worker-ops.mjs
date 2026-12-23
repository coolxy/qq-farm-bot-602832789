import { readFileSync } from 'node:fs'
const w = readFileSync('C:/Users/60283/WorkBuddy/2026-11-02-04-05-57/qq-farm-evolution/core/src/core/worker.js', 'utf8')
const ops = ['getEmailSnapshot','getGameUpdateEvidence','getGameUpdateCatalog','getDogReadPanel','getCollectionReadPanel','getGamePanelReadScope','getQingmeiActivity','getQingmeiProgress','setQingmeiPolicy','feedDog','getFestival','getPetTravel','getTravelCards','getPetDiaries','getTravelFriends','runPetTravelAction','setPetTravelPolicy','continueQingmeiBrew','settleQingmeiBrew','startQingmeiBrew','claimQingmeiDailySeed']
for (const op of ops) {
  const i = w.indexOf(`case '${op}'`)
  if (i < 0) { console.log('----  ' + op); continue }
  const seg = w.slice(i, i + 220).split('\n').slice(0, 3).join(' ').replace(/\s+/g, ' ')
  console.log('FOUND ' + op + '  ::  ' + seg.slice(0, 130))
}
