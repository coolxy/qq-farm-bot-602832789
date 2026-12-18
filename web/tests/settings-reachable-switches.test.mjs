import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

import { fileURLToPath } from 'node:url'

// 死代码组件陷阱的结构性守护。
//
// 背景：AutomationSettingsForm.vue 自 v3.30.0（29380ddf）起不再被 Settings.vue 引用，
// 唯一调用方是 views/RanchStrategy.vue，而该处**全部传 in-ranch**；组件内部有 7 处
// v-if="!inRanch"，因此这些分区恒假、永不渲染。任何只挂在这个组件里的开关 = 用户
// 完全无法控制（v3.50.9 曾因此让 farm_illustrated / friend 两个默认 true 的总开关
// 既在跑又关不掉）。
//
// 这个文件钉两件事：
//   1. 结构不变量：Settings.vue 只引用 AccountFeatureSettings，不再引用 AutomationSettingsForm；
//      RanchStrategy 调用时恒传 in-ranch（⇒ 组件内 v-if="!inRanch" 恒假）。
//   2. 已迁移字段必须留在「可达组件树」里：从 AccountFeatureSettings.vue 出发做 import
//      图遍历，逐字段断言真渲染组件里有入口。用可达性而不是全前端文本搜索，是因为后者
//      会把死代码组件里的引用误算成「已覆盖」。

const here = dirname(fileURLToPath(import.meta.url))
const webSrc = resolve(here, '../src')

const readSrc = rel => readFileSync(join(webSrc, rel), 'utf8')

// '@/x' / './x' / '../x' → 绝对路径（不含扩展名解析，交给 resolveModule）
function resolveModule(spec, fromFile) {
  let base
  if (spec.startsWith('@/'))
    base = join(webSrc, spec.slice(2))
  else if (spec.startsWith('.'))
    base = resolve(dirname(fromFile), spec)
  else return null // 裸包名（vue / pinia 等）不跟

  for (const candidate of [base, `${base}.vue`, `${base}.ts`, join(base, 'index.vue'), join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile())
      return candidate
  }
  return null
}

// 从入口组件出发，收集所有可达 .vue 文件的合并文本
function reachableText(entryAbs) {
  const seen = new Set()
  const chunks = []
  const queue = [entryAbs]

  while (queue.length) {
    const file = queue.shift()
    if (seen.has(file))
      continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    chunks.push(source)
    // 只跟 import ... from '...' 里的相对/别名路径
    for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      const resolved = resolveModule(match[1], file)
      if (resolved && !seen.has(resolved))
        queue.push(resolved)
    }
  }

  return { text: chunks.join('\n'), files: [...seen] }
}

const entry = join(webSrc, 'components/settings/AccountFeatureSettings.vue')
const reachable = reachableText(entry)
const reachableJoined = reachable.text

const deadCodeFile = join(webSrc, 'components/settings/AutomationSettingsForm.vue')
const deadCode = readFileSync(deadCodeFile, 'utf8')

test('结构不变量：Settings.vue 只引用真渲染组件，AutomationSettingsForm 仅剩 in-ranch 调用方', () => {
  const settings = readSrc('views/Settings.vue')
  const ranchStrategy = readSrc('views/RanchStrategy.vue')

  assert.match(settings, /AccountFeatureSettings/, 'Settings.vue 必须引用 AccountFeatureSettings')
  assert.doesNotMatch(settings, /AutomationSettingsForm/, 'Settings.vue 不应再引用 AutomationSettingsForm')

  // 唯一调用方恒传 in-ranch ⇒ 组件内 v-if="!inRanch" 恒假
  const calls = [...ranchStrategy.matchAll(/<AutomationSettingsForm[\s\S]*?\/?>/g)].map(m => m[0])
  assert.ok(calls.length > 0, 'RanchStrategy 仍在调用 AutomationSettingsForm')
  for (const call of calls) assert.match(call, /in-ranch/, 'RanchStrategy 的每次调用都必须传 in-ranch')

  // 死代码区规模：9 处 v-if="!inRanch"。数量变化说明有人动了这块结构，需要重新审视。
  // 7 → 8 是 v3.50.18 同步上游「宠物旅行自动化」时加的：上游把该分区挂在
  // AutomationSettingsForm 的 !inRanch 里（恒假），已同步迁到 AccountFeatureSettings。
  // 8 → 7 是 v3.50.22 把「常驻玩法：宠物旅行自动化」整块删掉；后续入口最终收敛到
  // AccountFeatureSettings 的农场「日常」模块，宠物页只展示数据与手动操作。
  // 7 → 9 是本轮同步 li/main：上游新增「琼酿换万金」与「宠物看护自动化」两个分区，
  // 已同步迁到 AccountFeatureSettings（活动区 / 农场日常区），这里仍恒假。
  const deadBranches = [...deadCode.matchAll(/v-if="!inRanch"/g)].length
  assert.equal(deadBranches, 9, 'AutomationSettingsForm 里 v-if="!inRanch" 的分区数量变化了，请重新评估死代码范围')
})

test('可达组件树本身是通的：入口能遍历到多个子组件', () => {
  // 如果 import 解析失效，reachableText 会只返回入口自己，后面的字段断言就成了空转。
  assert.ok(reachable.files.length >= 8, `可达组件树过小（${reachable.files.length} 个），import 解析可能失效`)
  assert.ok(reachable.files.some(f => f.endsWith('AccountFeatureSettings.vue')), '入口自己必须在集合里')
})

// P0/P1 已迁移字段：每一个都必须在真渲染组件树里有入口。
// 这张表只增不减 —— 从死代码组件搬出来的开关，不允许再搬回去。
//
// 每条 = [字段名, 说明, 绑定形式]。绑定形式必填，因为裸 includes 会被**注释里的字段名**
// 骗过（v3.50.10 反向验证时实测：把 mystery_shop_auto_buy 的 BaseSwitch 删掉后，
// 只剩注释里那行「mystery_shop_auto_buy 是…总开关」，includes 依然为真、测试依然绿）。
// 所以断言一律落到真实的绑定/绑定式调用上。
const BIND = key => new RegExp(`automation\\.automation\\.${key}\\b`)

const MIGRATED = [
  ['farm_illustrated', '图鉴自动领奖总开关（默认 true、每 5 分钟巡检）', BIND('farm_illustrated')],
  ['illustrated_auto_claim_rewards', '图鉴每日领奖', BIND('illustrated_auto_claim_rewards')],
  ['illustrated_auto_buy_missing_seeds', '图鉴自动补种', BIND('illustrated_auto_buy_missing_seeds')],
  ['illustrated_buy_skip_bag', '一键购买跳过背包已有', BIND('illustrated_buy_skip_bag')],
  ['farm_harvest_tiangong', '自动收获天工作物', BIND('farm_harvest_tiangong')],
  ['show_manual_fertilizer', '显示手动施肥按钮', BIND('show_manual_fertilizer')],
  ['friend', '好友互动总开关（默认 true）', BIND('friend')],
  ['friend_help', '帮助好友', BIND('friend_help')],
  ['friend_bad', '好友捣乱', BIND('friend_bad')],
  ['friend_golden_bug', '放黄金虫', BIND('friend_golden_bug')],
  ['friend_help_exp_limit', '经验满只帮护主犬', BIND('friend_help_exp_limit')],
  ['friend_steal', '自动偷菜', BIND('friend_steal')],
  ['friend_help_protect_dog_ignore_exp_limit', '护主犬经验满仍帮忙', BIND('friend_help_protect_dog_ignore_exp_limit')],
  ['mystery_shop_auto_buy', '神秘商人自动购买总开关', BIND('mystery_shop_auto_buy')],
  ['skip_auto_social_cleanup', '巡田时保留农场放置道具', BIND('skip_auto_social_cleanup')],
  // 宠物旅行自动化位于「日常」模块；川蜀纪行战令自动领取单独归入「活动」模块。
  ['chuanshu_auto_claim_pass', '川蜀纪行战令独立自动领取', BIND('chuanshu_auto_claim_pass')],
  ['travel_auto_enabled', '宠物旅行自动化总开关', BIND('travel_auto_enabled')],
  ['travel_auto_claim_letter', '自动领取信件奖励', BIND('travel_auto_claim_letter')],
  ['travel_auto_claim_settle', '自动领取游历结算 / 日记奖励', BIND('travel_auto_claim_settle')],
  ['travel_auto_claim_initial', '自动领取初始奖励', BIND('travel_auto_claim_initial')],
  ['travel_auto_claim_card', '自动领取卡牌奖励', BIND('travel_auto_claim_card')],
  ['travel_auto_invite', '自动邀请好友同游', BIND('travel_auto_invite')],
  ['travel_auto_accept_invite', '自动接受好友同游邀请', BIND('travel_auto_accept_invite')],
  ['travel_auto_guard_swap', '高加点狗看护时自动收回换岗', BIND('travel_auto_guard_swap')],
  ['travel_auto_buy_food', '食物库存为 0 自动购买', BIND('travel_auto_buy_food')],
  ['travel_auto_buy_allow_gold', '买食物允许金币', BIND('travel_auto_buy_allow_gold')],
  ['travel_auto_buy_allow_coupon', '买食物允许点券', BIND('travel_auto_buy_allow_coupon')],
  ['travel_auto_buy_allow_diamond', '买食物允许钻石', BIND('travel_auto_buy_allow_diamond')],
]

// 注释剥离：断言前先去掉 HTML 注释与 // 行注释、/* */ 块注释，
// 否则「注释里提到字段名」会冒充「真的接了绑定」。
function stripComments(source) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

test('已从死代码组件迁移出来的开关，都留在真渲染组件树里（按真实绑定校验，不认注释）', () => {
  const codeOnly = stripComments(reachableJoined)
  const missing = MIGRATED
    .filter(([, , pattern]) => !pattern.test(codeOnly))
    .map(([key, label]) => `${key}（${label}）`)
  assert.deepEqual(missing, [], `以下开关在可达组件树里找不到真实绑定（注释不算）：\n  ${missing.join('\n  ')}`)
})

test('这些开关确实写在 AccountFeatureSettings.vue 本体里，而不是子组件里被顺手带到', () => {
  // 用组件本体（剥注释后）再验一次：主面板上必须直接可见，用户不需要多点一层。
  const body = stripComments(readSrc('components/settings/AccountFeatureSettings.vue'))
  const inBody = MIGRATED.filter(([, , pattern]) => pattern.test(body)).map(([key]) => key)
  assert.ok(
    inBody.length >= 12,
    `AccountFeatureSettings.vue 本体只覆盖 ${inBody.length}/${MIGRATED.length} 个开关，主面板可见性不足`,
  )
})

test('死代码组件仍存在（不删是刻意的），但它的字段不再被当作唯一入口', () => {
  // 保留这个文件是因为 RanchStrategy 还在用它的 in-ranch 分支。
  // 断言它存在、且 in-ranch 分支里的字段不构成任何「唯一入口」——
  // 具体做法：它里面出现的 automation.automation.X 若同时出现在 MIGRATED，
  // 就必须也能在可达树里找到（上一条测试已覆盖）。
  assert.ok(deadCode.length > 0, 'AutomationSettingsForm.vue 仍被 RanchStrategy 使用，不能删')
  assert.match(deadCode, /inRanch/, '组件仍有 inRanch prop')
})

test('说明文案提示两条图鉴链路互不替代，避免用户误以为关一个就全停', () => {
  const body = readSrc('components/settings/AccountFeatureSettings.vue')
  assert.match(body, /每 5 分钟巡检/, '高频巡检与每日任务必须用文案区分')
  assert.match(body, /两条链路互不替代/, '必须显式说明两条链路互不替代')
})
