import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const dashboard = read('../src/views/Dashboard.vue')
const earnings = read('../src/components/DailyEarnings.vue')
const balances = read('../src/components/overview/ResourceBalances.vue')
const stats = read('../../core/src/services/stats.ts')

// 2026-12 起概览页整体移植 evolution：今日四项数值（经验 / 金币 / 点券 / 金豆）
// 由「农场收益」卡片（DailyEarnings）承载，数据源改为后端 farmDailyEarnings
// （只累计在线期间观测到的增加额，附昨日）。旧的「今日统计四卡」已退役。

test('农场收益卡片列出 经验 / 金币 / 点券 / 金豆 四项，并直接读后端同源字段', () => {
  assert.match(earnings, /\{ key: 'exp', label: '经验'/)
  assert.match(earnings, /\{ key: 'gold', label: '金币'/)
  assert.match(earnings, /\{ key: 'coupon', label: '点券'/)
  assert.match(earnings, /\{ key: 'goldBean', label: '金豆'/)
  assert.match(earnings, /amount\(data\?\.amounts\[item\.key\]\)/, '数值直接读后端 amounts，前端不自算')
  assert.match(earnings, /昨日 \{\{ amount\(data\?\.yesterday\?\.amounts\[item\.key\]\) \}\}/, '附带昨日对比')
  assert.match(dashboard, /<DailyEarnings[\s\S]{0,120}:data="status\.farmDailyEarnings"/, '首页把后端 farmDailyEarnings 交给卡片')
  assert.doesNotMatch(dashboard, /todayGoldBeanGained = computed\(\(\) => Math\.max\(0,/, '金豆不能夹断')
  assert.doesNotMatch(dashboard, /localStorage/, '不再写浏览器本地基线')
  for (const legacy of ['TODAY_BEAN_BASELINE_KEY', 'resolveGoldBeanDelta', 'beanBaselineMemory', 'localDayKey', 'ov-today-value', 'ov-today-gold'])
    assert.doesNotMatch(dashboard, new RegExp(legacy), `前端不应再有 ${legacy}`)
})

test('数值后面不再带单位「次」，空值显示破折号', () => {
  assert.doesNotMatch(dashboard, />次<\/small>/)
  assert.doesNotMatch(earnings, />次</)
  assert.match(earnings, /return '—'/)
})

test('后端 farmDailyEarnings：四项同源、只累加观测到的增加额、附昨日并持久化', () => {
  assert.match(stats, /const earningsKeys = \['exp', 'gold', 'coupon', 'goldBean'\] as const;/)
  assert.match(stats, /function observeEarnings\(values: Record<EarningsKey, number>\): void/, '增量在服务端观测')
  assert.match(stats, /farmDailyEarnings: currentDateKey \? earningsSnapshot\(\) : null/, 'getStats 下发 farmDailyEarnings')
  assert.match(stats, /function restoreEarnings\(record: any, day: string\): void/, '隔天把存档的今天转为昨天')
  assert.match(stats, /earnings: \{ \.\.\.daily \},\r?\n\s*yesterday,/, '存档字段 earnings / yesterday')
  assert.match(stats, /restoreEarnings\(\{ date: currentDateKey, earnings: daily \}, todayKey\)/, '跨天把今天转为昨天')
})

test('后端 sessionGoldBeanGained 仍随状态下发，供资产卡「本次运行」使用', () => {
  assert.match(stats, /sessionGoldBeanGained: session\.goldBeanGained/)
  assert.match(stats, /session\.goldGained = currentGold - \(initialState\.gold as number\)/)
  assert.doesNotMatch(stats, /Math\.max\(0,\s*session\.goldBeanGained/, '后端不做归零夹断')
})

test('资产卡：金币 / 点券显示本次运行增量为负时用负向色', () => {
  assert.match(balances, /resource\('金币', 'i-fas-coins', 'gold', props\.balances\?\.gold, formatGoldAmount, props\.goldGained\)/)
  assert.match(balances, /resource\('点券', 'i-carbon-ticket', 'ticket', props\.balances\?\.coupon, formatCouponAmount, props\.couponGained\)/)
  assert.match(balances, /negative: gain < 0/)
  assert.match(balances, /class="delta" :class="\{ negative: item\.negative \}"/)
  assert.match(dashboard, /:gold-gained="status\?\.sessionGoldGained" :coupon-gained="status\?\.sessionCouponGained"/)
})

// ---- 以下为后端「本次运行金豆净值」基线链路（沿用原 today-stats-bean-coupon 的约束） ----
const runtimeState = read('../../core/src/runtime/runtime-state.ts')
const worker = read('../../core/src/core/worker.ts')

test('后端 sessionGoldBeanGained 下发且与金币/点券同为当日净值', () => {
  assert.match(runtimeState, /sessionGoldBeanGained: 0/, '未登录默认 status 也要带这个字段')
  assert.match(stats, /session\.goldBeanGained = initialState\.goldBean === null\s*\? 0\s*: currentGoldBean - \(initialState\.goldBean as number\)/, '净值 = 当前余额 - 当日基线；基线未就绪时显示 0')
  assert.match(stats, /session\.couponGained = currentCoupon - \(initialState\.coupon as number\)/)
  assert.match(stats, /goldBean: currentGoldBean/, '余额仍照常下发')
})

test('金豆基线在后端由跨天/登录/持久化三条链路统一接管', () => {
  assert.match(stats, /initialState\.goldBean = null/, '跨天时基线留空')
  assert.match(stats, /if \(initialState\.goldBean === null && currentGoldBean > 0\)\s*initialState\.goldBean = currentGoldBean/, '只用有效余额初始化基线')
  assert.match(stats, /session\.goldBeanGained = 0/, '登录与跨天重置都要清增量')
  assert.match(stats, /const restoredGoldBean = restoreInitialBaseline\(savedInitial\.goldBean\)/, '同日重启恢复基线')
  assert.match(stats, /function restoreInitialBaseline\(raw: any\): number \| null/)
  assert.match(stats, /function initStats\(gold: number \| null, exp: number \| null, coupon: number \| null = null, goldBean: number \| null = null\)/)
  assert.match(stats, /function toBaseline\(raw: any\): number \| null/)
  assert.match(stats, /initialState\.goldBean = b !== null && Number\.isFinite\(b\) && b >= 0 \? b : null/)
  assert.match(worker, /goldBeanReady \? \(latest\.goldBean \?\? 0\) : null/, '背包同步失败时不能把占位 0 当基线')
  assert.match(worker, /latest\.gold \?\? null/)
  assert.match(worker, /goldBeanReady = true/)
})
