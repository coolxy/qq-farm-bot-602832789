<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import AccountCareerModal from '@/components/AccountCareerModal.vue'
import AccountModal from '@/components/AccountModal.vue'
import CheckCountdowns from '@/components/CheckCountdowns.vue'
import DailyEarnings from '@/components/DailyEarnings.vue'
import LevelForecast from '@/components/LevelForecast.vue'
import FarmHeader from '@/components/overview/FarmHeader.vue'
import RequestProfile from '@/components/overview/RequestProfile.vue'
import ResourceBalances from '@/components/overview/ResourceBalances.vue'
import RunLogCard from '@/components/RunLogCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { getPlatformLabel, useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { recoveryLabel } from '@/utils/accountRecovery'
import { AUTOMATION_CATEGORY_LABELS, getDailyEventCategory } from '@/utils/automation-observability'
import { formatDuration } from '@/utils/duration'
import { createRequestGuard } from '@/utils/request-guard'

/**
 * 农场概览页：完整移植自 evolution `views/Dashboard.vue`（农场头部风景卡 / 下次检查倒计时 /
 * 资产与库存 / 连接详情 / 运行日志 / 农场收益 / 今日统计 / 重点监控 / 今日事件），
 * 数据面按本地版适配：
 * - 账号状态用本地版 runtimeState / reloginAt / wxCanRecover，重新登录走 /api/accounts/:id/start，
 *   重新扫码走本地版 AccountModal（evolution 为 AccountDialog）；
 * - 运行日志用本地版 status store 的实时日志 + 账号日志合并；
 * - 钻石余额来自本地版 /api/diamond；保留本地版独有的升级预估（LevelForecast）与个人页（生涯）入口。
 */
const statusStore = useStatusStore()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const toastStore = useToastStore()

const {
  status: rawStatus,
  realtimeConnected,
  currentStatusReady,
  diamondBalance,
} = storeToRefs(statusStore)
const status = computed(() => currentStatusReady.value ? rawStatus.value : null)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const reloginBusy = ref(false)
const showReloginModal = ref(false)

// UI 操作代次：新扫码取代进行中的直接重登反馈（账号锁/后台代次各自独立处理），统一走请求守卫。
const loginGuard = createRequestGuard()

async function reloginFromHome() {
  const account = accountStore.currentAccount
  if (!account || reloginBusy.value || showReloginModal.value)
    return
  reloginBusy.value = true
  const flow = loginGuard.next()
  const requestedAccountId = String(account.id)
  try {
    // 本地版：重新登录 = 重新启动账号进程（微信账号会先自动续期 Code）。
    const { data } = await api.post(`/api/accounts/${requestedAccountId}/start`)
    if (loginGuard.isStale(flow) || String(accountStore.currentAccount?.id ?? '') !== requestedAccountId)
      return
    if (data?.ok) {
      toastStore.success('已提交登录')
      void Promise.allSettled([statusStore.fetchStatus(requestedAccountId), accountStore.fetchAccounts()])
      return
    }
    toastStore.error(getApiErrorMessage(data, '连接恢复尚未完成，请稍后重试'))
  }
  catch (error: any) {
    if (!loginGuard.isStale(flow) && String(accountStore.currentAccount?.id ?? '') === requestedAccountId) {
      if (error?.response?.data?.needsRescan === true)
        showReloginModal.value = true
      else
        toastStore.error(getApiErrorMessage(error, '暂时无法恢复连接，请稍后重试'))
    }
  }
  finally {
    if (!loginGuard.isStale(flow))
      reloginBusy.value = false
  }
}

// 显式重新扫码授权：直接为当前账号打开本地版账号弹窗（在线也可用）。
// 取代进行中的直接重登：其迟到成功/失败都被忽略，旧 finally 不再动 busy。
function rescanFromHome() {
  const account = accountStore.currentAccount
  if (!account || account.platform !== 'wx')
    return
  loginGuard.invalidate()
  reloginBusy.value = false
  showReloginModal.value = true
}

// 微信账号凭据已被系统判定失效：必须重新扫码。
// 判据用后端投影的 `needsWxRescan`（= 不能免扫码恢复），不再由前端拼装：
// 前端只有上次轮询的快照，用它拼会把刚刚恢复的账号又推去扫码。
const currentAccountNeedsRescan = computed(() =>
  !!(currentAccount.value as (typeof currentAccount.value & { needsWxRescan?: boolean }) | null)?.needsWxRescan)

// 扫码保存成功：刷新账号列表；仅当保存的就是当前账号时清它的旧状态
// 显示缓存并等待新状态（打开 QR 或保存失败都不清，保留旧正常显示）
async function onAccountSaved() {
  showReloginModal.value = false
  const savedId = String(accountStore.currentAccount?.id ?? '')
  // 先清当前账号旧状态再刷新列表：授权已保存落盘，列表刷新失败也不得把
  // 已保存当失败回滚显示（不重开 QR、不清别的账号）
  statusStore.clearAccountScopedData()
  bagStore.clearBag()
  resetDashboardState()
  try {
    await accountStore.fetchAccounts()
  }
  catch { /* 账号列表刷新失败有界处理：缓存已清，等 realtime / 下次轮询补齐 */ }
  if (savedId && savedId === String(currentAccountId.value))
    await Promise.allSettled([statusStore.fetchStatus(savedId), refresh()])
}
const { dashboardItems } = storeToRefs(bagStore)

const lastBagFetchAt = ref(0)
const currentAccountDisconnected = computed(() =>
  currentStatusReady.value && !status.value?.connection?.connected,
)

const displayName = computed(() => {
  const account = currentAccount.value
  const label = account?.name?.trim()
  const name = String(status.value?.status?.name || account?.nick || '').trim()
  if (label && name && name !== label)
    return `${name} (${label})`
  return name || label || (account ? '未命名' : '尚未选择账号')
})
const connected = computed(() => {
  const account = currentAccount.value
  if (!account || account.recovery || account.autoLogin === false || account.running === false)
    return false
  return status.value?.connection ? status.value.connection.connected === true : account.connected === true
})
/** 平台标签缓存为 ref：账号列表刷新失败的瞬间不会闪掉。 */
const platformLabel = ref('')
watch(() => currentAccount.value?.platform, (platform) => {
  const label = getPlatformLabel(platform)
  if (label)
    platformLabel.value = label
}, { immediate: true })

/**
 * 「已运行」时长：服务端锚点 + 本地时间差的 computed，天然单调递增，
 * 不会被每 10s 的整包 status 与每秒自增来回覆盖。
 */
const countdownNow = ref(Date.now())
const uptimeAnchorSec = ref(0)
const uptimeAnchorAt = ref(0)
const localUptime = computed(() => {
  if (!uptimeAnchorSec.value)
    return 0
  const drift = Math.max(0, (countdownNow.value - uptimeAnchorAt.value) / 1000)
  return Math.floor(uptimeAnchorSec.value + drift)
})
/**
 * 服务端只作为锚点：明显推进才接受。小幅回退（< 60s）是取整/网络延迟抖动，忽略；
 * 大幅回退视为账号重启（uptime 归零），重新锚定。
 */
watch(() => status.value?.uptime, (uptime) => {
  const next = Number(uptime)
  if (!Number.isFinite(next) || next <= 0)
    return
  const anchorAt = Date.now()
  const projected = uptimeAnchorSec.value
    ? uptimeAnchorSec.value + Math.max(0, (anchorAt - uptimeAnchorAt.value) / 1000)
    : 0
  const rolledBack = next + 60 < projected
  if (!rolledBack && next + 0.5 < projected)
    return
  uptimeAnchorSec.value = next
  uptimeAnchorAt.value = anchorAt
}, { immediate: true })
const recoveryText = computed(() => !connected.value ? recoveryLabel(currentAccount.value) : '')
const accountState = computed(() => {
  const account = currentAccount.value
  if (!account)
    return currentAccountId.value || accountStore.loading ? '加载账号中' : '暂无账号'
  if (connected.value)
    return '在线'
  if (currentAccountNeedsRescan.value)
    return '需要重新扫码'
  if (account.autoLogin === false && !account.running)
    return '已手动停用'
  if (recoveryText.value)
    return account.recovery?.state === 'retrying' ? '重连中' : '等待重连'
  if (account.running === false)
    return '已停止'
  return currentStatusReady.value ? '离线' : '检查中'
})

const expRate = computed(() => {
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.sessionElapsedSeconds ?? status.value?.uptime ?? 0
  if (!uptime)
    return '0/小时'
  const rate = gain / (uptime / 3600)
  return `${Math.floor(rate)}/小时`
})

const timeToLevel = computed(() => {
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.sessionElapsedSeconds ?? status.value?.uptime ?? 0
  const current = status.value?.levelProgress?.current || 0
  const needed = status.value?.levelProgress?.needed || 0

  if (!needed || !uptime || gain <= 0)
    return ''

  const ratePerHour = gain / (uptime / 3600)
  if (ratePerHour <= 0)
    return ''

  const expNeeded = Math.max(0, needed - current)
  const minsToLevel = expNeeded / (ratePerHour / 60)

  if (minsToLevel < 60)
    return `约 ${Math.ceil(minsToLevel)} 分钟后升级`
  return `约 ${(minsToLevel / 60).toFixed(1)} 小时后升级`
})

function uptimeAnchorReset() {
  uptimeAnchorSec.value = 0
  uptimeAnchorAt.value = 0
}
const slowdownActive = ref(false)
const slowdownRemainSec = ref(0)
const slowdownDelaySec = ref(0)
const slowdownClearing = ref(false)

interface WatchlistRipe {
  gid: number
  name: string
  ripeAt: number
  remainSec: number
  inWindow: boolean
  matured?: boolean
}
const watchlistRipe = ref<WatchlistRipe[]>([])
const watchlistWindowMinutes = ref(1)
const lastRipeAtByGid = new Map<number, number>()

// 快照与计时器隔离。只对本轮仍在名单内的目标保留更早的有效成熟时间。
function updateWatchlist(rows: WatchlistRipe[]) {
  const now = Date.now()
  const current = new Set(rows.map(row => row.gid))
  for (const gid of lastRipeAtByGid.keys()) {
    if (!current.has(gid))
      lastRipeAtByGid.delete(gid)
  }
  watchlistRipe.value = rows.map((row) => {
    const previous = lastRipeAtByGid.get(row.gid) || 0
    const ripeAt = !row.matured && previous > now && row.ripeAt > previous ? previous : row.ripeAt
    lastRipeAtByGid.set(row.gid, ripeAt)
    return { ...row, ripeAt }
  })
  tickWatchlist(now)
}

function tickWatchlist(now: number) {
  for (const row of watchlistRipe.value) {
    row.remainSec = Math.max(0, Math.ceil((row.ripeAt - now) / 1000))
    row.inWindow = row.remainSec <= watchlistWindowMinutes.value * 60
    row.matured = row.remainSec <= 0
  }
}

async function clearSlowdown() {
  if (!currentAccountId.value || slowdownClearing.value)
    return
  slowdownClearing.value = true
  try {
    const { data } = await api.post('/api/breaker/clear', {}, {
      headers: { 'x-account-id': currentAccountId.value },
    })
    if (data?.ok) {
      if (data.data?.cleared) {
        toastStore.success('异常降速已取消，恢复正常巡查节奏')
        slowdownActive.value = false
      }
      else {
        toastStore.info('当前没有生效中的异常降速')
      }
    }
  }
  catch (err: any) {
    toastStore.warning(getApiErrorMessage(err, '取消失败'))
  }
  finally {
    slowdownClearing.value = false
  }
}

function resetDashboardState() {
  lastBagFetchAt.value = 0
  uptimeAnchorReset()
  lastRipeAtByGid.clear()
  slowdownActive.value = false
  slowdownRemainSec.value = 0
  slowdownDelaySec.value = 0
  watchlistRipe.value = []
}

const OP_META: Record<string, { label: string, icon: string, color: string }> = {
  harvest: { label: '收获', icon: 'i-carbon-crop-growth', color: 'text-[var(--ui-success)]' },
  water: { label: '浇水', icon: 'i-carbon-rain-drop', color: 'text-[var(--ui-blue)]' },
  weed: { label: '除草', icon: 'i-carbon-cut', color: 'text-[var(--ui-warning)]' },
  bug: { label: '除虫', icon: 'i-carbon-pest', color: 'text-[var(--ui-danger)]' },
  farming: { label: '一键务农', icon: 'i-carbon-clean', color: 'text-[var(--ui-success)]' },
  fertilize: { label: '施肥', icon: 'i-carbon-chemistry', color: 'text-[var(--ui-success)]' },
  plant: { label: '种植', icon: 'i-carbon-tree', color: 'text-[var(--ui-success)]' },
  remove: { label: '铲除', icon: 'i-carbon-trash-can', color: 'text-[var(--muted-text)]' },
  steal: { label: '偷菜', icon: 'i-carbon-run', color: 'text-[var(--ui-warning)]' },
  helpWater: { label: '帮浇水', icon: 'i-carbon-rain-drop', color: 'text-[var(--ui-blue)]' },
  goldenBugClear: { label: '清黄金虫', icon: 'i-carbon-clean', color: 'text-[var(--ui-warning)]' },
  goldenBugPut: { label: '放黄金虫', icon: 'i-carbon-pest', color: 'text-[var(--ui-warning)]' },
  helpWeed: { label: '帮除草', icon: 'i-carbon-cut', color: 'text-[var(--ui-warning)]' },
  helpBug: { label: '帮除虫', icon: 'i-carbon-pest', color: 'text-[var(--ui-danger)]' },
  taskClaim: { label: '任务', icon: 'i-carbon-task-complete', color: 'text-[var(--ui-blue)]' },
  sell: { label: '出售', icon: 'i-carbon-shopping-cart', color: 'text-[var(--ui-violet)]' },
  tongQiGift: { label: '同气礼包', icon: 'i-carbon-gift', color: 'text-[var(--ui-danger)]' },
}

const filteredOperations = computed(() => {
  const operations = status.value?.operations || {}
  const result: Record<string, number> = {}

  for (const key of Object.keys(operations)) {
    if (key !== 'upgrade' && key !== 'levelUp')
      result[key] = operations[key]
  }

  return result
})

function updateRuntimeCounters() {
  countdownNow.value = Date.now()
  // 「已运行」由 localUptime computed 依据本地时钟与服务端锚点算出，这里不再自增。
  if (!connected.value)
    return
  tickWatchlist(Date.now())
  if (slowdownActive.value && slowdownRemainSec.value > 0) {
    slowdownRemainSec.value--
    if (slowdownRemainSec.value <= 0)
      slowdownActive.value = false
  }
}

watch(status, (snapshot) => {
  slowdownActive.value = connected.value && snapshot?.slowdown?.active === true
  slowdownRemainSec.value = snapshot?.slowdown?.remainSec || 0
  slowdownDelaySec.value = snapshot?.slowdown?.recommendedDelaySec || 0
  const wakeMin = Number(snapshot?.watchlistWakeBeforeMinutes)
  watchlistWindowMinutes.value = wakeMin > 0 ? wakeMin : 1
  updateWatchlist(connected.value && Array.isArray(snapshot?.watchlistRipe) ? snapshot.watchlistRipe : [])
}, { immediate: true })

function getOpName(key: string | number) {
  return OP_META[String(key)]?.label || String(key)
}

function getOpIcon(key: string | number) {
  return OP_META[String(key)]?.icon || 'i-carbon-circle-dash'
}

function getOpColor(key: string | number) {
  return OP_META[String(key)]?.color || 'text-[var(--muted-text)]'
}

function getExpPercent(progress: any) {
  if (!progress || !progress.needed)
    return 0
  return Math.min(100, Math.max(0, (progress.current / progress.needed) * 100))
}

/** 资产卡的数据面：本地版钻石余额来自独立接口，合并进余额对象。 */
const balances = computed(() => ({ ...(status.value?.status || {}), diamond: diamondBalance.value }))

interface DailyEvent {
  id?: string
  at: number
  level: 'info' | 'warn' | 'error'
  type: string
  message: string
  count?: number
  category?: string
}

const dailyEvents = ref<DailyEvent[]>([])
const dailyEventsGuard = createRequestGuard({ accountId: () => currentAccountId.value })
const dailyEventCategory = ref('')
const dailyEventCategories = [{ label: '全部分类', value: '' }, ...Object.entries(AUTOMATION_CATEGORY_LABELS).map(([value, label]) => ({ label, value }))]
const dailyEventPageSize = 50
const dailyEventLimit = ref(dailyEventPageSize)
const filteredDailyEvents = computed(() => dailyEvents.value.filter(event => !dailyEventCategory.value || getDailyEventCategory(event) === dailyEventCategory.value).reverse())
const visibleDailyEvents = computed(() => filteredDailyEvents.value.slice(0, dailyEventLimit.value))
watch(dailyEventCategory, () => {
  dailyEventLimit.value = dailyEventPageSize
})
watch(currentAccountId, () => {
  dailyEventCategory.value = ''
  dailyEventLimit.value = dailyEventPageSize
  dailyEvents.value = []
  dailyEventsGuard.invalidate()
})
const downloadingDailyEvents = ref(false)
const downloadingStealEvents = ref(false)

async function fetchDailyEvents() {
  if (!currentAccountId.value)
    return
  const requestedId = String(currentAccountId.value)
  const ticket = dailyEventsGuard.next()
  try {
    const { data } = await api.get('/api/daily-events', { headers: { 'x-account-id': requestedId } })
    if (!dailyEventsGuard.isStale(ticket) && data?.ok)
      dailyEvents.value = data.data?.events || []
  }
  catch { /* 事件日志拉取失败不影响面板 */ }
}

async function downloadDailyEventFile(endpoint: string, fallbackName: string, successMessage: string) {
  const requestedId = String(currentAccountId.value)
  const response = await api.get(endpoint, {
    headers: { 'x-account-id': requestedId },
    responseType: 'blob',
  })
  const disposition = String(response.headers?.['content-disposition'] || '')
  const matchedName = disposition.match(/filename="?([\w.-]+)"?/i)?.[1]
  const blob = response.data instanceof Blob
    ? response.data
    : new Blob([response.data], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = matchedName || fallbackName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  toastStore.success(successMessage)
}

async function downloadDailyEventLog() {
  if (!currentAccountId.value || downloadingDailyEvents.value)
    return

  downloadingDailyEvents.value = true
  try {
    await downloadDailyEventFile(
      '/api/daily-events/download',
      `farm-events-${new Date().toISOString().slice(0, 10)}.txt`,
      '今日事件日志已下载（内容已脱敏）',
    )
  }
  catch (error: any) {
    toastStore.error(`下载失败: ${getApiErrorMessage(error, '请求失败')}`)
  }
  finally {
    downloadingDailyEvents.value = false
  }
}

async function downloadStealEventLog() {
  if (!currentAccountId.value || downloadingStealEvents.value)
    return

  downloadingStealEvents.value = true
  try {
    await downloadDailyEventFile(
      '/api/daily-events/steal-download',
      `farm-steal-events-${new Date().toISOString().slice(0, 10)}.txt`,
      '偷菜/被偷日志已下载（保留好友昵称）',
    )
  }
  catch (error: any) {
    toastStore.error(`下载失败: ${getApiErrorMessage(error, '请求失败')}`)
  }
  finally {
    downloadingStealEvents.value = false
  }
}

const EVENT_LEVEL_STYLE: Record<string, string> = {
  info: 'text-[var(--muted-text)]',
  warn: 'text-[var(--ui-warning)]',
  error: 'text-[var(--ui-danger)]',
}
const EVENT_TYPE_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(AUTOMATION_CATEGORY_LABELS).map(([key, label]) => [`auto_${key}`, label])),
  harvest: '收菜',
  plant: '播种',
  steal: '偷菜',
  farming: '务农',
  kickout: '被踢',
  breaker: '熔断',
  slowdown: '安全降速',
  reconnect_failed: '重连失败',
  harvest_failed: '收菜异常',
  plant_failed: '播种异常',
  farming_failed: '务农异常',
  friend_online: '好友上线',
}

function formatEventTime(ts: number) {
  const d = new Date(ts)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

async function refreshBag(force = false) {
  if (!currentAccountId.value || !currentAccount.value?.running || !currentStatusReady.value || !status.value?.connection?.connected)
    return
  const now = Date.now()
  if (!force && now - lastBagFetchAt.value < 2500)
    return

  lastBagFetchAt.value = now
  await bagStore.fetchBag(currentAccountId.value)
}

async function refresh() {
  const id = currentAccountId.value
  if (!id)
    return
  const acc = currentAccount.value
  // 首屏时序：currentAccountId 从持久化存储恢复、进页面立刻有值，而 accounts 要等
  // fetchAccounts() 返回才有内容。账号未就绪时先拉状态，其余依赖 running 的数据交给
  // watch(currentAccount.id) 补齐，否则首屏状态一直空着。
  if (!acc) {
    if (!realtimeConnected.value)
      await statusStore.fetchStatus(id)
    return
  }
  // 全局状态由侧栏订阅和轮询；运行日志由统一日志组件自己拉取，这里只管库存与事件。
  await Promise.allSettled([
    refreshBag(),
    fetchDailyEvents(),
    statusStore.fetchDiamond(id),
  ])
}

watch(currentAccountId, () => {
  statusStore.clearAccountScopedData()
  bagStore.clearBag()
  resetDashboardState()
  loginGuard.invalidate()
  reloginBusy.value = false
  showReloginModal.value = false
})

watch(() => status.value?.connection?.connected, (connectedNow) => {
  if (connectedNow)
    refreshBag(true)
})

// 账号列表到位后补一次刷新：首屏 currentAccount 必然 undefined，没有这个 watch
// 背包 / 钻石会一直停在空状态，直到用户手动切一次账号。
watch(() => currentAccount.value?.id, async (id, prev) => {
  if (!id || id === prev)
    return
  await refresh()
})

watch(() => JSON.stringify(status.value?.operations || {}), (next, prev) => {
  if (!realtimeConnected.value || next === prev)
    return
  refreshBag()
})

// 个人页（角色生涯）：本地版独有入口，挂在头部状态行。
const showCareerModal = ref(false)
const careerLoading = ref(false)
const careerError = ref('')
const careerProfile = ref<Record<string, any>>({})
const careerItems = ref<any[]>([])

async function loadCareer() {
  if (!currentAccountId.value)
    return
  careerLoading.value = true
  careerError.value = ''
  try {
    const { data } = await api.get('/api/career')
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '生涯记录读取失败'))
    careerProfile.value = data.data || {}
    careerItems.value = data.data?.items || []
  }
  catch (e: any) {
    careerError.value = getApiErrorMessage(e, '生涯记录读取失败')
  }
  finally {
    careerLoading.value = false
  }
}

function openCareer() {
  if (!currentAccountId.value)
    return
  showCareerModal.value = true
  void loadCareer()
}

watch(currentAccountId, () => {
  if (showCareerModal.value)
    void loadCareer()
})

onMounted(async () => {
  await refresh()
})

onBeforeUnmount(() => {
  dailyEventsGuard.invalidate()
  loginGuard.invalidate()
})

// Auto refresh fallback every 10s (WS 断开或启用筛选时回退 HTTP)
useIntervalFn(refresh, 10000)
// Countdown timer (every 1s)
useIntervalFn(updateRuntimeCounters, 1000)
</script>

<template>
  <div v-if="currentStatusReady && status?.sessionUpgrade?.requiresRescan" class="mb-4 flex flex-wrap items-center justify-between gap-3 border border-[color-mix(in_srgb,var(--ui-warning-fill)_40%,transparent)] rounded-xl bg-[var(--ui-warning-soft)] p-4 text-sm text-[var(--ui-warning)]" role="status">
    <p>更新已保留旧游戏连接。新通信控制需要重新建立连接后生效。{{ currentAccount?.platform === 'wx' ? '请为此账号重新扫码，新授权会替换旧连接。' : '请更新登录码后重启此账号。' }}</p>
    <BaseButton v-if="currentAccount?.platform === 'wx'" variant="secondary" @click="rescanFromHome">
      重新扫码并更新连接
    </BaseButton>
  </div>
  <div class="dashboard-content flex flex-col gap-4">
    <div
      v-if="slowdownActive"
      class="flex flex-wrap items-center justify-between gap-3 border border-[color-mix(in_srgb,var(--ui-warning-fill)_40%,transparent)] rounded-lg bg-[var(--ui-warning-soft)] px-4 py-3"
    >
      <div class="flex items-center gap-2 text-sm text-[var(--ui-warning)]">
        <div class="i-carbon-warning-alt text-lg" />
        <span>
          请求异常降速中：普通巡查放缓到约 {{ slowdownDelaySec }} 秒级，自己收获、重点在线监控和成熟到点动作保持运行；约
          <span class="font-mono font-bold">{{ formatDuration(slowdownRemainSec) }}</span>
          后恢复常规节奏
        </span>
      </div>
      <button
        class="rounded bg-[var(--ui-warning-fill)] px-3 py-1.5 text-xs text-[var(--theme-on-primary)] transition hover:bg-[var(--ui-warning-fill)] disabled:opacity-50"
        :disabled="slowdownClearing"
        @click="clearSlowdown"
      >
        {{ slowdownClearing ? '取消中…' : '取消降速' }}
      </button>
    </div>
    <div class="dashboard-cards grid gap-4">
      <FarmHeader :title="displayName" :level="status?.status?.level" :state="accountState" :active="connected">
        <template #hint>
          <span v-if="connected" class="runtime inline-flex items-center gap-1.5 whitespace-nowrap text-xs tabular-nums">
            <span class="i-carbon-time" />已运行 {{ formatDuration(localUptime) }}
          </span>
          <span v-if="platformLabel" class="runtime inline-flex items-center gap-1.5 text-xs">{{ platformLabel }}</span>
          <button
            v-if="currentAccount"
            type="button"
            class="runtime inline-flex items-center gap-1.5 text-xs transition hover:text-[var(--theme-primary)]"
            title="查看角色生涯记录"
            @click="openCareer"
          >
            <span class="i-carbon-user-avatar" />生涯记录
          </button>
        </template>
        <div v-if="connected && status?.levelProgress?.needed" class="experience mt-4 max-w-sm">
          <div class="flex flex-wrap items-baseline justify-between gap-1 text-xs">
            <span>升级进度</span>
            <strong class="tabular-nums">{{ status.levelProgress.current }} / {{ status.levelProgress.needed }}</strong>
          </div>
          <progress class="level-track" :value="getExpPercent(status.levelProgress)" max="100" aria-label="升级进度" />
          <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span>经验 {{ expRate }}</span>
            <span v-if="timeToLevel" title="按本次运行的经验获取速度估算，未计入尚未收获的作物">{{ timeToLevel }}</span>
            <LevelForecast v-if="connected" class="forecast" :forecast="status?.levelForecast" />
          </div>
        </div>
        <p v-else-if="currentAccountNeedsRescan" class="mt-3 text-sm">
          微信授权已失效，请重新扫码。
        </p>
        <p v-else-if="!currentAccountId" class="mt-3 text-sm">
          从右上角添加农场账号。
        </p>
        <p v-else-if="recoveryText" class="mt-3 break-words text-sm" role="status">
          {{ recoveryText }}。可在「设置 → 账号管理」调整自动登录与重连。
        </p>
        <p v-else-if="currentAccountDisconnected" class="mt-3 text-sm">
          {{ currentAccount?.running ? '连接暂时中断，等待恢复。' : '账号未运行，可在设置中启动。' }}
        </p>
        <p v-if="connected && currentAccountNeedsRescan" class="mt-2 text-sm">
          当前连接仍在线，请更新下次登录所需的授权。
        </p>
        <template v-if="currentAccount?.platform === 'wx'" #actions>
          <button type="button" class="farm-action" :disabled="reloginBusy || showReloginModal" title="重新启动账号进程；微信账号会先自动续期授权" @click="reloginFromHome">
            <span class="i-carbon-renew" />{{ reloginBusy ? '登录中…' : '重新登录' }}
          </button>
          <button type="button" class="farm-action" :class="{ primary: currentAccountNeedsRescan }" :disabled="showReloginModal" title="直接用微信扫码为当前账号更换授权" @click="rescanFromHome">
            <span class="i-carbon-qr-code" />重新扫码授权
          </button>
        </template>
      </FarmHeader>
      <CheckCountdowns />
    </div>

    <ResourceBalances
      :balances="balances" :gold-gained="status?.sessionGoldGained" :coupon-gained="status?.sessionCouponGained"
      :items="dashboardItems" :ready="!!currentAccountId && bagStore.loadedAccountId === currentAccountId"
      :inventory-error="bagStore.error"
    />
    <RequestProfile v-if="status" :profile="status.requestProfile" :runtime="status.sessionRuntime" :upgrading="!!status.sessionUpgrade" />

    <!-- 运行日志：与牧场首页共用同一外壳（统一日志组件），桌面端定高铺满、不留白；手机端高度由面板媒体查询定死 -->
    <div class="dashboard-cards grid flex-1 gap-4">
      <RunLogCard
        default-module="farm"
        :max-logs="200"
        :level-in-signature="false"
      />

      <!-- Right Column Stack -->
      <div class="min-w-0 flex flex-col gap-4">
        <DailyEarnings
          v-if="currentStatusReady && status?.farmDailyEarnings"
          :data="status.farmDailyEarnings"
          class="ui-card rounded-2xl p-4"
        />

        <div class="ui-card flex-1 rounded-2xl p-4">
          <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
            <div class="i-carbon-chart-column" />
            <span>今日统计</span>
          </h3>
          <div v-if="currentAccountDisconnected" class="ui-subtle-panel flex flex-col items-center justify-center gap-4 rounded-lg p-10 text-center text-[var(--muted-text)]">
            <div class="i-carbon-connection-signal-off text-4xl text-[var(--muted-text)]" />
            <div class="flex flex-col">
              <div class="text-lg text-[var(--theme-text)] font-medium">
                账号未登录
              </div>
              <div class="mt-1 text-sm text-[var(--muted-text)]">
                请先运行账号或检查网络连接。
              </div>
            </div>
          </div>
          <div v-else-if="!Object.keys(filteredOperations).length" class="ui-subtle-panel flex flex-col items-center justify-center gap-3 rounded-lg p-8 text-center">
            <div class="i-carbon-chart-column text-3xl text-[var(--ui-subtle)]" />
            <div class="text-sm text-[var(--muted-text)] font-medium">
              暂无主动作统计
            </div>
            <div class="text-xs text-[var(--muted-text)]">
              通常是刚启动、刚切换账号，或本轮巡查尚未完成。
            </div>
          </div>
          <div v-else class="grid grid-cols-2 gap-2 2xl:gap-3">
            <div
              v-for="(val, key) in filteredOperations"
              :key="key"
              class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2"
            >
              <div class="flex items-center gap-2">
                <div class="text-base 2xl:text-lg" :class="[getOpIcon(key), getOpColor(key)]" />
                <div class="text-[var(--muted-text)] text-[var(--text-footnote,13px)] 2xl:text-sm">
                  {{ getOpName(key) }}
                </div>
              </div>
              <!-- 数字比标签大一档，并用等宽对齐，扫读时先看到值 -->
              <div class="text-[var(--text-headline,17px)] text-[var(--theme-text)] tabular-nums font-semibold">
                {{ val }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="flex flex-col gap-4">
      <div v-if="watchlistRipe.length" class="ui-card min-w-0 rounded-2xl p-4">
        <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
          <div class="i-carbon-star-filled text-[var(--ui-warning)]" />
          <span>重点监控</span>
          <span class="ml-auto text-xs text-[var(--muted-text)] font-normal">在线时敏捷监控；其余按已知成熟时间执行</span>
        </h3>
        <div class="space-y-1.5">
          <div
            v-for="item in watchlistRipe"
            :key="item.gid"
            class="ui-subtle-panel flex items-center justify-between rounded-lg px-3 py-2"
          >
            <div class="min-w-0 flex items-center gap-2">
              <span class="truncate text-sm text-[var(--theme-text)]">{{ item.name }}</span>
              <span
                v-if="item.inWindow"
                class="shrink-0 rounded bg-[var(--ui-success-soft)] px-1.5 py-0.5 text-xs text-[var(--ui-success)]"
                :title="`已进入 ${watchlistWindowMinutes} 分钟自然成熟布控窗口；按成熟时刻执行，不进行施肥趋势追踪`"
              >成熟观察</span>
            </div>
            <div class="text-sm font-mono font-bold" :class="item.inWindow ? 'text-[var(--ui-success)]' : 'text-[var(--muted-text)]'">
              {{ item.remainSec > 0 ? formatDuration(item.remainSec) : '已成熟，抢收中' }}
            </div>
          </div>
        </div>
      </div>

      <div class="ui-card min-w-0 rounded-2xl p-4">
        <h3 class="mb-3 flex items-center gap-2 text-lg font-medium">
          <div class="i-carbon-list-checked" />
          <span>今日事件</span>
          <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
            <span class="text-xs text-[var(--muted-text)] font-normal">动作与重要事件 · 当天最近 500 条</span>
            <BaseSelect v-model="dailyEventCategory" :options="dailyEventCategories" class="w-28" />
            <BaseButton
              variant="secondary"
              size="sm"
              :loading="downloadingDailyEvents"
              :disabled="!currentAccountId"
              title="下载可分享的脱敏日志"
              @click="downloadDailyEventLog"
            >
              <div class="i-carbon-download mr-1" />
              下载日志
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              :loading="downloadingStealEvents"
              :disabled="!currentAccountId"
              title="仅导出偷菜和被偷事件，并保留好友昵称"
              @click="downloadStealEventLog"
            >
              <div class="i-carbon-download mr-1" />
              偷菜/被偷日志
            </BaseButton>
          </div>
        </h3>
        <div v-if="!visibleDailyEvents.length" class="ui-subtle-panel rounded-lg p-6 text-center text-sm text-[var(--muted-text)]">
          {{ dailyEvents.length ? '该分类暂无已执行动作' : '今天还没有记录到事件' }}
        </div>
        <div v-else class="max-h-80 overflow-y-auto pr-1 space-y-1.5">
          <div
            v-for="(ev, index) in visibleDailyEvents"
            :key="ev.id || `${ev.at}-${ev.type}-${index}`"
            class="ui-subtle-panel flex flex-wrap items-start gap-2 rounded-lg px-3 py-1.5"
          >
            <span class="shrink-0 text-xs text-[var(--muted-text)] font-mono">{{ formatEventTime(ev.at) }}</span>
            <span
              v-if="EVENT_TYPE_LABELS[ev.type] || ev.level !== 'info'"
              class="max-w-full break-all rounded px-1.5 py-0.5 text-xs"
              :class="ev.level === 'error' ? 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]' : ev.level === 'warn' ? 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]' : 'bg-[var(--surface-2)] text-[var(--muted-text)]'"
            >{{ EVENT_TYPE_LABELS[ev.type] || ev.type }}</span>
            <span class="min-w-0 grow basis-40 break-words text-xs" :class="EVENT_LEVEL_STYLE[ev.level] || EVENT_LEVEL_STYLE.info">
              {{ ev.message }}<span v-if="ev.count && ev.count > 1" class="ml-1 text-[var(--muted-text)]">×{{ ev.count }}</span>
            </span>
          </div>
        </div>
        <BaseButton
          v-if="visibleDailyEvents.length < filteredDailyEvents.length"
          type="button"
          variant="secondary"
          class="mt-2"
          @click="dailyEventLimit += dailyEventPageSize"
        >
          加载更多（{{ visibleDailyEvents.length }}/{{ filteredDailyEvents.length }}）
        </BaseButton>
      </div>
    </div>
  </div>

  <AccountModal
    :show="showReloginModal"
    :edit-data="currentAccount"
    initial-tab="wx"
    @close="showReloginModal = false"
    @saved="onAccountSaved"
  />
  <AccountCareerModal
    :show="showCareerModal"
    :account="currentAccount"
    :profile="careerProfile"
    :items="careerItems"
    :loading="careerLoading"
    :error="careerError"
    @refresh="loadCareer"
    @close="showCareerModal = false"
  />
</template>

<style scoped>
.dashboard-content {
  container: dashboard / inline-size;
}

/* 概览页头是 evolution 一比一组件，只在外层加游戏化外框，不动组件内部。 */
.dashboard-content :deep(.farm-header) {
  border: var(--game-stroke-width) solid var(--game-stroke);
  border-radius: var(--ui-radius-card);
  box-shadow: var(--game-press-shadow-sm);
}

.dashboard-cards {
  grid-template-columns: minmax(0, 1fr);
}
@container dashboard (min-width: 50rem) {
  .dashboard-cards {
    grid-template-columns: minmax(0, 1.9fr) minmax(20rem, 1fr);
  }
}
.experience,
.runtime {
  color: color-mix(in srgb, var(--theme-text) 85%, var(--muted-text));
}
.forecast {
  font-size: var(--text-footnote, 13px);
}
.level-track {
  width: 100%;
  height: 0.5rem;
  display: block;
  margin-top: 0.5rem;
  border-radius: 1rem;
  overflow: hidden;
  appearance: none;
  background: var(--surface-border);
}
.level-track::-webkit-progress-bar {
  background: transparent;
}
.level-track::-webkit-progress-value {
  background: var(--theme-gradient);
  border-radius: 1rem;
}
.level-track::-moz-progress-bar {
  background: var(--theme-gradient);
  border-radius: 1rem;
}
</style>
