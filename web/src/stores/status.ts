import type { Socket } from 'socket.io-client'
import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { io } from 'socket.io-client'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { LOG_CACHE_LIMIT } from '@/constants/log-filters'
import { useAccountStore } from '@/stores/account'
import { appendLogs, replaceLogs } from '@/utils/log-buffer'
import { createRequestGuard } from '@/utils/request-guard'

/** 后端种植日志节流追加的合并提示后缀，展示前剥掉（面板已用 ×N 表达重复）。 */
const MERGED_SUFFIX_RE = /（同样状态重复 \d+ 次，已合并）\s*$/

// Define interfaces for better type checking
interface DailyGift {
  key: string
  label: string
  enabled?: boolean
  doneToday: boolean
  lastAt?: number
  completedCount?: number
  totalCount?: number
  tasks?: any[]
  currentTask?: any | null
  mode?: 'check_only' | 'auto_claim'
  checkedToday?: boolean
  checkStatus?: 'unchecked' | 'entry_available' | 'entry_unavailable' | 'already_claimed' | 'check_failed'
  canShare?: boolean | null
  isVip?: boolean | null
  hasGift?: boolean | null
  canClaim?: boolean | null
  result?: string
  lastError?: string
  scheduledHour?: number
}

interface DailyGiftsResponse {
  date: string
  timeZone?: string
  growth: DailyGift
  gifts: DailyGift[]
  /** 牧场侧的每日礼包（任务 / 分享 / 每日福利），后端未下发时缺省。 */
  ranch?: any
}

export const useStatusStore = defineStore('status', () => {
  const accountStore = useAccountStore()
  const status = ref<any>(null)
  const logs = ref<any[]>([])
  const dailyGifts = ref<DailyGiftsResponse | null>(null)
  const dailyGiftsLoading = ref(false)
  const dailyGiftsError = ref('')
  const dailyGiftsGuard = createRequestGuard()
  const diamondBalance = ref(0)
  const loading = ref(false)
  const error = ref('')
  const realtimeConnected = ref(false)
  const realtimeLogsEnabled = ref(true)
  const currentRealtimeAccountId = ref('')
  // 重连观察（上游 li/main 同款）：App.vue 拿这两个值喂给 app-update store 的版本监控，
  // 重连成功后核对构建号，服务端换了前端就提示/自动刷新。
  const realtimeReconnecting = ref(false)
  const realtimeReconnectCount = ref(0)
  const serverWebBuildId = ref('')
  const tokenRef = useStorage('admin_token', '')

  // ---- evolution 概览页需要的状态面 ----
  /** 当前账号的账号级日志（启动/停止/登录等操作流水），与运行日志合并显示。 */
  const accountLogs = ref<any[]>([])
  /** 最近一次收到当前账号状态的时间；倒计时组件据此本地推进秒数。 */
  const statusReceivedAt = ref(0)
  /** 最近一次成功写入 status 快照的账号 id；活动页据此判断 qingmei 收成时间是否属于当前账号。 */
  const statusAccountId = ref('')
  /** 状态快照是否已经属于当前选中的账号（切换账号后、首个快照到达前为 false）。 */
  const currentStatusReady = computed(() => {
    const snapshot = status.value
    if (!snapshot || typeof snapshot !== 'object')
      return false
    const owner = String(snapshot.accountId || '')
    const current = String(accountStore.currentAccountId || '')
    return !owner || !current || owner === current
  })

  // 请求守卫要在清理函数之前声明：切号清理会先作废在途请求。
  const statusGuard = createRequestGuard()
  const logsGuard = createRequestGuard()

  function clearAccountScopedData() {
    statusGuard.invalidate()
    logsGuard.invalidate()
    status.value = null
    logs.value = []
    accountLogs.value = []
    loading.value = false
    error.value = ''
    statusReceivedAt.value = 0
    statusAccountId.value = ''
  }

  async function fetchAccountLogs(accountId: string) {
    if (!accountId)
      return
    try {
      const { data } = await api.get('/api/account-logs', { params: { limit: 100 } })
      // 账号日志不区分账号（全局操作流水）；切号后晚到的响应直接丢弃即可。
      if (String(accountStore.currentAccountId || '') !== String(accountId))
        return
      accountLogs.value = Array.isArray(data) ? data : []
    }
    catch {
      // 账号日志拉取失败不影响运行日志显示。
    }
  }

  const currentAccountConnected = computed(() => {
    const accountId = String(accountStore.currentAccountId || '')
    return !!accountId
      && String(status.value?.accountId || '') === accountId
      && !!status.value?.connection?.connected
  })

  let socket: Socket | null = null
  const diamondGuard = createRequestGuard()
  // 已订阅的账号房间：同一账号不重复 subscribe，
  // 服务端每次 subscribe 都会全量重推 status + logs 快照，重复订阅会让前端数据周期性整体重建。
  let lastSubscribedAccount: string | null = null
  // 「是否经历过一次成功连接」：connect 事件区分首连与重连用（首连不计数）。
  let hasRealtimeConnectedFlag = false

  function normalizeStatusPayload(input: any) {
    return (input && typeof input === 'object') ? { ...input } : {}
  }

  function normalizeLogEntry(input: any) {
    const entry = (input && typeof input === 'object') ? { ...input } : {}
    const ts = Number(entry.ts) || Date.parse(String(entry.time || '')) || Date.now()
    return {
      ...entry,
      // 后端种植日志节流会在尾部追加「（同样状态重复 N 次，已合并）」，
      // 面板本身已按 ×N 聚合，留着就是双重计数，展示前统一剥掉。
      msg: typeof entry.msg === 'string' ? entry.msg.replace(MERGED_SUFFIX_RE, '') : entry.msg,
      ts,
      time: entry.time || new Date(ts).toISOString().replace('T', ' ').slice(0, 19),
    }
  }

  // 一帧内到达的日志合并成一次写入：数组引用不变，RunLogPanel 的 allLogs /
  // logGroups 两个 computed 每帧最多重算一次，而不是每来一条重算一次。
  const LOG_FLUSH_INTERVAL_MS = 16
  const LOG_PENDING_LIMIT = LOG_CACHE_LIMIT * 2

  let pendingLogs: any[] = []
  let logFlushTimer: ReturnType<typeof setTimeout> | null = null

  function clearLogFlushTimer() {
    if (logFlushTimer) {
      clearTimeout(logFlushTimer)
      logFlushTimer = null
    }
  }

  function dropPendingLogs() {
    pendingLogs = []
    clearLogFlushTimer()
  }

  function flushPendingLogs() {
    clearLogFlushTimer()
    if (pendingLogs.length === 0)
      return
    const batch = pendingLogs
    pendingLogs = []
    const normalized = Array.from({ length: batch.length })
    for (let i = 0; i < batch.length; i++)
      normalized[i] = normalizeLogEntry(batch[i])
    appendLogs(logs.value, normalized, LOG_CACHE_LIMIT)
  }

  function queueRealtimeLogs(entries: readonly any[] | null | undefined) {
    if (!entries || entries.length === 0)
      return
    for (let i = 0; i < entries.length; i++)
      pendingLogs.push(entries[i])
    // 极端情况下（长时间不刷新页面、后台标签页被节流）别让待处理队列无限涨。
    if (pendingLogs.length > LOG_PENDING_LIMIT)
      pendingLogs.splice(0, pendingLogs.length - LOG_PENDING_LIMIT)
    if (!logFlushTimer)
      logFlushTimer = setTimeout(flushPendingLogs, LOG_FLUSH_INTERVAL_MS)
  }

  function pushRealtimeLog(entry: any) {
    // 缓存比显示行数多：逐块务农日志密集，先给聚合留出余量，聚合后再按 maxLogs 截断。
    queueRealtimeLogs([entry])
  }

  /**
   * 实时推送的账号归属。status 分支早已有守卫，logs 分支原来漏了：
   * 服务端 logs:snapshot 会带 accountId（未选账号时是 'all'），切号瞬间的旧快照
   * 会把上一个账号的日志整段灌进新账号视图。
   */
  function isRealtimeAccount(body: any): boolean {
    const incoming = String(body?.accountId || '')
    if (!incoming)
      return true
    const current = currentRealtimeAccountId.value
    if (incoming === 'all')
      return !current
    return !current || incoming === current
  }

  function handleRealtimeStatus(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || '')
    if (currentRealtimeAccountId.value && accountId !== currentRealtimeAccountId.value)
      return
    if (body.status && typeof body.status === 'object') {
      const next = normalizeStatusPayload(body.status)
      // worker 每 10s 全量推一次 status；内容没变就不替换对象，
      // 否则所有页面依赖 status 的整棵组件树都会无谓重渲染，看起来像在不停刷新。
      if (status.value && JSON.stringify(next) === JSON.stringify(status.value)) {
        loading.value = false
        error.value = ''
        return
      }
      statusGuard.invalidate()
      loading.value = false
      status.value = next
      statusReceivedAt.value = Date.now()
      statusAccountId.value = accountId || currentRealtimeAccountId.value
      error.value = ''
    }
  }

  function handleRealtimeLog(payload: any) {
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    if (!isRealtimeAccount(body))
      return
    pushRealtimeLog(payload)
  }

  function handleRealtimeLogBatch(payload: any) {
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    if (!isRealtimeAccount(body))
      return
    const list = Array.isArray(body.logs) ? body.logs : []
    queueRealtimeLogs(list)
  }

  function handleRealtimeLogsSnapshot(payload: any) {
    // 筛选启用时实时日志已暂停，全量快照会把筛选结果覆盖回全量日志，
    // 导致列表在「筛选结果」和「全部日志」之间来回跳。
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    if (!isRealtimeAccount(body))
      return
    const list = Array.isArray(body.logs) ? body.logs : []
    // 快照是整表替换：先丢掉还没刷出去的增量，再去覆盖，避免新旧混排。
    dropPendingLogs()
    const normalized = Array.from({ length: list.length })
    for (let i = 0; i < list.length; i++)
      normalized[i] = normalizeLogEntry(list[i])
    replaceLogs(logs.value, normalized, LOG_CACHE_LIMIT)
  }

  function ensureRealtimeSocket() {
    if (socket)
      return socket

    socket = io('/', {
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket'],
      auth: {
        token: tokenRef.value,
      },
    })

    socket.on('connect', () => {
      const wasConnected = hasRealtimeConnectedFlag
      hasRealtimeConnectedFlag = true
      if (wasConnected && !realtimeConnected.value)
        realtimeReconnectCount.value++
      realtimeReconnecting.value = false
      lastSubscribedAccount = currentRealtimeAccountId.value || 'all'
      socket?.emit('subscribe', { accountId: lastSubscribedAccount })
    })

    socket.on('ready', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('panel:version', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('disconnect', () => {
      realtimeConnected.value = false
      lastSubscribedAccount = null
    })

    socket.on('connect_error', (err) => {
      realtimeConnected.value = false
      lastSubscribedAccount = null
      console.error('[realtime] 连接失败:', err.message)
    })

    socket.on('status:update', handleRealtimeStatus)
    socket.on('log:new', handleRealtimeLog)
    socket.on('log:batch', handleRealtimeLogBatch)
    socket.on('logs:snapshot', handleRealtimeLogsSnapshot)
    return socket
  }

  /**
   * 当前缓存是否已经属于这个账号。
   *
   * 首次订阅时 `previousAccountId` 是空串，但缓存里可能已经有内容：
   * RunLogPanel 挂载时会用 localStorage 里的账号先拉一次首屏日志，
   * Dashboard 也会先用同一个账号拉状态。这些数据是对的，不能清。
   * 只有「缓存属于另一个账号」时才必须清空，否则会串号。
   */
  function cacheBelongsTo(accountId: string): boolean {
    const id = String(accountId || '').trim()
    if (!id)
      return false
    if (status.value && String(status.value.accountId || '') && String(status.value.accountId) !== id)
      return false
    for (const entry of logs.value) {
      const owner = String(entry?.accountId || '')
      if (owner && owner !== id)
        return false
    }
    return true
  }

  function connectRealtime(accountId: string) {
    const nextAccountId = String(accountId || '').trim()
    const previousAccountId = currentRealtimeAccountId.value
    const accountChanged = nextAccountId !== previousAccountId
    currentRealtimeAccountId.value = nextAccountId
    // 首次订阅真实账号时不清缓存：面板可能已经用 localStorage 里的账号拉完首屏日志，
    // 无条件清空会把刚拿到的数据抹掉，表现为「首次打开日志不显示、部分数据空白」。
    // 真正的换号（缓存属于上一个账号）仍要清，避免串号。
    if (accountChanged && previousAccountId && !cacheBelongsTo(nextAccountId)) {
      statusGuard.invalidate()
      logsGuard.invalidate()
      status.value = null
      logs.value = []
      loading.value = false
      error.value = ''
    }
    if (!tokenRef.value)
      return

    if (nextAccountId && (accountChanged || (!status.value && !loading.value)))
      void fetchStatus(nextAccountId)

    const client = ensureRealtimeSocket()
    client.auth = {
      token: tokenRef.value,
      accountId: currentRealtimeAccountId.value || 'all',
    }

    if (client.connected) {
      const target = currentRealtimeAccountId.value || 'all'
      if (lastSubscribedAccount !== target) {
        lastSubscribedAccount = target
        client.emit('subscribe', { accountId: target })
      }
      return
    }
    lastSubscribedAccount = null
    client.connect()
  }

  function disconnectRealtime() {
    if (!socket)
      return
    socket.off('connect')
    socket.off('ready')
    socket.off('panel:version')
    socket.off('disconnect')
    socket.off('connect_error')
    socket.off('status:update', handleRealtimeStatus)
    socket.off('log:new', handleRealtimeLog)
    socket.off('log:batch', handleRealtimeLogBatch)
    socket.off('logs:snapshot', handleRealtimeLogsSnapshot)
    socket.disconnect()
    socket = null
    lastSubscribedAccount = null
    realtimeConnected.value = false
    dropPendingLogs()
    hasRealtimeConnectedFlag = false
    realtimeReconnecting.value = false
  }

  async function fetchStatus(accountId: string) {
    if (!accountId)
      return
    const ticket = statusGuard.next()
    loading.value = true
    try {
      const { data } = await api.get('/api/status', {
        headers: { 'x-account-id': accountId },
      })
      if (statusGuard.isStale(ticket))
        return
      if (data.ok) {
        status.value = normalizeStatusPayload(data.data)
        statusReceivedAt.value = Date.now()
        statusAccountId.value = accountId
        error.value = ''
      }
      else {
        error.value = getApiErrorMessage(data, '获取状态失败')
      }
    }
    catch (e: any) {
      if (!statusGuard.isStale(ticket))
        error.value = getApiErrorMessage(e, '获取状态失败')
    }
    finally {
      if (!statusGuard.isStale(ticket))
        loading.value = false
    }
  }

  async function fetchLogs(accountId: string, options: any = {}) {
    if (!accountId && options.accountId !== 'all')
      return
    const params: any = { limit: 100, ...options }
    const headers: any = {}
    if (accountId && accountId !== 'all') {
      headers['x-account-id'] = accountId
    }
    else {
      params.accountId = 'all'
    }

    // Dashboard 每 10s 轮询，切号 watch 也会立刻拉一次；没有序号守卫时
    // 旧账号晚到的响应会直接覆盖新账号的 logs，实时推送还会继续往里追加。
    const ticket = logsGuard.next()
    try {
      const { data } = await api.get('/api/logs', { headers, params })
      if (logsGuard.isStale(ticket))
        return
      if (data.ok) {
        // 就地替换而不是换引用：筛选切换时列表不会整段重建。
        const list = Array.isArray(data.data) ? data.data : []
        dropPendingLogs()
        replaceLogs(logs.value, list, LOG_CACHE_LIMIT)
        error.value = ''
      }
    }
    catch (e: any) {
      console.error(e)
    }
  }

  async function fetchDiamond(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id)
      return
    const ticket = diamondGuard.next()
    diamondBalance.value = 0

    try {
      const { data } = await api.get('/api/diamond', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (data.ok && !diamondGuard.isStale(ticket))
        diamondBalance.value = Math.max(0, Number(data.data?.diamond) || 0)
    }
    catch {
      // Supplementary balance data should not disrupt the dashboard.
    }
  }

  async function fetchDailyGifts(accountId: string) {
    if (!accountId)
      return
    const ticket = dailyGiftsGuard.next()
    dailyGiftsLoading.value = true
    dailyGiftsError.value = ''
    try {
      const { data } = await api.get('/api/daily-gifts', {
        headers: { 'x-account-id': accountId },
      })
      if (dailyGiftsGuard.isStale(ticket))
        return
      if (data.ok) {
        dailyGifts.value = data.data
      }
      else {
        dailyGiftsError.value = getApiErrorMessage(data, '获取每日奖励失败')
      }
    }
    catch (e) {
      if (!dailyGiftsGuard.isStale(ticket))
        dailyGiftsError.value = getApiErrorMessage(e, '获取每日奖励失败')
    }
    finally {
      if (!dailyGiftsGuard.isStale(ticket))
        dailyGiftsLoading.value = false
    }
  }

  function setRealtimeLogsEnabled(enabled: boolean) {
    realtimeLogsEnabled.value = !!enabled
    // 关掉实时日志时把还没刷出去的增量一并丢掉，否则重新打开会突然冒出一批旧日志。
    if (!realtimeLogsEnabled.value)
      dropPendingLogs()
  }

  return {
    status,
    logs,
    accountLogs,
    statusReceivedAt,
    statusAccountId,
    currentStatusReady,
    clearAccountScopedData,
    fetchAccountLogs,
    dailyGifts,
    dailyGiftsLoading,
    dailyGiftsError,
    diamondBalance,
    loading,
    error,
    realtimeConnected,
    currentAccountConnected,
    realtimeLogsEnabled,
    realtimeReconnecting,
    realtimeReconnectCount,
    serverWebBuildId,
    fetchStatus,
    fetchDiamond,
    fetchLogs,
    fetchDailyGifts,
    setRealtimeLogsEnabled,
    connectRealtime,
    disconnectRealtime,
  }
})
