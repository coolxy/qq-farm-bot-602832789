import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

// 牧场概览页整体移植 evolution 版（Ranch.vue + RanchPanel + RanchStats）：
// 页面结构、文案、交互状态机与服务端确认单按 evolution 一比一实现；
// 旧 /api/ranch 与报价签名接口保留给本地历史子页面兼容。

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const overview = read('../src/views/RanchOverview.vue')
const panel = read('../src/components/ranch/RanchPanel.vue')
const stats = read('../src/components/ranch/RanchStats.vue')
const automationSettings = read('../src/components/ranch/RanchAutomationSettings.vue')
const roster = read('../src/composables/useRanchFriendRoster.ts')
const store = read('../src/stores/ranch-console.ts')
const countdowns = read('../src/components/CheckCountdowns.vue')
const uno = read('../uno.config.ts')

const stateTs = read('../../core/src/services/ranch/state.ts')
const actionsTs = read('../../core/src/services/ranch/actions.ts')
const contractTs = read('../../core/src/services/ranch/contract.ts')
const statsTs = read('../../core/src/services/ranch/stats.ts')
const benefitTs = read('../../core/src/services/ranch/daily-benefit.ts')
const workerTs = read('../../core/src/core/worker.ts')
const routesTs = read('../../core/src/controllers/admin/commerce-routes.ts')
const operationStateTs = read('../../core/src/services/ranch/operation-state.ts')
const evolutionRoot = new URL('../../../qq-farm-evolution/web/src/', import.meta.url)
function evolution(relative) {
  return existsSync(new URL(relative, evolutionRoot))
    ? readFileSync(new URL(relative, evolutionRoot), 'utf8').replace(/\r\n/g, '\n')
    : null
}

test('牧场概览：evolution 页面结构（农场头 + 倒计时 + 生产情况 + 统计 + 操作台）', () => {
  assert.match(overview, /import FarmHeader from '@\/components\/overview\/FarmHeader\.vue'/)
  assert.match(overview, /<FarmHeader\s+ranch title="牧场经营"/, '农场头用牧场模式')
  assert.match(overview, /<CheckCountdowns ranch \/>/, '倒计时读牧场三条例程')
  assert.match(overview, /aria-label="牧场生产情况"/)
  for (const label of ['牧草库存', '可生产', '可收获', '待清理', '任务可领'])
    assert.ok(overview.includes(`label: '${label}'`), `生产情况缺少「${label}」`)
  assert.match(overview, /<RanchStats :snapshot="snapshot" :live-earnings="[^"]*ranchDailyEarnings[^"]*"/)
  assert.match(overview, /<RanchPanel ref="panel" :account-id="String\(currentAccountId\)"/)
  // 一比一复刻 evolution `views/Ranch.vue`：页面只有五块，本地独有的运行日志卡不进概览页
  assert.doesNotMatch(overview, /RunLogCard/, '概览页按 evolution 结构，不含本地独有的运行日志卡')
  assert.doesNotMatch(overview, /RanchCareerPanel|RanchLevelForecast/, '概览页不含本地独有的生涯 / 升级预估')
  assert.match(overview, /ranch\.automation\?\.policy/, '托管状态读策略原文的 policy')
})

test('牧场概览：自动化改动后自动刷新面板，不打断手动确认单', () => {
  assert.match(overview, /status\.status\?\.ranchStateRevision/)
  assert.match(overview, /if \(ranch\.blocked \|\| ranch\.quote \|\| ranch\.reviewNotice \|\| ranch\.savingAutomation\)/)
  assert.match(overview, /void panel\.value\?\.refresh\(\)/)
  assert.match(overview, /status\.status\?\.ranchClaimedGiftDay/, '已领礼包日用于把礼包状态折成已领取')
})

/**
 * 与 evolution 的对齐口径（2026-12 起）：RanchPanel / store 的模板与脚本结构与上游一致
 * （状态分支、文案、交互），RanchAutomationSettings 的模板与脚本也一致；
 * **两者的 `<style>` 块都不参与比对**——样式统一走本地令牌。
 */
function stripStyleBlock(source) {
  return source.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '<style/>')
}

test('一比一校验：操作台、操作 store、策略编辑器的模板与脚本与 evolution 一致（样式块不参与比对）', () => {
  const referencePanel = evolution('components/activity/RanchPanel.vue')
  const referenceStore = evolution('stores/ranch.ts')
  const referenceSettings = evolution('components/activity/RanchAutomationSettings.vue')
  if (!referencePanel || !referenceStore || !referenceSettings)
    return
  const normalizeSemantics = text => text
    .replace(/\r\n/g, '\n')
    .replace(/^import .*$/gm, '')
    .replaceAll('@/components/ranch/', '@/components/activity/')
    .replaceAll('useRanchConsoleStore', 'useRanchStore')
    .replaceAll('defineStore(\'ranch-console\'', 'defineStore(\'ranch\'')
    .replace(/class="mr-1\.5"\s+:class="\[tab\.icon\]"/g, ':class="[tab.icon, \'mr-1.5\']"')
    .replace(/:class="\[tab\.icon,\s*'mr-1\.5'\]"/g, ':class="[tab.icon, \'mr-1.5\']"')
    .replace(/(?<!:)class="([^"]*)"/g, (_, value) => `class="${value.trim().split(/\s+/).sort().join(' ')}"`)
    .replace(/\/\/[^\n]*/g, '')
    .replace(/[{};]/g, '')
    .replace(/\s+/g, '')
  assert.equal(
    normalizeSemantics(stripStyleBlock(panel)),
    normalizeSemantics(stripStyleBlock(referencePanel)),
    'RanchPanel 必须与 evolution 保持同一结构、文案与状态分支（仅本地格式化差异）',
  )
  assert.equal(
    normalizeSemantics(store),
    normalizeSemantics(referenceStore),
    'ranch-console store 必须与 evolution ranch store 保持同一状态机（仅本地格式化差异）',
  )
  assert.equal(
    normalizeSemantics(stripStyleBlock(automationSettings.replace(/\r\n/g, '\n'))),
    normalizeSemantics(stripStyleBlock(referenceSettings)),
    '策略编辑器的模板与脚本必须与 evolution 一致（只有 <style> 块允许本地化）',
  )
})

test('牧场统计卡：经验 / 金券 / 松果余额 + 牧场收益（含昨日）', () => {
  assert.match(stats, /<DailyEarningsPanel ranch :data="daily"/)
  assert.match(stats, /id: '1007', name: '金券'/)
  assert.match(stats, /id: '1008', name: '松果'/)
  assert.match(stats, /snapshot\?\.dailyEarnings/)
  assert.match(stats, /liveEarnings/)
})

test('操作台：四个页签 + 好友牧场 + 确认弹窗，托管策略编辑器与 evolution 一致', () => {
  assert.match(panel, /useRanchConsoleStore/)
  // 一比一复刻：策略编辑器直接挂在操作台顶部（不再是跳到 /ranch/settings 的入口）
  assert.match(panel, /<RanchAutomationSettings/)
  assert.match(panel, /:automation="ranch\.automation"/)
  assert.match(panel, /:state="ranch\.optionState"/)
  assert.match(panel, /:shops="ranch\.optionShops"/)
  assert.match(panel, /:loading="ranch\.loadingOptions"/)
  assert.match(panel, /:policy-error="ranch\.error"/)
  assert.match(panel, /:options-error="ranch\.optionError"/)
  assert.match(panel, /:saving="ranch\.savingAutomation"/)
  assert.match(panel, /@load="ranch\.loadOptions"/)
  assert.match(panel, /@retry-policy="ranch\.loadAutomation"/)
  assert.match(panel, /@save="ranch\.saveAutomation"/)
  assert.doesNotMatch(panel, /to="\/ranch\/settings"/, '不再跳设置页')
  for (const tab of ['animals', 'shop', 'tasks', 'mallGift'])
    assert.ok(panel.includes(`id: '${tab}'`), `缺少页签 ${tab}`)
  assert.match(panel, /useRanchFriendRoster\(ranch\.readFriend\)/)
  assert.match(panel, /ranch\.prepare\('claimMallGift'\)/)
  assert.match(panel, /ranch\.prepare\('claimTasks', \{ all: true, double: false \}\)/)
  assert.match(panel, /<ConfirmModal[\s\S]*@confirm="executeQuote\(\)"[\s\S]*@cancel="ranch\.closeQuote\(\)"/)
  assert.match(panel, /task\.id === '300006'/, '农场主牧场任务出售鸡蛋入口必须可用')
})

test('store：完整使用 evolution 服务端确认单，不再走旧报价签名接口', () => {
  assert.match(store, /api\.get\('\/api\/ranch\/state', \{ \.\.\.request\.config, params: \{ view, shopId \} \}\)/)
  assert.match(store, /api\.get\(gid \? '\/api\/ranch\/friend' : '\/api\/ranch\/friends'/)
  assert.match(store, /api\.get\('\/api\/ranch\/operation'/)
  assert.match(store, /api\.get\('\/api\/ranch\/clean-operation'/)
  assert.match(store, /api\.post\('\/api\/ranch\/friend-panel\/open'/)
  assert.match(store, /api\.post\('\/api\/ranch\/prepare'/)
  assert.match(store, /api\.post\('\/api\/ranch\/operate', \{ quoteId: selected\.id \}/)
  assert.match(store, /api\.post\('\/api\/ranch\/cancel', \{ quoteId \}/)
  assert.match(store, /api\.post\('\/api\/ranch\/acknowledge', \{ operationId \}/)
  assert.match(store, /api\.post\('\/api\/ranch\/reconcile-feed', \{ operationId: previous\.id \}/)
  assert.doesNotMatch(store, /\/api\/ranch\/\$\{[^}]+\}\/quote/, '不得再请求旧报价签名接口')
  assert.doesNotMatch(store, /QUOTE_TTL_MS/, '确认单有效期由服务端 validForMs 下发')
  assert.match(store, /AbortController/, '并发请求与切号通过 AbortController 取消')
})

// 回归（v3.67.4）：`useRanchFriendRoster.ts:63` 一直在调 `read(gid, signal)`，但本地
// `readFriend(gid?)` 不接第二个参数，signal 被静默丢弃——快速切换好友时旧请求不取消，
// 慢响应会盖掉新选中的好友。evolution 是 `readFriend(gid?, lookupSignal?)` 并透传给 axios。
test('store：readFriend 接住 roster 的 AbortSignal，并在回包落地前二次校验', () => {
  assert.match(store, /async function readFriend\(gid\?: string, lookupSignal\?: AbortSignal\)/, 'readFriend 必须接 lookupSignal')
  assert.match(store, /lookupSignal\?\.addEventListener\('abort', abort, \{ once: true \}\)/, 'signal 必须取消 axios 请求')
  assert.match(store, /if \(generation !== token \|\| lookupSignal\?\.aborted \|\| \(manual && sequence !== friendReadSequence\)\)/, '回包落地前必须再判一次 aborted')
  // roster 侧确实在传 signal——不然这条透传没有消费方，等于白接。
  assert.match(roster, /const data = await read\(gid, signal\)/, 'roster 必须在传 signal')
})

test('结果模型：完整保留 evolution 的核账、清理、鸡蛋、好友货架与连接关闭回执分支', () => {
  const uncertain = /const uncertain = computed\(([\s\S]*?)\n {2}\}\)/.exec(store)?.[1] || ''
  assert.ok(uncertain, '找不到 uncertain 计算属性')
  assert.match(uncertain, /'pending', 'unknown', 'partial'/, '缺 outcome 三态判据')
  assert.match(uncertain, /action === 'claimMallGift' && result\.value\?\.automatic/, '缺 claimMallGift 自动回执豁免')
  assert.match(uncertain, /stealReview !== 'checking'/, '缺好友货架自动核验豁免')
  assert.match(uncertain, /cleanFriend.*cleanReview === 'deferred'/, '缺清理延后核验分支')
  for (const field of ['reconciliation', 'feedOperation', 'cleanReview', 'taskSaleReceipt', 'friendGid', 'stealReview'])
    assert.ok(panel.includes(`ranch.result?.${field}`) || panel.includes(`ranch.result.${field}`), `RanchPanel 缺少 ${field} 分支`)
  assert.match(panel, /ranch\.refreshCleanOperation\(true\)/, '清理结果必须能手动复查')
  assert.match(panel, /replanned: '已按最新状态恢复巡检'/)
  assert.match(panel, /connection_closed: '旧连接已结束，未收到操作回执'/)
  assert.match(store, /reconcile-feed/, '未知牧草回执必须自动核账')
  const coreService = read('../../core/src/evolution-ranch/ranch-service.js')
  assert.match(coreService, /shelfReview/, '后端好友货架核验回执必须保留 shelfReview')
})

test('错误码：evolution 业务错误保留 code，旧接口仍兼容 errorCode，且不再双重包装 data', () => {
  assert.match(routesTs, /code: result\.code,/, 'failureBody 必须下发 code')
  assert.match(routesTs, /errorCode: result\.code,/, 'failureBody 必须保留 errorCode（老页面在读）')
  assert.match(routesTs, /outcomeUnknown: true/, '结果未知标记必须随错误体下发')
  assert.match(routesTs, /pendingOperationId: error\.pendingOperationId/, '待核对记录号必须随错误体下发')
  assert.match(routesTs, /withRanchResult/, 'evolution 牧场路由必须使用原始结果包装器')
  assert.match(routesTs, /if \(result\?\.ok === true\) return res\.json\(result\)/, '不能再包第二层 data')
  assert.match(store, /\['RANCH_QUOTE_EXPIRED', 'RANCH_STATE_CHANGED', 'RANCH_CONFIRMATION_MISSING', 'RANCH_SESSION_CHANGED'\]\.includes\(body\.code\)/)
  assert.match(store, /body\?\.ok === false && body\.operationNotSent === true/, '未发送回单必须保留 quoteId 判定')
  assert.match(store, /if \(data\?\.ok !== true\)[\t\v\f\r \xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\n\s*throw Object\.assign/, '读接口必须检查服务端 ok')
})

// 回归（v3.67.4）：`outcomeUnknown` / `pendingOperationId` 在 worker→master 的 IPC 两端
// 都被过滤掉。`operation-state` 打的标记到不了前端，「结果未知」只能退化成普通失败，
// 面板也无从知道该解除哪条待核对记录。
test('IPC：错误对象跨进程保留 outcomeUnknown / pendingOperationId', () => {
  assert.match(workerTs, /outcomeUnknown\?: boolean; pendingOperationId\?: string/, 'worker 错误类型必须声明这两个字段')
  assert.match(workerTs, /e\?\.outcomeUnknown === true \? \{ outcomeUnknown: true \}/, 'worker catch 必须下发 outcomeUnknown')
  assert.match(workerTs, /typeof e\?\.pendingOperationId === 'string' && e\.pendingOperationId/, 'worker catch 必须下发 pendingOperationId')
  const manager = read('../../core/src/runtime/worker-manager.ts')
  assert.match(manager, /payload\.outcomeUnknown === true\) error\.outcomeUnknown = true/, 'master 必须接住 outcomeUnknown')
  assert.match(manager, /typeof payload\.pendingOperationId === 'string' && payload\.pendingOperationId\) error\.pendingOperationId/, 'master 必须接住 pendingOperationId')
  assert.match(operationStateTs, /cause\.outcomeUnknown = true/, 'operation-state 必须在结果未知时打标记')
  assert.match(operationStateTs, /cause\.pendingOperationId = record\.id/, 'operation-state 必须抛出待核对记录号')
})

test('store：acknowledge 走 evolution operationId 回执，且只接受 acknowledged / not_sent', () => {
  const acknowledge = /async function acknowledge\(\) \{([\s\S]*?)\n {2}\}/.exec(store)?.[1] || ''
  assert.ok(acknowledge, '找不到 acknowledge')
  assert.match(acknowledge, /api\.post\('\/api\/ranch\/acknowledge', \{ operationId \}, request\.config\)/, '必须发 evolution operationId')
  assert.match(acknowledge, /!\['acknowledged', 'not_sent'\]\.includes\(data\.data\?\.outcome\)/, '核对回执必须是 acknowledged / not_sent')
  assert.match(acknowledge, /result\.value = data\.data/, '核对后直接采用服务端回执')
  assert.doesNotMatch(store, /pendingOperations|acknowledgePending/, 'evolution 不再暴露旧多记录列表')
  const ranchService = read('../../core/src/evolution-ranch/ranch-service.js')
  assert.match(ranchService, /function acknowledge\(id\)/, '后端必须保留 evolution acknowledge 状态机')
  assert.match(ranchService, /data\.lastOperation = \{ \.\.\.data\.lastOperation, outcome: 'acknowledged'/, '后端必须落盘 acknowledged')
})

test('操作台：按回执类型自动复查，清理与好友货架分支不会被吞掉', () => {
  assert.match(panel, /const reviewMode = computed/)
  assert.match(panel, /ranch\.refreshCleanOperation\(\)/)
  assert.match(panel, /ranch\.refreshAutomaticReceipt\(\)/)
  assert.match(panel, /ranch\.acknowledge\(\)/)
  assert.match(panel, /const cleanDeferred = computed/)
  assert.match(panel, /const cleanNotAdmitted = computed/)
})

test('store：托管策略读写 /api/ranch/automation，快照刷新时记住策略编辑器要的选项', () => {
  assert.match(store, /api\.get\('\/api\/ranch\/automation'/, '读策略')
  assert.match(store, /api\.post\('\/api\/ranch\/automation'/, '存策略')
  assert.match(store, /async function automationRequest\(policy\?: Record<string, any>\)/)
  assert.match(store, /loadAutomation: \(\) => automationRequest\(\), saveAutomation: automationRequest/)
  assert.match(store, /rememberOptions\(data\.data\)/, '主快照刷新时记住选项')
  assert.match(store, /function rememberOptions\(snapshot: any\)/)
  assert.match(store, /optionState\.value = snapshot/)
  assert.match(store, /optionShops\.value = \{ \.\.\.optionShops\.value, \[shop\.shopId\]:/)
})

test('后端：牧场托管策略模型 + /api/ranch/automation 路由 + 策略投影成扁平开关', () => {
  const policyJs = read('../../core/src/evolution-ranch/ranch-policy.js')
  const ranchService = read('../../core/src/evolution-ranch/ranch-service.js')
  const ranchScheduler = read('../../core/src/evolution-ranch/ranch-scheduler.js')
  const routesTs = read('../../core/src/controllers/admin/commerce-routes.ts')
  const providerTs = read('../../core/src/runtime/data-provider.ts')
  const ranchIndexTs = read('../../core/src/services/ranch/index.ts')
  // 运行时策略模型来自 evolution：18 槽位 + 严格 normalizePolicy + allowance
  assert.match(policyJs, /const SLOTS = \[/)
  assert.match(policyJs, /function normalizePolicy/)
  assert.match(policyJs, /function slotEnabled/)
  assert.match(policyJs, /function allowance/)
  assert.match(policyJs, /module\.exports = \{ DEFAULT_POLICY, SLOTS/)
  // 读写存 evolution 操作账本，并兼容旧 AccountConfig.ranchPolicy 迁移
  assert.match(ranchService, /function getAutomation\(\)/)
  assert.match(ranchService, /function setAutomation\(value\)/)
  assert.match(ranchService, /legacyAutomation\(\)/)
  assert.match(ranchService, /data\.automation = legacy/)
  // 路由必须排在 /api/ranch/:action 之前，并使用原始结果包装器
  assert.match(routesTs, /app\.get\('\/api\/ranch\/automation'/)
  assert.match(routesTs, /app\.post\('\/api\/ranch\/automation'/)
  assert.match(routesTs, /withRanchResult/)
  // provider 走 worker IPC；主进程只读回包后同步旧配置投影
  assert.match(providerTs, /getRanchAutomation: \(accountRef: string\)/)
  assert.match(providerTs, /setRanchAutomation: async \(accountRef: string, value: any\)/)
  assert.match(providerTs, /callWorkerApi\(accountId, 'setRanchAutomation', value\)/)
  assert.match(providerTs, /store\.setRanchPolicyState\(accountId/)
  assert.match(providerTs, /projectPolicyToSwitches\(state\.policy\)/)
  assert.match(providerTs, /broadcastConfigToWorkers\(accountId\)/)
  assert.match(ranchIndexTs, /getRanchAutomation: \(\.\.\.args: any\[\]\) => evolution\.getRanchAutomation/)
  assert.match(ranchIndexTs, /setRanchAutomation: \(\.\.\.args: any\[\]\) => evolution\.setRanchAutomation/)
  // worker 必须按 lane 运行 evolution 调度器，不能用旧的单一 farm run 顶替
  assert.match(workerTs, /const \{ createRanchScheduler \} = require\('\.\.\/evolution-ranch\/ranch-scheduler'\)/)
  assert.match(workerTs, /ranchAutomation\.run\(lane\)/)
  assert.match(ranchScheduler, /createRanchScheduler/)
})

test('好友名单 roster 整份移植，按可偷 / 可清理排序', () => {
  assert.match(roster, /export function useRanchFriendRoster/)
  assert.match(roster, /ranchSummary \?\? row\.scannedRanchSummary/)
  assert.match(roster, /knownOnly/)
})

test('倒计时组件：牧场模式读 ranchNextChecks', () => {
  assert.match(countdowns, /props\.ranch \? status\.value\?\.ranchNextChecks : status\.value\?\.nextChecks/)
  assert.match(countdowns, /i-fas-horse/)
})

// 回归（v3.67.4）：evolution 的 `views/Ranch.vue:96` 跳 `/activity?panel=dog`，由 `Activity.vue`
// 里的 `GameUpdatePanel` 读 `$route.query.panel === 'dog'` 展开守卫犬区。本地既没有
// `GameUpdatePanel.vue`，`ActivityCenter.vue` 也不读 `route.query`——照抄就是一个点了没反应的死链。
// 这里把「不再跳 /activity?panel=dog、落点在 /pet?section=feed、Pet.vue 真的能接住」一起钉死。
test('守卫犬与喂食入口不是死链：直达宠物小屋喂食补给区', () => {
  assert.ok(!/query:\s*\{\s*panel:\s*'dog'\s*\}/.test(overview), '不得再跳 /activity?panel=dog（本地无 GameUpdatePanel，ActivityCenter 不读 route.query）')
  assert.match(overview, /path:\s*'\/pet',\s*query:\s*\{\s*section:\s*'feed'\s*\}/, '守卫犬入口应直达 /pet?section=feed')
  assert.match(overview, /守卫犬与喂食/, '按钮文案保持不变')

  // 落点页必须真的接住这个 query：读 section、切到 pets 页签、滚动到喂食补给锚点。
  const pet = read('../src/views/Pet.vue')
  assert.match(pet, /const feedSection = ref<HTMLElement \| null>\(null\)/, 'Pet.vue 缺少喂食补给锚点 ref')
  assert.match(pet, /route\.query\.section !== 'feed'/, 'Pet.vue 未读 route.query.section')
  assert.match(pet, /feedSection\.value\?\.scrollIntoView\?\.\(/, 'Pet.vue 未滚动到喂食补给区')
  assert.match(pet, /ref="feedSection"/, '模板缺少 ref="feedSection" 锚点')
  // 同路由不同 query 的跳转不会重新挂载，只读一次会漏掉第二次点击。
  assert.match(pet, /watch\(\(\) => route\.query\.section/, 'Pet.vue 必须监听 query 变化，否则第二次点击不生效')
  // 待领「同气连枝礼包」：evolution 的 GameUpdatePanel 有展示与手动拾取，本地此前零 UI 调用。
  assert.match(pet, /pendingGiftCount/, 'Pet.vue 未展示待领同气连枝礼包份数')
  assert.match(pet, /petStore\.claimDogSkillGifts\(/, 'Pet.vue 未接手动拾取礼包（store 方法此前零调用）')
})

test('图标进入 safelist（动态拼接的页签图标构建后不能空白）', () => {
  for (const icon of ['i-fas-horse', 'i-fas-store', 'i-fas-clipboard-check', 'i-fas-gift', 'i-fas-tractor', 'i-fas-warehouse', 'i-fas-user-friends', 'i-fas-broom', 'i-fas-egg', 'i-fas-box-open', 'i-fas-shopping-basket', 'i-fas-robot'])
    assert.ok(uno.includes(`'${icon}'`), `safelist 缺少 ${icon}`)
})

test('后端：console 视图一次进场读齐概览 + 背包 + 任务 + 每日礼包', () => {
  // 本地独有视图（analytics / console）必须留着；上游新加的 decor 允许跟在后面。
  assert.match(stateTs, /'analytics', 'overview', 'mall', 'console', 'lab'(?:, 'decor')?\]\.includes\(view\)/)
  assert.match(stateTs, /if \(view === 'console'\) \{\s*state\.bag = inventory\(raw\);\s*state\.tasks = taskList\(await rpc\('tasks'/)
  assert.match(stateTs, /state\.mallGift = await require\('\.\/daily-benefit'\)\.mallGiftView\(\)/)
  assert.match(stateTs, /state\.dailyEarnings = stats\.getDailyEarnings\(\)/)
  assert.match(stateTs, /husbandryType: facility\.ranch\.husbandry_type === 1 \? '窝' : '棚'/, '栏舍带窝 / 棚，供放养筛选')
})

test('后端：claimMallGift 走 daily-benefit，确认时校验报价签名', () => {
  assert.match(contractTs, /'claimMallGift'\]/)
  assert.match(actionsTs, /claimMallGift: '领取牧场每日礼包'/)
  assert.match(actionsTs, /if \(action === 'claimMallGift'\) return prepareMallGift\(\)/)
  assert.match(actionsTs, /input\.expected\?\.signature !== mallGiftSignature\(\)/)
  assert.match(actionsTs, /require\('\.\/daily-benefit'\)\.claim\(\)/)
  assert.match(benefitTs, /function giftSignature\(\): string/)
  assert.match(benefitTs, /async function mallGiftView\(\)/)
})

test('后端：今日收益只记正向增加，/api/status 下发牧场页需要的四个字段', () => {
  assert.match(statsTs, /const EARNING_KEYS = \['1007', '1008', '7002', '1102'\]/)
  assert.match(statsTs, /addEarning\(data, key, value - day\.current\)/)
  assert.match(statsTs, /function getDailyEarnings\(\): DailyEarnings/)
  assert.match(statsTs, /yesterday/)
  assert.match(statsTs, /function bumpRanchRevision\(\): void/)
  const ranchService = read('../../core/src/evolution-ranch/ranch-service.js')
  assert.match(workerTs, /ranchScheduler\.getRanchSchedule\(\)/)
  assert.match(workerTs, /fullStats\.ranchDailyEarnings = ranchService\.getRanchDailyEarnings\(\)/)
  assert.match(workerTs, /fullStats\.ranchStateRevision = ranchService\.getRanchStateRevision\(\)/)
  assert.match(workerTs, /fullStats\.ranchClaimedGiftDay = ranchService\.getRanchClaimedGiftDay\(\)/)
  assert.match(workerTs, /ranchService\.getRanchHarvestRemainSec/)
  assert.match(ranchService, /function currentDailyEarnings\(\)/)
  assert.match(ranchService, /function claimedGiftDay\(\)/)
  assert.match(ranchService, /function stateRevision\(\)/)
})

async function loadTs(relativePath) {
  const ts = (await import('typescript')).default
  const source = read(relativePath)
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, isolatedModules: true },
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}

test('折叠函数：console 视图 → evolution 快照（设施升级状态 / 窝棚 / 幼崽 / 货币字符串 id）', async () => {
  const { foldConsole, foldResult, localView } = await loadTs('../src/utils/ranch-console-fold.ts')
  assert.deepEqual(localView('animals', '5'), { view: 'console' })
  assert.deepEqual(localView('shop', '6'), { view: 'shop', shopId: 6 })
  assert.deepEqual(localView('mallGift', '5'), { view: 'tasks' })
  const now = 1_700_000_000_000
  const snapshot = foldConsole({
    serverTime: now,
    level: 12,
    currentExp: '300',
    neededExp: '500',
    grass: '88',
    currencies: [{ id: 1007, name: '金券', count: '1200' }, { id: 1008, name: '松果', count: '7' }],
    facilities: [
      { id: '11', name: '牧草机', level: 2, capacity: 50, upgradeState: 1, upgradeEndTime: now + 60000, feed: { count: 10, remainingSec: '300' }, ranch: null, next: { level: 3, capacity: 80, available: true, requiredLevel: 10, durationSec: 3600, costs: [{ id: 1007, name: '金券', count: '500' }] } },
      { id: '12', name: '棚', level: 1, capacity: 4, upgradeState: 0, upgradeEndTime: 0, next: null, ranch: { count: 1, capacity: 4, husbandryType: '棚', animals: [{ id: 'a1', ranchId: '12', canProduce: true, canHarvest: false }], shelves: [{ canCollect: true }], hazards: [{ id: 'h1' }] } },
    ],
    bag: [
      { id: 1060001, uid: 'u1', name: '鸡蛋', count: '9', canSell: true, type: 106, animalId: null, sellPrices: [{ id: 1007, name: '金券', count: '5' }] },
      { id: 10101, uid: 'u2', name: '小鸡', count: '2', canSell: false, type: 105, animalId: 1, husbandryType: '窝' },
    ],
    tasks: [{ id: '300001', canClaim: true, rewards: [{ id: 1007, name: '金券', count: '10' }] }],
    mallGift: { status: 'ready', reward: { id: 80021, name: '罐头', count: '5' } },
    dailyEarnings: { day: '2026-12-16', amounts: { 1007: '30' }, revision: 1 },
  })
  assert.equal(snapshot.grass, '88')
  assert.deepEqual(snapshot.currencies.map(row => [row.id, row.total]), [['1007', '1200'], ['1008', '7']], '货币 id 折成字符串')
  const machine = snapshot.facilities[0]
  assert.equal(machine.upgrade.status, 'in_progress', '升级中')
  assert.equal(machine.upgrade.endTimeMs, now + 60000)
  assert.equal(machine.upgrade.canComplete, false)
  const pen = snapshot.facilities[1]
  assert.equal(pen.upgrade.status, 'max', '没有下一级就是满级')
  // 3007 后端下发中文（窝/棚），折成 evolution 快照用的数字 1/2，策略编辑器的下拉才不空
  assert.equal(pen.ranch.husbandryType, 2)
  assert.equal(snapshot.animals.length, 1, '动物按栏舍摊平')
  assert.equal(snapshot.animals[0].ranchId, '12')
  assert.equal(snapshot.inventory.length, 2)
  assert.deepEqual(snapshot.cubs.map(row => row.id), ['10101'], '幼崽 = 背包里带 animalId 的物品')
  assert.equal(snapshot.cubs[0].husbandryType, 1)
  assert.equal(snapshot.tasksState, 'known')
  assert.equal(snapshot.mallGift.status, 'ready')
  assert.equal(snapshot.sceneRecoveryRequired, false)
  const result = foldResult('q1', 'harvest', '牧场收获', { status: 'confirmed', completed: 2, rewards: [{ id: 1060001, name: '鸡蛋', count: 2 }], notice: '完成' })
  assert.equal(result.outcome, 'confirmed')
  assert.equal(result.rewards[0].id, '1060001')
  assert.equal(foldResult('q2', 'clean', '清理牧场', { status: 'skipped' }).outcome, 'not_sent')
})
