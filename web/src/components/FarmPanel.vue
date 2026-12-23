<script setup lang="ts">
import type { FertilizerType, RipenAllPreview } from '@/stores/farm'
import type { FriendInteractionItemDto, FriendInteractionResultDto } from '@/stores/friend'
import type { RequestTicket } from '@/utils/request-guard'
import { useIntervalFn, useResizeObserver } from '@vueuse/core'
import { NPopover } from 'naive-ui/es/popover'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import LandCard from '@/components/FarmLandCard.vue'
import FarmScene from '@/components/FarmScene.vue'
import LandCropBubble from '@/components/LandCropBubble.vue'
import LandDetailModal from '@/components/LandDetailModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseCheckbox from '@/components/ui/BaseCheckbox.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useFarmAutoRefresh, useFarmAutoRefreshInterval } from '@/composables/useFarmAutoRefresh'
import { useAccountStore } from '@/stores/account'
import { useFarmStore } from '@/stores/farm'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { interactionItemTargetReason } from '@/utils/interaction-item-rules'
import { createRequestGuard } from '@/utils/request-guard'
import { fertilizerHours, runRipenAll } from '@/utils/ripen-all'
import { canRipenLand, ripenLand } from '@/utils/ripen-land'

const farmStore = useFarmStore()
const accountStore = useAccountStore()
const settingStore = useSettingStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const route = useRoute()
const {
  lands,
  summary,
  socialEvents,
  career,
  loading,
  loaded,
  error,
  interactionItems,
  interactionItemsLoading,
  interactionItemsError,
  interactionUsePending,
  interactionUseError,
  fertilizePending,
  fertilizeError,
} = storeToRefs(farmStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { settings } = storeToRefs(settingStore)
const { status } = storeToRefs(statusStore)
const detailLandId = ref<number | null>(null)
const detailLand = computed(() => lands.value.find(land => land.id === detailLandId.value) || null)
/** 老版就地气泡：点作物只浮出气泡，土地等级/升级条件仍由 LandDetailModal 提供。 */
const detailBubbleOpen = ref(false)
const bubbleAnchor = shallowRef<HTMLElement | null>(null)
const modalLand = computed(() => detailBubbleOpen.value ? null : detailLand.value)
/** 弹窗内催熟/铲除进行中标记，避免重复提交。 */
const detailActionPending = ref(false)

function resolveLandAnchor(id: unknown) {
  const key = String(id ?? '')
  return key ? document.querySelector<HTMLElement>(`[data-land-id="${key}"]`) : null
}

/** 点击地块/作物：就地浮出老版气泡，不再弹居中大弹窗。 */
function openLandBubble(land: any) {
  if (!land)
    return
  const id = Number(land.id) || null
  // 再次点击同一块地时收起气泡（老版选中态口径）。
  if (detailBubbleOpen.value && detailLandId.value === id) {
    closeLandDetail()
    return
  }
  detailLandId.value = id
  detailBubbleOpen.value = true
  bubbleAnchor.value = resolveLandAnchor(land.id)
}

function closeLandDetail() {
  detailLandId.value = null
  detailBubbleOpen.value = false
  bubbleAnchor.value = null
}

/** 气泡里的入口：切回完整土地详情弹窗（等级/升级条件）。 */
function openLandDetailsFromBubble() {
  detailBubbleOpen.value = false
  bubbleAnchor.value = null
}

/** 弹窗内催熟（老版 ripenLand 方案）：先普通肥一次，再连续施有机肥至成熟或无法继续。 */
const detailActionGuard = createRequestGuard()

async function handleDetailFertilize() {
  const target = detailLand.value
  const accountId = currentAccountId.value
  if (!target || !accountId || detailActionPending.value)
    return
  if (!canRipenLand(lands.value.find(item => item.id === target.id)))
    return
  const ticket = detailActionGuard.next()
  const cancelled = () => detailActionGuard.isStale(ticket)
  detailActionPending.value = true
  try {
    const result = await ripenLand({
      getLand: () => lands.value.find(item => item.id === target.id),
      cancelled,
      fertilize: type => farmStore.fertilizeLand(accountId, Number(target.id), type),
    })
    if (cancelled())
      return
    const count = `普通 ${result.normalCount} 次，有机 ${result.organicCount} 次`
    if (!result.matured) {
      const reasons: Record<string, string> = {
        'unavailable': farmStore.fertilizeError || '当前无法继续施肥',
        'no-progress': '作物状态未继续推进，请刷新后重试',
        'empty': '有机化肥已用尽',
        'unconfirmed': '未返回最新土地状态，请刷新后重试',
        'changed': '作物状态已变化，请刷新后重试',
        'limit': '已达到本次施肥次数上限，请刷新后确认',
      }
      toast.warning(`已停止催熟（${count}）：${reasons[result.stopped] || '当前无法继续施肥'}`)
      return
    }
    toast.success(`第 ${target.id} 块土地催熟完成（${count}）`)
  }
  catch (cause: any) {
    if (!cancelled())
      toast.error(String(cause?.response?.data?.error || cause?.message || '催熟操作失败'))
  }
  finally {
    if (!cancelled())
      detailActionPending.value = false
  }
}

/** 弹窗内铲除作物。 */
async function handleDetailRemove() {
  const target = detailLand.value
  if (!target || !currentAccountId.value || detailActionPending.value)
    return
  const ticket = detailActionGuard.next()
  const cancelled = () => detailActionGuard.isStale(ticket)
  detailActionPending.value = true
  try {
    await farmStore.removePlant(currentAccountId.value, Number(target.id))
    if (!cancelled())
      toast.success(`土地 #${target.id} 作物已铲除`)
  }
  catch (cause: any) {
    if (!cancelled())
      toast.error(cause?.message || '铲除失败，请稍后重试')
  }
  finally {
    if (!cancelled())
      detailActionPending.value = false
  }
}

// ---- 土地展示方案：标准 / 紧凑 / 场景（按账号记住上次选择）----
type LandView = 'default' | 'compact' | 'scene'

const LAND_VIEW_KEY = 'qq-farm-bot:farm-view'
const LEGACY_LAND_VIEW_KEY = 'qq-farm-bot-404:farm'
const landView = ref<LandView>('default')
const landViewOptions: Array<{ value: LandView, label: string, icon: string, title: string }> = [
  { value: 'default', label: '标准', icon: 'i-carbon-grid', title: '标准视图：常规卡片，信息最全' },
  { value: 'compact', label: '紧凑', icon: 'i-carbon-zoom-out', title: '紧凑视图：缩小卡片，一屏放下更多土地' },
  { value: 'scene', label: '场景', icon: 'i-carbon-image', title: '场景视图：等距农场画面，点击地块看详情' },
]

function readLandView(accountId: string): LandView {
  try {
    const own = localStorage.getItem(`${LAND_VIEW_KEY}:${accountId}`)
    if (own === 'default' || own === 'compact' || own === 'scene')
      return own
    // 旧版把视图偏好和刷新设置存在同一个 JSON 里，这里做一次兼容读取。
    const legacy = JSON.parse(localStorage.getItem(`${LEGACY_LAND_VIEW_KEY}:${accountId}`) || '{}')
    return legacy.view === 'compact' || legacy.view === 'scene' ? legacy.view : 'default'
  }
  catch {
    return 'default'
  }
}

watch(currentAccountId, (accountId) => {
  landView.value = accountId ? readLandView(String(accountId)) : 'default'
}, { immediate: true })

watch(landView, (view) => {
  if (!currentAccountId.value)
    return
  try {
    localStorage.setItem(`${LAND_VIEW_KEY}:${String(currentAccountId.value)}`, view)
  }
  catch {
    // 偏好存不下不影响看农场
  }
})

const currentAccountConnected = computed(() => {
  const accountId = String(currentAccountId.value || '')
  return !!accountId
    && String(status.value?.accountId || '') === accountId
    && !!status.value?.connection?.connected
})
const currentAccountRunning = computed(() => (
  !!currentAccount.value?.running || currentAccountConnected.value
))

const operating = ref(false)
// ---- 催熟全部（老版方案）：预览普通/有机化肥消耗 → 确认 → 逐批执行 ----
const ripenAllRunning = ref(false)
const ripenAllProgress = ref('')
const pendingRipenAll = ref<{ preview: RipenAllPreview, accountId: string, ticket: RequestTicket } | null>(null)
const ripenGuard = createRequestGuard()
watch(currentAccountId, () => {
  ripenGuard.invalidate()
  pendingRipenAll.value = null
})

watch(currentAccountId, () => {
  closeLandDetail()
})

const farmingLandId = ref<number | null>(null)
const manualRefreshing = ref(false)
// ---- 土地自动刷新（默认关闭）：开关与秒数与背包/任务共享，按账号存 localStorage ----
const { autoRefreshEnabled, autoRefreshSeconds } = useFarmAutoRefresh()
const confirmVisible = ref(false)
const confirmConfig = ref({
  title: '',
  message: '',
  opType: '',
  bulkAction: '',
})

const selectedInteractionItemId = ref<string>()
const lastInteractionResults = ref<Record<string, FriendInteractionResultDto[]>>({})
const interactionConfirmVisible = ref(false)
const interactionConfirmMessage = ref('')

// ---- 选择土地：勾选后批量施肥、务农或使用道具 ----
const selecting = ref(!!route.query.interactionItem)
const selectedIds = ref<string[]>([])
const batchPending = ref(false)
/** 施肥请求序号：用于丢弃过期响应（同一按钮连点时只认最后一次）。 */
const fertilizerUiGuard = createRequestGuard()

/** 确认后逐批催熟：普通肥+有机肥组合，任一步异常即停止。 */
async function executeRipenAll() {
  const pending = pendingRipenAll.value
  if (!pending || ripenAllRunning.value)
    return
  pendingRipenAll.value = null
  const { preview, accountId, ticket } = pending
  const cancelled = () => ripenGuard.isStale(ticket)
  ripenAllRunning.value = true
  ripenAllProgress.value = `催熟中 0/${preview.targetCount}`
  try {
    const result = await runRipenAll({
      preview,
      cancelled,
      step: (token, cursor) => farmStore.ripenAllStep(accountId, token, cursor),
      onProgress: (result) => { ripenAllProgress.value = `催熟中 ${result.completed}/${result.total}` },
    })
    if (result)
      toast.success(`已催熟 ${result.completed} 块作物，普通肥 ${fertilizerHours(result.used.normal)} 小时，有机肥 ${fertilizerHours(result.used.organic)} 小时`)
  }
  catch (cause: any) {
    if (!cancelled())
      toast.warning(`${ripenAllProgress.value}，已停止：${String(cause?.response?.data?.error || cause?.message || '催熟失败')}`)
  }
  finally {
    ripenAllRunning.value = false
    ripenAllProgress.value = ''
    if (!cancelled()) {
      await farmStore.fetchLands(accountId)
      void statusStore.fetchStatus(accountId)
    }
  }
}
type BatchAction = FertilizerType | 'farming' | 'item'
const batchAction = ref<BatchAction>(route.query.interactionItem ? 'item' : 'normal')

const selectedInteractionItem = computed<FriendInteractionItemDto | null>(() => (
  interactionItems.value.find(item => String(item.itemId) === selectedInteractionItemId.value) || null
))

const interactionItemPlaceholder = computed(() => {
  if (interactionItemsLoading.value)
    return '正在读取道具…'
  if (interactionItemsError.value)
    return '道具读取失败'
  return interactionItems.value.length ? '选择道具' : '背包暂无可用道具'
})

const showManualFertilizerButtons = computed(() => settings.value.automation?.show_manual_fertilizer !== false)
const selectionBusy = computed(() => batchPending.value || fertilizePending.value || interactionUsePending.value || operating.value)
const selectionLimit = computed(() => batchAction.value === 'item' ? Math.max(0, Math.floor(Number(selectedInteractionItem.value?.count) || 0)) : Infinity)
const selectionOptions = computed<Array<{ value: BatchAction, label: string, icon: string }>>(() => [
  ...(showManualFertilizerButtons.value
    ? [
        { value: 'normal' as const, label: '普通肥', icon: 'i-carbon-chemistry' },
        { value: 'organic' as const, label: '有机肥', icon: 'i-carbon-sprout' },
      ]
    : []),
  { value: 'farming', label: '务农', icon: 'i-carbon-clean' },
  { value: 'item', label: '道具', icon: 'i-carbon-game-console' },
])

const cleanableFarmSocialEvents = computed(() => (
  (Array.isArray(socialEvents.value) ? socialEvents.value : []).filter((event: any) => event?.cleanable)
))
const cleanableFarmSocialEventNames = computed(() => cleanableFarmSocialEvents.value
  .map((event: any) => String(event?.itemName || event?.itemId || '').trim())
  .filter(Boolean)
  .join('、'))

function isValidFarmingLand(land: any) {
  return !!land?.unlocked
    && !land?.occupiedByMaster
    && !!String(land?.plantName || '').trim()
    && !['locked', 'empty'].includes(String(land?.status || ''))
}

const socialCleanupLandId = computed(() => {
  if (cleanableFarmSocialEvents.value.length === 0)
    return 0
  return Number(lands.value.find(isValidFarmingLand)?.id) || 0
})

function isLandFarmingCandidate(land: any) {
  if (!isValidFarmingLand(land))
    return false
  return !!land?.needWater
    || !!land?.needWeed
    || !!land?.needBug
    || !!land?.needInteractionCleanup
    || Number(land?.id) === socialCleanupLandId.value
}

async function executeOperate() {
  const config = confirmConfig.value
  if (!currentAccountId.value || (!config.opType && !config.bulkAction))
    return
  confirmVisible.value = false
  if (config.bulkAction === 'removeAll') {
    operating.value = true
    const accountId = currentAccountId.value
    let done = 0
    let failed = 0
    try {
      const targets = lands.value.filter(land => land?.unlocked !== false && !land?.occupiedByMaster && !['empty', 'locked'].includes(String(land?.status || '')))
      for (const land of targets) {
        try {
          await farmStore.removePlant(accountId, Number(land.id))
          done++
        }
        catch {
          failed++
        }
        if (currentAccountId.value !== accountId)
          return
      }
    }
    finally {
      operating.value = false
    }
    if (failed)
      toast.warning(`已铲除 ${done} 块，${failed} 块失败`)
    else
      toast.success(`已铲除 ${done} 块作物`)
    return
  }
  operating.value = true
  try {
    await farmStore.operate(currentAccountId.value, config.opType)
  }
  finally {
    operating.value = false
  }
}

function handleOperate(opType: string) {
  if (!currentAccountId.value)
    return

  const confirmMap: Record<string, string> = {
    harvest: '确定要收获所有成熟作物吗？',
    clear: '确定要一键务农吗？',
    plant: '确定要一键种植吗？(根据策略配置)',
    upgrade: '确定要升级所有可升级的土地吗？(消耗金币)',
    all: '确定要一键全收吗？(包含收获、除草、种植等)',
  }

  confirmConfig.value = {
    title: '确认操作',
    message: confirmMap[opType] || '确定执行此操作吗？',
    opType,
    bulkAction: '',
  }
  confirmVisible.value = true
}

/** 一键铲除：确认后逐块铲除所有已种植作物。 */
function handleRemoveAllPlants() {
  if (!currentAccountId.value || operating.value || fertilizePending.value)
    return
  confirmConfig.value = {
    title: '确认一键铲除',
    message: '确定要铲除全部已种植作物吗？此操作不可恢复。',
    opType: '',
    bulkAction: 'removeAll',
  }
  confirmVisible.value = true
}

// 只有“一键全收”是主操作，其余保持同一层级，避免一排按钮各用一种颜色。
const operations = [
  { type: 'harvest', label: '收获', icon: 'i-carbon-wheat', variant: 'secondary' },
  { type: 'clear', label: '一键务农', icon: 'i-carbon-clean', variant: 'secondary' },
  { type: 'plant', label: '种植', icon: 'i-carbon-sprout', variant: 'secondary' },
  { type: 'upgrade', label: '升级土地', icon: 'i-carbon-upgrade', variant: 'secondary' },
  { type: 'all', label: '一键全收', icon: 'i-carbon-flash', variant: 'primary' },
] as const

function interactionSelectionKey(itemId: unknown = selectedInteractionItemId.value) {
  return String(itemId || '')
}

function usedInteractionIdSet(itemId: unknown = selectedInteractionItemId.value) {
  if (!currentAccountId.value || !itemId)
    return new Set<string>()
  return new Set(farmStore.getInteractionUsedLandIds(currentAccountId.value, itemId))
}

function hasConfirmedInteractionEffect(land: any, itemId: unknown = selectedInteractionItemId.value) {
  const normalizedItemId = String(itemId || '')
  return !!normalizedItemId && (Array.isArray(land?.interactionEffects) ? land.interactionEffects : [])
    .some((effect: any) => effect?.confirmed && String(effect?.itemId || '') === normalizedItemId)
}

/** 合种副地代表其主地：勾选、显示都落在主地上。 */
function rootIdOf(land: any) {
  const master = Number(land?.masterLandId) || 0
  return String(land?.occupiedByMaster && master > 0 ? master : land?.id || '')
}

function landByRootId(id: string) {
  return (lands.value || []).find(land => String(land.id) === id)
}

function canSelectLand(land: any) {
  const root = land?.occupiedByMaster ? landByRootId(rootIdOf(land)) : land
  if (!isValidFarmingLand(root))
    return false
  if (batchAction.value === 'normal')
    return isFertilizeCandidate(root)
  if (batchAction.value === 'organic')
    return isFertilizeCandidate(root) && canOrganicFertilize(root)
  if (batchAction.value === 'farming')
    return isLandFarmingCandidate(root)
  const item = selectedInteractionItem.value
  return !!item && item.count > 0 && !interactionItemTargetReason(item.itemId, root)
    && !hasConfirmedInteractionEffect(root, item.itemId) && !usedInteractionIdSet(item.itemId).has(String(root.id))
}

function selectReason(land: any) {
  if (canSelectLand(land))
    return ''
  if (!land?.unlocked)
    return '未解锁'
  if (!String(land?.plantName || '').trim())
    return '空地无需操作'
  const root = landByRootId(rootIdOf(land))
  if (!root)
    return '合种主地状态待同步'
  if (batchAction.value === 'normal' || batchAction.value === 'organic')
    return isFertilizeCandidate(root) ? '有机化肥次数已用完' : '当前作物无需施肥'
  if (batchAction.value === 'farming')
    return '当前无需务农'
  return selectedInteractionItem.value ? '当前作物不可使用此道具，或已经使用过' : '请先选择道具'
}

function isLandSelected(land: any) {
  return selectedIds.value.includes(rootIdOf(land))
}

function toggleLand(land: any) {
  if (!canSelectLand(land) || selectionBusy.value)
    return
  const id = rootIdOf(land)
  if (!selectedIds.value.includes(id) && selectedIds.value.length >= selectionLimit.value) {
    toast.info(`道具库存为 ${selectionLimit.value} 个，最多选择 ${selectionLimit.value} 株作物`)
    return
  }
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter(item => item !== id)
    : [...selectedIds.value, id].sort((a, b) => Number(a) - Number(b))
}

function selectAllLands() {
  if (selectionBusy.value)
    return
  selectedIds.value = [...new Set((lands.value || []).filter(land => !land.occupiedByMaster && canSelectLand(land)).map(land => String(land.id)))]
    .sort((a, b) => Number(a) - Number(b))
    .slice(0, selectionLimit.value)
}

function exitSelecting() {
  if (selectionBusy.value)
    return
  selecting.value = false
  selectedIds.value = []
}

function enterSelecting() {
  if (selectionBusy.value)
    return
  selecting.value = true
}

function chooseBatchAction(action: BatchAction) {
  if (selectionBusy.value)
    return
  batchAction.value = action
}

const selectedLands = computed(() => selectedIds.value.map(landByRootId).filter(Boolean) as any[])
const normalTargets = computed(() => selectedLands.value.filter(isFertilizeCandidate))
const organicTargets = computed(() => normalTargets.value.filter(canOrganicFertilize))
const farmingTargets = computed(() => selectedLands.value.filter(isLandFarmingCandidate))
// 道具：只取所选土地中对当前道具有效、未使用过的，按编号取前“库存”个。
const itemTargets = computed(() => {
  const item = selectedInteractionItem.value
  if (!item || item.count < 1)
    return [] as any[]
  const used = usedInteractionIdSet(item.itemId)
  return selectedLands.value
    .filter(land => !interactionItemTargetReason(item.itemId, land) && !hasConfirmedInteractionEffect(land, item.itemId) && !used.has(String(land.id)))
    .slice(0, item.count)
})

const availableSelectionCount = computed(() => lands.value.filter(land => !land.occupiedByMaster && canSelectLand(land)).length)
const selectedPlotCount = computed(() => lands.value.filter(isLandSelected).length)
const activeTargets = computed(() => ({ normal: normalTargets.value, organic: organicTargets.value, farming: farmingTargets.value, item: itemTargets.value })[batchAction.value])
const applyLabel = computed(() => ({ normal: '施用普通化肥', organic: '施用有机化肥', farming: '开始务农', item: '使用道具' })[batchAction.value])

watch([lands, batchAction, selectedInteractionItem, selectionBusy, showManualFertilizerButtons], () => {
  if (selectionBusy.value)
    return
  if (!selectionOptions.value.some(option => option.value === batchAction.value))
    batchAction.value = selectionOptions.value[0]!.value
  selectedIds.value = selectedIds.value.filter(id => canSelectLand(landByRootId(id))).slice(0, selectionLimit.value)
}, { deep: true })

async function applySelection() {
  if (selectionBusy.value || !currentAccountConnected.value)
    return
  // 农场级放置道具（烟花桶 / 小兔子 / 发疯大葱）只指定农场，不需要选地块，
  // 抓包里这类 UseRequest 只有 item + target.host_gid。
  if (batchAction.value === 'item' && selectedInteractionItem.value?.targetKind === 'farm') {
    requestPlacementItem()
    return
  }
  if (!activeTargets.value.length)
    return
  if (batchAction.value === 'normal' || batchAction.value === 'organic')
    await fertilizeSelected(batchAction.value)
  else if (batchAction.value === 'farming')
    await farmSelected()
  else
    requestUseInteractionItem()
}

// ---- 农场级道具放置（无需选地） ----
const placementConfirmVisible = ref(false)
const placementConfirmMessage = ref('')
// 服务端对「同类互动道具同时存在数量」有上限（抓包 code=1033011），默认先清掉场上已有的再放。
const placementCleanExisting = ref(true)

function requestPlacementItem() {
  const item = selectedInteractionItem.value
  if (!currentAccountId.value || !item)
    return
  const saleConditionWarning = item.saleConditionSatisfiedCount > 0
    ? `该道具库存中有 ${item.saleConditionSatisfiedCount} 个可能已过活动或有效期。`
    : ''
  const existingCount = cleanableFarmSocialEvents.value.length
  const existingWarning = existingCount > 0
    ? `当前农场已有 ${existingCount} 个互动道具（${cleanableFarmSocialEventNames.value}），同类道具同时存在的数量有上限，直接放置会被服务端拒绝。`
    : ''
  placementCleanExisting.value = existingCount > 0
  placementConfirmMessage.value = `${saleConditionWarning}${existingWarning}将在自己农场放置 1 个“${item.name}”。放置后需要点燃或清理才会消失；是否继续？`
  placementConfirmVisible.value = true
}

async function executePlacePlacementItem() {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  placementConfirmVisible.value = false
  if (!accountId || !item)
    return
  const result = await farmStore.useFarmPlacementItem(accountId, item.itemId, {
    cleanExisting: placementCleanExisting.value,
  })
  if (!result) {
    toast.error(interactionUseError.value || `${item.name}放置失败`)
    return
  }
  // 服务端业务拒绝时 HTTP 仍是 200，必须看 successCount，否则会把失败提示当成成功。
  if (Number(result.successCount) <= 0) {
    toast.error(result.message || `${item.name}放置失败`)
    return
  }
  toast.success(result.message || `已在自己农场放置 ${item.name}`)
}

/** 手动点燃/清理自己农场里已放置的互动道具（烟花桶、兔子等），腾出同时存在名额。 */
async function cleanFarmSocialItems() {
  const accountId = currentAccountId.value
  if (!accountId || interactionUsePending.value)
    return
  const result = await farmStore.cleanOwnFarmPlacementItems(accountId)
  if (!result) {
    toast.error(interactionUseError.value || '清理互动道具失败')
    return
  }
  toast.success(result.message || '已清理自己农场的互动道具')
}

function selectedInteractionIds() {
  return itemTargets.value.map(land => String(land.id))
}

function interactionFailures() {
  const results = lastInteractionResults.value[interactionSelectionKey()] || []
  return results.filter(result => !result.ok)
}

const summaryItems = computed(() => [
  { key: 'harvestable', label: '可收', icon: 'i-carbon-wheat text-[var(--ui-warning)]', value: Number(summary.value?.harvestable) || 0 },
  { key: 'growing', label: '生长', icon: 'i-carbon-sprout text-[var(--ui-success)]', value: Number(summary.value?.growing) || 0 },
  { key: 'empty', label: '空闲', icon: 'text-[var(--muted-text)]', path: 'M12 4 22 9 12 14 2 9 12 4ZM2 14l10 5 10-5', value: Number(summary.value?.empty) || 0 },
  { key: 'dead', label: '枯萎', icon: 'text-[var(--ui-danger)]', path: 'M12 21V11c0-4-2-6-5-6M7 5c-3 0-4 2-4 5 3 0 5-1 5-4M12 15c0-3 2-5 5-5m0 0c3 0 4 2 4 5-3 0-5-1-5-4M8 21h8', value: Number(summary.value?.dead) || 0 },
])

// 列数取土地数量的因数，让每一行都排满：24 块地可排成 8×3、6×4、4×6 等。
// 在卡片宽度落在合适区间的因数里取最大的；没有合适的因数（比如质数块数）时按宽度自然换行。
const gridEl = ref<HTMLElement | null>(null)
const gridWidth = ref(0)
let gridResizeFrame = 0
useResizeObserver(gridEl, ([entry]) => {
  window.cancelAnimationFrame(gridResizeFrame)
  if (!entry || entry.contentRect.width === gridWidth.value)
    return
  // 列数会改变网格高度，放到下一帧更新，避免在尺寸观察回调中再次触发布局通知。
  gridResizeFrame = window.requestAnimationFrame(() => {
    gridWidth.value = entry.contentRect.width
    gridResizeFrame = 0
  })
})
const GRID_GAP = 12
const CARD_MIN = 128
const CARD_MAX = 230
/**
 * 紧凑视图的卡片下限从 96 提到 112。
 *
 * 原来 96px 宽时，「#24」「意」这类两位编号 + 土地区域名只能排到 9px 才不溢出，
 * 而 9px 低于 HIG 的 11px 最小号。提到 112 之后，同样的两列内容在 11px 下仍能排下，
 * 并且因为卡片更高一点的容纳能力，「一屏多放列」的效果仍然优于默认视图（128/230）。
 */
const COMPACT_CARD_MIN = 112
const COMPACT_CARD_MAX = 172
const gridColumns = computed(() => {
  const width = gridWidth.value
  const count = (lands.value || []).length
  if (!width || !count)
    return 2
  // 紧凑视图每格更窄，同宽下能多排一列。
  const compact = landView.value === 'compact'
  const cardMin = compact ? COMPACT_CARD_MIN : CARD_MIN
  const cardMax = compact ? COMPACT_CARD_MAX : CARD_MAX
  const fits = (cols: number) => (width - GRID_GAP * (cols - 1)) / cols
  const maxCols = Math.max(1, Math.floor((width + GRID_GAP) / (cardMin + GRID_GAP)))
  // 紧凑视图的目的就是一屏放更多：直接铺满可用列数，不强行凑整除。
  if (compact)
    return Math.min(maxCols, count)
  for (let cols = Math.min(maxCols, count); cols >= 2; cols--) {
    if (count % cols === 0 && fits(cols) <= cardMax)
      return cols
  }
  return maxCols
})

function beijingMinute(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0)
    return ''
  const d = new Date(ms + 8 * 3600 * 1000)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/** 下一批成熟：最早成熟的一批作物及倒计时（对照 E 版 farm panel）。 */
const nextHarvest = computed(() => {
  const plots = lands.value.filter(land => String(land?.status || '') === 'growing' && !land?.occupiedByMaster && Number(land?.matureInSec) > 0)
  if (!plots.length)
    return null
  const seconds = Math.min(...plots.map(land => Number(land.matureInSec)))
  const batch = plots.filter(land => Number(land.matureInSec) === seconds)
  const crops = [...new Set(batch.map(land => land.plantName || '作物'))]
  const cells = batch.reduce((sum, land) => sum + (Array.isArray(land.occupiedLandIds) && land.occupiedLandIds.length ? land.occupiedLandIds.length : 1), 0)
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(part => String(part).padStart(2, '0')).join(':')
  const at = beijingMinute(Date.now() + seconds * 1000)
  return { time, at, count: batch.length, cells, name: crops.length > 1 ? `${crops[0]}等${crops.length}种` : crops[0] }
})

function isFertilizeCandidate(land: any) {
  return !!land?.unlocked
    && !land?.occupiedByMaster
    && String(land?.status || '') === 'growing'
    && Number(land?.matureInSec) > 0
}

function canOrganicFertilize(land: any) {
  const left = land?.leftInorcFertTimes
  return left == null || Number(left) > 0
}

function formatFertilizerRemaining(sec: number) {
  const remaining = Number(sec) || 0
  if (remaining <= 0)
    return ''
  return `剩余 ${(remaining / 3600).toFixed(1)}h`
}

async function fertilizeSelected(fertilizerType: FertilizerType) {
  const targets = fertilizerType === 'organic' ? organicTargets.value : normalTargets.value
  if (!currentAccountId.value || fertilizePending.value || batchPending.value || !targets.length)
    return
  const typeName = fertilizerType === 'organic' ? '有机化肥' : '普通化肥'
  const ticket = fertilizerUiGuard.next()
  const result = await farmStore.fertilizeAll(currentAccountId.value, fertilizerType, targets.map(land => Number(land.id)))
  if (fertilizerUiGuard.isStale(ticket))
    return
  if (!result) {
    toast.error(fertilizeError.value || `${typeName}使用失败，请刷新土地确认最新状态`)
    return
  }
  if (!result.successCount) {
    toast.info('所选土地当前都无需施肥')
    return
  }
  const skipped = result.skippedCount ? `，${result.skippedCount} 株未施肥` : ''
  const remaining = formatFertilizerRemaining(Number(result.fertilizerRemainingSec || 0))
  toast.success(`已为 ${result.successCount} 株作物施${typeName}${skipped}${remaining ? `，${remaining}` : ''}`)
}

/**
 * 一键施肥（普通 / 有机）：不依赖先手动选地，直接对全农场所有可施肥地块执行，
 * 与 E 版「一键施肥」的行为一致。
 */
async function oneClickFertilize(fertilizerType: FertilizerType) {
  const candidates = lands.value.filter(isFertilizeCandidate)
  const targets = fertilizerType === 'organic' ? candidates.filter(canOrganicFertilize) : candidates
  if (!currentAccountId.value || fertilizePending.value || batchPending.value)
    return
  const typeName = fertilizerType === 'organic' ? '有机化肥' : '普通化肥'
  if (!targets.length) {
    toast.info('当前没有可施肥的作物')
    return
  }
  const ticket = fertilizerUiGuard.next()
  batchPending.value = true
  try {
    const result = await farmStore.fertilizeAll(currentAccountId.value, fertilizerType, targets.map(land => Number(land.id)))
    if (fertilizerUiGuard.isStale(ticket))
      return
    if (!result) {
      toast.error(fertilizeError.value || `${typeName}使用失败，请刷新土地确认最新状态`)
      return
    }
    if (!result.successCount) {
      toast.info('所选土地当前都无需施肥')
      return
    }
    const skipped = result.skippedCount ? `，${result.skippedCount} 株未施肥` : ''
    const remaining = formatFertilizerRemaining(Number(result.fertilizerRemainingSec || 0))
    toast.success(`已为 ${result.successCount} 株作物施${typeName}${skipped}${remaining ? `，${remaining}` : ''}`)
  }
  finally {
    batchPending.value = false
  }
}

/** 逐块务农，前一块结束再处理下一块；任一失败不影响其余地块。 */
async function farmSelected() {
  const targets = farmingTargets.value.map(land => Number(land.id)).filter(Boolean)
  if (!currentAccountId.value || batchPending.value || operating.value || !targets.length)
    return
  const accountId = currentAccountId.value
  batchPending.value = true
  let done = 0
  let idle = 0
  let failed = 0
  try {
    for (const landId of targets) {
      farmingLandId.value = landId
      try {
        const result = await farmStore.operate(accountId, 'clear', landId)
        if (result?.hadWork)
          done++
        else
          idle++
      }
      catch {
        failed++
      }
      if (currentAccountId.value !== accountId)
        return
    }
  }
  finally {
    farmingLandId.value = null
    batchPending.value = false
  }
  const parts = [done && `${done} 块务农完成`, idle && `${idle} 块无需处理`, failed && `${failed} 块失败`].filter(Boolean).join('，')
  if (failed)
    toast.warning(parts)
  else
    toast.success(parts || '所选土地无需务农')
}

function requestUseInteractionItem() {
  const item = selectedInteractionItem.value
  if (!currentAccountId.value || !item || selectedInteractionIds().length === 0)
    return
  const count = selectedInteractionIds().length
  const saleConditionWarning = item.saleConditionSatisfiedCount > 0
    ? `该道具库存中有 ${item.saleConditionSatisfiedCount} 个已满足游戏配置的出售条件，可能已过活动或有效期，`
    : ''
  interactionConfirmMessage.value = `${saleConditionWarning}将在自己农场的 ${count} 块土地上按编号依次使用“${item.name}”。若期间作物状态发生变化，部分地块可能使用失败；是否继续？`
  interactionConfirmVisible.value = true
}

async function executeUseInteractionItem() {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  interactionConfirmVisible.value = false
  if (!accountId || !item)
    return
  const landIds = selectedInteractionIds()
  if (landIds.length === 0)
    return

  const result = await farmStore.useInteractionItemBatch(accountId, item.itemId, landIds)
  if (!result) {
    toast.error(interactionUseError.value || `${item.name}使用失败`)
    return
  }
  lastInteractionResults.value = {
    ...lastInteractionResults.value,
    [interactionSelectionKey(item.itemId)]: result.results || [],
  }
  const used = new Set((result.usedLandIds || []).map(String))
  selectedIds.value = selectedIds.value.filter(landId => !used.has(landId))
  const successCount = Number(result.successCount || 0)
  const failureCount = Number(result.failureCount || 0)
  if (successCount > 0 && failureCount === 0)
    toast.success(result.message || `已按顺序使用 ${successCount} 个${item.name}`)
  else if (successCount > 0)
    toast.warning(result.message || `成功 ${successCount} 块，跳过 ${failureCount} 块`)
  else
    toast.warning(result.message || `所选地块当前均不可使用${item.name}`)
}

async function refreshFarmData() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value)
    return
  await Promise.all([
    farmStore.fetchLands(accountId),
    farmStore.fetchInteractionItems(accountId),
    settingStore.fetchSettings(accountId),
  ])
}

async function refreshFarm() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value)
    return

  manualRefreshing.value = true
  try {
    await Promise.all([
      farmStore.fetchLands(accountId),
      farmStore.fetchInteractionItems(accountId),
      settingStore.fetchSettings(accountId),
    ])
  }
  finally {
    if (currentAccountId.value === accountId)
      manualRefreshing.value = false
  }
}

watch(currentAccountId, () => {
  farmStore.resetLandState()
  farmingLandId.value = null
  selectedInteractionItemId.value = undefined
  selecting.value = false
  selectedIds.value = []
  lastInteractionResults.value = {}
})

watch(interactionItems, (items) => {
  const first = items[0]
  if (!first) {
    selectedInteractionItemId.value = undefined
    return
  }
  const requestedItemId = String(route.query.interactionItem || '')
  if (requestedItemId && items.some(item => String(item.itemId) === requestedItemId)) {
    selectedInteractionItemId.value = requestedItemId
    return
  }
  if (!items.some(item => String(item.itemId) === selectedInteractionItemId.value))
    selectedInteractionItemId.value = String(first.itemId)
})

watch([currentAccountId, () => currentAccount.value?.running, currentAccountConnected], () => {
  if (!currentAccountRunning.value) {
    farmStore.resetLandState()
    return
  }
  void refreshFarm()
}, { immediate: true })

const { pause, resume } = useIntervalFn(() => {
  for (const land of lands.value || []) {
    if (land.matureInSec > 0)
      land.matureInSec--
  }
}, 1000)

// 组件卸载时 useIntervalFn 会随作用域自动暂停，无需手动 pauseRefresh
useFarmAutoRefreshInterval(refreshFarmData)

onMounted(() => {
  resume()
})

onUnmounted(() => {
  window.cancelAnimationFrame(gridResizeFrame)
  pause()
})
</script>

<template>
  <div class="personal-panel">
    <div class="personal-panel__card cartoon-card farm-card rounded-2xl bg-[var(--surface-1)] shadow-lg !p-0">
      <!-- Header with Title and Actions -->
      <div class="farm-head panel-sticky flex shrink-0 flex-col flex-wrap gap-3 border-b border-[var(--surface-border)] p-4 lg:flex-row lg:items-center lg:justify-between sm:p-5" :class="{ 'is-selecting': selecting }">
        <div class="farm-heading flex items-center justify-between gap-3">
          <h3 class="flex items-center gap-2 text-lg font-bold">
            <span class="i-carbon-sprout text-[var(--ui-success)]" /> 土地详情
          </h3>
          <div class="land-view-switch" role="group" aria-label="土地展示方案">
            <button
              v-for="option in landViewOptions"
              :key="option.value"
              type="button"
              :title="option.title"
              :aria-label="option.title"
              :aria-pressed="landView === option.value"
              @click="landView = option.value"
            >
              <span :class="option.icon" aria-hidden="true" /><span>{{ option.label }}</span>
            </button>
          </div>
          <div class="farm-mobile-actions">
            <BaseButton :variant="selecting ? 'secondary' : 'primary'" size="sm" :disabled="selectionBusy || !currentAccountRunning || !loaded || !!error" @click="selecting ? exitSelecting() : enterSelecting()">
              {{ selecting ? '退出选择' : '批量操作' }}
            </BaseButton>
            <NPopover v-if="!selecting" trigger="click" placement="bottom-end" :show-arrow="false">
              <template #trigger>
                <BaseButton variant="ghost" size="sm" title="土地概况与操作" aria-label="土地概况与操作" circle>
                  <template #icon>
                    <span class="i-carbon-overflow-menu-horizontal" />
                  </template>
                </BaseButton>
              </template>
              <div class="w-60 space-y-3">
                <div class="grid grid-cols-2 gap-2 text-xs text-[var(--muted-text)]">
                  <span>可收 {{ loaded && !error ? (summary?.harvestable || 0) : '--' }}</span>
                  <span>生长 {{ loaded && !error ? (summary?.growing || 0) : '--' }}</span>
                  <span>空闲 {{ loaded && !error ? (summary?.empty || 0) : '--' }}</span>
                  <span>枯萎 {{ loaded && !error ? (summary?.dead || 0) : '--' }}</span>
                </div>
                <div v-if="loaded && !error && career" class="flex flex-col gap-2 border-t border-[var(--surface-border)] pt-3 text-xs">
                  <CareerHarvestSteal :career="career" compact />
                </div>
                <div class="grid grid-cols-2 gap-2 border-t border-[var(--surface-border)] pt-3">
                  <BaseButton variant="primary" size="sm" :loading="batchPending" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="oneClickFertilize('normal')">
                    一键施肥（普通）
                  </BaseButton>
                  <BaseButton variant="primary" size="sm" :loading="batchPending" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="oneClickFertilize('organic')">
                    一键施肥（有机）
                  </BaseButton>
                  <BaseButton v-for="op in operations" :key="op.type" variant="secondary" size="sm" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="handleOperate(op.type)">
                    {{ op.label }}
                  </BaseButton>
                  <BaseButton variant="secondary" size="sm" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="handleRemoveAllPlants">
                    一键铲除
                  </BaseButton>
                </div>
                <div class="border-t border-[var(--surface-border)] pt-3">
                  <BaseButton variant="secondary" size="sm" block :loading="interactionUsePending" :disabled="!currentAccountRunning" @click="cleanFarmSocialItems">
                    清理互动道具{{ cleanableFarmSocialEvents.length ? `（${cleanableFarmSocialEvents.length}）` : '' }}
                  </BaseButton>
                </div>
              </div>
            </NPopover>
          </div>
          <BaseButton variant="ghost" title="刷新土地" aria-label="刷新土地" :loading="manualRefreshing" :disabled="selectionBusy || !currentAccountId || !currentAccountRunning" circle @click="refreshFarm">
            <template #icon>
              <span class="i-carbon-renew" />
            </template>
          </BaseButton>
        </div>
        <div class="farm-actions">
          <BaseButton variant="primary" :loading="batchPending" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="oneClickFertilize('normal')">
            <span class="i-carbon-chemistry" />一键施肥（普通）
          </BaseButton>
          <BaseButton variant="primary" :loading="batchPending" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="oneClickFertilize('organic')">
            <span class="i-carbon-chemistry" />一键施肥（有机）
          </BaseButton>
          <BaseButton v-for="op in operations" :key="op.type" :variant="op.variant" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="handleOperate(op.type)">
            <span :class="op.icon" />{{ op.label }}
          </BaseButton>
          <BaseButton variant="secondary" class="farm-remove-all" :disabled="operating || fertilizePending || farmingLandId !== null || !currentAccountRunning" @click="handleRemoveAllPlants">
            <span class="i-carbon-trash-can" />一键铲除
          </BaseButton>
        </div>
        <!-- 自动刷新独立整行：手机上不再和标题/按钮挤在一起，避免显示不全 -->
        <div class="farm-auto-refresh" title="自动刷新农场数据：开启后按设定的秒数周期刷新土地、背包、任务；默认关闭">
          <span class="farm-auto-refresh__label">
            <span class="i-carbon-renew" aria-hidden="true" />自动刷新
          </span>
          <BaseSwitch v-model="autoRefreshEnabled" :disabled="!currentAccountId" aria-label="自动刷新开关" />
          <BaseInput
            v-if="autoRefreshEnabled"
            v-model="autoRefreshSeconds"
            type="number"
            class="!w-24"
            :min="10"
            :max="600"
            :step="10"
            :disabled="!currentAccountId"
            aria-label="自动刷新秒数"
          >
            <template #suffix>
              <span class="text-xs text-[var(--muted-text)]">秒</span>
            </template>
          </BaseInput>
        </div>
        <p v-if="ripenAllRunning" class="ripen-progress" role="status">
          {{ ripenAllProgress }}
        </p>
      </div>

      <!-- Summary：左侧是当前土地状态，右侧是生涯数据；颜色只留给图标 -->
      <div class="farm-summary shrink-0 border-b border-[var(--surface-border)] px-4 py-3 sm:px-5">
        <div class="farm-summary__states">
          <span v-for="item in summaryItems" :key="item.key" class="farm-state" :class="{ 'is-zero': item.value === 0 }">
            <svg v-if="item.path" :class="item.icon" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path :d="item.path" />
            </svg>
            <span v-else :class="item.icon" aria-hidden="true" />
            {{ item.label }}<b>{{ loaded && !error ? item.value : '--' }}</b>
          </span>
        </div>
        <template v-if="loaded && !error && career">
          <div class="farm-summary__career">
            <CareerHarvestSteal :career="career" compact />
          </div>
          <NPopover trigger="click" placement="bottom-end" :show-arrow="false">
            <template #trigger>
              <button type="button" class="farm-summary__career-toggle" aria-label="查看生涯统计">
                <span class="i-carbon-chart-relationship" />生涯
              </button>
            </template>
            <div class="flex flex-col gap-2 text-sm">
              <CareerHarvestSteal :career="career" compact />
            </div>
          </NPopover>
        </template>
      </div>

      <!-- 下一批成熟（移植自 E 版）：最早成熟的一批作物 + 倒计时 -->
      <div v-if="nextHarvest" class="farm-next-harvest">
        <span class="farm-next-harvest__icon i-carbon-time" aria-hidden="true" />
        <div class="farm-next-harvest__main">
          <span class="farm-next-harvest__label">
            下一批成熟
            <time v-if="nextHarvest.at">{{ nextHarvest.at }}</time>
          </span>
          <span class="farm-next-harvest__crop">
            {{ nextHarvest.name }}
            <template v-if="nextHarvest.cells > nextHarvest.count"> · {{ nextHarvest.count }} 株占 {{ nextHarvest.cells }} 格</template>
            <template v-else> · {{ nextHarvest.count }} 块</template>
          </span>
        </div>
        <span class="farm-next-harvest__time" role="timer">{{ nextHarvest.time }}</span>
      </div>

      <!-- Grid -->
      <div class="personal-panel__card p-4 sm:p-5">
        <div v-if="loading || !currentAccountId || !currentAccountRunning || error || !loaded || !lands?.length" class="personal-panel__scroll custom-scrollbar" role="region" aria-label="土地状态" tabindex="0">
          <div v-if="loading" class="flex justify-center py-12">
            <div class="i-svg-spinners-90-ring-with-bg text-4xl text-[var(--ui-success)]" />
          </div>

          <EmptyState v-else-if="!currentAccountId" bare title="请先选择账号" description="添加并选择账号后查看土地" icon="i-carbon-user-avatar" />

          <EmptyState v-else-if="!currentAccountRunning" bare title="账号未运行" description="启动账号后会立即读取土地" icon="i-carbon-connection-signal-off" />

          <EmptyState v-else-if="error" bare tone="error" title="土地读取失败" :description="error" icon="i-carbon-warning-alt">
            <BaseButton variant="secondary" @click="refreshFarm">
              重新读取
            </BaseButton>
          </EmptyState>

          <EmptyState v-else-if="!loaded" bare title="尚未读取土地" icon="i-carbon-data-view-alt">
            <BaseButton variant="secondary" @click="refreshFarm">
              立即读取
            </BaseButton>
          </EmptyState>

          <EmptyState v-else-if="!lands || lands.length === 0" bare title="没有可展示的土地" description="可重新读取确认" icon="i-carbon-sprout">
            <BaseButton variant="secondary" @click="refreshFarm">
              重新读取
            </BaseButton>
          </EmptyState>
        </div>

        <div v-else class="personal-panel__card">
          <div v-if="selecting" class="farm-selection-setup">
            <div class="farm-selection-row">
              <div class="farm-mode-switch" role="group" aria-label="批量操作类型">
                <button v-for="option in selectionOptions" :key="option.value" type="button" :aria-pressed="batchAction === option.value" :disabled="selectionBusy" @click="chooseBatchAction(option.value)">
                  <span :class="option.icon" aria-hidden="true" />{{ option.label }}
                </button>
              </div>
              <div class="farm-selectbar" role="toolbar" aria-label="所选土地操作">
                <div class="farm-selectbar__info" aria-live="polite">
                  <span>已选 <b>{{ selectedIds.length }}</b> 株<span v-if="selectedPlotCount > selectedIds.length" class="farm-selectbar__coverage"> · {{ selectedPlotCount }} 块地</span></span>
                  <span class="farm-selectbar__links">
                    <button type="button" :disabled="selectionBusy || !availableSelectionCount" @click="selectAllLands">全选</button>
                    <button type="button" :disabled="selectionBusy || !selectedIds.length" @click="selectedIds = []">清空</button>
                  </span>
                </div>
                <BaseButton :disabled="selectionBusy || !currentAccountConnected || !activeTargets.length" :loading="selectionBusy" @click="applySelection">
                  {{ applyLabel }}<span v-if="activeTargets.length" class="farm-selectbar__total">{{ activeTargets.length }}{{ batchAction === 'item' ? '个' : '株' }}</span>
                </BaseButton>
              </div>
            </div>
            <div v-if="batchAction === 'item'" class="farm-item-picker">
              <BaseSelect
                v-model="selectedInteractionItemId"
                :options="interactionItems.map(item => ({ label: `${item.name}（库存 ${item.count}）`, value: String(item.itemId) }))"
                :disabled="selectionBusy || interactionItemsLoading || !interactionItems.length"
                :placeholder="interactionItemPlaceholder"
                aria-label="选择道具"
              />
              <span v-if="interactionItemsError" class="farm-item-error">{{ interactionItemsError }}<button type="button" @click="currentAccountId && farmStore.fetchInteractionItems(currentAccountId)">重试</button></span>
              <p v-else-if="selectedInteractionItem?.description">
                {{ selectedInteractionItem.description }}
              </p>
              <p v-if="selectedInteractionItem?.targetKind === 'farm'" class="farm-item-hint">
                该道具直接放置在农场，不需要选地块，点击下方操作按钮即可放置 1 个。
              </p>
              <p v-if="selectedInteractionItem && selectedInteractionItem.saleConditionSatisfiedCount > 0" class="farm-item-error">
                部分道具可能已过活动或有效期，使用时可能失败。
              </p>
              <details v-if="interactionFailures().length" class="farm-item-error">
                <summary>{{ interactionFailures().length }} 块土地未成功使用</summary>
                <p v-for="result in interactionFailures()" :key="result.landId">
                  #{{ result.landId }}：{{ result.message }}
                </p>
              </details>
            </div>
          </div>

          <div class="personal-panel__scroll custom-scrollbar" role="region" aria-label="土地列表" tabindex="0">
            <div
              class="mb-4 flex flex-wrap items-center justify-between gap-2 border rounded-xl px-3 py-2 text-sm"
              :class="cleanableFarmSocialEvents.length > 0
                ? 'border-[color-mix(in_srgb,var(--ui-success)_40%,transparent)] bg-[color-mix(in_srgb,var(--ui-success-soft)_85%,transparent)] text-[var(--ui-success)]'
                : 'border-[var(--surface-border)] bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] text-[var(--muted-text)]'"
            >
              <span class="flex items-center gap-2">
                <span :class="cleanableFarmSocialEvents.length > 0 ? 'i-carbon-pedestrian-child' : 'i-carbon-information'" />
                <template v-if="cleanableFarmSocialEvents.length > 0">
                  农场里有 {{ cleanableFarmSocialEventNames }}，点燃或清理后才会消失；同类道具同时在场的数量有上限。
                </template>
                <template v-else>
                  农场里暂未检测到已放置的互动道具（烟花 / 小兔子 / 大葱等），清理后才会腾出名额继续放置。
                </template>
              </span>
              <BaseButton variant="secondary" size="sm" :loading="interactionUsePending" :disabled="!currentAccountConnected" @click="cleanFarmSocialItems">
                {{ cleanableFarmSocialEvents.length > 0 ? '立即清理' : '检查并清理' }}
              </BaseButton>
            </div>
            <FarmScene
              v-if="landView === 'scene'"
              :lands="lands"
              :selected-id="detailBubbleOpen ? detailLandId : null"
              @open="selecting ? toggleLand($event) : openLandBubble($event)"
            />
            <div
              v-else
              ref="gridEl"
              class="farm-grid"
              :class="{ 'is-selecting': selecting, 'farm-grid--compact': landView === 'compact' }"
              :style="{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }"
            >
              <LandCard
                v-for="land in lands"
                :key="land.id"
                :land="land"
                :compact="landView === 'compact'"
                openable
                :selectable="selecting"
                :selected="isLandSelected(land)"
                :selection-disabled="!canSelectLand(land)"
                :selection-label="selectReason(land)"
                @open="openLandBubble($event)"
                @select="toggleLand(land)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <LandDetailModal
      :land="modalLand"
      :player="status?.status"
      :connected="currentAccountConnected"
      @close="closeLandDetail"
    />

    <LandCropBubble
      :land="detailBubbleOpen ? detailLand : null"
      :anchor="bubbleAnchor"
      :pending="detailActionPending"
      @close="closeLandDetail"
      @fertilize="handleDetailFertilize"
      @remove="handleDetailRemove"
      @details="openLandDetailsFromBubble"
    />

    <ConfirmModal
      :show="pendingRipenAll !== null"
      title="催熟全部 · 消耗预览"
      :is-alert="!pendingRipenAll?.preview.sufficient || !pendingRipenAll?.preview.targetCount"
      :confirm-text="pendingRipenAll?.preview.sufficient && pendingRipenAll?.preview.targetCount ? '确认催熟' : '关闭'"
      @confirm="pendingRipenAll?.preview.sufficient && pendingRipenAll?.preview.targetCount ? executeRipenAll() : pendingRipenAll = null"
      @cancel="pendingRipenAll = null"
      @close="pendingRipenAll = null"
    >
      <template v-if="pendingRipenAll">
        <p class="mb-3">
          本次可催熟 {{ pendingRipenAll.preview.targetCount }} 块作物（普通肥一次，再连续施有机肥至成熟）
        </p>
        <div class="ripen-preview-grid">
          <span>化肥</span><span>预计消耗</span><span>当前剩余</span>
          <template v-for="kind in (['normal', 'organic'] as const)" :key="kind">
            <span class="inline-flex items-center gap-1">
              <img :src="`/game-config/resource-icons/fertilizer-${kind}.png`" alt="" class="h-5 w-5 object-contain">
              {{ kind === 'normal' ? '普通' : '有机' }}
            </span>
            <strong>{{ fertilizerHours(pendingRipenAll.preview.cost[kind]) }} 小时</strong>
            <span :class="{ 'text-[var(--ui-danger)]': pendingRipenAll.preview.inventory[kind] < pendingRipenAll.preview.cost[kind] }">
              {{ fertilizerHours(pendingRipenAll.preview.inventory[kind]) }} 小时
            </span>
          </template>
        </div>
        <p v-if="!pendingRipenAll.preview.sufficient" class="mt-3 text-[var(--ui-danger)]">
          化肥不足，无法催熟全部
        </p>
        <div v-if="pendingRipenAll.preview.skipped.length" class="mt-3 max-h-32 overflow-y-auto text-left text-xs">
          <p v-for="item in pendingRipenAll.preview.skipped" :key="item.landId">
            #{{ item.landId }} 已跳过：{{ item.reason }}
          </p>
        </div>
      </template>
    </ConfirmModal>
    <ConfirmModal
      :show="confirmVisible"
      :title="confirmConfig.title"
      :message="confirmConfig.message"
      @confirm="executeOperate"
      @cancel="confirmVisible = false"
    />

    <ConfirmModal
      :show="interactionConfirmVisible"
      title="确认使用互动道具"
      :message="interactionConfirmMessage"
      :loading="interactionUsePending"
      @confirm="executeUseInteractionItem"
      @cancel="interactionConfirmVisible = false"
    />

    <ConfirmModal
      :show="placementConfirmVisible"
      title="确认放置道具"
      :message="placementConfirmMessage"
      :loading="interactionUsePending"
      confirm-text="放置"
      @confirm="executePlacePlacementItem"
      @cancel="placementConfirmVisible = false"
    >
      <label class="placement-clean-option">
        <BaseCheckbox v-model="placementCleanExisting" :disabled="interactionUsePending" />
        <span>放置前先点燃/清理农场里已放置的互动道具</span>
      </label>
    </ConfirmModal>
  </div>
</template>

<style scoped>
.farm-grid {
  display: grid;
  gap: 12px;
}

/* 土地展示方案切换：标准 / 紧凑 / 场景 */
.land-view-switch {
  display: inline-flex;
  flex: none;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.land-view-switch button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  color: var(--ui-muted);
  background: transparent;
  font-size: var(--text-caption, 12px);
  font-weight: var(--fw-600);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    color 0.15s ease,
    background 0.15s ease;
}

.land-view-switch button:hover {
  color: var(--ui-ink);
}

.land-view-switch button:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ui-primary) 60%, transparent);
  outline-offset: 1px;
}

.land-view-switch button[aria-pressed='true'] {
  color: #fff;
  background: var(--theme-primary);
  box-shadow: 0 1px 2px rgba(45, 66, 52, 0.18);
}

@media (max-width: 639px) {
  .land-view-switch button {
    padding: 0 7px;
  }

  .land-view-switch button > span:last-child {
    display: none;
  }
}

.farm-grid.is-selecting {
  padding-bottom: 8px;
}

.farm-selection-setup {
  display: grid;
  gap: 12px;
  margin-bottom: 12px;
}

.farm-selection-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.farm-mode-switch {
  display: grid;
  width: min(320px, 100%);
  min-width: 0;
  flex: 0 1 320px;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.farm-mode-switch button {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 6px;
  border-radius: 9px;
  color: var(--ui-muted);
  font-size: var(--text-footnote, 13px);
  line-height: 18px;
  white-space: nowrap;
}

.farm-mode-switch button[aria-pressed='true'] {
  color: var(--ui-primary);
  background: var(--ui-surface-strong);
  box-shadow: 0 1px 4px rgba(32, 58, 43, 0.08);
  font-weight: var(--fw-650);
}

.farm-mode-switch button:focus-visible,
.farm-selectbar__links button:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.farm-item-picker {
  display: grid;
  max-width: 420px;
  gap: 8px;
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  line-height: 1.6;
}

.farm-item-picker :deep(.n-base-selection) {
  --n-placeholder-color: var(--ui-muted) !important;
  --n-placeholder-color-disabled: var(--ui-muted) !important;
}

.farm-item-picker p {
  margin: 0;
}

.farm-item-error {
  color: var(--ui-warning);
}

.farm-item-hint {
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  line-height: 1.5;
}

.farm-item-error button {
  margin-left: 8px;
  color: var(--ui-primary);
}

.farm-selectbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  margin-left: auto;
}

.farm-selectbar__info {
  display: flex;
  min-width: 0;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--ui-muted);
  font-size: var(--text-footnote, 13px);
  white-space: nowrap;
}

.farm-selectbar__info b {
  color: var(--ui-ink);
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
}

.farm-selectbar__coverage {
  font-size: var(--text-caption, 12px);
}

.farm-selectbar__links {
  display: inline-flex;
  flex: none;
  gap: 14px;
}

.farm-selectbar__links button {
  color: var(--ui-primary);
  font-size: var(--text-caption, 12px);
}

.farm-mode-switch button:disabled,
.farm-selectbar__links button:disabled {
  color: var(--ui-subtle);
  cursor: not-allowed;
}

.farm-selectbar :deep(.n-button) {
  min-width: 150px;
  height: 36px;
  flex: none;
  border-radius: 10px;
}

.farm-selectbar__total {
  margin-left: 10px;
  padding-left: 10px;
  border-left: 1px solid rgba(255, 255, 255, 0.35);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1023px) {
  .farm-selection-row {
    display: block;
  }

  .farm-mode-switch {
    width: min(360px, 100%);
  }

  .farm-selectbar {
    position: fixed;
    z-index: 30;
    right: 12px;
    bottom: calc(88px + env(safe-area-inset-bottom));
    left: 12px;
    flex-direction: column;
    align-items: stretch;
    margin: 0;
    padding: 12px 14px;
    border: 1px solid var(--ui-border);
    border-radius: 14px;
    background: var(--ui-surface-strong);
    box-shadow: var(--ui-shadow-lg);
  }

  .farm-grid.is-selecting {
    padding-bottom: 110px;
  }
}

@media (max-width: 479px) {
  .farm-mode-switch {
    width: 100%;
  }

  .farm-mode-switch button > span {
    display: none;
  }
}

.farm-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  font-size: var(--text-footnote, 13px);
}

.farm-summary__states {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.farm-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px 3px 8px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-variant-numeric: tabular-nums;
}

.farm-state b {
  margin-left: 2px;
  color: var(--ui-ink);
  font-weight: var(--fw-650);
}

.farm-state.is-zero {
  opacity: 0.65;
}

.farm-summary__career {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}

.farm-summary__career-toggle {
  display: none;
  align-items: center;
  gap: 4px;
  color: var(--ui-muted);
}

@media (max-width: 639px) {
  .farm-summary__career {
    display: none;
  }

  .farm-summary__career-toggle {
    display: inline-flex;
  }
}

.ripen-progress {
  margin: 6px 0 0;
  font-size: var(--text-caption, 12px);
  opacity: 0.7;
}

.ripen-preview-grid {
  display: grid;
  grid-template-columns: auto 1fr 1fr;
  gap: 6px 12px;
  align-items: center;
  font-variant-numeric: tabular-nums;
}

.farm-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.farm-next-harvest {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 12px 16px 0;
  padding: 8px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-success) 24%, transparent);
  border-radius: var(--ui-radius-control);
  background: var(--ui-success-soft);
  color: var(--theme-text);
}
.farm-next-harvest__icon {
  flex: none;
  font-size: var(--text-title, 20px);
  color: var(--ui-success);
}
.farm-next-harvest__main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  font-size: var(--text-footnote, 13px);
}
.farm-next-harvest__label {
  flex: none;
  font-weight: 650;
}
.farm-next-harvest__label time {
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
}
.farm-next-harvest__crop {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted-text);
}
.farm-next-harvest__time {
  flex: none;
  font-family: var(--ui-font-mono);
  font-size: var(--text-headline, 17px);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.farm-actions .farm-remove-all {
  border-color: color-mix(in srgb, var(--ui-danger) 40%, transparent) !important;
  background: var(--ui-danger-soft) !important;
  color: var(--ui-danger) !important;
}

/* 自动刷新控件独占一行：始终完整可见，不与标题/按钮争宽度 */
.farm-auto-refresh {
  display: flex;
  flex: 1 0 100%;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.farm-auto-refresh__label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  white-space: nowrap;
}

.farm-mobile-actions {
  display: none;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

@media (max-width: 479px) {
  .farm-heading {
    gap: 6px;
  }

  .farm-heading h3 {
    flex: none;
    font-size: var(--text-body, 16px);
    white-space: nowrap;
  }

  .farm-mobile-actions {
    display: flex;
  }

  .farm-actions,
  .farm-summary {
    display: none;
  }
}

.farm-actions :deep(.n-button) {
  width: 100%;
}

.farm-actions :deep(.n-button__content) {
  gap: 4px;
}

@media (min-width: 480px) {
  .farm-head.is-selecting {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }

  .farm-actions.is-selecting {
    display: flex;
    justify-content: flex-end;
  }
}

@media (min-width: 640px) {
  .farm-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  .farm-actions :deep(.n-button) {
    width: auto;
  }
}

.placement-clean-option {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  font-size: var(--text-footnote, 13px);
  line-height: 1.5;
  color: var(--n-text-color-3);
  cursor: pointer;
}
</style>
