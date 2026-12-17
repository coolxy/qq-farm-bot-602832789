import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const dashboard = readFileSync(new URL('../src/views/Dashboard.vue', import.meta.url), 'utf8')
const balances = readFileSync(new URL('../src/components/overview/ResourceBalances.vue', import.meta.url), 'utf8')

/**
 * 资产卡库存区按 evolution 一比一：固定四项（普通化肥 / 有机化肥 / 普通收藏点 / 典藏收藏点）。
 *
 * evolution 的库存区只有收藏点（3001 / 3002）两项，本地版在此之前多塞了
 * 「作物图鉴 / 超变图鉴」两条本地自定义分数、并用 `extras` 机制挂进去。
 * 一比一复刻后这两条被移除 —— 收藏点本身已经是 evolution 的口径，
 * 图鉴分数属于图鉴页的职责，不该塞进资产卡。
 */
test('资产卡库存区固定四项，普通收藏点 / 典藏收藏点按物品 ID 取值', () => {
  assert.match(balances, /label: '普通化肥', value: amount\(1011\)/)
  assert.match(balances, /label: '有机化肥', value: amount\(1012\)/)
  assert.match(balances, /label: '普通收藏点', value: amount\(3001\)/)
  assert.match(balances, /label: '典藏收藏点', value: amount\(3002\)/)
  assert.doesNotMatch(balances, /extras/, '库存区不再接受额外的 extras 条目')
  assert.doesNotMatch(balances, /作物图鉴|超变图鉴/, '图鉴分数不进资产卡')
})

test('概览页不再自行拉图鉴分数，图鉴由图鉴页自己负责', () => {
  assert.doesNotMatch(dashboard, /useIllustratedStore/, '概览页不再依赖图鉴 store')
  assert.doesNotMatch(dashboard, /illustratedFraction/, '概览页不再计算图鉴分数')
  assert.doesNotMatch(dashboard, /inventoryExtras/, '概览页不再向资产卡传 extras')
  assert.doesNotMatch(dashboard, /lastIllustratedFetchAt/, '概览页不再轮询图鉴接口')
})
