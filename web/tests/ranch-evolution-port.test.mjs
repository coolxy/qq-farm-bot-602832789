import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// 牧场概览页整体移植 evolution 版（Ranch.vue + RanchPanel + RanchStats）：
// 页面结构按 evolution，数据与操作全部走 3007 原生牧场接口。
// 这里锁住三件事：页面用了哪些组件、store 打哪些接口、后端补了哪些字段。

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const overview = read('../src/views/RanchOverview.vue')
const panel = read('../src/components/ranch/RanchPanel.vue')
const stats = read('../src/components/ranch/RanchStats.vue')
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
  assert.doesNotMatch(panel, /task\.id === '300006'/, '3007 的出售不按任务，去掉鸡蛋任务按钮')
})

test('store：读写全部走 3007 原生牧场接口，确认单用报价签名代替服务端 quoteId', () => {
  assert.match(store, /api\.get\('\/api\/ranch', \{ params: \{ view: local, shopId: shop \}/)
  assert.match(store, /if \(nextView === 'animals'\) \{\s*state\.value = foldConsole\(data\)/, '动物页一次读齐 console 视图并折叠')
  assert.match(store, /api\.post\(`\/api\/ranch\/\$\{local\}\/quote`/, '报价走 /quote')
  assert.match(store, /api\.post\(`\/api\/ranch\/\$\{local\}`, \{ \.\.\.localInput\(local, selected\.intent\.input\), expected: selected\.expected \}/)
  assert.match(store, /ACTION_ALIASES: Record<string, string> = \{ stealFriend: 'steal', cleanFriend: 'cleanFriend' \}/)
  assert.match(store, /QUOTE_TTL_MS = 60_000/)
  assert.match(store, /stealCount: Number\(ranch\.stealableShelves\)/, '好友牧场可偷货架数')
  assert.match(store, /cleanCount: Number\(ranch\.cleanableHazards\)/)
  assert.match(store, /api\.post\('\/api\/ranch\/reportEntry\/quote', \{ entry: 'friends' \}/, '打开好友面板上报拜访任务')
  assert.match(store, /createRequestGuard/, '并发回包用统一守卫')
})

// 回归（v3.67.4）：`useRanchFriendRoster.ts:63` 一直在调 `read(gid, signal)`，但本地
// `readFriend(gid?)` 不接第二个参数，signal 被静默丢弃——快速切换好友时旧请求不取消，
// 慢响应会盖掉新选中的好友。evolution 是 `readFriend(gid?, lookupSignal?)` 并透传给 axios。
test('store：readFriend 接住并透传 AbortSignal（roster 的 signal 不再被丢弃）', () => {
  assert.match(store, /async function readFriend\(gid\?: string, lookupSignal\?: AbortSignal\)/, 'readFriend 必须接 lookupSignal')
  assert.match(store, /if \(!id \|\| lookupSignal\?\.aborted\)\s*return null/, '请求发出前必须先判 aborted')
  assert.match(store, /\.\.\.\(lookupSignal \? \{ signal: lookupSignal \} : \{\}\)/, 'signal 必须透传给 axios')
  assert.match(store, /if \(lookupSignal\?\.aborted \|\| guard\.isStale\(ticket\)\)/, '回包落地前必须再判一次 aborted')
  // roster 侧确实在传 signal——不然这条透传没有消费方，等于白接。
  assert.match(roster, /const data = await read\(gid, signal\)/, 'roster 必须在传 signal')
})

// 本地没有 evolution 的服务端确认单，只保留「报价签名 + 60 秒 TTL」和
// `operation-state` 的待核对记录。evolution 专属回执字段不会产出，运行时不得再分支到它们。
test('结果模型：只保留本地确认链，不保留 evolution 服务端确认单死分支', () => {
  const uncertain = /const uncertain = computed\(([\s\S]*?)\n {2}\}\)/.exec(store)?.[1] || ''
  assert.ok(uncertain, '找不到 uncertain 计算属性')
  assert.match(uncertain, /'pending', 'unknown', 'partial'/, '缺 outcome 三态判据')
  assert.match(uncertain, /action === 'claimMallGift' && result\.value\?\.automatic/, '缺 claimMallGift 自动回执豁免')
  assert.doesNotMatch(uncertain, /stealReview|cleanReview/, '本地结果模型不得依赖 evolution 服务端回执')
  assert.doesNotMatch(panel, /ranch\.result\?\.(reconciliation|feedOperation|cleanReview|taskSaleReceipt|friendGid|stealReview|shelfReview)/)
  assert.doesNotMatch(panel, /ranch\.result\.reconciliation/)
  assert.doesNotMatch(panel, /ranch\.(cleanOperationError|readingCleanOperation|refreshCleanOperation)/)
  assert.match(panel, /操作结果待核对/)
  assert.match(panel, /已核对，允许继续/)
})

// 回归（v3.67.4）：后端错误体只有 `errorCode`，前端 4 处判定全读 `body?.code`，
// 于是「报价已变化→重新确认」「结果未知→刷新核对」全部分支永不命中，操作台退化成
// 「所有错误都只是普通失败」。要求两端同时给出两个字段名，且前端两条路径都兼容读取。
test('错误码：后端同时下发 code 与 errorCode，前端 execute 两条路径都读得到', () => {
  assert.match(routesTs, /code: result\.code,/, 'failureBody 必须下发 code')
  assert.match(routesTs, /errorCode: result\.code,/, 'failureBody 必须保留 errorCode（老页面在读）')
  assert.match(routesTs, /outcomeUnknown: true/, '结果未知标记必须随错误体下发')
  assert.match(routesTs, /pendingOperationId: error\.pendingOperationId/, '待核对记录号必须随错误体下发')
  const code = /const code = body\?\.code \|\| body\?\.errorCode/g
  assert.equal((store.match(code) || []).length, 2, 'execute 的成功/失败两条路径都必须兼容读取 code')
  assert.match(store, /code === 'RANCH_RESULT_UNKNOWN' \|\| body\?\.outcomeUnknown === true/, '结果未知判定必须认 outcomeUnknown')
  assert.doesNotMatch(store, /body\?\.code === 'RANCH_QUOTE_EXPIRED'/, '不得只读 body.code（后端字段名是 errorCode）')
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

// 回归（v3.67.4）：新 store 的 acknowledge() 只改本地 outcome、完全不调后端，而且
// `acknowledging=true` 时 refresh() 会被自己的守卫直接 return false —— 「已核对，允许
// 继续」点了什么都没发生，`spend()` 的 PENDING_CONFIRMATION 永久锁死该 target。
test('store：acknowledge 真的解除后端保护，且待核对列表可单独解除', () => {
  const acknowledge = /async function acknowledge\(\) \{([\s\S]*?)\n {2}\}/.exec(store)?.[1] || ''
  assert.ok(acknowledge, '找不到 acknowledge')
  assert.match(acknowledge, /api\.post\('\/api\/ranch\/acknowledge', \{ id: operationId \}/, '必须调后端解除保护')
  assert.match(acknowledge, /acknowledging\.value = false\s*\n[ \t]*await refresh\(view\.value\)/, '必须先放开 acknowledging 再刷新，否则 refresh 直接 return false')
  assert.match(store, /async function acknowledgePending\(operationId: string\)/, '待核对列表要能单独解除')
  assert.match(store, /const pendingOperations = computed/, '必须暴露 pendingOperations')
  assert.match(store, /pendingOperations, automation/, 'pendingOperations 必须导出')
  // 后端 acknowledge 分支必须排在 planAction 的 ACTIONS 白名单之前短路，且不再白切场景。
  assert.match(actionsTs, /if \(action === 'acknowledge'\) \{/, 'actions.ts 必须保留 acknowledge 分支')
  assert.match(actionsTs, /reservations\.forCurrentAccount\(\)\.acknowledge\(id\)/, 'acknowledge 必须删掉落盘记录')
  assert.doesNotMatch(actionsTs, /if \(action === 'acknowledge'\) return inScene/, 'acknowledge 是纯本地操作，不该再切一次牧场场景')
})

// 回归（v3.67.4）：操作台此前没有待核对列表 UI（RanchGate 只挂在旧面板上），后台托管
// 自动化留下的 pending 记录在界面上无迹可寻，用户只能从「操作莫名被拒」反推。
test('操作台：列出后端待核对记录并提供解除入口', () => {
  assert.match(panel, /v-if="ranch\.pendingOperations\.length"/, '操作台必须展示待核对记录')
  assert.match(panel, /v-for="operation in ranch\.pendingOperations"/, '逐条列出')
  assert.match(panel, /ranch\.acknowledgePending\(operation\.id\)/, '每条都要能单独解除')
})

test('store：托管策略读写 /api/ranch/automation，快照刷新时记住策略编辑器要的选项', () => {
  assert.match(store, /api\.get\('\/api\/ranch\/automation'/, '读策略')
  assert.match(store, /api\.post\('\/api\/ranch\/automation'/, '存策略')
  assert.match(store, /async function loadAutomation\(\)/)
  assert.match(store, /async function saveAutomation\(policy\?/)
  assert.match(store, /rememberOptions\(state\.value\)/, '主快照刷新时记住选项')
  assert.match(store, /function rememberOptions\(snapshot: any\)/)
  assert.match(store, /optionState\.value = \{ \.\.\.snapshot \}/)
  assert.match(store, /optionShops\.value = \{ \.\.\.optionShops\.value, \[String\(snapshot\.shop\.shopId \|\| 5\)\]/)
})

test('后端：牧场托管策略模型 + /api/ranch/automation 路由 + 策略投影成扁平开关', () => {
  const policyTs = read('../../core/src/services/ranch/policy.ts')
  const autoTs = read('../../core/src/services/ranch/automation-settings.ts')
  const routesTs = read('../../core/src/controllers/admin/commerce-routes.ts')
  const providerTs = read('../../core/src/runtime/data-provider.ts')
  const ranchIndexTs = read('../../core/src/services/ranch/index.ts')
  // 策略模型：18 个槽位 + 默认全关 + 严格 usage 键
  assert.match(policyTs, /export const SLOTS/)
  assert.match(policyTs, /export function normalizePolicy/)
  assert.match(policyTs, /export function slotEnabled/)
  assert.match(policyTs, /export function projectPolicyToSwitches/)
  assert.match(policyTs, /export function usageKey/)
  assert.match(policyTs, /export function remainingBudget/)
  // 读 / 存托管策略，保存后把策略投影落到扁平开关
  assert.match(autoTs, /function getRanchAutomation/)
  assert.match(autoTs, /function setRanchAutomation/)
  assert.match(autoTs, /projectPolicyToSwitches\(policy\)/)
  assert.match(autoTs, /applyConfigSnapshot\(\{ automation: switches \}/)
  // 路由必须排在 /api/ranch/:action 之前
  assert.match(routesTs, /app\.get\('\/api\/ranch\/automation'/)
  assert.match(routesTs, /app\.post\('\/api\/ranch\/automation'/)
  // provider + 服务出口都把托管策略暴露出来
  assert.match(providerTs, /getRanchAutomation: \(accountRef: string\)/)
  assert.match(providerTs, /setRanchAutomation: \(accountRef: string, value: any\)/)
  assert.match(providerTs, /broadcastConfigToWorkers\(accountId\)/)
  assert.match(ranchIndexTs, /getRanchAutomation, setRanchAutomation/)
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
  assert.match(stateTs, /'overview', 'mall', 'console', 'lab'\]\.includes\(view\)/)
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
  assert.match(workerTs, /fullStats\.ranchNextChecks = \{/)
  assert.match(workerTs, /fullStats\.ranchDailyEarnings = ranchStats\.getDailyEarnings\(\)/)
  assert.match(workerTs, /fullStats\.ranchStateRevision = ranchStats\.getRanchRevision\(\)/)
  assert.match(workerTs, /fullStats\.ranchClaimedGiftDay = require\('\.\.\/services\/ranch\/daily-benefit'\)\.getClaimedGiftDay\(\)/)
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
