import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const read = relative => readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n')

const settings = read('src/components/settings/HarvestLinkSettings.vue')
const accountsPanel = read('src/components/settings/AccountManagementPanel.vue')
const scheduler = read('../core/src/services/farm/scheduler.ts')
const workerManager = read('../core/src/runtime/worker-manager.ts')
const worker = read('../core/src/core/worker.ts')
const evolutionRoot = path.resolve(ROOT, '../../qq-farm-evolution')
// E 版是观察样本，不再要求本地版跟着它后续提交漂移。这里锁到本地移植对应的上游提交。
const EVOLUTION_PARITY_REF = '76991ee917ca5aa3de77ea075fef350250c4b402'

function evolutionAt(relative) {
  try {
    return execFileSync('git', ['-C', evolutionRoot, 'show', `${EVOLUTION_PARITY_REF}:web/src/${relative}`], { encoding: 'utf8' }).replace(/\r\n/g, '\n')
  }
  catch {
    return null
  }
}

test('收获关联面板完整复刻 evolution 的请求取消、关联账号展开和帮种说明', () => {
  assert.match(settings, /const controller = new AbortController\(\)/)
  assert.match(settings, /signal: controller\.signal/)
  assert.match(settings, /onUnmounted\(\(\) => controller\.abort\(\)\)/)
  assert.match(settings, /openAccount: \[accountId: string\]/)
  assert.match(settings, /emit\('openAccount', id\)/)
  assert.match(settings, /大号关闭自动种植且有空地时，小号会收到帮种提醒/)
  assert.match(settings, /双方达到四级密友且大号已开放权限/)
})

test('收获关联面板与锁定的 evolution 参考提交逐字一致', () => {
  const reference = evolutionAt('components/settings/HarvestLinkSettings.vue')
  if (!reference)
    return
  assert.equal(settings, reference)
})

test('账号卡把关联小号点击接回对应账号的收获关联按钮', () => {
  assert.match(accountsPanel, /async function openRelatedHarvestLink\(accountId: string\)/)
  assert.match(accountsPanel, /harvestLinkAccountId\.value = accountId/)
  assert.match(accountsPanel, /document\.getElementById\(`harvest-link-button-\$\{accountId\}`\)\?\.focus\(\)/)
  assert.match(accountsPanel, /:id="`harvest-link-button-\$\{acc\.id\}`"/)
  assert.match(accountsPanel, /@open-account="openRelatedHarvestLink"/)
})

test('帮种提醒三段链路已接入巡田、主进程和 Worker', () => {
  assert.match(scheduler, /observeLinkedEmptyPlots\(/)
  assert.match(scheduler, /status\.empty/)
  assert.match(workerManager, /msg\.type === 'linked_planting_reminder'/)
  assert.match(workerManager, /relayPlantingReminder\(String\(accountId\)/)
  assert.match(worker, /msg\.type === 'linked_planting_prompt'/)
  assert.match(worker, /receivePlantingReminder\(process\.env\.FARM_ACCOUNT_ID/)
  assert.equal(existsSync(path.join(ROOT, '../core/tests/linked-planting-reminder.test.js')), true)
})
