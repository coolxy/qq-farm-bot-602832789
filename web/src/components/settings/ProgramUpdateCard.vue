<script setup lang="ts">
import type { ProgramUpdateState } from '@/api/system-update'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { getApiErrorMessage } from '@/api'
import { checkProgramUpdate, fetchProgramUpdateState, installProgramUpdate } from '@/api/system-update'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAppUpdateStore } from '@/stores/app-update'

/**
 * 程序更新卡片。
 *
 * 移植自 evolution（`Xb-Fishing/qq-farm-evolution` v2.3.93）的 `ProgramUpdateCard.vue`，
 * 按本地 UI 约定重写：naive-ui 的 `BaseButton`、UnoCSS 图标、项目的深色配色变量。
 *
 * 与本地 `VersionUpdatePanel.vue` 的分工：
 *   - 本卡片：**阶段视角**。一眼看清「现在到哪一步、有没有新版本、能不能更新」。
 *   - `VersionUpdatePanel`：**作业视角**。后台任务日志、构建产物归档、回滚、Docker 助手。
 *
 * 两块共享同一份状态（后端 `core/runtime/program-update.json`），不会各说各话。
 *
 * 有个反直觉的点：点「安装」之后**服务会把自己杀掉重启**，中间所有请求都会失败。
 * 所以这里的进度区不显示错误，只显示「等待服务回来」，直到后端重新可读为止。
 *
 * 状态来源：优先用 store 里的 `programUpdate`（与面板其它部分同源），
 * store 还没拿到时自己兜底拉一次，两边不会各说各话。
 */

const props = withDefaults(defineProps<{ canUpdate?: boolean, busy?: boolean }>(), { canUpdate: true, busy: false })

const store = useAppUpdateStore()

/** 卡片本地状态。store 有值时以 store 为准。 */
const localUpdate = ref<ProgramUpdateState | null>(null)
const update = computed<ProgramUpdateState | null>(() => store.programUpdate || localUpdate.value)

const refreshing = ref(false)
const pending = ref(false)
const error = ref('')
/** 服务正在重启：请求失败是正常现象，等它回来就行。 */
const reconnecting = ref(false)

let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let revision = 0

/** 阶段 → 中文标签。后端已给 phaseLabel，这份表只作兜底。 */
const PHASE_LABELS: Record<string, string> = {
  idle: '尚未检查',
  manual: '已查询官方发布版本',
  current: '已是最新版本',
  available: '发现新版本',
  queued: '准备更新',
  fetching: '下载更新',
  dependencies: '准备依赖',
  validating: '检查更新',
  overlay: '准备更新',
  preparing: '准备更新',
  applying: '正在应用，页面可能短暂重连',
  applied: '更新完成',
  failed: '更新未完成',
  interrupted: '准备已中断',
  unavailable: '当前部署方式不可更新',
}

/** 活动阶段：这些阶段里自动轮询，其它阶段不轮询（免得白刷接口）。 */
const BUSY_PHASES = ['queued', 'fetching', 'dependencies', 'validating', 'overlay', 'preparing', 'applying']

const phaseLabel = computed(() => update.value?.phaseLabel || PHASE_LABELS[update.value?.phase || 'idle'] || '正在检查')
const busy = computed(() => props.busy || pending.value || BUSY_PHASES.includes(update.value?.phase || ''))

/**
 * 更新源是否可信。
 *
 * 来源不在受信任名单里时**不能**给「可安装」按钮 —— 那等于给用户一个点了会
 * 拿不到任何东西的按钮。面板要如实说清「这条路走不通」。
 */
const originTrusted = computed(() => {
  // store 已经有状态时以 store 为准（它的 trustedOrigin 来自 /api/system-update/status）。
  if (store.status)
    return store.trustedOrigin
  return true
})
const originReason = computed(() => store.originReason || '')

/**
 * 这套部署能不能在面板里点「安装」。
 *
 * 容器 / 打包部署没有 git，一键更新要走宿主机更新助手 —— 那是 `VersionUpdatePanel`
 * 的 Docker 区块负责的路。这种部署下阶段卡片只做版本查询，硬给一个「安装」按钮
 * 点了必然失败，属于给用户一个死按钮。
 */
const installable = computed(() => update.value?.installable !== false)

const canInstall = computed(() => Boolean(
  props.canUpdate
  && originTrusted.value
  && installable.value
  && update.value?.updateAvailable
  && !busy.value,
))

function scheduleRefresh() {
  clearTimeout(timer)
  if (!disposed && busy.value)
    timer = setTimeout(refresh, 5000)
}

async function refresh() {
  if (disposed || refreshing.value)
    return
  clearTimeout(timer)
  refreshing.value = true
  const ticket = revision
  try {
    const state = await fetchProgramUpdateState()
    if (!disposed && ticket === revision) {
      localUpdate.value = state
      error.value = ''
      reconnecting.value = false
      // 同步进 store，让面板其它部分与卡片看到同一份阶段状态。
      void store.refreshProgramUpdate()
    }
  }
  catch {
    if (!disposed && ticket === revision) {
      // 服务重启期间请求必然失败：标记为「正在重启」而不是报错。
      reconnecting.value = true
      if (!busy.value)
        error.value = '版本状态读取失败，请刷新重试'
    }
  }
  finally {
    refreshing.value = false
    scheduleRefresh()
  }
}

async function run(action: 'check' | 'install') {
  if (!props.canUpdate || pending.value || busy.value)
    return
  if (action === 'install' && !update.value?.updateAvailable)
    return
  // 来源不可信时不做任何变更类操作：检查可以（看看官方版本），安装不行。
  if (action === 'install' && !originTrusted.value)
    return
  // 容器 / 打包部署没法在面板里装，也不该让用户点了撞墙。
  if (action === 'install' && !installable.value)
    return
  pending.value = true
  const ticket = ++revision
  error.value = ''
  try {
    if (action === 'check') {
      const state = await checkProgramUpdate()
      if (!disposed && ticket === revision) {
        localUpdate.value = state
        void store.refreshProgramUpdate()
      }
    }
    else {
      await installProgramUpdate()
      if (!disposed && ticket === revision)
        await refresh()
    }
  }
  catch (e: any) {
    if (!disposed && ticket === revision) {
      // 服务被更新杀掉属于正常路径：当成「正在重启」，不当错误。
      if (e?.response) {
        error.value = getApiErrorMessage(e, '操作失败，请稍后重试')
      }
      else {
        reconnecting.value = true
        error.value = ''
      }
    }
  }
  finally {
    pending.value = false
    revision++
    scheduleRefresh()
  }
}

// store 的状态到位后，如果阶段是活动阶段，就接管轮询（卡片自己的轮询可能已经停了）。
watch(() => store.programUpdate?.phase, (phase) => {
  if (disposed)
    return
  if (phase && BUSY_PHASES.includes(phase) && !timer)
    scheduleRefresh()
})

onMounted(async () => {
  // store 已经有状态就不重复拉，直接用。
  if (!store.programUpdate)
    await refresh()
  // 首次进来如果还从没查过版本，自动查一次，省得用户再点一次按钮。
  if (!disposed && props.canUpdate && !busy.value && !update.value?.latestVersion && update.value?.phase !== 'unavailable')
    await run('check')
})

onUnmounted(() => {
  disposed = true
  revision++
  clearTimeout(timer)
})
</script>

<template>
  <section class="farm-card rounded-lg p-4" aria-label="程序更新">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
          程序更新
        </h4>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          查看当前版本，获取并安装可用更新。账号和设置会保留。
        </p>
      </div>
      <span
        class="rounded-full px-3 py-1 text-xs"
        role="status"
        aria-live="polite"
        :class="update?.updateAvailable
          ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
          : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'"
      >
        {{ phaseLabel }}
      </span>
    </div>

    <div class="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-700 dark:text-gray-300">
      <span>当前版本 <strong>{{ update?.currentVersion ? `v${update.currentVersion}` : '读取中' }}</strong></span>
      <span>最新版本 <strong>{{ update?.latestVersion ? `v${update.latestVersion}` : '待检查' }}</strong></span>
    </div>

    <p v-if="update?.message" class="mt-2 text-xs text-gray-600 dark:text-gray-400">
      {{ update.message }}
    </p>

    <!-- 更新源不可信：如实说明，不给可安装按钮 -->
    <p
      v-if="!originTrusted"
      class="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-700 dark:bg-amber-900/20 dark:text-amber-300"
      role="status"
    >
      {{ originReason || '程序来源不在受信任名单内，已停止自动更新；请核对当前部署的来源仓库。' }}
    </p>

    <!-- 这套部署方式不能在面板里一键更新：说清楚该走哪条路，而不是留一个死按钮 -->
    <p
      v-else-if="update?.updateAvailable && !installable"
      class="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-700 dark:bg-amber-900/20 dark:text-amber-300"
      role="status"
    >
      当前部署方式不能在面板里一键更新，请按原安装方式更新，或在宿主机执行更新助手命令。
    </p>

    <p v-if="reconnecting" class="mt-2 rounded bg-sky-50 px-2 py-1 text-xs text-sky-700 dark:bg-sky-900/20 dark:text-sky-300">
      服务正在重启，连接断开是正常现象，正在等待它回来…
    </p>

    <p v-if="error" class="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
      {{ error }}
    </p>

    <div class="mt-3 flex flex-wrap items-center gap-2">
      <BaseButton variant="outline" size="sm" :loading="refreshing" @click="refresh">
        刷新状态
      </BaseButton>
      <BaseButton
        v-if="props.canUpdate"
        variant="secondary"
        size="sm"
        :loading="pending"
        :disabled="busy"
        @click="run('check')"
      >
        检查新版本
      </BaseButton>
      <a
        v-if="update?.releasePage"
        class="self-center text-xs underline"
        :href="update.releasePage"
        target="_blank"
        rel="noopener noreferrer"
      >
        官方发布页
      </a>
      <BaseButton
        v-if="canInstall"
        variant="primary"
        size="sm"
        :disabled="pending || busy"
        @click="run('install')"
      >
        更新到 {{ update?.latestVersion ? `v${update.latestVersion}` : '最新版本' }}
      </BaseButton>
    </div>

    <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
      更新期间页面可能短暂重连，请等待完成。
    </p>
  </section>
</template>
