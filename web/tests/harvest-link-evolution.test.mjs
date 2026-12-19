import assert from 'node:assert/strict'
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
const evolutionSettingsPath = path.resolve(ROOT, '../../qq-farm-evolution/web/src/components/settings/HarvestLinkSettings.vue')

test('收获关联面板完整复刻 evolution 的请求取消、关联账号展开和帮种说明', () => {
  assert.match(settings, /const controller = new AbortController\(\)/)
  assert.match(settings, /signal: controller\.signal/)
  assert.match(settings, /onUnmounted\(\(\) => controller\.abort\(\)\)/)
  assert.match(settings, /openAccount: \[accountId: string\]/)
  assert.match(settings, /emit\('openAccount', id\)/)
  assert.match(settings, /大号关闭自动种植且有空地时，小号会收到帮种提醒/)
  assert.match(settings, /双方达到四级密友且大号已开放权限/)
})

test('收获关联面板与 evolution 源文件逐字一致', () => {
  if (!existsSync(evolutionSettingsPath))
    return
  const reference = readFileSync(evolutionSettingsPath, 'utf8').replace(/\r\n/g, '\n')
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
