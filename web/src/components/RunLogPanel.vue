<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import {
  buildEventLabelMap,
  getModulePath,
  LOG_CACHE_LIMIT,
  LOG_EVENTS,
  LOG_LEVELS,
  LOG_MODULES,
  PARENT_MODULE_QUERY,
  SUBMODULE_BY_MODULE,
  SUBMODULE_BY_TAG,
  SUBMODULE_EVENTS,
  SUBMODULES_BY_PARENT,
} from '@/constants/log-filters'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

// 两个页面（农场概览 / 牧场面板）共用同一套日志视图，避免两处逻辑不同步
const props = withDefaults(defineProps<{
  maxLogs?: number
  listClass?: string
  levelInSignature?: boolean
  defaultModule?: string
}>(), {
  maxLogs: 300,
  listClass: '',
  levelInSignature: false,
  defaultModule: '',
})

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const toastStore = useToastStore()
const { logs: statusLogs, accountLogs: statusAccountLogs, realtimeConnected } = storeToRefs(statusStore)
const { currentAccountId } = storeToRefs(accountStore)

const modules = LOG_MODULES
const events = LOG_EVENTS
const levels = LOG_LEVELS
const eventLabelMap = buildEventLabelMap()

const logContainer = ref<HTMLElement | null>(null)
const autoScroll = ref(true)
const clearingLogs = ref(false)

const filter = reactive({ module: '', submodule: '', event: '', keyword: '', level: '' })
const hasActiveLogFilter = computed(() =>
  !!(filter.module || filter.submodule || filter.event || filter.keyword || filter.level),
)

// 二级子模块选项：有父模块时跟随父模块；无父模块时展示全部子模块（去重）
const submoduleOptions = computed(() => {
  if (filter.module)
    return SUBMODULES_BY_PARENT[filter.module] || []
  const seen = new Set<string>()
  const all: typeof LOG_MODULES = [{ label: '所有子模块', value: '' }]
  for (const list of Object.values(SUBMODULES_BY_PARENT)) {
    for (const opt of list) {
      if (!opt.value || seen.has(opt.value))
        continue
      seen.add(opt.value)
      all.push(opt)
    }
  }
  return all
})
watch(() => filter.module, () => {
  // 父模块变化时，若当前子模块不属于新父模块则重置
  if (filter.submodule && !submoduleOptions.value.some(s => s.value === filter.submodule))
    filter.submodule = ''
})

// 二级子模块匹配：按 module 或 event 白名单（前端过滤，后端接口不变）
function logMatchesSubmoduleKey(log: any, key: string): boolean {
  const byModule = SUBMODULE_BY_MODULE[key]
  if (byModule && String(log?.meta?.module || '') === byModule)
    return true
  const byTag = SUBMODULE_BY_TAG[key]
  if (byTag && String(log?.tag || '') === byTag)
    return true
  const events = SUBMODULE_EVENTS[key]
  if (events && events.includes(String(log?.meta?.event || '')))
    return true
  return false
}
function matchSubmodule(log: any): boolean {
  if (!filter.submodule)
    return true
  if (filter.module)
    return logMatchesSubmoduleKey(log, `${filter.module}:${filter.submodule}`)
  // 未指定父模块：跨所有父模块按子模块 value 匹配
  return Object.keys(SUBMODULE_EVENTS).concat(Object.keys(SUBMODULE_BY_MODULE)).some(key => key.endsWith(`:${filter.submodule}`) && logMatchesSubmoduleKey(log, key))
}

/**
 * 账号日志 → 运行日志的统一形状。
 *
 * 账号日志（/api/account-logs）是账号维度的动作流水（登录、更新备注、启动失败等），
 * 与全局运行日志是两条不同的流。此前 store 采集了 accountLogs 却没有任何消费方，
 * 这些动作在面板上完全看不到 —— evolution 概览页是把两边合并显示的。
 *
 * 形状对齐：tag 用「错误 / 系统」，出错时带 reason。
 */
const accountLogRows = computed(() => (statusAccountLogs.value || []).map((log: any) => ({
  ts: new Date(String(log.time || '').replace(' ', 'T')).getTime() || Number(log.time) || 0,
  time: log.time,
  tag: log.action === 'Error' ? '错误' : '系统',
  msg: log.reason ? `${log.msg} (${log.reason})` : log.msg,
  meta: {},
  isAccountLog: true,
  isWarn: log.action === 'Error',
})))

// 不在聚合前截断：逐块务农日志密集，先截断会把可聚合的原始行切掉，
// 导致聚合后实际日志远少于 maxLogs。这里取缓存的全部（最多 LOG_CACHE_LIMIT），
// 聚合完成后再由 logGroups 截到实际显示上限。
const allLogs = computed(() => {
  return [...(statusLogs.value || []), ...accountLogRows.value]
    .filter(matchSubmodule)
    .filter(l => !filter.level || getLogLevel(l) === filter.level)
    .sort((a: any, b: any) => a.ts - b.ts)
})

type LogLevel = 'error' | 'warn' | 'success' | 'info'
function getLogLevel(log: any): LogLevel {
  const result = String(log?.meta?.result || '')
  if (log?.tag === '错误' || result === 'error' || result === 'failed')
    return 'error'
  if (log?.isWarn || log?.tag === '警告' || result === 'defer' || result === 'skip')
    return 'warn'
  if (['ok', 'success', 'done', 'resume', 'resumed'].includes(result))
    return 'success'
  return 'info'
}

function isRanchLog(log: any) {
  return log.meta?.module === 'ranch' || String(log.meta?.event || '').startsWith('ranch_') || log.tag === '牧场'
}
function getEventLabel(event?: string) {
  const key = event || ''
  return eventLabelMap[key] || (/[\u3400-\u9FFF]/u.test(key) ? key : '')
}

/** 模块（tag）徽章配色：与 E 版 run log 的 tag 徽章一一对应。 */
function getLogTagClass(tag: string) {
  if (tag === '错误')
    return 'tag-error'
  if (tag === '系统')
    return 'tag-system'
  if (tag === '活动')
    return 'tag-activity'
  if (tag === '警告')
    return 'tag-warning'
  return 'tag-default'
}

/**
 * 好友动态证据日志补 GID 标注（移植自 evolution Dashboard 的同名函数）。
 *
 * 这类日志正文常常不带 GID，只靠昵称认人；同一昵称可能对应多个好友，
 * 出问题时无法定位到底是哪一个。meta.friendGid 是后端给出的真实好友 id，
 * 补在正文尾部可以直接定位。
 *
 * 只在「事件确实是好友动态证据」且 GID 合法时补；已经是 GID 结尾的不重复补。
 */
function friendActivityLabel(message: string, meta?: { event?: string, friendGid?: unknown }) {
  if (meta?.event !== 'friend_activity_evidence')
    return message
  const id = meta.friendGid
  if (typeof id === 'number' ? !Number.isSafeInteger(id) || id <= 0 : typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id))
    return message
  const label = `GID:${id}`
  return new RegExp(`${label}(?![0-9])`).test(message) ? message : `${message} · ${label}`
}

function logDateKey(log: any): string {
  const raw = String(log?.time || '')
  const d = raw ? new Date(raw.replace(' ', 'T')) : new Date()
  if (Number.isNaN(d.getTime()))
    return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function dateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-')
  if (!y || !m || !d)
    return dateKey
  const today = logDateKey({ time: new Date().toISOString() })
  return dateKey === today ? `今天 · ${Number(m)}月${Number(d)}日` : `${y}年${Number(m)}月${Number(d)}日`
}

interface LogGroup {
  key: string
  uid: string
  log: any
  level: LogLevel
  count: number
  firstTime: string
  logs: any[]
  dateKey: string
}
// 文本聚合：相邻 1 分钟内重复的「选择种子→购买种子→种植种子→农场循环」逐块循环，
// 把同 event 的正文合并成一条（数字累加、土地号拼接），输出成和一键收货一样的文本。
// 例如 5 次「已在 1 块地种植 (N)」→「已在 5 块地种植 (1,2,3,4,5)」。
// 一键收货那种一次种 24 块（没有配套逐次购种）不在此列，保持原样。
const CYCLE_EVENTS = ['选择种子', '购买种子', '种植种子', '农场循环']
const CYCLE_WINDOW_MS = 60_000

function cycleTs(log: any): number {
  return Number(log?.ts) || Date.parse(String(log?.time || '').replace(' ', 'T')) || 0
}

// 找出从 i 开始的一个完整循环块 {logs, endIdx, inners}，失败返回 null。
// inners = 块内被跳过的非循环日志，必须随聚合一起保留，否则会吞日志。
function findCycle(logs: any[], i: number): { logs: any[], endIdx: number, inners: any[] } | null {
  if (String(logs[i]?.meta?.event || '') !== CYCLE_EVENTS[0])
    return null
  const block: any[] = [logs[i]]
  const inners: any[] = []
  let j = i + 1
  for (let step = 1; step < CYCLE_EVENTS.length && j < logs.length; step++) {
    let found = -1
    for (let k = j; k < logs.length; k++) {
      if (String(logs[k]?.meta?.event || '') === CYCLE_EVENTS[step]) {
        found = k
        break
      }
    }
    if (found < 0)
      return null
    // j..found-1 是被跳过的非循环日志，收集起来
    for (let k = j; k < found; k++) inners.push(logs[k])
    block.push(logs[found])
    j = found + 1
  }
  if (block.length !== CYCLE_EVENTS.length)
    return null
  if (cycleTs(block[block.length - 1]) - cycleTs(block[0]) > CYCLE_WINDOW_MS)
    return null
  return { logs: block, endIdx: j, inners }
}

// 把若干个循环块按 event 归并成 4 条合并日志
function mergeCycles(blocks: any[][]): any[] {
  const pick = (idx: number) => blocks.map(b => b[idx])
  const pickMsg = (idx: number) => String(pick(idx)[0]?.msg || '')
  const base = (idx: number) => pick(idx)[0]
  const out: any[] = []

  const cycles = pick(3)
  const harvest = cycles.find(l => /收获/.test(String(l?.msg || '')))
  const last = cycles[cycles.length - 1]

  // 收获循环放最前（铲除植物之后、选择种子之前）：它是本轮先收获上一批的状态
  if (harvest)
    out.push({ ...harvest })

  // 选择种子：取第一条（各轮相同）
  out.push({ ...base(0), msg: pickMsg(0) })
  // 购买种子：累加 xN 与花费
  const buyMsgs = pick(1).map(l => String(l?.msg || ''))
  const buyCount = buyMsgs.reduce((s, m) => s + (Number(/x(\d+)/.exec(m)?.[1]) || 0), 0)
  const buyGold = buyMsgs.reduce((s, m) => s + (Number(/花费\s*([\d,]+)/.exec(m)?.[1]?.replace(/,/g, '')) || 0), 0)
  const buyName = /已购买(.+?)种子/.exec(buyMsgs[0] || '')?.[1] || ''
  out.push({ ...base(1), msg: `已购买${buyName}种子 x${buyCount}, 花费 ${buyGold.toLocaleString('zh-CN')} 金币` })
  // 种植种子：合并土地号列表
  const plantMsgs = pick(2).map(l => String(l?.msg || ''))
  const landNums: string[] = []
  for (const m of plantMsgs) {
    const list = /\(([^)]+)\)/.exec(m)?.[1] || ''
    for (const n of list.split(',').map(s => s.trim()).filter(Boolean)) landNums.push(n)
  }
  const total = landNums.length
  out.push({ ...base(2), msg: `已在 ${total} 块地种植 (${landNums.join(',')})` })

  // 最后的种植循环：把「种植1」改成合并后的实际数量「种植N」，与上面的种植种子一致
  if (last && last !== harvest) {
    const lastMsg = String(last?.msg || '').replace(/种植\d+/, `种植${total}`)
    out.push({ ...last, msg: lastMsg })
  }
  return out
}

function collapseCycles(logs: any[]): any[] {
  const out: any[] = []
  let i = 0
  while (i < logs.length) {
    const first = findCycle(logs, i)
    if (first) {
      const blocks = [first.logs]
      let cursor = first.endIdx
      // 所有被聚合跳过的非循环日志都要保留，否则日志条数会莫名变少
      const skipped: any[] = [...first.inners]
      // 归并后续循环块（允许中间夹非循环日志），1 分钟内
      while (cursor < logs.length) {
        const next = findCycle(logs, cursor)
        if (next) {
          if (cycleTs(next.logs[0]) - cycleTs(first.logs[0]) <= CYCLE_WINDOW_MS) {
            blocks.push(next.logs)
            skipped.push(...next.inners)
            cursor = next.endIdx
            continue
          }
          break // 超出窗口
        }
        // 非循环日志：暂存并跳过，继续找下一个循环
        skipped.push(logs[cursor])
        cursor++
      }
      out.push(...mergeCycles(blocks))
      out.push(...skipped)
      i = cursor
      continue
    }
    out.push(logs[i])
    i++
  }
  return out
}

const logGroups = computed<LogGroup[]>(() => {
  const groups: LogGroup[] = []
  // 先聚合、后截断：保证显示的是 maxLogs 条「聚合后的实际日志」
  const collapsed = collapseCycles(allLogs.value).slice(-props.maxLogs)
  for (const log of collapsed) {
    const level = getLogLevel(log)
    const signature = `${props.levelInSignature ? `${level}|` : ''}${log.tag}|${log.meta?.event || ''}|${String(log.msg || '').replace(/\d+/g, '#')}`
    const last = groups[groups.length - 1]
    if (last && last.key === signature) {
      last.count += 1
      last.log = log
      last.logs.push(log)
      continue
    }
    groups.push({ key: signature, uid: `${log.ts}|${signature}`, log, level, count: 1, firstTime: log.time, logs: [log], dateKey: logDateKey(log) })
  }
  return groups
})

// 跨天分隔：每个 group 前判断日期是否变化
function showDateDivider(index: number): boolean {
  if (index === 0)
    return true
  const cur = logGroups.value[index]
  const prev = logGroups.value[index - 1]
  return !!cur && !!prev && cur.dateKey !== prev.dateKey
}

const expandedGroups = reactive<Record<string, boolean>>({})
function toggleGroup(key: string) {
  expandedGroups[key] = !expandedGroups[key]
}

// 关键词输入即筛（防抖 300ms）
let keywordTimer: ReturnType<typeof setTimeout> | undefined
watch(() => filter.keyword, () => {
  if (keywordTimer)
    clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => {
    loadLogs(true)
  }, 300)
})

interface ActiveFilterChip { key: keyof typeof filter, label: string }
const activeFilterChips = computed<ActiveFilterChip[]>(() => {
  const chips: ActiveFilterChip[] = []
  // 默认模块（如仪表盘农场页传 farm）是隐式过滤，不显示成「筛选中 模块：农场 ×」芯片，
  // 避免默认打开就出现一条无法理解的筛选条；用户手动切到别的模块时仍会出现芯片便于清除。
  if (filter.module && filter.module !== props.defaultModule)
    chips.push({ key: 'module', label: `模块：${modules.find(m => m.value === filter.module)?.label || filter.module}` })
  if (filter.submodule)
    chips.push({ key: 'submodule', label: `子模块：${submoduleOptions.value.find(s => s.value === filter.submodule)?.label || filter.submodule}` })
  if (filter.event)
    chips.push({ key: 'event', label: `事件：${events.find(e => e.value === filter.event)?.label || filter.event}` })
  if (filter.level)
    chips.push({ key: 'level', label: `等级：${levels.find(l => l.value === filter.level)?.label || filter.level}` })
  if (filter.keyword)
    chips.push({ key: 'keyword', label: `关键词：${filter.keyword}` })
  return chips
})
function removeFilter(key: keyof typeof filter) {
  filter[key] = ''
  loadLogs(true)
}
function clearAllLogFilters() {
  filter.module = ''
  filter.submodule = ''
  filter.event = ''
  filter.keyword = ''
  filter.level = ''
  loadLogs(true)
}

async function loadLogs(force = false) {
  if (!currentAccountId.value)
    return
  // 账号日志是独立的一条流（账号维度动作流水），不随全局实时日志推送，
  // 也没有筛选参数——每次都拉一次，与运行日志合并显示。
  // 实时连接断开时更必须拉：此时运行日志也没了推送。
  void statusStore.fetchAccountLogs(currentAccountId.value)
  if (force || hasActiveLogFilter.value || !realtimeConnected.value) {
    // 子模块是事件级归类：对 byEvents 型子模块不传 event 给后端，改为拉全量后前端过滤
    const submoduleKey = `${filter.module}:${filter.submodule}`
    const byEvents = filter.submodule && (
      SUBMODULE_EVENTS[submoduleKey]
      || (!filter.module && Object.keys(SUBMODULE_EVENTS).some(k => k.endsWith(`:${filter.submodule}`)))
    )
    await statusStore.fetchLogs(currentAccountId.value, {
      // 拉满缓存冗余，保证聚合前有足够原始行；聚合后再截到 maxLogs
      limit: LOG_CACHE_LIMIT,
      module: filter.module ? (PARENT_MODULE_QUERY[filter.module] || filter.module) : undefined,
      event: filter.event && !byEvents ? filter.event : undefined,
      keyword: filter.keyword || undefined,
      // success/error 无后端布尔映射，靠前端 getLogLevel 过滤（拉全量）
      isWarn: filter.level === 'warn' ? true : filter.level === 'info' ? false : undefined,
    })
  }
}
function onLogFilterChange() {
  loadLogs(true)
}

function onLogSearchTrigger() {
  loadLogs(true)
}

watch(currentAccountId, async () => {
  // 强制重拉：否则「所有模块 + 实时连接」时 loadLogs 不会走 HTTP，
  // 切账号后列表停留在旧账号数据 / 部分 WS 推送上，小号会只显示农场日志
  await loadLogs(true)
  scrollToBottom()
})
watch(hasActiveLogFilter, (enabled) => {
  statusStore.setRealtimeLogsEnabled(!enabled)
  loadLogs()
})

function onLogScroll(e: Event) {
  const el = e.target as HTMLElement
  if (!el)
    return
  autoScroll.value = el.scrollHeight - el.scrollTop - el.clientHeight < 50
}

async function clearLogs() {
  if (!currentAccountId.value)
    return
  clearingLogs.value = true
  try {
    const { data } = await api.delete('/api/logs')
    if (data?.ok) {
      toastStore.success('日志已清空')
      await loadLogs(true)
    }
    else {
      toastStore.error(`清空失败: ${data?.error || '未知错误'}`)
    }
  }
  catch (e: any) {
    toastStore.error(`清空失败: ${e?.response?.data?.error || e?.message || '请求失败'}`)
  }
  finally {
    clearingLogs.value = false
  }
}

let logScrollFrame: number | undefined
function scheduleLogScroll(force = false) {
  nextTick(() => {
    if (!logContainer.value || (!force && !autoScroll.value) || logScrollFrame !== undefined)
      return
    logScrollFrame = window.requestAnimationFrame(() => {
      if (logContainer.value)
        logContainer.value.scrollTop = logContainer.value.scrollHeight
      logScrollFrame = undefined
    })
  })
}
watch(allLogs, () => {
  scheduleLogScroll()
})
// 聚合/分组合并后行高会再变一次，只监听 allLogs 会停在「聚合前的高度」。
watch(logGroups, () => {
  scheduleLogScroll()
})

function scrollToBottom() {
  scheduleLogScroll(true)
}

// 首屏日志要「一进来就是最新」：手机端尤其明显——列表是旧→新，
// 挂载瞬间滚动容器还可能没拿到最终高度，单次 rAF 会停在顶部。
// 这里在布局稳定后再补两次强制滚动；只有用户主动上滑（autoScroll=false）才不打扰。
let settleTimer: ReturnType<typeof setTimeout> | undefined
let settleTimerLate: ReturnType<typeof setTimeout> | undefined
let listResizeObserver: ResizeObserver | undefined
function settleToBottom() {
  if (settleTimer)
    clearTimeout(settleTimer)
  if (settleTimerLate)
    clearTimeout(settleTimerLate)
  settleTimer = setTimeout(() => {
    if (autoScroll.value)
      scrollToBottom()
  }, 60)
  settleTimerLate = setTimeout(() => {
    if (autoScroll.value)
      scrollToBottom()
  }, 240)
}

onMounted(async () => {
  // 农牧场页面各自默认筛选对应模块；用户手动删除胶囊后当前保持，
  // 但下次切换页面（组件重新挂载）或换账号会重新套用默认筛选。
  if (props.defaultModule)
    filter.module = props.defaultModule
  autoScroll.value = true
  statusStore.setRealtimeLogsEnabled(!hasActiveLogFilter.value)
  // 必须强制拉一次：实时连接已建立、store 里还空的时候，原来的条件分支
  // 会跳过 HTTP，页面就一直「暂无日志」，直到下一条 WS 推送或 10s 轮询。
  await loadLogs(true)
  await nextTick()
  scrollToBottom()
  settleToBottom()
  if (typeof ResizeObserver !== 'undefined' && logContainer.value) {
    listResizeObserver = new ResizeObserver(() => {
      if (autoScroll.value)
        scheduleLogScroll(true)
    })
    listResizeObserver.observe(logContainer.value)
  }
})
onBeforeUnmount(() => {
  if (keywordTimer)
    clearTimeout(keywordTimer)
  if (settleTimer)
    clearTimeout(settleTimer)
  if (settleTimerLate)
    clearTimeout(settleTimerLate)
  listResizeObserver?.disconnect()
  listResizeObserver = undefined
  if (logScrollFrame !== undefined)
    window.cancelAnimationFrame(logScrollFrame)
})
useIntervalFn(loadLogs, 10000)

function formatLogTime(timeStr: string) {
  if (!timeStr)
    return ''
  const parts = String(timeStr).split(' ')
  return parts.length > 1 ? parts[1] : timeStr
}
</script>

<template>
  <div class="run-log-panel min-h-0 flex flex-1 flex-col">
    <div class="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
      <h3 class="flex shrink-0 items-center gap-2 whitespace-nowrap text-lg font-bold">
        <span class="i-carbon-document" /> <span>运行日志</span>
      </h3>

      <div class="run-log-filters">
        <BaseSelect v-model="filter.module" :options="modules" @change="onLogFilterChange" />
        <BaseSelect v-model="filter.event" :options="events" @change="onLogFilterChange" />
        <BaseSelect v-model="filter.level" :options="levels" @change="onLogFilterChange" />
        <BaseInput v-model="filter.keyword" placeholder="关键词" clearable @keyup.enter="onLogSearchTrigger" @clear="onLogSearchTrigger" />
        <div class="run-log-filters__buttons">
          <BaseButton variant="primary" class="run-log-filters__icon" title="搜索日志" aria-label="搜索日志" @click="onLogSearchTrigger">
            <span class="i-carbon-search" />
          </BaseButton>
          <BaseButton variant="secondary" class="run-log-filters__icon" title="清空日志" aria-label="清空日志" :loading="clearingLogs" @click="clearLogs">
            <template #icon>
              <span class="i-carbon-trash-can" />
            </template>
          </BaseButton>
        </div>
      </div>
    </div>

    <div v-if="activeFilterChips.length" class="run-log-chips">
      <span class="text-[var(--muted-text)]">筛选中</span>
      <button v-for="chip in activeFilterChips" :key="chip.key" class="run-log-chip" :title="`移除筛选：${chip.label}`" @click="removeFilter(chip.key)">
        {{ chip.label }} <span class="opacity-60">×</span>
      </button>
      <button class="run-log-chip-clear" @click="clearAllLogFilters">
        清除全部
      </button>
    </div>

    <div class="run-log-list" :class="listClass">
      <div ref="logContainer" class="run-log-scroll" @scroll="onLogScroll">
        <div v-if="!allLogs.length" class="py-8 text-center text-[var(--muted-text)]">
          暂无日志
        </div>
        <template v-for="(group, index) in logGroups" :key="group.uid">
          <div v-if="showDateDivider(index)" class="run-log-date">
            {{ dateLabel(group.dateKey) }}
          </div>
          <div class="log-row" :class="[`log-row--${group.level}`, { 'log-row--ranch': isRanchLog(group.log) }]">
            <span class="log-row__time">{{ formatLogTime(group.log.time) }}</span>
            <span class="log-row__body">
              <span class="log-row__tag" :class="getLogTagClass(group.log.tag)">{{ group.log.tag }}</span>
              <span v-if="group.log.meta?.event" class="log-row__event">{{ getEventLabel(group.log.meta.event) }}</span>
              <span class="log-row__msg" :class="group.log.tag === '错误' ? 'is-error' : ''">{{ friendActivityLabel(group.log.msg, group.log.meta) }}</span>
              <button v-if="group.count > 1" class="log-row__repeat" :title="`${formatLogTime(group.firstTime)} 起重复 ${group.count} 次`" @click="toggleGroup(group.uid)">
                ×{{ group.count }} · {{ expandedGroups[group.uid] ? '收起' : '展开' }}
              </button>
            </span>
          </div>
          <div v-if="group.count > 1 && expandedGroups[group.uid]" class="run-log-expanded">
            <div v-for="(sub, si) in group.logs" :key="si" class="run-log-expanded__row">
              <span class="log-row__time">{{ formatLogTime(sub.time) }}</span>
              <span class="run-log-expanded__path">{{ getModulePath(sub) }}</span>
              <span class="log-row__msg">{{ getEventLabel(sub.meta?.event) }} {{ friendActivityLabel(sub.msg, sub.meta) }}</span>
            </div>
          </div>
        </template>
      </div>
      <button v-if="!autoScroll && allLogs.length" class="run-log-to-latest" title="回到最新日志" @click="scrollToBottom">
        <span class="i-carbon-arrow-down" /> 回到最新
      </button>
    </div>
  </div>
</template>

<style scoped>
.run-log-filters {
  display: grid;
  min-width: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.run-log-filters__buttons {
  display: flex;
  grid-column: 1 / -1;
  justify-content: flex-end;
  gap: 8px;
}
.run-log-filters__icon {
  width: 38px;
  min-width: 38px;
  height: 38px;
  padding: 0 !important;
}
@media (min-width: 640px) {
  .run-log-filters {
    /* 与 E 版运行日志一致：模块 / 事件 / 级别 三个下拉 + 关键词 + 搜索 / 清空 */
    grid-template-columns: repeat(4, minmax(0, 8rem)) auto;
    align-items: center;
  }
  .run-log-filters__buttons {
    grid-column: auto;
  }
}
.run-log-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  font-size: var(--text-caption, 12px);
}
.run-log-chip {
  border-radius: 9999px;
  padding: 3px 9px;
  font-size: var(--text-caption, 12px);
  background: var(--ui-primary-soft);
  background: color-mix(in srgb, var(--ui-primary) 12%, transparent);
  color: var(--ui-primary);
}
.run-log-chip-clear {
  margin-left: 4px;
  font-size: var(--text-caption, 12px);
  color: var(--ui-primary);
}
.run-log-scroll {
  min-height: 0;
  height: 100%;
  overflow-y: auto;
  /* 日志滚到底部后不再把滚动链传给页面（手机端从日志区滑出去容易误滑整页） */
  overscroll-behavior: contain;
  padding: 6px;
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
  font-size: var(--text-footnote, 13px);
  line-height: 1.55;
}
.run-log-list {
  position: relative;
  min-height: 0;
}
/*
 * 手机端必须给日志区一个「确定高度」：
 * 这里往上（run-log-panel / dash-logs__card / page-stack）一路都是内容驱动的高度，
 * 日志再多也不会有人裁剪它 —— 实测 300 条日志能把页面撑到 12000px 以上，把下面的卡片顶没。
 *
 * 两个坑：
 *   1. 只写 max-height 不管用：overflow:visible 的内容照样外溢，继续撑高页面；
 *   2. 高度必须写在 .run-log-scroll 上。父级 .run-log-list 的高度是被 max-height 夹出来的，
 *      那不是 definite 高度，子元素的 height:100% 会退化成 auto，日志多长它就有多长。
 * 所以：滚动本体直接拿确定高度自己滚，外层再用 max-height + hidden 兜一层，
 * 这样也不依赖 flex 工具类的胜负。要微调在调用方覆盖 --run-log-mobile-height 即可。
 */
@media (max-width: 767px) {
  .run-log-scroll {
    height: var(--run-log-mobile-height, min(60vh, 26rem));
  }
  .run-log-list {
    flex: 0 0 auto;
    max-height: var(--run-log-mobile-height, min(60vh, 26rem));
    overflow: hidden;
  }
}
.run-log-date {
  padding: 6px 10px 4px;
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  font-weight: 600;
}
/* 日志条目对齐 E 版：时间在左、内容是「标签徽章 + 事件徽章 + 正文」的一行流。
   行与行之间用细分隔线，不再靠左边的彩色竖条区分级别。 */
.log-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: 0.9rem;
  padding: 0.6rem 0.4rem;
  border-top: 1px solid var(--surface-border);
  content-visibility: auto;
  contain-intrinsic-size: auto 28px;
}
.log-row__time {
  color: var(--ui-subtle);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: var(--text-caption, 12px);
  white-space: nowrap;
  user-select: none;
  padding-top: 2px;
}
.log-row__tag {
  display: inline-block;
  margin-right: 8px;
  padding: 1px 6px;
  border-radius: 6px;
  font-size: var(--text-caption, 12px);
  font-weight: 700;
  white-space: nowrap;
}
/* tag 徽章配色（E 版一致的五色语义，落到本地令牌以同时适配深浅色） */
.log-row__tag.tag-error {
  background: var(--ui-danger-soft);
  color: var(--ui-danger);
}
.log-row__tag.tag-system {
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
}
.log-row__tag.tag-activity {
  background: var(--ui-violet-soft);
  color: var(--ui-violet);
}
.log-row__tag.tag-warning {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}
.log-row__tag.tag-default {
  background: var(--ui-success-soft);
  color: var(--ui-success);
}
.log-row__body {
  min-width: 0;
  color: var(--ui-ink);
  overflow-wrap: anywhere;
}
.log-row__event {
  display: inline-block;
  margin-right: 8px;
  padding: 1px 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-blue) 12%, transparent);
  color: var(--ui-blue);
  font-size: var(--text-caption, 12px);
  white-space: nowrap;
}
.log-row__msg.is-error {
  color: var(--ui-danger);
}
.log-row__repeat {
  display: inline-block;
  margin-left: 8px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--ui-surface-strong);
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  white-space: nowrap;
  cursor: pointer;
}
.log-row__repeat:hover {
  color: var(--ui-primary);
}
.run-log-expanded {
  margin: 0 8px 6px 40px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--ui-surface-strong);
  background: color-mix(in srgb, var(--ui-surface-strong) 60%, transparent);
}
.run-log-expanded__row {
  display: flex;
  gap: 10px;
  padding: 2px 0;
  font-size: var(--text-caption, 12px);
}
.run-log-expanded__path {
  color: var(--ui-muted);
  white-space: nowrap;
}
.log-row--success {
  /* 成功不再单独染色，保持中性行底，让徽章承载语义 */
}
.log-row--warn {
  background: var(--ui-warning-soft);
  background: color-mix(in srgb, var(--ui-warning-soft) 70%, transparent);
}
.log-row--error {
  background: var(--ui-danger-soft);
  background: color-mix(in srgb, var(--ui-danger-soft) 80%, transparent);
}
.run-log-to-latest {
  position: absolute;
  right: 16px;
  bottom: 14px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: var(--text-caption, 12px);
  color: var(--ui-ink);
  background: var(--ui-surface-strong);
  background: color-mix(in srgb, var(--ui-surface-strong) 82%, transparent);
  border: 1px solid var(--ui-border);
  backdrop-filter: blur(4px);
}
.run-log-to-latest:hover {
  background: var(--ui-surface-strong);
}
@media (max-width: 640px) {
  .log-row {
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
    padding: 0.5rem 0.25rem;
  }
  .run-log-expanded {
    margin-left: 8px;
  }
}
</style>
