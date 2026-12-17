// 牧场概览页一比一复刻 evolution `views/Ranch.vue`：
// 页面结构不再挂本地独有的升级预估 / 生涯卡，但后端 overview 视图仍要下发 levelForecast，
// 本地组件 `RanchLevelForecast.vue` 也仍存在（供分析页 / 其它页面复用）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const read = rel => fs.readFileSync(path.join(webRoot, rel), 'utf8').replace(/\r\n/g, '\n')

const overview = read('src/views/RanchOverview.vue')
const component = read('src/components/ranch/RanchLevelForecast.vue')
const stateTs = read('../core/src/services/ranch/state.ts')

test('牧场概览一比一复刻 evolution：不挂本地独有的升级预估卡', () => {
  assert.doesNotMatch(overview, /RanchLevelForecast/, '概览页按 evolution 结构，不渲染升级预估')
  assert.doesNotMatch(overview, /levelForecast/, '概览页不再读 levelForecast')
})

test('后端 overview 视图仍下发 levelForecast（数据能力不随页面裁剪）', () => {
  assert.match(stateTs, /state\.levelForecast = require\('\.\/level-forecast'\)\.getRanchLevelForecast\(/)
})

test('牧场预估组件仍在：文案按生产/收获口径，不复用农场作物文案', () => {
  assert.match(component, /aria-label="牧场升级预测"/)
  assert.match(component, /收产物后可升级/)
  assert.match(component, /在栏 \{\{ forecast\.animalCount \}\}/)
  assert.doesNotMatch(component, /已种植/)
})
