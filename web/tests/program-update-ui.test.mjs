import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

/**
 * 程序更新卡片（阶段视角）的接线护栏。
 *
 * 真正「按下更新」要拉代码 + 构建 + 重启，端到端跑一次太贵。所以把不会变的部分
 * 用静态断言钉住：
 *   - 卡片存在，且真的挂在「版本更新」面板里
 *   - 阶段文案表齐全，不会在某个阶段显示空白
 *   - 更新源不可信时不给「可安装」按钮，也不让用户点了才发现更新不了
 *   - 失败原因不透传原始异常（路径、地址、token 一律不能出现在前端契约里）
 *   - 服务重启期间的请求失败不当错误处理
 *   - **本地原有的作业视角功能已经全部移除**（旧更新功能退役的护栏）
 */

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')

const card = read('src/components/settings/ProgramUpdateCard.vue')
const panel = read('src/components/settings/VersionUpdatePanel.vue')
const store = read('src/stores/app-update.ts')
const api = read('src/api/program-update.ts')
const settings = read('src/views/Settings.vue')

test('程序更新卡片存在，并挂在版本更新面板上', () => {
  assert.match(panel, /import ProgramUpdateCard/, '面板要引入程序更新卡片')
  assert.match(panel, /<ProgramUpdateCard/, '面板要渲染程序更新卡片')
  // 面板只渲染卡片本身，不带任何其它区块。
  const rendered = panel.match(/<template>([\s\S]*)<\/template>/)
  assert.ok(rendered, '要有模板')
  const components = rendered[1].match(/<[A-Z][A-Za-z0-9]*/g) || []
  assert.deepEqual(
    components,
    ['<ProgramUpdateCard'],
    `版本更新面板只允许保留程序更新卡片，现在有：${components.join(', ')}`,
  )
})

test('版本更新面板标题是「版本更新」', () => {
  const rendered = panel.match(/<template>([\s\S]*)<\/template>/)
  assert.ok(rendered, '要有模板')
  assert.match(rendered[1], />\s*版本更新\s*</, '面板标题要改成「版本更新」')
  assert.ok(!/版本与更新/.test(rendered[1]), '渲染内容里不该再出现旧标题「版本与更新」')
})

test('设置页标签已改名为「连接设备」与「版本更新」', () => {
  assert.match(settings, /label: '连接设备'/, '「连接与设备」要改成「连接设备」')
  assert.match(settings, /label: '版本更新'/, '「版本与更新」要改成「版本更新」')
  assert.ok(!/label: '连接与设备'/.test(settings), '旧标签「连接与设备」不该再出现')
  assert.ok(!/label: '版本与更新'/.test(settings), '旧标签「版本与更新」不该再出现')
})

test('本地原有的作业视角功能已全部移除', () => {
  const rendered = panel.match(/<template>([\s\S]*)<\/template>/)
  assert.ok(rendered, '要有模板')
  // 这些区块属于本地原有的「版本与更新」功能，已按要求整体退役。
  for (const removed of [
    '当前运行版本',
    '宿主机更新助手',
    '待更新的提交',
    '更新进度',
    '历史版本',
    '回滚到此版本',
  ]) {
    assert.ok(!rendered[1].includes(removed), `面板里不该再出现「${removed}」区块`)
  }
  // 旧接口一并退役。
  for (const endpoint of [
    '/api/system-update/status',
    '/api/system-update/check',
    '/api/system-update/apply',
    '/api/system-update/rollback',
    '/api/system-update/job',
    '/api/system-update/releases/delete',
  ]) {
    assert.ok(!api.includes(endpoint), `前端不该再调用 ${endpoint}`)
    assert.ok(!store.includes(endpoint), `store 不该再调用 ${endpoint}`)
  }
  // 旧路由文件也不该存在。
  let legacyRoutes = false
  try {
    readFileSync(new URL('../../core/src/controllers/admin/system-update-routes.ts', import.meta.url), 'utf8')
    legacyRoutes = true
  }
  catch {
    legacyRoutes = false
  }
  assert.ok(!legacyRoutes, '旧的 /api/system-update 路由文件应该已经删除')
})

test('卡片消费 store 的阶段状态，不自己另开一套真相源', () => {
  assert.match(card, /useAppUpdateStore/, '卡片要接 store')
  assert.match(card, /store\.programUpdate/, '卡片要优先用 store 的阶段状态')
  assert.match(store, /refreshProgramUpdate/, 'store 要暴露阶段状态刷新')
  assert.match(store, /programUpdate,\s*$/m, 'store 要把 programUpdate 暴露出去')
})

test('阶段文案表覆盖所有阶段，不会显示空白', () => {
  const block = card.match(/const PHASE_LABELS: Record<string, string> = \{([\s\S]*?)\n\}/)
  assert.ok(block, '要有阶段文案表')
  for (const phase of [
    'idle',
    'manual',
    'current',
    'available',
    'queued',
    'fetching',
    'dependencies',
    'validating',
    'overlay',
    'preparing',
    'applying',
    'applied',
    'failed',
    'interrupted',
    'unavailable',
  ]) {
    assert.match(block[1], new RegExp(`\\b${phase}:`), `缺少阶段文案：${phase}`)
  }
})

test('活动阶段集合与后端一致', () => {
  const block = card.match(/const BUSY_PHASES = \[([^\]]*)\]/)
  assert.ok(block, '要有活动阶段列表')
  for (const phase of ['queued', 'fetching', 'dependencies', 'validating', 'overlay', 'preparing', 'applying']) {
    assert.ok(block[1].includes(`'${phase}'`), `缺少活动阶段：${phase}`)
  }
  // 这些不是活动阶段，不该轮询。
  for (const phase of ['idle', 'current', 'available', 'applied', 'failed']) {
    assert.ok(!block[1].includes(`'${phase}'`), `${phase} 不该算活动阶段`)
  }
})

test('更新源不可信时不给可安装按钮，并如实说明原因', () => {
  assert.match(card, /originTrusted/, '卡片要判断更新源是否可信')
  assert.match(card, /originReason/, '卡片要显示不可信的原因')
  // 安装按钮已换成 ProgressActionButton（Lucian #004），仍须由 canInstall 把关。
  assert.match(card, /v-if="canInstall \|\| installDone"/, '安装按钮要由 canInstall 控制')
  // canInstall 必须把可信性算进去。
  const block = card.match(/const canInstall = computed\(\(\) => Boolean\(([\s\S]*?)\n\)\)/)
  assert.ok(block, '要有 canInstall')
  assert.match(block[1], /originTrusted\.value/, 'canInstall 必须检查来源可信性')
  assert.match(store, /trustedOrigin/, 'store 要暴露 trustedOrigin')
  assert.match(store, /originReason/, 'store 要暴露 originReason')
})

test('不能一键更新的部署方式不给安装按钮', () => {
  assert.match(card, /installable/, '卡片要判断这套部署能不能装')
  assert.match(card, /installable !== false/, '后端说不能装就不能装')
  const block = card.match(/const canInstall = computed\(\(\) => Boolean\(([\s\S]*?)\n\)\)/)
  assert.ok(block, '要有 canInstall')
  assert.match(block[1], /installable\.value/, 'canInstall 必须检查 installable')
  assert.match(api, /installable: boolean/, '接口类型要有 installable')
})

test('来源不可信时 run() 不执行安装', () => {
  const block = card.match(/async function run\(action: 'check' \| 'install'\) \{([\s\S]*?)\n\}/)
  assert.ok(block, '要有 run')
  assert.match(block[1], /originTrusted\.value/, '安装前必须再确认一次来源可信')
  assert.match(block[1], /installable\.value/, '安装前必须再确认一次能不能装')
})

test('失败原因不透传原始异常', () => {
  // 前端契约里不能出现把 err.message 直接当提示展示的写法。
  assert.ok(
    !/error\.value = e\.message/.test(card),
    '不能把原始异常文本直接展示给用户',
  )
  // 后端路由层是白名单的唯一出口：只能出现白名单里的固定文案。
  const backend = read('../core/src/controllers/admin/program-update-routes.ts')
  assert.match(backend, /UPDATE_FAILURES/, '路由层要有失败原因白名单')
  assert.match(backend, /rejectUpdateAction/, '路由层要有统一拒绝出口')
  assert.ok(
    !/res\.status\(409\)\.json\(\{ ok: false, reason, error: err\?\.message/.test(backend),
    '不能把原始异常写进响应体',
  )
})

test('服务重启期间的请求失败不当错误处理', () => {
  assert.match(card, /reconnecting/, '要有重连状态')
  assert.match(card, /服务正在重启/, '要给出人话提示')
  // 取整个 refresh 函数体（含 catch 块），catch 里的 reconnecting 赋值才算数。
  const block = card.match(/async function refresh\(\) \{([\s\S]*?)\n\}\n/)
  assert.ok(block, '要有 refresh')
  assert.match(block[1], /catch/, '请求失败要单独 catch')
  assert.match(block[1], /reconnecting\.value = true/, '失败时标记为重连中')
})

test('三个接口封装齐全，且路径与后端路由一致', () => {
  assert.match(api, /export async function fetchProgramUpdateState/, '要有状态读取封装')
  assert.match(api, /export async function checkProgramUpdate/, '要有检查封装')
  assert.match(api, /export async function installProgramUpdate/, '要有安装封装')
  assert.match(api, /'\/api\/program-update'/, '状态路径要对')
  assert.match(api, /'\/api\/program-update\/check'/, '检查路径要对')
  assert.match(api, /'\/api\/program-update\/install'/, '安装路径要对')
})

test('store 的可信来源判定：只认后端明确的 false', () => {
  assert.match(
    store,
    /trustedOrigin = computed\(\(\) => programUpdate\.value\?\.trustedOrigin !== false\)/,
    '字段缺失要按可信处理，不能因为后端版本落后就把更新全禁掉',
  )
})

test('面板构建号监控能力保留（与更新功能无关，是全局能力）', () => {
  assert.match(store, /__APP_BUILD_ID__/, '要读构建时烘焙的指纹')
  assert.match(store, /observeBuildId/, '要暴露构建号观察')
  assert.match(store, /applyPendingUpdate/, '要暴露手动刷新')
  assert.match(store, /startMonitoring/, '要暴露监控启停')
  assert.match(store, /setEditGuard/, '要保留未保存编辑守卫')
})
