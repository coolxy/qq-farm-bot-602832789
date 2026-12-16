import type {
  PanelUpdateJobState,
  ProgramUpdateState,
  RollbackReleaseItem,
  SystemUpdateStatus,
} from '@/api/system-update'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { fetchProgramUpdateState, fetchSystemUpdateJob, fetchSystemUpdateStatus } from '@/api/system-update'
import { AUTO_RELOAD_STORAGE_KEY, evaluateWebBuildChange } from '@/utils/panel-update'

/**
 * 在线更新与版本回滚的状态机。
 *
 * 这里最麻烦的不是「调接口」，而是**服务会在更新过程中把自己杀掉**：
 * 轮询请求会连续失败几秒到几分钟，然后恢复。所以轮询逻辑不能一遇错就判失败，
 * 而是把网络错误当成「服务正在重启」继续等，只有超过总时限才判超时。
 */

/** 轮询总时限：构建 + 重启在这个项目里最慢见过 4 分半。 */
const JOB_POLL_TIMEOUT_MS = 12 * 60 * 1000
const JOB_POLL_INTERVAL_MS = 2000

/** 自己的构建指纹，由 vite 在打包时烘焙进来。 */
const selfBuildId = typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : ''

export const useAppUpdateStore = defineStore('app-update', () => {
  const status = ref<SystemUpdateStatus | null>(null)
  const job = ref<PanelUpdateJobState | null>(null)
  const jobLog = ref('')
  const loading = ref(false)
  const acting = ref(false)
  const error = ref('')
  /** 服务正在重启：接口暂时打不通，界面要显示「等待服务回来」而不是报错。 */
  const reconnecting = ref(false)
  const lastRefresh = ref(0)

  // ── 面板版本监控（上游 li/main 同款）：重连后核对构建号，有新版自动/提示刷新 ──
  const socketReconnecting = ref(false)
  const httpUnavailable = ref(false)
  const pendingBuildId = ref('')
  const updatePromptVisible = ref(false)
  /** 未保存编辑守卫登记表：有脏表单时更新提示从「自动刷新」退化为「点击刷新」。 */
  const editGuards = ref<Map<symbol, boolean>>(new Map())

  let monitoringActive = false
  let lastCheckAt = 0
  let lastReconnectCount = 0
  let inFlightCheck: Promise<void> | null = null
  let monitorTimer: ReturnType<typeof setInterval> | null = null
  const followUpTimers = new Set<ReturnType<typeof setTimeout>>()

  function readAutoReloadedBuildId(): string {
    try {
      return typeof sessionStorage !== 'undefined'
        ? (sessionStorage.getItem(AUTO_RELOAD_STORAGE_KEY) || '')
        : ''
    }
    catch {
      return ''
    }
  }

  function writeAutoReloadedBuildId(buildId: string): boolean {
    try {
      if (typeof sessionStorage === 'undefined')
        return false
      if (buildId)
        sessionStorage.setItem(AUTO_RELOAD_STORAGE_KEY, buildId)
      else
        sessionStorage.removeItem(AUTO_RELOAD_STORAGE_KEY)
      return true
    }
    catch {
      return false
    }
  }

  if (readAutoReloadedBuildId() && readAutoReloadedBuildId() === selfBuildId)
    writeAutoReloadedBuildId('')

  const hasUnsavedEdits = computed(() => {
    for (const dirty of editGuards.value.values()) {
      if (dirty)
        return true
    }
    return false
  })

  const socketReconnectingNow = computed(() => socketReconnecting.value || httpUnavailable.value)

  function clearFollowUpTimers(): void {
    for (const timer of followUpTimers)
      clearTimeout(timer)
    followUpTimers.clear()
  }

  function triggerReload(): void {
    clearFollowUpTimers()
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function')
      window.location.reload()
  }

  function observeBuildId(observedBuildId: string) {
    const candidate = String(observedBuildId || '').trim()
    const decision = evaluateWebBuildChange({
      currentBuildId: selfBuildId,
      observedBuildId: candidate,
      hasUnsavedEdits: hasUnsavedEdits.value,
      lastAutoReloadedBuildId: readAutoReloadedBuildId(),
    })

    if (decision === 'none') {
      if (candidate && candidate === selfBuildId) {
        pendingBuildId.value = ''
        updatePromptVisible.value = false
      }
      return 'none' as const
    }

    pendingBuildId.value = candidate
    if (decision === 'auto_reload' && writeAutoReloadedBuildId(candidate)) {
      updatePromptVisible.value = false
      triggerReload()
      return 'auto_reload' as const
    }

    updatePromptVisible.value = true
    return 'prompt_refresh' as const
  }

  function applyPendingUpdate(): void {
    if (pendingBuildId.value)
      writeAutoReloadedBuildId(pendingBuildId.value)
    updatePromptVisible.value = false
    triggerReload()
  }

  function notifyBackendReachable(): void {
    httpUnavailable.value = false
  }

  function notifyBackendUnavailable(): void {
    httpUnavailable.value = true
  }

  function setEditGuard(id: symbol, dirty: boolean): void {
    const next = new Map(editGuards.value)
    next.set(id, Boolean(dirty))
    editGuards.value = next
  }

  function removeEditGuard(id: symbol): void {
    if (!editGuards.value.has(id))
      return
    const next = new Map(editGuards.value)
    next.delete(id)
    editGuards.value = next
  }

  async function fetchVersionManifest(): Promise<string> {
    if (typeof fetch !== 'function')
      return ''
    const response = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
      },
    })
    if (!response.ok)
      throw new Error(`HTTP ${response.status}`)
    const data = await response.json() as { buildId?: string }
    return String(data?.buildId || '').trim()
  }

  async function checkVersionNow(force = false): Promise<void> {
    if (!selfBuildId)
      return
    if (socketReconnectingNow.value && !force)
      return

    const currentTime = Date.now()
    if (!force && currentTime - lastCheckAt < 15_000)
      return

    if (inFlightCheck) {
      if (!force)
        return inFlightCheck
      await inFlightCheck
      if (inFlightCheck)
        return inFlightCheck
    }

    lastCheckAt = Date.now()
    const currentRun = (async () => {
      try {
        const buildId = await fetchVersionManifest()
        notifyBackendReachable()
        if (buildId)
          observeBuildId(buildId)
      }
      catch {
        // 静默尽力检查；瞬时网络错误由别处兜底。
      }
    })().finally(() => {
      if (inFlightCheck === currentRun)
        inFlightCheck = null
    })

    inFlightCheck = currentRun
    return currentRun
  }

  function syncSocketState(isReconnecting: boolean, reconnectCount: number): void {
    const wasReconnecting = socketReconnecting.value
    socketReconnecting.value = Boolean(isReconnecting)

    if (socketReconnecting.value) {
      clearFollowUpTimers()
      return
    }

    const reconnected = wasReconnecting || reconnectCount > lastReconnectCount
    lastReconnectCount = reconnectCount
    if (reconnected) {
      notifyBackendReachable()
      clearFollowUpTimers()
      void checkVersionNow(true)
      for (const delay of [1500, 4000]) {
        const timer = setTimeout(() => {
          followUpTimers.delete(timer)
          void checkVersionNow(true)
        }, delay)
        followUpTimers.add(timer)
      }
    }
  }

  function onVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible')
      void checkVersionNow(false)
  }

  function onWindowFocus(): void {
    void checkVersionNow(false)
  }

  function onVitePreloadError(event: Event): void {
    if (!selfBuildId)
      return
    event.preventDefault?.()
    void checkVersionNow(true)
  }

  function startMonitoring(): void {
    if (monitoringActive)
      return
    monitoringActive = true

    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', onVisibilityChange)
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onWindowFocus)
      window.addEventListener('vite:preloadError', onVitePreloadError as EventListener)
    }

    monitorTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible')
        return
      void checkVersionNow(false)
    }, 30_000)
  }

  function stopMonitoring(): void {
    monitoringActive = false
    if (monitorTimer) {
      clearInterval(monitorTimer)
      monitorTimer = null
    }
    clearFollowUpTimers()
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', onVisibilityChange)
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onWindowFocus)
      window.removeEventListener('vite:preloadError', onVitePreloadError as EventListener)
    }
  }

  const releases = computed<RollbackReleaseItem[]>(() => status.value?.releases || [])
  const summary = computed(() => status.value?.releasesSummary || null)
  const jobRunning = computed(() => job.value?.status === 'running')
  const hasIncoming = computed(() => (status.value?.behindCount || 0) > 0)
  const dirtyCount = computed(() => status.value?.dirtyFiles?.length || 0)

  /**
   * 程序更新阶段状态（阶段视角，移植自 evolution）。
   *
   * 与上面的 `status`（作业视角）并存：作业状态管后台任务跑没跑完，
   * 阶段状态管这次更新走到哪一步。两者读的是后端同一份状态文件，不会分叉。
   */
  const programUpdate = ref<ProgramUpdateState | null>(null)
  /**
   * 更新源不可信时面板要如实说，不能装作「点一下就能更新」。
   *
   * 只有后端**明确**返回 `trustedOrigin: false` 才算不可信；
   * 字段缺失（旧后端）按可信处理，避免因为后端版本落后就把更新按钮全禁掉。
   */
  const trustedOrigin = computed(() => status.value?.trustedOrigin !== false)
  const originReason = computed(() => status.value?.originReason || '')

  /**
   * 容器部署：版本由镜像决定，重建只能发生在宿主机。
   * 面板要按这套语义换一套说法，而不是继续展示 git 部署的「落后几个提交」。
   */
  const isDocker = computed(() => status.value?.mode === 'docker')
  const canCheck = computed(() => Boolean(status.value?.canCheck) && !acting.value && !jobRunning.value)
  /** 远端确实比本地新（容器里靠它判断要不要提示重建）。 */
  const hasNewVersion = computed(() => Boolean(status.value?.hasNewVersion))
  const remoteInfo = computed(() => status.value?.remoteVersion || null)
  /** 宿主机重建命令，只在容器模式下有值。 */
  const deployCommand = computed(() => status.value?.deployCommand || '')
  /** 在宿主机启用更新助手的命令，只在容器模式下有值。 */
  const agentEnableCommand = computed(() => status.value?.agentEnableCommand || '')
  /**
   * 宿主机更新助手在不在。
   *
   * 容器里没法自己重建自己，一键更新靠的是这个独立容器。它不在时按钮就该禁用并把
   * 启用方式摆出来，而不是给一个点了报错的按钮。
   */
  const dockerAgent = computed(() => status.value?.dockerAgent || null)
  const agentAvailable = computed(() => Boolean(dockerAgent.value?.available))
  const localVersionLabel = computed(() => {
    const info = status.value
    const version = info?.localVersion || info?.webVersion || ''
    if (!version)
      return ''
    const build = info?.localBuild || info?.webBuild || 0
    return build ? `v${version}（第 ${build} 次更新）` : `v${version}`
  })

  /**
   * 服务器上的前端构建号与当前页面不一致 —— 说明页面里跑的是旧 bundle，
   * 需要提示刷新，否则用户会觉得「更新完了怎么什么都没变」。
   */
  const stalePanel = computed(() => {
    const remote = status.value?.webBuildId || ''
    return Boolean(remote && selfBuildId && remote !== selfBuildId)
  })

  const canApply = computed(() => {
    if (!status.value)
      return false
    if (!status.value.applySupported || status.value.jobBusy || acting.value)
      return false
    // 容器模式没有 git、也没有「落后几个提交」，能更新与否只取决于更新助手在不在。
    // 「远端有没有新版本」不在这里拦：更新自己会先查一次，没新版本会明确告诉用户。
    if (isDocker.value)
      return agentAvailable.value
    if (dirtyCount.value > 0)
      return false
    if (status.value.behindCount > 0 || status.value.needsApply)
      return true
    // 从没检查过远端：behindCount 是本地缓存的远端引用，可能早就过期了。
    // 「一键更新」自己会先 fetch 再判断，所以这里放行，别让用户卡在假的最新年份上。
    return status.value.lastCheckedAt == null
  })

  const canRollback = computed(() => releases.value.some(item => item.canRollback))

  /** 作业轮询定时器与状态：与面板版本监控的 monitorTimer 互不相干。 */
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let pollDeadline = 0

  function stopPolling() {
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  async function refreshStatus(): Promise<SystemUpdateStatus | null> {
    loading.value = true
    try {
      const data = await fetchSystemUpdateStatus()
      status.value = data
      job.value = data.job || job.value
      error.value = ''
      reconnecting.value = false
      lastRefresh.value = Date.now()
      // 阶段状态与作业状态分开取：阶段接口失败不该让整个状态刷新失败。
      void refreshProgramUpdate()
      return data
    }
    catch (e: any) {
      error.value = getApiErrorMessage(e, '读取更新状态失败')
      return null
    }
    finally {
      loading.value = false
    }
  }

  /** 读取程序更新阶段状态。失败时静默 —— 卡片会退回「尚未检查」。 */
  async function refreshProgramUpdate(): Promise<ProgramUpdateState | null> {
    try {
      programUpdate.value = await fetchProgramUpdateState()
      return programUpdate.value
    }
    catch {
      return programUpdate.value
    }
  }

  async function refreshJob(): Promise<PanelUpdateJobState | null> {
    try {
      const data = await fetchSystemUpdateJob()
      job.value = data.job
      jobLog.value = data.log || ''
      reconnecting.value = false
      return data.job
    }
    catch {
      // 服务正在重启，接口必然打不通；这不是失败，等下一轮。
      reconnecting.value = true
      return null
    }
  }

  /**
   * 轮询作业进度直到出结果。
   *
   * 三种终止条件：作业结束、超过总时限、调用方主动停（stopPolling）。
   * 中间的请求失败一律忽略——那正是服务被重启的正常表现。
   */
  function pollJob() {
    stopPolling()
    pollDeadline = Date.now() + JOB_POLL_TIMEOUT_MS

    const tick = async () => {
      pollTimer = null
      const current = await refreshJob()
      if (current && current.status !== 'running') {
        await refreshStatus()
        return
      }
      if (Date.now() > pollDeadline) {
        reconnecting.value = false
        error.value = '等待更新结果超时，请刷新页面查看当前版本。'
        return
      }
      pollTimer = setTimeout(tick, JOB_POLL_INTERVAL_MS)
    }

    pollTimer = setTimeout(tick, JOB_POLL_INTERVAL_MS)
  }

  async function check() {
    acting.value = true
    try {
      const data = await api.post('/api/system-update/check').then(r => r.data?.data)
      if (data)
        status.value = data
      return true
    }
    catch (e: any) {
      error.value = getApiErrorMessage(e, '检查更新失败')
      return false
    }
    finally {
      acting.value = false
    }
  }

  async function applyUpdate() {
    acting.value = true
    error.value = ''
    try {
      const data = await api
        .post('/api/system-update/apply', { pullFirst: true }, { skipErrorToast: true } as any)
        .then(r => r.data?.data)
      job.value = data?.job || null
      if (data?.status)
        status.value = data.status
      pollJob()
      return true
    }
    catch (e: any) {
      error.value = getApiErrorMessage(e, '启动更新失败')
      return false
    }
    finally {
      acting.value = false
    }
  }

  async function rollback(releaseId: string, confirmIncompatible = false) {
    acting.value = true
    error.value = ''
    try {
      const data = await api
        .post('/api/system-update/rollback', { releaseId, confirmIncompatible }, { skipErrorToast: true } as any)
        .then(r => r.data?.data)
      job.value = data?.job || null
      if (data?.status)
        status.value = data.status
      pollJob()
      return true
    }
    catch (e: any) {
      error.value = getApiErrorMessage(e, '启动回滚失败')
      return false
    }
    finally {
      acting.value = false
    }
  }

  async function removeReleases(releaseIds: string[]) {
    acting.value = true
    try {
      await api.post('/api/system-update/releases/delete', { releaseIds })
      await refreshStatus()
      return true
    }
    catch (e: any) {
      error.value = getApiErrorMessage(e, '删除版本失败')
      return false
    }
    finally {
      acting.value = false
    }
  }

  async function cleanOrphans() {
    acting.value = true
    try {
      await api.post('/api/system-update/releases/delete', { cleanOrphans: true })
      await refreshStatus()
      return true
    }
    catch (e: any) {
      error.value = getApiErrorMessage(e, '清理孤儿版本失败')
      return false
    }
    finally {
      acting.value = false
    }
  }

  function dismissJob() {
    stopPolling()
    job.value = null
    jobLog.value = ''
    error.value = ''
    reconnecting.value = false
  }

  /** 刷新页面拿新 bundle。只有构建号真的变了才需要。 */
  function reloadPanel() {
    window.location.reload()
  }

  return {
    status,
    job,
    jobLog,
    loading,
    acting,
    error,
    reconnecting,
    lastRefresh,
    releases,
    summary,
    jobRunning,
    hasIncoming,
    dirtyCount,
    programUpdate,
    trustedOrigin,
    originReason,
    stalePanel,
    isDocker,
    canCheck,
    hasNewVersion,
    remoteInfo,
    deployCommand,
    agentEnableCommand,
    dockerAgent,
    agentAvailable,
    localVersionLabel,
    canApply,
    canRollback,
    selfBuildId,
    socketReconnecting,
    httpUnavailable,
    pendingBuildId,
    updatePromptVisible,
    hasUnsavedEdits,
    observeBuildId,
    applyPendingUpdate,
    notifyBackendReachable,
    notifyBackendUnavailable,
    setEditGuard,
    removeEditGuard,
    checkVersionNow,
    syncSocketState,
    startMonitoring,
    stopMonitoring,
    refreshStatus,
    refreshJob,
    refreshProgramUpdate,
    pollJob,
    stopPolling,
    check,
    applyUpdate,
    rollback,
    removeReleases,
    cleanOrphans,
    dismissJob,
    reloadPanel,
  }
})
