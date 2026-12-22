/**
 * 重点监控前端展示对齐 evolution（2026-12）。
 *
 * 背景：重点监控功能本身（v3.61.0/#375）已移植，但展示层与 evolution 版不一致：
 *   - 缺「重点监控管理」折叠卡片与「N 个目标」计数；
 *   - 缺意图通知三态徽章（已生效 / 待应用 / 待运行）；
 *   - 缺「重点」分组视图（好友 / 可偷 / 可帮忙 / 重点）；
 *   - 星标切换按钮藏在「更多操作」里，没有 evolution 的黄色星标按钮；
 *   - 徽章配色是紫色而非 evolution 的黄色。
 *
 * 本组用例把上述展示契约钉死，防止后续改动退回旧形态。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')

const friendsView = read('src/views/Friends.vue')
const friendStore = read('src/stores/friend.ts')
const dashboardView = read('src/views/Dashboard.vue')
const uno = read('uno.config.ts')

// evolution 参考实现的路径：用于断言「本地不是自己发明的形态」。
const EVOLUTION_ROOT = path.resolve(ROOT, '../../qq-farm-evolution/web/src')
const evolutionFriendsPath = path.join(EVOLUTION_ROOT, 'views/Friends.vue')
const evolutionFriends = fs.existsSync(evolutionFriendsPath)
  ? fs.readFileSync(evolutionFriendsPath, 'utf8').replace(/\r\n/g, '\n')
  : ''

test('重点监控管理块用 details 折叠卡片，带「N 个目标」计数', () => {
  assert.match(friendsView, /<details[^>]*:open="watchlistManageItems\.some\(item => item\.paused\)"/, '缺少按暂停项自动展开的 details 折叠卡片')
  assert.match(friendsView, /重点监控管理/, '缺少「重点监控管理」标题')
  assert.match(friendsView, /\{\{ watchlistManageItems\.length \}\} 个目标/, '缺少「N 个目标」计数')
})

test('意图通知三态徽章齐全：已生效 / 待应用 / 待运行', () => {
  assert.match(friendsView, /const watchlistNotifyText = computed/, '缺少通知文案计算属性')
  assert.match(friendsView, /'已生效'/, '缺少「已生效」态')
  assert.match(friendsView, /'已保存，等待运行中的账号应用'/, '缺少「待应用」态')
  assert.match(friendsView, /'已保存（账号未运行，启动后自动应用）'/, '缺少「待运行」态')
  // 徽章配色：已生效走绿色，其余走琥珀色。
  assert.match(friendsView, /watchlistNotifyText === '已生效'[\s\S]{0,200}bg-\[var\(--ui-success-soft\)\]/, '「已生效」态应为成功色徽章')
  assert.match(friendsView, /watchlistNotifyText === '已生效'[\s\S]{0,320}bg-\[var\(--ui-warning-soft\)\]/, '非「已生效」态应为警示色徽章')
})

test('通知三态的判据是「Worker 已消费」而不是「已尝试广播」', () => {
  // consumedOpSeq >= opSeq 才算已生效；notifyAttempted 只表示尝试过广播。
  assert.match(friendsView, /meta\.opSeq > 0 && meta\.consumedOpSeq >= meta\.opSeq/, '已生效判据必须比对消费版本')
  assert.ok(
    !/watchlistNotifyText[\s\S]{0,400}notifyAttempted\.value/.test(friendsView),
    '通知文案不得用 notifyAttempted 代理消费进度',
  )
})

test('「重点」分组视图与 evolution 一致：好友 / 可偷 / 可帮忙 / 重点', () => {
  for (const [key, label] of [['all', '好友'], ['steal', '可偷'], ['help', '可帮忙'], ['watch', '重点']]) {
    assert.match(friendsView, new RegExp(`key: '${key}', label: '${label}'`), `缺少分组 ${key}(${label})`)
  }
  assert.match(friendsView, /const focusFilter = ref<FocusFilter>\('all'\)/, '缺少默认分组')
  assert.match(friendsView, /friendGroups\.value\[focusFilter\.value\]|friendGroups\[focusFilter\.value\]/, '分组结果未驱动列表')
})

test('重点分组独立成组；黑名单不计入可互动目标', () => {
  assert.match(friendsView, /if \(watchlistGidSet\.value\.has\(gid\)\)[\s\S]{0,120}result\.watch\.push\(friend\)/, '重点好友未进重点分组')
  assert.match(friendsView, /if \(blacklistGidSet\.value\.has\(gid\)\)[\s\S]{0,80}continue/, '黑名单好友应跳过可互动分组')
})

test('好友卡片有黄色星标切换按钮，可直接加入/移出重点监控', () => {
  assert.match(friendsView, /i-carbon-star-filled/, '缺少已重点时的实心星标')
  assert.match(friendsView, /i-carbon-star/, '缺少未重点时的空心星标')
  assert.match(friendsView, /'已重点' : '重点监控'/, '星标按钮文案缺失')
  assert.match(friendsView, /重点监控：更敏感盯梢、成熟优先偷、提前60秒布控/, '缺少 evolution 的功能说明 tooltip')
  // 星标按钮必须直接绑定切换动作，不能只藏在「更多操作」下拉里。
  assert.match(friendsView, /@click="handleToggleWatchlist\(friend, \$event\)"/, '星标按钮未直接绑定切换')
})

test('重点监控徽章用黄色（星标语义），不再是紫色', () => {
  const tagStyle = /\.f-tag--watchlist \{[\s\S]{0,200}?\}/.exec(friendsView)?.[0] || ''
  assert.ok(tagStyle, '缺少 .f-tag--watchlist 样式')
  assert.match(tagStyle, /--ui-warning/, '重点监控徽章应使用警告色（黄色）')
  assert.ok(!/--ui-violet/.test(tagStyle), '重点监控徽章不应再用紫色')
})

test('store 暴露意图/消费版本与通知状态，并做版本守卫', () => {
  assert.match(friendStore, /export interface WatchlistMeta/, '缺少 WatchlistMeta 类型')
  assert.match(friendStore, /export interface WatchlistNotifyState/, '缺少 WatchlistNotifyState 类型')
  assert.match(friendStore, /const watchlistMeta = ref<WatchlistMeta>/, 'store 未暴露 watchlistMeta')
  assert.match(friendStore, /const watchlistNotify = ref<WatchlistNotifyState>/, 'store 未暴露 watchlistNotify')
  // 版本守卫：旧响应不得回退名单。
  assert.match(friendStore, /if \(opSeq < watchlistMeta\.value\.opSeq\)[\s\S]{0,120}return false/, '缺少 opSeq 版本守卫')
  // 消费进度只前进不回退。
  assert.match(friendStore, /consumedOpSeq: Math\.max\(watchlistMeta\.value\.consumedOpSeq/, '消费版本必须只前进不回退')
})

test('store 导出新增状态', () => {
  // store 的导出是文件末尾那个「返回全部 ref / 方法」的 return 块；
  // 文件里还有别的 return，取最后一个（末尾）那个才是 store 导出。
  const returns = friendStore.match(/\n {2}return \{[\s\S]*?\n {2}\}/g) || []
  const exported = returns[returns.length - 1] || ''
  assert.ok(exported, '未找到 store 的导出块')
  assert.match(exported, /watchlistMeta,/, 'watchlistMeta 未导出')
  assert.match(exported, /watchlistNotify,/, 'watchlistNotify 未导出')
})

test('切号时重置重点监控的版本与通知状态', () => {
  assert.match(friendStore, /watchlistMeta\.value = \{ opSeq: 0, consumedOpSeq: 0 \}/, '切号未重置 watchlistMeta')
  assert.match(friendStore, /watchlistNotify\.value = \{ saved: false, notifyAttempted: false \}/, '切号未重置 watchlistNotify')
})

test('动态绑定的图标必须进 safelist，否则构建后渲染空白方块', () => {
  // 分组 Tab 与星标按钮都用动态 :class 绑定图标名，静态扫描扫不到。
  assert.match(uno, /'i-carbon-star-filled'/, 'i-carbon-star-filled 未进 safelist')
  assert.match(uno, /'i-carbon-user-multiple'/, 'i-carbon-user-multiple 未进 safelist')
  assert.match(uno, /'i-carbon-crop-growth'/, 'i-carbon-crop-growth 未进 safelist')
  assert.match(uno, /'i-carbon-rain-drop'/, 'i-carbon-rain-drop 未进 safelist')
})

test('Dashboard 的重点监控成熟观察卡片与 evolution 一致', () => {
  assert.match(dashboardView, /watchlistRipe/, '缺少重点监控成熟观察卡片')
  assert.match(dashboardView, /i-carbon-star-filled text-\[var\(--ui-warning\)\]/, '卡片标题图标应为警示色实心星')
  assert.match(dashboardView, /在线时敏捷监控；其余按已知成熟时间执行/, '缺少卡片副标题')
  assert.match(dashboardView, /成熟观察/, '缺少「成熟观察」徽标')
})

// 回归（v3.67.4）：只断言「文件里出现过 watchlistRipe」查不出**字段位置错配**——
// 后端曾把快照塞进 status.nextChecks，而 Dashboard 读顶层，卡片永远不渲染却全绿。
// 这里把前后端两侧的字段位置一起钉死。
test('成熟观察卡片读的是 status 顶层字段，后端也在顶层下发（前后端位置一致）', () => {
  // 前端：必须读顶层 snapshot?.watchlistRipe / snapshot?.watchlistWakeBeforeMinutes
  assert.match(dashboardView, /Array\.isArray\(snapshot\?\.watchlistRipe\)\s*\?\s*snapshot\.watchlistRipe/, 'Dashboard 必须读顶层 snapshot.watchlistRipe')
  assert.match(dashboardView, /Number\(snapshot\?\.watchlistWakeBeforeMinutes\)/, 'Dashboard 必须读顶层 snapshot.watchlistWakeBeforeMinutes')
  // 前端：不得从 nextChecks 里取（那是后端曾经错放的位置）
  assert.ok(!/nextChecks[?.]{1,2}watchlist/.test(dashboardView), 'Dashboard 不得从 nextChecks 读重点监控字段')

  // 后端：worker.ts 必须在 status 顶层赋值，且 nextChecks 字面量里不得出现这两个字段
  const workerSrc = fs.readFileSync(path.join(ROOT, '../core/src/core/worker.ts'), 'utf8').replace(/\r\n/g, '\n')
  assert.match(workerSrc, /fullStats\.watchlistRipe = watchlistRipe/, 'worker.ts 未在 status 顶层下发 watchlistRipe')
  assert.match(workerSrc, /fullStats\.watchlistWakeBeforeMinutes = watchlistWakeBeforeMinutes/, 'worker.ts 未在 status 顶层下发 watchlistWakeBeforeMinutes')
  const literalStart = workerSrc.indexOf('fullStats.nextChecks = {')
  assert.ok(literalStart > 0, '找不到 fullStats.nextChecks 字面量')
  const literalEnd = workerSrc.indexOf('// 自家最近一块成熟作物的倒计时', literalStart)
  assert.ok(literalEnd > literalStart, '找不到 nextChecks 字面量的结束锚点')
  const literal = workerSrc.slice(literalStart, literalEnd)
  assert.ok(!/watchlistRipe|watchlistWakeBeforeMinutes/.test(literal), 'watchlistRipe / watchlistWakeBeforeMinutes 不得塞进 nextChecks 字面量')
})

test('evolution 参考实现存在时，本地展示关键文案与结构与它一致', () => {
  if (!evolutionFriends)
    return
  // 本地是照着 evolution 抄的，文案与结构应当对得上（防止「抄错版本」）。
  for (const needle of ['重点监控管理', '个目标', '已生效', '基线巡田已暂停', '恢复巡田', '移出名单'])
    assert.ok(evolutionFriends.includes(needle), `evolution 参考实现里找不到「${needle}」，本地可能抄错了参照物`)
})
