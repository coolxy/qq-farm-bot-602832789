/**
 * 概览页移植 evolution（2026-12）后的回归：新组件接线 + 新工具函数行为 + 新路由。
 * 工具函数用仓库自带 typescript 转译后动态 import，验证「跑起来算得对不对」。
 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')

async function loadTs(relativePath) {
  const source = read(relativePath)
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, isolatedModules: true },
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}

const dashboard = read('src/views/Dashboard.vue')
const countdowns = read('src/components/CheckCountdowns.vue')
const profile = read('src/components/overview/RequestProfile.vue')
const statusStore = read('src/stores/status.ts')
const bagStore = read('src/stores/bag.ts')
const routes = read('../core/src/controllers/admin/daily-event-routes.ts')
const adminIndex = read('../core/src/controllers/admin/index.ts')
const provider = read('../core/src/runtime/data-provider.ts')
const uno = read('uno.config.ts')

const observability = await loadTs('src/utils/automation-observability.ts')
const duration = await loadTs('src/utils/duration.ts')

test('概览页挂满 evolution 的五个区块组件，旧 ov-* 实现不再残留', () => {
  for (const name of ['components/overview/FarmHeader', 'components/CheckCountdowns', 'components/overview/ResourceBalances', 'components/overview/RequestProfile', 'components/DailyEarnings'])
    assert.match(dashboard, new RegExp(`import \\w+ from '@/${name.replace(/\//g, '\\/')}.vue'`), `缺少 ${name}`)
  assert.match(dashboard, /<CheckCountdowns \/>/)
  // 连接详情按 evolution 一比一接线：画像 + 三段版本 + 连接升级标记。
  assert.match(dashboard, /<RequestProfile v-if="status" :profile="status\.requestProfile" :runtime="status\.sessionRuntime" :upgrading="!!status\.sessionUpgrade" \/>/)
  assert.match(dashboard, /<DailyEarnings[\s\S]{0,160}:data="status\.farmDailyEarnings"/)
  for (const legacy of ['class="ov-card"', 'class="ov-tiles"', 'class="ov-tile"', 'ov-presence', 'ov-avatar'])
    assert.doesNotMatch(dashboard, new RegExp(legacy), `旧概览实现不应残留：${legacy}`)
})

/**
 * 与 evolution 的对齐口径（2026-12 起）：模板与脚本必须一致（结构、文案、状态分支、
 * props / emit 契约），**`<style>` 块不参与比对**——样式是本地设计系统的属地，
 * 统一走 `liquid-glass.css` 的令牌。这样既保住「行为不漂移」，又允许把上游的
 * 硬编码字号/颜色换成本地令牌。改了模板结构或脚本逻辑，这个测试仍会红。
 */
function stripStyleBlock(source) {
  return source.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '<style/>')
}

test('概览核心组件的模板与脚本与 evolution 一致（样式块不参与比对）', () => {
  const referenceRoot = path.resolve(ROOT, '../../qq-farm-evolution/web/src/components')
  if (!fs.existsSync(referenceRoot))
    return
  const normalizePresentation = source => source
    .replace(/\r\n/g, '\n')
    .replace(/(?<!:)class="([^"]*)"/g, (_, value) => `class="${value.trim().split(/\s+/).sort().join(' ')}"`)
    .replace(/>\s+/g, '>')
    .replace(/\s+</g, '<')
    .replace(/\s+/g, ' ')
    .trim()
  // CheckCountdowns.vue 已按 Lucian #426 重做（三段滚动数字），不再与 evolution 逐字一致；
  // 它的行为契约由下方「下次检查倒计时按 evolution 四路显示」那条测试继续钉住。
  for (const relative of [
    'DailyEarnings.vue',
    'SessionRuntimeStatus.vue',
    'overview/FarmHeader.vue',
    'overview/FarmLandscape.vue',
    'overview/RequestProfile.vue',
    'overview/ResourceBalances.vue',
  ]) {
    const reference = stripStyleBlock(fs.readFileSync(path.join(referenceRoot, relative), 'utf8').replace(/\r\n/g, '\n'))
    const local = stripStyleBlock(read(`src/components/${relative}`))
    assert.equal(
      normalizePresentation(local),
      normalizePresentation(reference),
      `${relative} 的模板与脚本必须与 evolution 一致（只有 <style> 块允许本地化）`,
    )
  }
})

test('异常降速横幅：读 status.slowdown，取消走 POST /api/breaker/clear', () => {
  assert.match(dashboard, /snapshot\?\.slowdown\?\.active === true/)
  assert.match(dashboard, /api\.post\('\/api\/breaker\/clear'/)
  assert.match(dashboard, /data\.data\?\.cleared/)
  assert.match(dashboard, /formatDuration\(slowdownRemainSec\)/)
})

test('今日事件：拉取、分类筛选、下载与偷菜日志接口齐全', () => {
  assert.match(dashboard, /api\.get\('\/api\/daily-events'/)
  assert.match(dashboard, /'\/api\/daily-events\/download'/)
  assert.match(dashboard, /'\/api\/daily-events\/steal-download'/)
  assert.match(dashboard, /getDailyEventCategory\(event\) === dailyEventCategory\.value/)
  assert.match(dashboard, /dailyEventLimit\.value = dailyEventPageSize/, '切换分类后分页归零')
  assert.match(dashboard, /createRequestGuard\(\{ accountId: \(\) => currentAccountId\.value \}\)/, '切号后丢弃晚到的事件回包')
})

test('下次检查倒计时按 evolution 四路显示，未登录 / 关闭 / 调度 / 重试各有文案', () => {
  for (const field of ['farmRemainSec', 'harvestRemainSec', 'helpRemainSec', 'stealRemainSec'])
    assert.match(countdowns, new RegExp(field), `倒计时要读 ${field}`)
  assert.match(countdowns, /checks\.value\?\.farmEnabled/, '农场开关取 nextChecks.farmEnabled')
  assert.match(countdowns, /helpExpCapped/, '帮助经验上限提示与 evolution 一致')
  assert.match(countdowns, /stealScheduled === false/, '未调度时显示等待调度')
  assert.match(countdowns, /stealPending/, '抢收重试状态与 evolution 一致')
  for (const text of ['账号未登录', '--:--:--', '已关闭', '等待调度', '检查中...', '帮助经验上限', '抢收重试', '正在抢收...'])
    assert.match(countdowns, new RegExp(text), `缺少文案 ${text}`)
  assert.match(countdowns, /store\.currentStatusReady \? store\.status : null/, '倒计时要等当前账号状态就绪')
  assert.match(countdowns, /store\.statusReceivedAt/, '按状态接收时刻本地推进倒计时')
  // Lucian #426：三格滚动数字；非时间类状态文案（已关闭 / 等待调度 …）仍原样显示。
  assert.match(countdowns, /<RollingDigits/, '三格倒计时用滚动数字')
  assert.match(countdowns, /class="cells"/, '三格并排结构')
  assert.match(countdowns, /splitCountdown/, '只有整串是时间时才滚动')
  assert.match(countdowns, /cell__value--text/, '状态文案走文字分支')
})

test('连接详情：限流画像来自 status.requestProfile，农牧场名单分额按通道显示', () => {
  assert.match(profile, /profile\?\.policySupported/)
  assert.match(profile, /label: '总请求'/)
  assert.match(profile, /label: '好友请求'/)
  // evolution 一比一：农场摘要 / 牧场名单两条通道分额
  assert.match(profile, /label: '农场摘要'/)
  assert.match(profile, /label: '牧场名单'/)
  // 三段版本（管理 / 连接 / 业务）由 SessionRuntimeStatus 渲染
  assert.match(profile, /<SessionRuntimeStatus v-if="runtime" :runtime="runtime" \/>/)
  assert.match(profile, /import SessionRuntimeStatus from '@\/components\/SessionRuntimeStatus\.vue'/)
})

test('status / bag store 补齐概览页依赖的字段', () => {
  for (const field of ['accountLogs', 'statusReceivedAt', 'currentStatusReady', 'clearAccountScopedData', 'fetchAccountLogs'])
    assert.match(statusStore, new RegExp(field), `status store 缺少 ${field}`)
  assert.match(statusStore, /api\.get\('\/api\/account-logs', \{ params: \{ limit: 100 \} \}\)/)
  assert.match(bagStore, /loadedAccountId/)
  assert.match(bagStore, /库存读取失败/)
})

test('自动化事件分类：显式 category 优先，其次按事件类型回落', () => {
  assert.equal(observability.getDailyEventCategory({ category: 'shop', type: 'harvest' }), 'shop')
  assert.equal(observability.getDailyEventCategory({ type: 'harvest' }), 'farm')
  assert.equal(observability.getDailyEventCategory({ type: 'steal' }), 'friend')
  assert.equal(observability.getDailyEventCategory({ type: 'kickout' }), 'login')
  assert.equal(observability.getDailyEventCategory({ type: 'unknown_x' }), 'system')
  for (const key of ['farm', 'task', 'rewards', 'fertilizer', 'land', 'warehouse', 'shop', 'friend', 'activity', 'ranch'])
    assert.ok(observability.AUTOMATION_CATEGORY_LABELS[key], `缺少分类 ${key}`)
})

test('运行日志筛选：模块 / 事件（逗号 OR）/ 级别 / 关键字逐项生效', () => {
  const f = observability.matchesRuntimeLogFilter
  const entry = { tag: '农场', msg: '收获作物 成功', meta: { module: 'farm', event: '收获作物' } }
  assert.equal(f(entry, { module: 'farm', event: '', keyword: '', isWarn: '' }), true)
  assert.equal(f(entry, { module: 'ranch', event: '', keyword: '', isWarn: '' }), false)
  assert.equal(f(entry, { module: 'system', event: '', keyword: '', isWarn: '' }), false, '非系统 tag 不算 system')
  assert.equal(f({ tag: '系统', msg: 'x', meta: {} }, { module: 'system', event: '', keyword: '', isWarn: '' }), true)
  assert.equal(f(entry, { module: '', event: '收获作物,种植种子', keyword: '', isWarn: '' }), true)
  assert.equal(f(entry, { module: '', event: '种植种子', keyword: '', isWarn: '' }), false)
  assert.equal(f({ ...entry, isWarn: true }, { module: '', event: '', keyword: '', isWarn: 'warn' }), true)
  assert.equal(f(entry, { module: '', event: '', keyword: '', isWarn: 'warn' }), false)
  assert.equal(f(entry, { module: '', event: '', keyword: '收获 1001', isWarn: '' }), false)
  assert.equal(f(entry, { module: '', event: '', keyword: '收获 成功', isWarn: '' }), true, '多词 AND')
})

test('formatDuration：秒数按 时:分:秒 展示，超过一天带天数', () => {
  assert.equal(duration.formatDuration(0), '00:00:00')
  assert.equal(duration.formatDuration(59), '00:00:59')
  assert.equal(duration.formatDuration(61), '00:01:01')
  assert.equal(duration.formatDuration(3661), '01:01:01')
  assert.equal(duration.formatDuration(90061), '1天 01:01:01')
})

test('后端：今日事件与降速取消路由已挂载，data-provider 有对应包装', () => {
  assert.match(routes, /app\.get\('\/api\/daily-events'/)
  assert.match(routes, /app\.get\('\/api\/daily-events\/download'/)
  assert.match(routes, /app\.get\('\/api\/daily-events\/steal-download'/)
  assert.match(routes, /app\.post\('\/api\/breaker\/clear'/)
  assert.match(routes, /readPersistedTodayEvents/, 'worker 不可用时回退读落盘事件')
  assert.match(adminIndex, /mountDailyEventRoutes\(app, ctx\)/)
  assert.match(provider, /getDailyEvents: \(accountRef: string\) => callWorkerApi\(resolveAccountRefId\(accountRef\), 'getDailyEvents'\)/)
  assert.match(provider, /clearBreaker: \(accountRef: string\) => callWorkerApi\(resolveAccountRefId\(accountRef\), 'clearBreaker'\)/)
})

test('动态拼接的图标名已进 unocss safelist', () => {
  for (const icon of ['i-carbon-crop-growth', 'i-carbon-rain-drop', 'i-carbon-cut', 'i-carbon-pest', 'i-carbon-clean', 'i-carbon-chemistry', 'i-carbon-tree', 'i-carbon-trash-can', 'i-carbon-run', 'i-carbon-task-complete', 'i-carbon-shopping-cart', 'i-carbon-circle-dash', 'i-carbon-growth', 'i-carbon-ticket', 'i-carbon-chart-line-smooth', 'i-fas-coins', 'i-fas-gem', 'i-fas-seedling', 'i-fas-poop'])
    assert.match(uno, new RegExp(`'${icon.replace(/-/g, '\\-')}'`), `safelist 缺少 ${icon}`)
})
