// 2026-12-12 实机回归：首次打开页面时「运行日志不显示」且「部分数据（背包 / 图鉴 / 钻石）空白」。
//
// 根因是两处首屏时序竞态，都不是接口问题（实测 /api/logs 单账号 500 条、
// 按模块过滤 223 / 189 / 46 条，/api/status /api/bag /api/illustrated /api/diamond 全 200）：
//
//   1) Sidebar 的 watch(accountRef, { immediate: true }) 在 accounts 还没返回时拿到空串，
//      accounts 到位后 connectRealtime('1') 触发 accountChanged('' → '1')，
//      status store 无条件 logs.value = [] / status.value = null，
//      把 RunLogPanel 刚拉完的首屏日志抹掉。
//   2) Dashboard.refresh() 里 `if (!acc) return`：currentAccountId 从 localStorage 立刻有值，
//      而 currentAccount 依赖 accounts，首屏必然 undefined；账号到位后又没有 watch 兜底，
//      背包 / 图鉴 / 钻石一直空着。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const read = rel => fs.readFileSync(path.join(webRoot, rel), 'utf8').replace(/\r\n/g, '\n')

const status = read('src/stores/status.ts')
const dashboard = read('src/views/Dashboard.vue')

test('首次订阅真实账号不清空已拉到的首屏日志', () => {
  // 必须有「缓存属于谁」的判定：不能只靠 previousAccountId 是否为空
  assert.match(status, /function cacheBelongsTo\(/, '需要 cacheBelongsTo 判定缓存归属')
  assert.match(status, /const previousAccountId = currentRealtimeAccountId\.value/, '要保留上一次订阅的账号')
  // 清空条件必须同时满足「账号变了」「之前有账号」「缓存不属于新账号」
  assert.match(
    status,
    /if \(accountChanged && previousAccountId && !cacheBelongsTo\(nextAccountId\)\)/,
    '首次订阅（previousAccountId 为空）不得清空缓存',
  )
})

test('换号时仍然清空，避免串号', () => {
  const block = status.slice(
    status.indexOf('function cacheBelongsTo('),
    status.indexOf('if (!tokenRef.value)', status.indexOf('function connectRealtime(')),
  )
  assert.match(block, /statusGuard\.invalidate\(\)/, '换号仍要作废旧请求')
  assert.match(block, /logsGuard\.invalidate\(\)/, '换号仍要作废旧日志请求')
  assert.match(block, /logs\.value = \[\]/, '换号仍要清空日志')
  assert.match(block, /status\.value = null/, '换号仍要清空状态')
})

test('cacheBelongsTo 对账号归属逐条核对', () => {
  const start = status.indexOf('function cacheBelongsTo(')
  assert.ok(start > 0, '缺少 cacheBelongsTo')
  const body = status.slice(start, status.indexOf('\n  function connectRealtime(', start))
  assert.match(body, /status\.value\.accountId/, '状态要核对 accountId')
  assert.match(body, /entry\?\.accountId/, '日志要逐条核对 accountId')
  assert.match(body, /return false/, '不属于当前账号时要返回 false')
})

test('账号未就绪时首屏仍先拉状态，不再整体早退', () => {
  // refresh() 里 !acc 分支必须还有 fetchStatus，而不是直接 return
  const start = dashboard.indexOf('async function refresh()')
  assert.ok(start > 0, '缺少 refresh()')
  const body = dashboard.slice(start, dashboard.indexOf('\nwatch(currentAccountId', start))
  assert.match(body, /if \(!acc\) \{/, '账号未就绪要有单独分支')
  const branchStart = body.indexOf('if (!acc) {')
  const branch = body.slice(branchStart, body.indexOf('}', branchStart))
  assert.match(branch, /fetchStatus\(/, '账号未就绪时也要拉状态')
  assert.match(branch, /return/, '拉完状态再返回，不继续走依赖 running 的分支')
})

test('账号列表到位后补一次刷新，补齐背包 / 钻石', () => {
  assert.match(
    dashboard,
    /watch\(\(\) => currentAccount\.value\?\.id, async \(id, prev\) => \{/,
    '必须有 watch(currentAccount.id) 兜底',
  )
  const start = dashboard.indexOf('watch(() => currentAccount.value?.id')
  const body = dashboard.slice(start, start + 500)
  assert.match(body, /await refresh\(\)/, '账号到位后要补 refresh')
  assert.match(body, /id === prev/, '同一个账号不重复刷新')
  // refresh() 自身要把钻石补齐（背包由 refreshBag 负责）。
  // 图鉴不再由概览页拉取：一比一复刻 evolution 后，图鉴分数归图鉴页管，
  // 概览页每 10 秒打两个重接口既没意义，也会拖慢首屏。
  const refreshBody = dashboard.slice(dashboard.indexOf('async function refresh()'), dashboard.indexOf('\nwatch(currentAccountId', dashboard.indexOf('async function refresh()')))
  assert.match(refreshBody, /statusStore\.fetchDiamond\(id\)/, '账号到位后要补钻石')
  assert.doesNotMatch(refreshBody, /refreshIllustrated\(\)/, '概览页不再拉图鉴接口')
})
