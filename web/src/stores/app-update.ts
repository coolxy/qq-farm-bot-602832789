import type { ProgramUpdateState } from '@/api/program-update'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchProgramUpdateState } from '@/api/program-update'
import { AUTO_RELOAD_STORAGE_KEY, evaluateWebBuildChange } from '@/utils/panel-update'

/**
 * 面板版本监控 + 程序更新阶段状态。
 *
 * 这个 store 现在只管两件事：
 *
 *   1. **面板构建号监控**（全局能力）：服务器上的前端换了新 bundle 时，
 *      有未保存编辑就提示刷新，没有就自动刷新。与更新功能无关，别把它删了 ——
 *      `App.vue`、`PanelStatusBanner.vue`、`useUnsavedEditGuard.ts` 都依赖它。
 *
 *   2. **程序更新阶段状态**：一眼看清「现在到哪一步、有没有新版本、能不能更新」。
 *
 * 本地原有的「版本与更新」功能（作业视角：待更新提交、作业日志、历史版本、
 * 回滚、Docker 宿主机助手）已整体移除，对应的 `status` / `job` / `releases`
 * 状态与那套作业视角接口一并退役。
 */

/** 自己的构建指纹，由 vite 在打包时烘焙进来。 */
const selfBuildId = typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : ''

export const useAppUpdateStore = defineStore('app-update', () => {
  const loading = ref(false)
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

  /**
   * 程序更新阶段状态（阶段视角，移植自 evolution）。
   *
   * 阶段状态管这次更新走到哪一步、有没有新版本、能不能更新。
   */
  const programUpdate = ref<ProgramUpdateState | null>(null)

  /**
   * 更新源不可信时面板要如实说，不能装作「点一下就能更新」。
   *
   * 只有后端**明确**返回 `trustedOrigin: false` 才算不可信；
   * 字段缺失（旧后端）按可信处理，避免因为后端版本落后就把更新按钮全禁掉。
   */
  const trustedOrigin = computed(() => programUpdate.value?.trustedOrigin !== false)
  const originReason = computed(() => programUpdate.value?.originReason || '')

  /** 读取程序更新阶段状态。失败时静默 —— 卡片会退回「尚未检查」。 */
  async function refreshProgramUpdate(): Promise<ProgramUpdateState | null> {
    loading.value = true
    try {
      programUpdate.value = await fetchProgramUpdateState()
      error.value = ''
      reconnecting.value = false
      lastRefresh.value = Date.now()
      return programUpdate.value
    }
    catch {
      // 服务正在重启，接口必然打不通；这不是失败，等下一轮。
      reconnecting.value = true
      return programUpdate.value
    }
    finally {
      loading.value = false
    }
  }

  return {
    loading,
    error,
    reconnecting,
    lastRefresh,
    programUpdate,
    trustedOrigin,
    originReason,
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
    refreshProgramUpdate,
  }
})
