import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const panel = read('components/settings/YishuHuanfuActivityPanel.vue')
const featureSettings = read('components/settings/AccountFeatureSettings.vue')
const automationForm = read('components/settings/AutomationSettingsForm.vue')

// 面板必须覆盖的键：少一个用户就没法在界面上改，后端默认值会永远生效。
// 对齐上游后没有总开关 / 定时比价开关 / 高价立即卖出，故比价间隔只剩分钟字段。
const YISHU_KEYS = [
  'yishu_claim_seed',
  'yishu_share',
  'yishu_claim_commission',
  'yishu_commission_interval_hours',
  'yishu_scan_interval_minutes',
  'yishu_auto_sell',
  'yishu_sell_after_time',
  'yishu_sell_min_gain',
  'yishu_sell_keep_count',
  'yishu_scan_friend_limit',
  'yishu_sell_min_count',
  'yishu_sell_fallback_own',
]

// 本地曾有过、按「完全对齐上游」删掉的键：再出现就是回退。
const REMOVED_KEYS = [
  'yishu_enabled',
  'yishu_scan_enabled',
  'yishu_quick_sell_enabled',
  'yishu_quick_sell_price',
  'yishu_scan_interval_hours',
]

test('对齐上游后，自动化设置页同样不得再出现以薯换福开关', () => {
  assert.doesNotMatch(automationForm, /yishu_/, '自动化设置页不应再出现以薯换福开关，避免同一份配置两处编辑')

  const eventsStart = featureSettings.indexOf(`<div v-else-if="activeModule === 'events'"`)
  assert.ok(eventsStart > 0, '活动模块分支不存在')
  const events = featureSettings.slice(eventsStart)
  assert.ok(events.includes('<YishuHuanfuActivityPanel'), '活动面板缺少以薯换福卡片')
})

test('活动卡片里的以薯换福面板覆盖全部配置键', () => {
  for (const key of YISHU_KEYS)
    assert.ok(panel.includes(key), `以薯换福面板缺少 ${key}`)
})

test('对齐上游后，已删除的开关不得再出现在面板里', () => {
  for (const key of REMOVED_KEYS)
    assert.ok(!panel.includes(key), `以薯换福面板不应再出现 ${key}（已按对齐上游删除）`)
})

test('总开关计入活动项统计，模块状态与卡片标签保持一致', () => {
  const keysStart = featureSettings.indexOf('const activityKeys = computed')
  assert.ok(keysStart > 0)
  const keysBlock = featureSettings.slice(keysStart, featureSettings.indexOf('function activityKeyVisible'))
  for (const key of ['yishu_claim_seed', 'yishu_share', 'yishu_claim_commission', 'yishu_auto_sell'])
    assert.ok(keysBlock.includes(key), `activityKeys 缺少 ${key}，子开关开了模块仍显示未开启`)
  assert.ok(featureSettings.includes(`.some(key => automation.value.automation[key] === true) && '以薯换福'`), '活动卡片摘要缺少以薯换福标签')
})

test('面板自带开关行样式（父组件是 scoped，样式不会穿透）', () => {
  assert.match(panel, /<style scoped>/)
  assert.ok(panel.includes('.automation-setting-item'), '缺少 automation-setting-item 样式，开关行会失去边框')
})

test('活动卡片内用统一的中性背景，不再给以薯换福单独上色', () => {
  assert.doesNotMatch(panel, /bg-rose-/, '不应出现 rose 背景/边框，和活动弹窗里其他卡片保持同一底色')
  assert.match(panel, /border-\[var\(--surface-border\)\] rounded-lg p-4 space-y-3/, '应与节令小札卡片的容器样式一致')
})
