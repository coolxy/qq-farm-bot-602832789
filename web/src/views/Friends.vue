<script setup lang="ts">
import type { PageTabOption } from '@/components/PageTabs.vue'
import type { FriendInteractionItemDto, FriendInteractionResultDto, WatchlistFriend } from '@/stores/friend'
import { useIntervalFn } from '@vueuse/core'
import { NCard } from 'naive-ui/es/card'
import { NDropdown } from 'naive-ui/es/dropdown'
import { NModal } from 'naive-ui/es/modal'
import { NPagination } from 'naive-ui/es/pagination'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getApiErrorMessage } from '@/api'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'
import CloseFriendPanel from '@/components/CloseFriendPanel.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import FriendCheatPanel from '@/components/friends/FriendCheatPanel.vue'
import FriendItemsPanel from '@/components/friends/FriendItems.vue'
import LandCard from '@/components/LandCard.vue'
import PageTabs from '@/components/PageTabs.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import EmptyFilterHints from '@/components/ui/EmptyFilterHints.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import FarmPageHeader from '@/components/ui/FarmPageHeader.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import RetryState from '@/components/ui/RetryState.vue'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { interactionItemTargetReason } from '@/utils/interaction-item-rules'

const accountStore = useAccountStore()
const friendStore = useFriendStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)
const {
  friends,
  loading,
  friendsListState,
  friendsError,
  friendLands,
  friendLandsLoading,
  friendLandsError,
  friendLandsLoaded,
  friendCareer,
  blacklist,
  interactRecords,
  interactLoading,
  interactError,
  interactionItems,
  interactionItemsLoading,
  interactionItemsError,
  interactionUsePending,
  interactionUseError,
  knownFriendGids,
  knownFriendSettings,
  knownFriendSettingsLoading,
  knownFriendSettingsSaving,
  watchlistFriends,
  watchlistSavingGid,
  watchlistError,
  watchlistMeta,
  watchlistNotify,
} = storeToRefs(friendStore)
const isQqAccount = computed(() => {
  const acc = currentAccount.value
  if (!acc)
    return false
  const platform = String(acc.platform || 'qq').toLowerCase()
  return platform === 'qq'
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
const friendDataLoadScope = computed(() => (
  currentAccountRunning.value ? String(currentAccountId.value || '') : ''
))

const knownFriendGidCount = computed(() => knownFriendGids.value.length)
const knownFriendGidSet = computed(() => new Set(knownFriendGids.value.map(Number)))
const friendGidSet = computed(() => new Set(friends.value.map(f => Number(f.gid))))
const watchlistGidSet = computed(() => new Set(watchlistFriends.value.map(item => Number(item.gid))))
const watchlistByGid = computed(() => new Map(watchlistFriends.value.map(item => [Number(item.gid), item])))
const blacklistGidSet = computed(() => new Set(blacklist.value.map(item => Number(item.gid))))

// 重点名单管理块条目：名称/头像由后端本地构建返回空值，这里与已加载好友列表
// 拼接补齐；好友列表为空或账号停止时只显示 GID，操作（恢复/移出）不受影响。
const watchlistManageItems = computed(() =>
  watchlistFriends.value.map((item: WatchlistFriend) => {
    const gid = Number(item.gid)
    const known = friends.value.find(friend => Number(friend.gid) === gid)
    return {
      gid,
      name: String(item.name || known?.name || known?.remark || ''),
      avatarUrl: String(item.avatarUrl || (known ? getFriendAvatar(known) : '')),
      paused: item.paused === true,
      pausedAt: Number(item.pausedAt) || 0,
      trailingFailures: Number(item.trailingFailures) || 0,
    }
  }),
)

// 意图通知三态：已生效（Worker 已消费）/ 待应用（账号真实运行中）/
// 待运行（账号停止，启动后自动应用）。文案以账号实际运行状态为准；
// notifyAttempted 只表示「尝试过通知」这一事实，不代理运行态，
// 也不代表已送达或已被消费 —— 消费进度只看 meta.consumedOpSeq。
const watchlistNotifyText = computed(() => {
  if (!watchlistNotify.value.saved)
    return ''
  const meta = watchlistMeta.value
  if (meta.opSeq > 0 && meta.consumedOpSeq >= meta.opSeq)
    return '已生效'
  return currentAccountRunning.value
    ? '已保存，等待运行中的账号应用'
    : '已保存（账号未运行，启动后自动应用）'
})
const showGidListModal = ref(false)
const gidSearchKeyword = ref('')

const filteredKnownFriendGids = computed(() => {
  const keyword = gidSearchKeyword.value.trim().toLowerCase()
  const list = knownFriendGids.value.map(gid => ({
    gid: Number(gid),
    synced: friendGidSet.value.has(Number(gid)),
  }))
  if (!keyword)
    return list
  return list.filter(item => String(item.gid).includes(keyword))
})

const syncedGidCount = computed(() => filteredKnownFriendGids.value.filter(item => item.synced).length)
const unsyncedGidCount = computed(() => filteredKnownFriendGids.value.filter(item => !item.synced).length)
const canRemoveUnsynced = computed(() => !loading.value && ['ready', 'partial'].includes(friendsListState.value))
const friendListNotice = computed(() => {
  if (friendsListState.value === 'error')
    return `好友详情读取失败：${friendsError.value}。已导入的 GID 和已有详情保留。`
  if (friendsListState.value === 'partial') {
    return isQqAccount.value
      ? '部分好友详情暂未返回。游戏漏回的好友会在 30 分钟后补查一次，仍未返回就暂停巡查。重新登录或手动刷新好友列表后再查。'
      : '部分好友详情暂未返回，已保留现有名单。'
  }
  return ''
})

async function handleRemoveGidFromList(gid: number) {
  if (!currentAccountId.value)
    return
  await friendStore.removeKnownFriendGid(currentAccountId.value, gid)
}

function handleRemoveUnsyncedGids() {
  const accountId = currentAccountId.value
  if (!accountId || !canRemoveUnsynced.value)
    return
  const unsyncedGids = filteredKnownFriendGids.value.filter(item => !item.synced).map(item => item.gid)
  if (unsyncedGids.length === 0) {
    toast.info('没有需要删除的未同步 GID')
    return
  }
  confirmAction(`确定从已导入的名单移除这 ${unsyncedGids.length} 个未返回详情的 GID 吗？`, async () => {
    if (accountId !== currentAccountId.value || !canRemoveUnsynced.value)
      return
    const remaining = unsyncedGids.filter(gid => !friendGidSet.value.has(gid))
    const result = await friendStore.removeUnsyncedKnownFriendGids(accountId, remaining)
    if (result.ok && result.removedCount > 0)
      toast.success(`已删除 ${result.removedCount} 个未同步的 GID`)
  })
}

function openGidListModal() {
  gidSearchKeyword.value = ''
  showGidListModal.value = true
}

const TABS = [
  { key: 'friends', label: '好友列表', icon: 'i-carbon-user-multiple' },
  { key: 'blacklist', label: '好友黑名单', icon: 'i-carbon-rule-cancelled' },
  { key: 'visitors', label: '最近访客', icon: 'i-carbon-recently-viewed' },
  { key: 'cheat', label: '外挂检测', icon: 'i-carbon-warning-alt' },
  { key: 'closefriends', label: '密友', icon: 'i-carbon-friendship' },
] as const

type TabKey = typeof TABS[number]['key']

const pageTabs = computed<PageTabOption<TabKey>[]>(() => TABS.map(tab => ({
  value: tab.key,
  label: tab.label,
  icon: tab.icon,
  badge: tab.key === 'blacklist' && blacklist.value.length > 0 ? blacklist.value.length : undefined,
})))

const activeTab = ref<TabKey>('friends')
const friendsLoadedAccount = ref('')
const blacklistLoadedAccount = ref('')
const interactRecordsLoadedAccount = ref('')

function setActiveTab(value: string) {
  if (TABS.some(tab => tab.key === value)) {
    activeTab.value = value as TabKey
    loadTabData()
  }
}

const showConfirm = ref(false)
const confirmMessage = ref('')
const confirmLoading = ref(false)
const pendingAction = ref<(() => Promise<any>) | null>(null)
const avatarErrorKeys = ref<Set<string>>(new Set())
const searchKeyword = ref('')
const localKnownFriendGidSyncCooldownSec = ref<number | string>('')
const localFriendsListCacheTtlSec = ref<number | string>('')
const settingsBusy = computed(() => !knownFriendSettings.value || knownFriendSettingsLoading.value || knownFriendSettingsSaving.value)
const settingsChanged = computed(() => knownFriendSettings.value && (
  localKnownFriendGidSyncCooldownSec.value !== knownFriendSettings.value.knownFriendGidSyncCooldownSec
  || localFriendsListCacheTtlSec.value !== knownFriendSettings.value.friendsListCacheTtlSec
))
const showBatchAddGidModal = ref(false)
const batchGidInput = ref('')
const interactFilter = ref('all')
const interactFilters = [
  { key: 'all', label: '全部' },
  { key: 'steal', label: '偷菜' },
  { key: 'help', label: '帮忙' },
  { key: 'bad', label: '捣乱' },
]

function confirmAction(msg: string, action: () => Promise<any>) {
  confirmMessage.value = msg
  pendingAction.value = action
  showConfirm.value = true
}

async function onConfirm() {
  if (pendingAction.value) {
    try {
      confirmLoading.value = true
      await pendingAction.value()
    }
    catch (e: any) {
      toast.error(getApiErrorMessage(e, '操作失败'))
    }
    finally {
      confirmLoading.value = false
      pendingAction.value = null
      showConfirm.value = false
    }
  }
  else {
    showConfirm.value = false
  }
}

const expandedFriends = ref<Set<string>>(new Set())
/** 每个好友土地读取失败了几轮，用来给失败态的重试组件重置自动重试。 */
const friendLandsAttempt = ref<Record<string, number>>({})
const selectedInteractionItemId = ref('')
const selectedInteractionLandIds = ref<Record<string, string[]>>({})
const lastInteractionResults = ref<Record<string, FriendInteractionResultDto[]>>({})
const currentPage = ref(1)
const pageSize = 25
const route = useRoute()

const selectedInteractionItem = computed<FriendInteractionItemDto | null>(() => {
  return interactionItems.value.find(item => String(item.itemId) === selectedInteractionItemId.value) || null
})

const sortedFriends = computed(() => {
  return [...friends.value].sort((a: any, b: any) => {
    const levelA = Number(a?.level || 0)
    const levelB = Number(b?.level || 0)
    return levelB - levelA
  })
})

const filteredFriends = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  const list = sortedFriends.value
  if (!keyword)
    return list

  return list.filter((friend: any) => {
    const name = String(friend?.name || '').toLowerCase()
    const gid = String(friend?.gid || '')
    const uin = String(friend?.uin || '')
    return name.includes(keyword) || gid.includes(keyword) || uin.includes(keyword)
  })
})

// 重点名单分组视图：与 evolution 版一致的「好友 / 可偷 / 可帮忙 / 重点」四个分组。
// 重点分组按重点名单独立成组；黑名单好友仍可从全部与重点名单管理看到，
// 但不计入可偷 / 可帮忙这类可互动目标。
const focusFilters = [
  { key: 'all', label: '好友', icon: 'i-carbon-user-multiple' },
  { key: 'steal', label: '可偷', icon: 'i-carbon-crop-growth' },
  { key: 'help', label: '可帮忙', icon: 'i-carbon-rain-drop' },
  { key: 'watch', label: '重点', icon: 'i-carbon-star' },
] as const
type FocusFilter = typeof focusFilters[number]['key']
const focusFilter = ref<FocusFilter>('all')

const friendGroups = computed(() => {
  const result = { all: filteredFriends.value, steal: [] as any[], help: [] as any[], watch: [] as any[] }
  for (const friend of filteredFriends.value) {
    const gid = Number(friend.gid)
    if (watchlistGidSet.value.has(gid))
      result.watch.push(friend)
    if (blacklistGidSet.value.has(gid))
      continue
    const plant = friend.plant
    if (Number(plant?.stealNum) > 0)
      result.steal.push(friend)
    if (Number(plant?.dryNum) > 0 || Number(plant?.weedNum) > 0 || Number(plant?.insectNum) > 0)
      result.help.push(friend)
  }
  return result
})

const focusFilteredFriends = computed(() => friendGroups.value[focusFilter.value])

/**
 * 当前分组为空时给几条「放宽后能出多少」的候选（Lucian #092）。
 * 只列真正能出人的分组；全部分组自己就是最宽的一条，不算候选。
 */
const emptyFilterHints = computed(() => {
  const groups = friendGroups.value
  // 当前不是「好友」时，最直接的一步是切回全部
  if (focusFilter.value !== 'all') {
    return groups.all.length
      ? [{ key: 'all', label: '看全部好友', count: groups.all.length }]
      : []
  }
  // 已经在「好友」还空着，就给出其它分组里确实有人的那几条
  return focusFilters
    .filter(item => item.key !== 'all' && (groups[item.key as FocusFilter] || []).length > 0)
    .map(item => ({
      key: item.key,
      label: `只看「${item.label}」`,
      count: groups[item.key as FocusFilter].length,
    }))
})

const totalPages = computed(() => Math.ceil(focusFilteredFriends.value.length / pageSize) || 1)

const paginatedFriends = computed(() => {
  const start = (currentPage.value - 1) * pageSize
  const end = start + pageSize
  return focusFilteredFriends.value.slice(start, end)
})

// 好友上场宠物徽标：后端按天缓存，进好友农场时顺手更新，另有每日同步补齐，展示不触发任何请求
const PET_BADGE_CLASSES: Record<string, string> = {
  protect: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
  other: 'bg-[var(--ui-blue-soft)] text-[var(--ui-blue)]',
  none: 'bg-[var(--surface-2)] text-[var(--muted-text)]',
  unknown: 'bg-[var(--surface-2)] text-[var(--muted-text)]',
}

function buildFriendPetBadge(friend: any) {
  const state = String(friend?.petState || 'unknown')
  const name = String(friend?.pet?.name || '').trim()
  const image = String(friend?.pet?.image || '')
  const badgeClass = PET_BADGE_CLASSES[state] || PET_BADGE_CLASSES.unknown
  if (state === 'protect')
    return { state, text: name || '护主犬', title: '看家宠物：护主犬（经验满仍会帮忙）', image, class: badgeClass }
  if (state === 'other')
    return { state, text: name || '未知宠物', title: `看家宠物：${name || '未知'}`, image, class: badgeClass }
  if (state === 'none')
    return { state, text: '无宠物', title: '今天已确认：好友没有上场看家宠物', image: '', class: badgeClass }
  return { state, text: '宠物待确认', title: '今天还没进过这位好友的农场，宠物信息由每日同步补齐', image: '', class: badgeClass }
}

const friendPetBadges = computed(() => {
  const map: Record<string, ReturnType<typeof buildFriendPetBadge>> = {}
  for (const friend of friends.value)
    map[String(friend?.gid ?? '')] = buildFriendPetBadge(friend)
  return map
})

function friendPetBadge(friend: any) {
  return friendPetBadges.value[String(friend?.gid ?? '')] || buildFriendPetBadge(friend)
}

watch(searchKeyword, () => {
  currentPage.value = 1
})

// 切换分组后回到第一页：分组数量不同，停在旧页会看到空白列表。
watch(focusFilter, () => {
  currentPage.value = 1
})

// 切号或好友同步后数量可能骤降，totalPages 缩了但 currentPage 还停在旧页，
// slice 越界返回空数组，列表一片空白且没有「无数据」提示。
watch(totalPages, (pages) => {
  currentPage.value = Math.min(currentPage.value, pages)
})

const filteredInteractRecords = computed(() => {
  if (interactFilter.value === 'all')
    return interactRecords.value

  const actionTypeMap: Record<string, number> = {
    steal: 1,
    help: 2,
    bad: 3,
  }
  const targetActionType = actionTypeMap[interactFilter.value] || 0
  return interactRecords.value.filter((record: any) => Number(record?.actionType) === targetActionType)
})

const visibleInteractRecords = computed(() => filteredInteractRecords.value.slice(0, 50))

function friendKey(friendId: unknown) {
  return String(friendId || '')
}

function interactionSelectionKey(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  return `${String(itemId || '')}:${friendKey(friendId)}`
}

function toggleInteractionItem(itemId: unknown) {
  const nextItemId = String(itemId || '')
  selectedInteractionItemId.value = selectedInteractionItemId.value === nextItemId ? '' : nextItemId
}

function selectedInteractionIds(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  return selectedInteractionLandIds.value[interactionSelectionKey(friendId, itemId)] || []
}

function usedInteractionIdSet(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  if (!currentAccountId.value || !itemId)
    return new Set<string>()
  return new Set(friendStore.getInteractionUsedLandIds(currentAccountId.value, itemId, friendKey(friendId)))
}

function hasConfirmedInteractionEffect(land: any, itemId: unknown = selectedInteractionItemId.value) {
  const normalizedItemId = String(itemId || '')
  return !!normalizedItemId && (Array.isArray(land?.interactionEffects) ? land.interactionEffects : [])
    .some((effect: any) => effect?.confirmed && String(effect?.itemId || '') === normalizedItemId)
}

function isInteractionLandCandidate(land: any) {
  if (selectedInteractionItem.value?.targetKind === 'farm')
    return false
  return !!selectedInteractionItem.value
    && !interactionItemTargetReason(selectedInteractionItem.value.itemId, land)
}

function isInteractionLandSelected(friendId: unknown, land: any) {
  return selectedInteractionIds(friendId).includes(String(land?.id || ''))
}

function isInteractionLandDisabled(friendId: unknown, land: any) {
  const item = selectedInteractionItem.value
  return !item
    || item.count < 1
    || interactionUsePending.value
    || !isInteractionLandCandidate(land)
    || hasConfirmedInteractionEffect(land, item.itemId)
    || usedInteractionIdSet(friendId, item.itemId).has(String(land?.id || ''))
}

function interactionLandSelectionLabel(friendId: unknown, land: any) {
  const landId = String(land?.id || '')
  if (hasConfirmedInteractionEffect(land))
    return '已生效'
  if (usedInteractionIdSet(friendId).has(landId))
    return '本次已用'
  return selectedInteractionItem.value
    ? interactionItemTargetReason(selectedInteractionItem.value.itemId, land)
    : ''
}

function setSelectedInteractionIds(friendId: unknown, ids: string[], itemId: unknown = selectedInteractionItemId.value) {
  const key = interactionSelectionKey(friendId, itemId)
  selectedInteractionLandIds.value = {
    ...selectedInteractionLandIds.value,
    [key]: [...new Set(ids.map(String))].sort((left, right) => Number(left) - Number(right)),
  }
}

function toggleInteractionLand(friendId: unknown, land: any) {
  const item = selectedInteractionItem.value
  if (!item || isInteractionLandDisabled(friendId, land))
    return
  const landId = String(land?.id || '')
  const next = new Set(selectedInteractionIds(friendId, item.itemId))
  if (next.has(landId)) {
    next.delete(landId)
  }
  else {
    if (next.size >= item.count) {
      toast.info(`当前只有 ${item.count} 个${item.name}`)
      return
    }
    next.add(landId)
  }
  setSelectedInteractionIds(friendId, [...next], item.itemId)
}

function selectAllInteractionLands(friendId: unknown) {
  const item = selectedInteractionItem.value
  if (!item)
    return
  const key = friendKey(friendId)
  const used = usedInteractionIdSet(key, item.itemId)
  const candidates = (friendLands.value[key] || [])
    .filter(land => isInteractionLandCandidate(land) && !hasConfirmedInteractionEffect(land, item.itemId) && !used.has(String(land.id)))
    .sort((left, right) => Number(left.id) - Number(right.id))
    .slice(0, item.count)
    .map(land => String(land.id))
  setSelectedInteractionIds(key, candidates, item.itemId)
}

function requestUseInteractionItem(friend: any) {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  if (!accountId || !item)
    return
  const key = friendKey(friend?.gid)
  const landIds = selectedInteractionIds(key, item.itemId)
  if (landIds.length === 0)
    return
  const friendName = String(friend?.name || `GID ${key}`)
  const saleConditionWarning = item.saleConditionSatisfiedCount > 0
    ? `该道具库存中有 ${item.saleConditionSatisfiedCount} 个已满足游戏配置的出售条件，可能已过活动或有效期，`
    : ''
  confirmAction(
    `${saleConditionWarning}将在 ${friendName} 的 ${landIds.length} 块土地上按编号依次使用“${item.name}”。若期间作物状态发生变化，部分地块可能使用失败；是否继续？`,
    async () => {
      const result = await friendStore.useInteractionItemBatch(accountId, key, item.itemId, landIds)
      if (!result)
        throw new Error(interactionUseError.value || `${item.name}使用失败`)
      lastInteractionResults.value = {
        ...lastInteractionResults.value,
        [interactionSelectionKey(key, item.itemId)]: result.results || [],
      }
      const used = new Set(result.usedLandIds || [])
      setSelectedInteractionIds(key, landIds.filter(landId => !used.has(landId)), item.itemId)
      const successCount = Number(result.successCount || 0)
      const failureCount = Number(result.failureCount || 0)
      if (successCount > 0 && failureCount === 0)
        toast.success(result.message || `已按顺序使用 ${successCount} 个${item.name}`)
      else if (successCount > 0)
        toast.warning(result.message || `成功 ${successCount} 块，跳过 ${failureCount} 块`)
      else
        toast.warning(result.message || `所选地块当前均不可使用${item.name}`)
      return result
    },
  )
}

function interactionFailures(friendId: unknown) {
  const results = lastInteractionResults.value[interactionSelectionKey(friendId)] || []
  return results.filter(result => !result.ok)
}

async function loadData() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value || activeTab.value !== 'friends' || friendsLoadedAccount.value === accountId)
    return

  friendsLoadedAccount.value = accountId
  avatarErrorKeys.value.clear()
  await Promise.all([friendStore.fetchFriends(accountId), friendStore.fetchWatchlist(accountId)])
}

function loadTabData() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value)
    return

  if (activeTab.value === 'friends') {
    void loadData()
    if (friendsLoadedAccount.value === accountId)
      void friendStore.fetchWatchlist(accountId)
  }
  if (activeTab.value === 'blacklist' && blacklistLoadedAccount.value !== accountId) {
    blacklistLoadedAccount.value = accountId
    void friendStore.fetchBlacklist(accountId)
  }
  if (activeTab.value === 'visitors' && interactRecordsLoadedAccount.value !== accountId) {
    interactRecordsLoadedAccount.value = accountId
    void friendStore.fetchInteractRecords(accountId)
  }
}

function requestUseFarmInteractionItem(friend: any) {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  if (!accountId || !item || item.targetKind !== 'farm' || item.count < 1)
    return
  const key = friendKey(friend?.gid)
  const name = String(friend?.name || `GID ${key}`)
  confirmAction(`确定在 ${name} 的农场放出 1 个“${item.name}”吗？`, async () => {
    const result = await friendStore.useFarmInteractionItem(accountId, key, item.itemId)
    if (!result)
      throw new Error(interactionUseError.value || `${item.name}使用失败`)
    // 服务端业务拒绝（例如好友农场同类道具已达同时在场上限）仍是 HTTP 200，必须看 successCount。
    if (Number(result.successCount) <= 0)
      throw new Error(result.message || `${item.name}使用失败`)
    toast.success(result.message || `已在${name}的农场使用${item.name}`)
    return result
  })
}
useIntervalFn(() => {
  for (const gid of expandedFriends.value) {
    for (const land of friendLands.value[gid] || []) {
      if (land.matureInSec > 0)
        land.matureInSec--
    }
  }
}, 1000)

watch(currentAccountId, () => {
  expandedFriends.value.clear()
  selectedInteractionItemId.value = ''
  selectedInteractionLandIds.value = {}
  lastInteractionResults.value = {}
  friendsLoadedAccount.value = ''
  blacklistLoadedAccount.value = ''
  interactRecordsLoadedAccount.value = ''
  showGidListModal.value = false
  showBatchAddGidModal.value = false
  batchGidInput.value = ''
  friendStore.resetInteractionState()
  friendStore.resetFriendLandState()
  currentPage.value = 1
})
watch(friendDataLoadScope, (scope) => {
  if (!scope) {
    friendsLoadedAccount.value = ''
    blacklistLoadedAccount.value = ''
    interactRecordsLoadedAccount.value = ''
  }
  void loadData()
  loadTabData()
}, { immediate: true })

watch(interactionItems, (items) => {
  // 天气活动页的「青蛙使坏瓶 / 乌云使坏瓶 / 霹雳引雷瓶」按钮会把道具 id 带在
  // `?interactionItem=5006` 上跳过来。以前这里完全不读这个参数，跳转后还是空选择，
  // 用户得自己在「特殊互动道具」里再点一次。这里优先按 URL 预选，背包里没有才退回空。
  const requestedItemId = String(route.query.interactionItem || '').trim()
  if (requestedItemId && items.some(item => String(item.itemId) === requestedItemId)) {
    selectedInteractionItemId.value = requestedItemId
    return
  }
  if (!items.some(item => String(item.itemId) === selectedInteractionItemId.value))
    selectedInteractionItemId.value = ''
}, { immediate: true })

async function handleRefreshFriends() {
  if (currentAccountId.value)
    await friendStore.fetchFriends(currentAccountId.value, true)
}

async function refreshFriendLands(friendId: unknown) {
  const accountId = currentAccountId.value
  const key = friendKey(friendId)
  if (!accountId || !key || friendLandsLoading.value[key])
    return
  await friendStore.fetchFriendLands(accountId, key)
  // 失败时递增，让重试组件重新开始倒计时；成功则清零
  if (friendLandsError.value[key])
    friendLandsAttempt.value = { ...friendLandsAttempt.value, [key]: (friendLandsAttempt.value[key] || 0) + 1 }
  else
    friendLandsAttempt.value = { ...friendLandsAttempt.value, [key]: 0 }
}

function toggleFriend(friendId: string) {
  const key = friendKey(friendId)
  if (expandedFriends.value.has(key)) {
    expandedFriends.value.delete(key)
    setSelectedInteractionIds(key, [])
  }
  else {
    expandedFriends.value.clear()
    selectedInteractionLandIds.value = {}
    expandedFriends.value.add(key)
    if (currentAccountId.value && currentAccountRunning.value) {
      void Promise.allSettled([
        friendStore.fetchFriendLands(currentAccountId.value, key),
        friendStore.fetchInteractionItems(currentAccountId.value),
      ])
    }
  }
}

async function handleOp(friendId: string, type: string, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return

  const opNames: Record<string, string> = {
    steal: '偷取',
    farming: '一键务农',
    bad: '捣乱',
  }

  if (type === 'bad') {
    confirmAction('确定对好友执行捣乱操作吗?', async () => {
      toast.info('已在捣乱中，间隔较长，请稍后返回好友土地查看')
      friendStore.operate(currentAccountId.value!, friendId, type)
      return { ok: true }
    })
  }
  else {
    confirmAction(`确定对好友执行${opNames[type] || type}操作吗?`, async () => {
      const result = await friendStore.operate(currentAccountId.value!, friendId, type)
      if (result?.ok) {
        toast.success(result.message || `${opNames[type] || type}完成`)
      }
      else {
        toast.error(result?.message || `${opNames[type] || type}失败`)
      }
      return result
    })
  }
}

async function handleToggleBlacklist(friend: any, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return
  await friendStore.toggleBlacklist(currentAccountId.value, Number(friend.gid))
}

async function handleDeleteFriend(friend: any, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return
  const gid = Number(friend?.gid) || 0
  const name = String(friend?.name || `GID:${gid}`).trim()
  confirmAction(
    `确定删除好友 ${name} 吗？这会真正解除游戏好友关系且不可恢复，并加入本地黑名单。之后自动偷菜、帮忙、捣乱和自动同意申请都会跳过该好友。`,
    async () => {
      const result = await friendStore.deleteFriend(currentAccountId.value!, {
        gid,
        name: friend?.name,
        avatarUrl: friend?.avatarUrl,
      })
      if (result?.ok) {
        expandedFriends.value.delete(String(gid))
        toast.success(result.message || `已删除好友: ${name}`)
      }
      else {
        toast.error(result?.message || '删除好友失败')
      }
      return result
    },
  )
}

const FRIEND_ACTION_TAGS = [
  { key: 'stealNum', kind: 'steal', label: '可偷', icon: 'i-carbon-wheat' },
  { key: 'dryNum', kind: 'water', label: '缺水', icon: 'i-carbon-rain-drop' },
  { key: 'weedNum', kind: 'weed', label: '杂草', icon: 'i-carbon-clean' },
  { key: 'insectNum', kind: 'bug', label: '虫害', icon: 'i-carbon-debug' },
] as const

// 只展示有数量的可操作状态，“无操作”不再逐行占位。
function friendActionTags(friend: any) {
  const plant = friend?.plant || {}
  return FRIEND_ACTION_TAGS
    .map(tag => ({ ...tag, count: Number(plant[tag.key]) || 0 }))
    .filter(tag => tag.count > 0)
}

function friendCanSteal(friend: any) {
  return Number(friend?.plant?.stealNum) > 0
}

function friendNeedsCare(friend: any) {
  const plant = friend?.plant || {}
  return Number(plant.dryNum) > 0 || Number(plant.weedNum) > 0 || Number(plant.insectNum) > 0
}

async function handleToggleWatchlist(friend: any, e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  const gid = Number(friend?.gid)
  if (!accountId || !Number.isSafeInteger(gid) || gid <= 0)
    return
  const wasAdded = watchlistGidSet.value.has(gid)
  const ok = await friendStore.toggleWatchlist(accountId, gid)
  if (ok)
    toast.success(wasAdded ? '已移出重点监控' : '已加入重点监控')
  else if (watchlistError.value)
    toast.error(watchlistError.value)
}

async function handleResumeWatchlist(friend: any, event?: Event) {
  event?.stopPropagation()
  const accountId = currentAccountId.value
  const gid = Number(typeof friend === 'object' && friend !== null ? friend.gid : friend)
  if (!accountId || !Number.isSafeInteger(gid) || gid <= 0)
    return
  if (await friendStore.resumeWatchlist(accountId, gid))
    toast.success('已恢复重点监控巡查')
  else if (watchlistError.value)
    toast.error(watchlistError.value)
}

async function handleRemoveWatchlist(gid: number) {
  const accountId = currentAccountId.value
  if (!accountId || !Number.isSafeInteger(gid) || gid <= 0)
    return
  if (!await friendStore.removeWatchlist(accountId, gid) && watchlistError.value)
    toast.error(watchlistError.value)
}

function friendMoreOptions(friend: any) {
  const blocked = blacklistGidSet.value.has(Number(friend.gid))
  const watch = watchlistByGid.value.get(Number(friend.gid))
  const options: any[] = [
    { key: 'blacklist', label: blocked ? '移出黑名单' : '加入黑名单' },
    { key: 'watchlist', label: watch ? '移出重点监控' : '加入重点监控', disabled: watchlistSavingGid.value === Number(friend.gid) },
  ]
  if (watch?.paused)
    options.push({ key: 'watchlist-resume', label: '恢复重点监控巡查', disabled: watchlistSavingGid.value === Number(friend.gid) })
  if (isQqAccount.value && knownFriendGidSet.value.has(Number(friend.gid)))
    options.push({ key: 'unsync', label: '移出同步列表' })
  options.push(
    { type: 'divider', key: 'divider' },
    { key: 'delete', label: '删除好友', disabled: !currentAccountRunning.value, props: { style: 'color: var(--ui-danger)' } },
  )
  return options
}

function handleFriendMore(key: string, friend: any) {
  const event = { stopPropagation() {} } as Event
  if (key === 'blacklist')
    handleToggleBlacklist(friend, event)
  else if (key === 'watchlist')
    handleToggleWatchlist(friend, event)
  else if (key === 'watchlist-resume')
    handleResumeWatchlist(friend, event)
  else if (key === 'unsync')
    handleRemoveKnownFriendGid(friend, event)
  else if (key === 'delete')
    handleDeleteFriend(friend, event)
}

function getFriendLevel(friend: any) {
  const level = Number.parseInt(String(friend?.level ?? ''), 10)
  if (!Number.isFinite(level) || level <= 0)
    return 0
  return level
}

function getFriendGold(friend: any) {
  const gold = Number.parseInt(String(friend?.gold ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return 0
  return gold
}

function formatFriendGold(value: unknown) {
  const gold = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return '0'
  // 标签里用紧凑写法，完整数值放在 title 中。
  if (gold >= 100000000)
    return `${Number((gold / 100000000).toFixed(2))}亿`
  if (gold >= 10000)
    return `${Number((gold / 10000).toFixed(1))}万`
  return gold.toLocaleString('zh-CN')
}

function getFriendAvatar(friend: any) {
  return String(friend?.avatarUrl || friend?.avatar_url || '').trim()
}

function getFriendAvatarKey(friend: any) {
  const key = String(friend?.gid || friend?.uin || '').trim()
  return key || String(friend?.name || '').trim()
}

function canShowFriendAvatar(friend: any) {
  const key = getFriendAvatarKey(friend)
  if (!key)
    return false
  return !!getFriendAvatar(friend) && !avatarErrorKeys.value.has(key)
}

function handleFriendAvatarError(friend: any) {
  const key = getFriendAvatarKey(friend)
  if (!key)
    return
  avatarErrorKeys.value.add(key)
}

async function handleRemoveFromBlacklist(gid: number) {
  if (!currentAccountId.value)
    return
  await friendStore.toggleBlacklist(currentAccountId.value, gid)
}

async function refreshInteractRecords() {
  if (!currentAccountId.value)
    return
  await friendStore.fetchInteractRecords(currentAccountId.value)
}

function getInteractAvatar(record: any) {
  return String(record?.avatarUrl || '').trim()
}

function getInteractAvatarKey(record: any) {
  const key = String(record?.visitorGid || record?.key || record?.nick || '').trim()
  return key ? `interact:${key}` : ''
}

function canShowInteractAvatar(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return false
  return !!getInteractAvatar(record) && !avatarErrorKeys.value.has(key)
}

function handleInteractAvatarError(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return
  avatarErrorKeys.value.add(key)
}

function getInteractBadgeClass(actionType: number) {
  if (Number(actionType) === 1)
    return 'bg-[var(--ui-blue-soft)] text-[var(--ui-blue)]'
  if (Number(actionType) === 2)
    return 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]'
  if (Number(actionType) === 3)
    return 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]'
  return 'bg-[var(--surface-2)] text-[var(--muted-text)]'
}

function formatInteractTime(timestamp: number) {
  const ts = Number(timestamp) || 0
  if (!ts)
    return '--'

  const date = new Date(ts)
  const now = new Date()
  const diff = now.getTime() - date.getTime()
  const minute = 60 * 1000
  const hour = 60 * minute

  if (diff >= 0 && diff < minute)
    return '刚刚'
  if (diff >= minute && diff < hour)
    return `${Math.floor(diff / minute)} 分钟前`

  const sameDay = now.getFullYear() === date.getFullYear()
    && now.getMonth() === date.getMonth()
    && now.getDate() === date.getDate()

  if (sameDay) {
    return `今天 ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  if (now.getFullYear() === date.getFullYear()) {
    return `${date.getMonth() + 1}-${date.getDate()} ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

async function handleRemoveKnownFriendGid(friend: any, e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  if (!accountId)
    return
  const gid = Number(friend?.gid) || 0
  const name = String(friend?.name || `GID ${gid}`).trim()
  confirmAction(
    `确定将 ${name} 移出同步列表吗？后续如果最近访客再次命中，这个 GID 仍可被自动同步回来。`,
    async () => {
      if (currentAccountId.value !== accountId || !await friendStore.removeKnownFriendGid(accountId, gid))
        return
      await refreshFriendsAfterKnownGidChange()
      toast.success(`已移出同步列表: ${name}`)
    },
  )
}

async function refreshFriendsAfterKnownGidChange() {
  if (!currentAccountId.value)
    return
  await friendStore.fetchFriends(currentAccountId.value, true)
}

async function handleSaveKnownFriendSettings() {
  const accountId = currentAccountId.value
  if (!accountId || settingsBusy.value || !settingsChanged.value)
    return
  const cooldownSec = Number(localKnownFriendGidSyncCooldownSec.value)
  const cacheTtlSec = Number(localFriendsListCacheTtlSec.value)
  if (!Number.isInteger(cooldownSec) || cooldownSec < 30 || cooldownSec > 86400) {
    toast.error('访客检测入库冷却须填写 30 至 86400 的整数秒数')
    return
  }
  if (!Number.isInteger(cacheTtlSec) || cacheTtlSec < 10 || cacheTtlSec > 86400) {
    toast.error('好友列表缓存须填写 10 至 86400 的整数秒数')
    return
  }
  const saved = await friendStore.saveKnownFriendSettings(accountId, {
    knownFriendGidSyncCooldownSec: cooldownSec,
    friendsListCacheTtlSec: cacheTtlSec,
  })
  if (saved && currentAccountId.value === accountId) {
    resetSettingsDraft()
    toast.success('设置已保存')
  }
}

function resetSettingsDraft() {
  localKnownFriendGidSyncCooldownSec.value = knownFriendSettings.value?.knownFriendGidSyncCooldownSec ?? ''
  localFriendsListCacheTtlSec.value = knownFriendSettings.value?.friendsListCacheTtlSec ?? ''
}

async function refreshKnownFriendSettings(accountId: string) {
  if (await friendStore.fetchKnownFriendSettings(accountId) && accountId === currentAccountId.value)
    resetSettingsDraft()
}

watch(() => isQqAccount.value ? currentAccountId.value : '', (accountId) => {
  if (accountId)
    void refreshKnownFriendSettings(accountId)
}, { immediate: true })

watch(() => !!knownFriendSettings.value, resetSettingsDraft, { immediate: true })

function parseBatchGids(input: string): number[] {
  const text = String(input || '').trim()
  if (!text)
    return []
  const gids: number[] = []
  const parts = text.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
  for (const part of parts) {
    const num = Number.parseInt(part, 10)
    if (Number.isFinite(num) && num > 0 && !gids.includes(num)) {
      gids.push(num)
    }
  }
  return gids
}

async function handleBatchAddKnownFriendGids() {
  if (!currentAccountId.value)
    return
  const gids = parseBatchGids(batchGidInput.value)
  if (gids.length === 0) {
    toast.error('请输入有效的 GID 列表')
    return
  }
  const result = await friendStore.batchAddKnownFriendGids(currentAccountId.value, gids)
  if (result.ok) {
    batchGidInput.value = ''
    showBatchAddGidModal.value = false
    await refreshFriendsAfterKnownGidChange()
    toast.success(`已批量添加 ${result.addedCount} 个 GID`)
  }
}
</script>

<template>
  <div class="page-stack friends-page">
    <FarmPageHeader title="好友" description="好友、黑名单、访客与密友，都在这里。" icon="i-carbon-user-multiple" />
    <PageTabs :value="activeTab" :tabs="pageTabs" @update:value="setActiveTab" />

    <!-- 密友页签自带概览条与刷新按钮，这里不再渲染空操作栏，否则页签和内容之间会留出整行空白。 -->
    <div v-if="activeTab !== 'closefriends'" class="page-toolbar panel-sticky panel-sticky--page">
      <span class="text-sm text-[var(--muted-text)]">
        <template v-if="activeTab === 'friends'">共 {{ filteredFriends.length }}/{{ friends.length }} 名好友<template v-if="focusFilter !== 'all'"> · {{ focusFilters.find(item => item.key === focusFilter)?.label }} {{ friendGroups[focusFilter].length }} 人</template></template>
        <template v-else-if="activeTab === 'blacklist'">共 {{ blacklist.length }} 人</template>
        <template v-else-if="activeTab === 'visitors'">共 {{ filteredInteractRecords.length }}/{{ interactRecords.length }} 条记录</template>
      </span>
      <div v-if="activeTab === 'friends'" class="page-toolbar__actions friends-toolbar">
        <BaseInput
          v-model="searchKeyword"
          placeholder="搜索好友名称或 GID"
          clearable
          class="friends-search"
        />
        <BaseButton
          variant="secondary"
          :loading="loading"
          :disabled="!currentAccountId || !currentAccountRunning"
          title="刷新好友列表"
          aria-label="刷新好友列表"
          @click="handleRefreshFriends"
        >
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </BaseButton>
      </div>
    </div>

    <ListSkeleton v-if="loading || interactLoading" :rows="6" />

    <EmptyState v-else-if="!currentAccountId" title="请先选择账号" description="添加并选择账号后查看好友" icon="i-carbon-user-avatar" />

    <EmptyState v-else-if="!currentAccountRunning" title="账号未运行" description="启动账号后读取好友列表" icon="i-carbon-connection-signal-off" />

    <template v-else>
      <div v-if="activeTab === 'friends'" class="space-y-4">
        <FriendItemsPanel :key="String(currentAccountId)" :account-id="String(currentAccountId)" />
        <!-- 重点名单管理块（2026-10-07 陈旧名单治理）：配置+暂停镜像本地构建，
             账号停止/好友列表为空时也可加载与操作；暂停只拦普通基线巡田 -->
        <details class="ui-card rounded-2xl px-4 py-3" :open="watchlistManageItems.some(item => item.paused)">
          <summary class="cursor-pointer text-sm">
            <span class="inline-flex flex-wrap items-center gap-2">
              <span class="font-semibold">重点监控管理</span>
              <span class="text-xs text-[var(--muted-text)]">{{ watchlistManageItems.length }} 个目标</span>
              <span
                v-if="watchlistNotifyText"
                class="rounded px-2 py-0.5 text-xs"
                :class="watchlistNotifyText === '已生效'
                  ? 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]'
                  : 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]'"
              >
                {{ watchlistNotifyText }}
              </span>
            </span>
          </summary>

          <div v-if="watchlistManageItems.length === 0" class="mt-3 text-sm text-[var(--muted-text)]">
            暂无重点监控好友；在下方好友列表点"重点"即可添加。
          </div>

          <div v-else class="mt-3 space-y-2">
            <div
              v-for="item in watchlistManageItems"
              :key="item.gid"
              class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-2)] px-3 py-2"
            >
              <div class="min-w-0 flex flex-wrap items-center gap-2">
                <span class="[overflow-wrap:anywhere] min-w-0 text-sm text-[var(--theme-text)] font-medium">
                  {{ item.name || `GID:${item.gid}` }}
                </span>
                <span
                  v-if="item.paused"
                  class="rounded bg-[var(--ui-warning-soft)] px-1.5 py-0.5 text-xs text-[var(--ui-warning)]"
                >
                  基线巡田已暂停（连续被拒 {{ item.trailingFailures }} 次）
                </span>
              </div>
              <div class="flex items-center gap-2">
                <button
                  v-if="item.paused"
                  class="rounded bg-[var(--ui-success-soft)] px-2.5 py-1 text-xs text-[var(--ui-success)] transition hover:bg-[var(--ui-success)]"
                  @click="handleResumeWatchlist(item, $event)"
                >
                  恢复巡田
                </button>
                <button
                  class="rounded bg-[var(--ui-danger-soft)] px-2.5 py-1 text-xs text-[var(--ui-danger)] transition hover:bg-[var(--ui-danger)]"
                  @click="handleRemoveWatchlist(item.gid)"
                >
                  移出名单
                </button>
              </div>
            </div>
          </div>

          <p class="mt-3 text-xs text-[var(--muted-text)]">
            好友删除后连续三次进门被拒才会暂停，且只暂停普通基线巡田；在线、活跃、观察窗、成熟到点与手动操作照常，真实进门成功自动恢复。
          </p>
        </details>

        <form v-if="currentAccountId && isQqAccount" class="mb-4 border farm-card border-[var(--surface-border)] rounded-2xl bg-[var(--surface-1)] p-4 shadow-md" @submit.prevent="handleSaveKnownFriendSettings">
          <div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <div class="flex items-center gap-2">
                <span class="i-carbon-list-checked text-lg text-[var(--ui-warning)]" />
                <h3 class="text-lg text-[var(--theme-text)] font-semibold">
                  QQ 好友自动同步
                </h3>
                <BaseButton variant="text" size="sm" @click="openGidListModal">
                  {{ knownFriendGidCount }} 个 GID
                </BaseButton>
              </div>
              <p class="mt-1 text-sm text-[var(--muted-text)]">
                系统会从最近访客补充 GID。游戏明确提示好友关系失效时，会从扫描名单移除该 GID。
              </p>
            </div>
            <div class="flex shrink-0 gap-2">
              <BaseButton
                variant="primary"
                size="sm"
                :loading="knownFriendSettingsLoading"
                :disabled="knownFriendSettingsSaving"
                @click="refreshKnownFriendSettings(currentAccountId)"
              >
                刷新
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                :loading="knownFriendSettingsSaving"
                type="submit"
                :disabled="settingsBusy || !settingsChanged"
              >
                保存设置
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                @click="showBatchAddGidModal = true"
              >
                批量新增 GID
              </BaseButton>
            </div>
          </div>

          <div class="grid mt-4 gap-3 lg:grid-cols-2">
            <BaseInput
              v-model.number="localKnownFriendGidSyncCooldownSec"
              type="number"
              label="访客检测入库冷却（秒）"
              :min="30"
              :max="86400"
              :disabled="settingsBusy"
            />
            <BaseInput
              v-model.number="localFriendsListCacheTtlSec"
              type="number"
              label="好友列表缓存（秒）"
              :min="10"
              :max="86400"
              :disabled="settingsBusy"
            />
          </div>
        </form>

        <p v-if="friendListNotice" role="status" class="text-sm text-[var(--ui-warning)]">
          {{ friendListNotice }}
        </p>

        <div v-if="friends.length === 0" class="farm-card rounded-2xl bg-[var(--surface-1)] p-8 text-center text-[var(--muted-text)] shadow-md">
          暂无好友或数据加载失败
        </div>

        <template v-else>
          <div v-if="friends.length" class="focus-tabs" role="group" aria-label="按好友摘要筛选">
            <button
              v-for="filter in focusFilters"
              :key="filter.key"
              type="button"
              class="ui-card focus-tab"
              :aria-pressed="focusFilter === filter.key"
              @click="focusFilter = filter.key"
            >
              <span class="focus-icon" :class="filter.key"><span :class="filter.icon" /></span>
              <span>{{ filter.label }}</span>
              <strong>{{ friendGroups[filter.key].length }}</strong>
            </button>
          </div>

          <div
            v-if="focusFilteredFriends.length === 0"
            class="farm-card rounded-2xl bg-[var(--surface-1)] shadow-md"
          >
            <EmptyFilterHints
              v-if="emptyFilterHints.length"
              :title="focusFilter === 'all' ? '没有符合搜索的好友' : '这个分组里还没有人'"
              :description="focusFilter === 'all' ? '换个关键词，或者看看其它分组' : '切到有内容的分组'"
              :hints="emptyFilterHints"
              @pick="key => (focusFilter = key as FocusFilter)"
            />
            <div v-else class="p-8 text-center text-[var(--muted-text)]">
              <template v-if="focusFilter === 'watch'">
                暂无重点监控好友，可在好友列表点「重点监控」加入。
              </template>
              <template v-else-if="focusFilter === 'steal'">
                暂无可偷的好友。
              </template>
              <template v-else-if="focusFilter === 'help'">
                暂无需要帮忙（除草 / 除虫 / 浇水）的好友。
              </template>
              <template v-else>
                当前筛选下没有好友。
              </template>
            </div>
          </div>

          <div
            v-for="friend in paginatedFriends"
            :key="friend.gid"
            class="friend-card"
            :class="{ 'is-expanded': expandedFriends.has(String(friend.gid)), 'is-blocked': blacklistGidSet.has(Number(friend.gid)) }"
          >
            <div
              class="friend-row"
              role="button"
              tabindex="0"
              :aria-expanded="expandedFriends.has(String(friend.gid))"
              :aria-label="`${friend.name}，点击查看土地`"
              @click="toggleFriend(friend.gid)"
              @keydown.enter.self.prevent="toggleFriend(friend.gid)"
              @keydown.space.self.prevent="toggleFriend(friend.gid)"
            >
              <div class="friend-avatar">
                <img
                  v-if="canShowFriendAvatar(friend)"
                  :src="getFriendAvatar(friend)"
                  alt=""
                  loading="lazy"
                  @error="handleFriendAvatarError(friend)"
                >
                <span v-else class="i-carbon-user" />
              </div>

              <div class="friend-main">
                <div class="friend-name-row">
                  <strong class="friend-name" :title="friend.name">{{ friend.name }}</strong>
                  <span class="friend-gid">{{ friend.gid }}</span>
                  <span v-if="blacklistGidSet.has(Number(friend.gid))" class="f-tag f-tag--blocked">已屏蔽</span>
                  <span v-if="watchlistGidSet.has(Number(friend.gid))" class="f-tag f-tag--watchlist" :title="watchlistByGid.get(Number(friend.gid))?.paused ? '普通巡查已暂停，可手动恢复重点监控' : '重点监控中'">
                    <span class="i-carbon-star-filled" />{{ watchlistByGid.get(Number(friend.gid))?.paused ? '重点暂停' : '重点监控' }}
                  </span>
                </div>
                <div class="friend-tags">
                  <span v-if="getFriendLevel(friend) > 0" class="f-tag f-tag--level">Lv.{{ getFriendLevel(friend) }}</span>
                  <span class="f-tag" :class="`f-tag--pet-${friendPetBadge(friend).state}`" :title="friendPetBadge(friend).title">
                    <img v-if="friendPetBadge(friend).image" :src="friendPetBadge(friend).image" alt="" loading="lazy">
                    <span v-else class="i-carbon-dog-walker" />
                    {{ friendPetBadge(friend).state === 'unknown' ? '宠物未知' : friendPetBadge(friend).text }}
                  </span>
                  <span v-if="getFriendGold(friend) > 0" class="f-tag f-tag--gold" :title="`金币 ${getFriendGold(friend).toLocaleString('zh-CN')}`">
                    <span class="i-fas-coins" />{{ formatFriendGold(friend.gold) }}
                  </span>
                  <span
                    v-for="tag in friendActionTags(friend)"
                    :key="tag.kind"
                    class="f-tag"
                    :class="`f-tag--${tag.kind}`"
                  >
                    <span :class="tag.icon" />{{ tag.label }} {{ tag.count }}
                  </span>
                </div>
              </div>

              <div class="friend-actions" @click.stop @keydown.stop>
                <BaseButton :variant="friendCanSteal(friend) ? 'primary' : 'secondary'" size="sm" @click="handleOp(friend.gid, 'steal', $event)">
                  <template #icon>
                    <span class="i-carbon-shopping-bag" />
                  </template>
                  偷取
                </BaseButton>
                <BaseButton :variant="friendNeedsCare(friend) ? 'primary' : 'secondary'" size="sm" @click="handleOp(friend.gid, 'farming', $event)">
                  <template #icon>
                    <span class="i-carbon-sprout" />
                  </template>
                  务农
                </BaseButton>
                <BaseButton variant="secondary" size="sm" @click="handleOp(friend.gid, 'bad', $event)">
                  <template #icon>
                    <span class="i-carbon-debug" />
                  </template>
                  捣乱
                </BaseButton>
                <BaseButton :variant="watchlistGidSet.has(Number(friend.gid)) ? 'warning' : 'secondary'" size="sm" :loading="watchlistSavingGid === Number(friend.gid)" :title="watchlistGidSet.has(Number(friend.gid)) ? '取消重点监控' : '重点监控：更敏感盯梢、成熟优先偷、提前60秒布控'" @click="handleToggleWatchlist(friend, $event)">
                  <template #icon>
                    <span :class="watchlistGidSet.has(Number(friend.gid)) ? 'i-carbon-star-filled' : 'i-carbon-star'" />
                  </template>
                  {{ watchlistGidSet.has(Number(friend.gid)) ? '已重点' : '重点监控' }}
                </BaseButton>
                <NDropdown trigger="click" placement="bottom-end" :options="friendMoreOptions(friend)" @select="(key: string) => handleFriendMore(key, friend)">
                  <BaseButton variant="ghost" size="sm" title="更多操作" aria-label="更多操作" circle>
                    <template #icon>
                      <span class="i-carbon-overflow-menu-horizontal" />
                    </template>
                  </BaseButton>
                </NDropdown>
              </div>

              <span class="friend-chevron i-carbon-chevron-down" aria-hidden="true" />
            </div>

            <div v-if="expandedFriends.has(String(friend.gid))" class="friend-lands">
              <div class="mb-3 flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 text-sm text-[var(--theme-text)] font-semibold">
                  <span class="i-carbon-sprout" />
                  土地详情
                </div>
                <BaseButton variant="secondary" size="sm" :loading="!!friendLandsLoading[friend.gid]" :disabled="!currentAccountId" @click="refreshFriendLands(friend.gid)">
                  <template #icon>
                    <span class="i-carbon-renew" />
                  </template>
                  刷新土地
                </BaseButton>
              </div>
              <div v-if="friendLandsLoading[friend.gid]" class="flex justify-center py-6">
                <div class="i-svg-spinners-90-ring-with-bg text-2xl text-[var(--ui-success)]" />
              </div>
              <RetryState
                v-else-if="friendLandsError[friend.gid]"
                title="土地读取失败"
                :description="friendLandsError[friend.gid]"
                retry-text="重新读取"
                :busy="!!friendLandsLoading[friend.gid]"
                :attempt="friendLandsAttempt[friend.gid] || 0"
                @retry="refreshFriendLands(friend.gid)"
              />
              <EmptyState v-else-if="!friendLandsLoaded[friend.gid]" bare title="尚未读取土地" icon="i-carbon-data-view-alt">
                <BaseButton variant="secondary" size="sm" @click="refreshFriendLands(friend.gid)">
                  读取土地
                </BaseButton>
              </EmptyState>
              <template v-else>
                <div
                  v-if="friendCareer[friend.gid]"
                  class="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-sm"
                >
                  <CareerHarvestSteal :career="friendCareer[friend.gid]" />
                </div>
                <div class="mb-3 border border-[var(--surface-border)] rounded-xl bg-[color-mix(in_srgb,var(--ui-warning-soft)_80%,transparent)] p-3">
                  <div v-if="interactionItemsLoading" class="flex items-center justify-center gap-2 py-2 text-sm text-[var(--ui-warning)]">
                    <span class="i-svg-spinners-90-ring-with-bg" />
                    正在读取特殊互动道具
                  </div>
                  <div v-else-if="interactionItemsError" class="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--ui-danger)]">
                    <span>{{ interactionItemsError }}</span>
                    <BaseButton variant="danger" size="sm" @click="currentAccountId && friendStore.fetchInteractionItems(currentAccountId)">
                      重新读取
                    </BaseButton>
                  </div>
                  <template v-else-if="interactionItems.length > 0">
                    <div class="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                      <div class="min-w-0 flex-1">
                        <div class="mb-2 flex items-center gap-2 text-sm text-[var(--ui-warning)] font-bold">
                          <span class="i-carbon-game-console" />
                          特殊互动道具
                          <span class="text-xs text-[var(--ui-warning)] font-normal">普通种草、放虫仍由“捣乱”自动化处理</span>
                        </div>
                        <div class="flex flex-wrap gap-2">
                          <button
                            v-for="item in interactionItems"
                            :key="item.itemId"
                            type="button"
                            class="flex items-center gap-2 border rounded-lg bg-[var(--surface-1)] px-2.5 py-2 text-left transition"
                            :class="selectedInteractionItemId === item.itemId
                              ? 'border-[color-mix(in_srgb,var(--theme-primary)_45%,transparent)] ring-2 ring-[color-mix(in_srgb,var(--theme-primary)_45%,transparent)]'
                              : 'border-[var(--surface-border)] hover:border-[var(--surface-border-strong)]'"
                            :aria-pressed="selectedInteractionItemId === item.itemId"
                            @click="toggleInteractionItem(item.itemId)"
                          >
                            <img :src="item.image" alt="" class="h-8 w-8 object-contain">
                            <span>
                              <span class="block text-sm text-[var(--theme-text)] font-semibold">{{ item.name }}</span>
                              <span class="block text-xs text-[var(--ui-warning)]">库存 {{ item.count }}</span>
                            </span>
                          </button>
                        </div>
                        <div v-if="selectedInteractionItem" class="mt-2 text-xs text-[var(--ui-warning)]">
                          {{ selectedInteractionItem.description || '选择土地后按编号依次使用。' }}
                          <div v-if="selectedInteractionItem.saleConditionSatisfiedCount > 0" class="mt-1 text-[var(--ui-danger)] font-medium">
                            其中 {{ selectedInteractionItem.saleConditionSatisfiedCount }} 个已满足游戏配置中的出售条件，可能已过活动或有效期，使用时可能失败。
                          </div>
                          <div class="mt-1 text-[var(--muted-text)]">
                            仅可选择生长期作物。
                          </div>
                        </div>
                      </div>
                      <div class="flex shrink-0 flex-wrap gap-2 xl:max-w-72 xl:justify-end">
                        <BaseButton v-if="selectedInteractionItem?.targetKind !== 'farm'" variant="secondary" size="sm" :disabled="!selectedInteractionItem || interactionUsePending" @click="selectAllInteractionLands(friend.gid)">
                          全选可用
                        </BaseButton>
                        <BaseButton v-if="selectedInteractionItem?.targetKind !== 'farm'" variant="secondary" size="sm" :disabled="selectedInteractionIds(friend.gid).length === 0 || interactionUsePending" @click="setSelectedInteractionIds(friend.gid, [])">
                          清空
                        </BaseButton>
                        <BaseButton v-if="selectedInteractionItem?.targetKind !== 'farm'" variant="warning" size="sm" :loading="interactionUsePending" :disabled="!selectedInteractionItem || selectedInteractionIds(friend.gid).length === 0" @click="requestUseInteractionItem(friend)">
                          按顺序使用 {{ selectedInteractionIds(friend.gid).length || '' }} 个
                        </BaseButton>
                        <BaseButton v-else variant="warning" size="sm" :loading="interactionUsePending" :disabled="!selectedInteractionItem || selectedInteractionItem.count < 1" @click="requestUseFarmInteractionItem(friend)">
                          在此农场使用
                        </BaseButton>
                      </div>
                    </div>
                    <div v-if="interactionFailures(friend.gid).length > 0" class="mt-3 rounded-lg bg-[var(--surface-1)]/75 px-3 py-2 text-xs text-[var(--ui-danger)]">
                      <div class="mb-1 font-semibold">
                        未成功的地块
                      </div>
                      <div v-for="result in interactionFailures(friend.gid)" :key="`${result.landId}:${result.message}`">
                        第 {{ result.landId }} 块：{{ result.message }}
                      </div>
                    </div>
                  </template>
                  <div v-else class="flex items-center gap-2 text-xs text-[var(--muted-text)]">
                    <span class="i-carbon-information" />
                    背包中暂无可用于好友土地的特殊互动道具。
                  </div>
                </div>

                <div v-if="selectedInteractionItem?.targetKind === 'farm'" class="py-4 text-center text-[var(--muted-text)]">
                  当前道具作用于好友农场整体，无需选择地块
                </div>
                <div v-else-if="!friendLands[friend.gid] || friendLands[friend.gid]?.length === 0" class="py-4 text-center text-[var(--muted-text)]">
                  该好友当前没有可展示的土地
                </div>
                <div v-else class="grid grid-cols-2 gap-2 lg:grid-cols-8 md:grid-cols-5 sm:grid-cols-4">
                  <LandCard
                    v-for="land in friendLands[friend.gid]"
                    :key="land.id"
                    :land="land"
                    :selectable="!!selectedInteractionItem"
                    :selected="isInteractionLandSelected(friend.gid, land)"
                    :selection-disabled="isInteractionLandDisabled(friend.gid, land)"
                    :selection-label="interactionLandSelectionLabel(friend.gid, land)"
                    @select="toggleInteractionLand(friend.gid, land)"
                  />
                </div>
              </template>
            </div>
          </div>

          <!-- 分页控件 -->
          <div v-if="focusFilteredFriends.length > pageSize" class="mt-4 flex flex-wrap items-center justify-center gap-2">
            <NPagination v-model:page="currentPage" :page-count="totalPages" />
            <span class="text-sm text-[var(--muted-text)]">
              共 {{ focusFilteredFriends.length }} 位好友
            </span>
          </div>
        </template>
      </div>

      <div v-else-if="activeTab === 'blacklist'" class="space-y-4">
        <div class="farm-card rounded-2xl bg-[var(--surface-1)] p-4 shadow-md">
          <p class="text-sm text-[var(--muted-text)]">
            加入黑名单的好友在自动偷菜和帮助时会被跳过。游戏内删除好友后也会自动加入这里。
          </p>
        </div>

        <div v-if="blacklist.length === 0" class="farm-card rounded-2xl bg-[var(--surface-1)] p-8 text-center text-[var(--muted-text)] shadow-md">
          <div class="i-carbon-user-x-ray mx-auto mb-3 text-4xl text-[var(--ui-subtle)]" />
          暂无黑名单好友
        </div>

        <div v-else class="space-y-2">
          <div
            v-for="item in blacklist"
            :key="item.gid"
            class="flex items-center justify-between cartoon-card rounded-2xl bg-[var(--surface-1)] p-4 shadow-md"
          >
            <div class="flex items-center gap-3">
              <div class="h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--surface-3)] ring-1 ring-[var(--surface-border-strong)]">
                <img
                  v-if="item.avatarUrl"
                  :src="item.avatarUrl"
                  class="h-full w-full object-cover"
                  loading="lazy"
                  @error="($event.target as HTMLImageElement).style.display = 'none'"
                >
                <span v-else class="i-carbon-user text-[var(--muted-text)]" />
              </div>
              <div>
                <span class="font-medium">{{ item.name || `GID:${item.gid}` }}</span>
                <span class="ml-2 text-sm text-[var(--muted-text)]">({{ item.gid }})</span>
              </div>
            </div>
            <BaseButton variant="danger" size="sm" @click="handleRemoveFromBlacklist(item.gid)">
              移出黑名单
            </BaseButton>
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'cheat'" class="space-y-4">
        <FriendCheatPanel />
      </div>

      <div v-else-if="activeTab === 'visitors'" class="space-y-4">
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex flex-wrap" role="group">
            <BaseButton v-for="item in interactFilters" :key="item.key" :variant="interactFilter === item.key ? 'primary' : 'secondary'" @click="interactFilter = item.key">
              {{ item.label }}
            </BaseButton>
          </div>
          <BaseButton
            variant="primary"
            size="sm"
            :loading="interactLoading"
            @click="refreshInteractRecords"
          >
            刷新
          </BaseButton>
        </div>

        <div v-if="!!interactError" class="rounded-lg bg-[var(--ui-danger-soft)] px-4 py-6 text-center text-sm text-[var(--ui-danger)]">
          {{ interactError }}
        </div>

        <div v-else-if="visibleInteractRecords.length === 0" class="farm-card rounded-2xl bg-[var(--surface-1)] p-8 text-center text-[var(--muted-text)] shadow-md">
          <div class="mx-auto mb-3 text-4xl text-[var(--ui-subtle)]">
            👀
          </div>
          暂无访客记录
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="record in visibleInteractRecords"
            :key="record.key"
            class="flex items-start gap-3 cartoon-card rounded-2xl bg-[var(--surface-1)] p-4 shadow-md"
          >
            <div class="h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--surface-3)] ring-1 ring-[var(--surface-border-strong)]">
              <img
                v-if="canShowInteractAvatar(record)"
                :src="getInteractAvatar(record)"
                class="h-full w-full object-cover"
                loading="lazy"
                @error="handleInteractAvatarError(record)"
              >
              <span v-else class="i-carbon-user text-xl text-[var(--muted-text)]" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="mb-1 flex flex-wrap items-center gap-2">
                <span class="max-w-full truncate text-base text-[var(--theme-text)] font-medium">
                  {{ record.nick || `GID:${record.visitorGid}` }}
                </span>
                <span
                  class="rounded-full px-2 py-0.5 text-xs font-medium"
                  :class="getInteractBadgeClass(record.actionType)"
                >
                  {{ record.actionLabel }}
                </span>
                <span v-if="record.level" class="rounded bg-[var(--surface-2)] px-2 py-0.5 text-xs text-[var(--muted-text)]">
                  Lv.{{ record.level }}
                </span>
                <span v-if="record.visitorGid" class="text-xs text-[var(--muted-text)]">
                  GID {{ record.visitorGid }}
                </span>
              </div>
              <div class="text-sm text-[var(--muted-text)]">
                {{ record.actionDetail || record.actionLabel }}
              </div>
            </div>
            <div class="shrink-0 text-right text-xs text-[var(--muted-text)]">
              {{ formatInteractTime(record.serverTimeMs) }}
            </div>
          </div>

          <div v-if="filteredInteractRecords.length > visibleInteractRecords.length" class="text-center text-xs text-[var(--muted-text)]">
            仅展示最近 {{ visibleInteractRecords.length }} 条
          </div>
        </div>
      </div>

      <div v-else-if="activeTab === 'closefriends'" class="space-y-4">
        <CloseFriendPanel />
      </div>
    </template>

    <ConfirmModal
      :show="showConfirm"
      :loading="confirmLoading"
      title="确认操作"
      :message="confirmMessage"
      @confirm="onConfirm"
      @cancel="!confirmLoading && (showConfirm = false)"
    />

    <NModal :show="showBatchAddGidModal" @update:show="showBatchAddGidModal = $event">
      <NCard class="gid-entry-card" title="批量新增 GID" :bordered="false" closable @close="showBatchAddGidModal = false">
        <p class="mb-3 mt-0 text-sm text-[var(--muted-text)]">
          支持一行一个或用逗号、空格分隔，提交时自动去重。
        </p>
        <BaseTextarea
          v-model="batchGidInput"
          :rows="8"
          placeholder="每行一个 GID，或用逗号、空格分隔"
        />
        <template #footer>
          <div class="flex justify-end gap-2">
            <BaseButton variant="secondary" @click="showBatchAddGidModal = false">
              取消
            </BaseButton>
            <BaseButton
              variant="primary"
              :loading="knownFriendSettingsSaving"
              :disabled="!batchGidInput.trim()"
              @click="handleBatchAddKnownFriendGids"
            >
              确认添加
            </BaseButton>
          </div>
        </template>
      </NCard>
    </NModal>

    <NModal :show="showGidListModal" @update:show="showGidListModal = $event">
      <NCard class="gid-list-card" title="已导入的 GID" :bordered="false" closable @close="showGidListModal = false">
        <p class="mt-0 text-sm text-[var(--muted-text)]">
          共 {{ knownFriendGidCount }} 个，已同步 {{ syncedGidCount }} 个，未同步 {{ unsyncedGidCount }} 个。
        </p>
        <div class="mb-4 flex gap-2">
          <BaseInput v-model="gidSearchKeyword" placeholder="搜索 GID..." clearable class="flex-1" />
          <BaseButton
            variant="danger"
            :loading="knownFriendSettingsSaving"
            :disabled="!canRemoveUnsynced || unsyncedGidCount === 0"
            @click="handleRemoveUnsyncedGids"
          >
            删除未同步（{{ unsyncedGidCount }}）
          </BaseButton>
        </div>
        <div class="gid-list-scroll">
          <div v-if="filteredKnownFriendGids.length === 0" class="py-8 text-center text-[var(--muted-text)]">
            暂无数据
          </div>
          <div v-else class="grid gap-2 lg:grid-cols-3 sm:grid-cols-2">
            <div
              v-for="item in filteredKnownFriendGids"
              :key="item.gid"
              class="flex items-center justify-between border rounded-lg p-2"
              :class="item.synced
                ? 'border-[color-mix(in_srgb,var(--ui-success)_40%,transparent)] bg-[var(--ui-success-soft)]'
                : 'border-[color-mix(in_srgb,var(--ui-danger)_40%,transparent)] bg-[var(--ui-danger-soft)]'"
            >
              <div class="min-w-0">
                <div class="truncate text-sm font-mono">
                  {{ item.gid }}
                </div>
                <div class="text-xs" :class="item.synced ? 'text-[var(--ui-success)]' : 'text-[var(--ui-danger)]'">
                  {{ item.synced ? '已同步' : '未同步' }}
                </div>
              </div>
              <BaseButton variant="ghost" size="sm" :disabled="knownFriendSettingsSaving" aria-label="删除 GID" circle @click="handleRemoveGidFromList(item.gid)">
                <span class="i-carbon-trash-can" />
              </BaseButton>
            </div>
          </div>
        </div>
      </NCard>
    </NModal>
  </div>
</template>

<style scoped>
.friends-page {
  container: friends / inline-size;
}

.focus-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.75rem;
}

.focus-tab {
  display: flex;
  align-items: center;
  gap: 0.72rem;
  min-width: 0;
  padding: 1.15rem;
  border-radius: 1rem;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
}

.focus-tab:hover {
  border-color: var(--surface-border-strong);
}

.focus-tab[aria-pressed='true'] {
  border-color: var(--glass-border) !important;
  color: var(--theme-primary);
  background: var(--glass-fill-strong) !important;
  box-shadow: var(--glass-edge), var(--glass-shadow-soft) !important;
}

.focus-tab[aria-pressed='true'] strong {
  color: var(--theme-text);
}

.focus-tab strong {
  color: var(--theme-text);
  font-size: var(--text-title, 20px);
  font-variant-numeric: tabular-nums;
  margin-left: auto;
}

.focus-icon {
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  border-radius: 0.85rem;
  background: var(--surface-3);
  font-size: var(--text-title, 20px);
}

.focus-icon.all {
  color: var(--theme-primary);
}

.focus-icon.steal {
  color: #178054;
  background: #e0f6eb;
}

.focus-icon.help {
  color: #2269a1;
  background: #e1f2ff;
}

.focus-icon.watch {
  color: #a25c17;
  background: #fff1d1;
}

.dark .focus-icon {
  background: var(--surface-3);
}

.dark .focus-icon.steal {
  color: #6ce4b5;
}

.dark .focus-icon.help {
  color: #8dc9ff;
}

.dark .focus-icon.watch {
  color: #fbd389;
}

@container friends (max-width: 52rem) {
  .focus-tab {
    padding: 0.85rem;
    gap: 0.5rem;
  }

  .focus-icon {
    width: 1.8rem;
    height: 1.8rem;
    font-size: var(--text-headline, 17px);
  }
}

@container friends (max-width: 42rem) {
  .focus-tabs {
    gap: 0.4rem;
  }

  .focus-tab {
    padding: 0.68rem 0.12rem;
    flex-direction: column;
    gap: 0.35rem;
    font-size: var(--text-caption, 12px);
  }

  .focus-tab strong {
    margin: 0;
    font-size: var(--text-headline, 17px);
  }
}

.friends-toolbar {
  flex-wrap: nowrap;
}

.friends-search {
  width: 16rem;
}

/* 好友条目 */
.friend-card {
  overflow: hidden;
  border: var(--game-stroke-width) solid var(--game-stroke);
  border-radius: var(--ui-radius-card);
  background: var(--mat-paper);
  box-shadow: var(--game-press-shadow-sm);
  transition: border-color 0.15s ease;
}

.friend-card.is-expanded {
  border-color: var(--theme-primary);
}

.friend-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto 20px;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.friend-row:hover {
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-surface-soft) 60%, transparent);
}

.friend-row:focus-visible {
  outline: 2px solid var(--ui-primary);

  outline: 2px solid color-mix(in srgb, var(--ui-primary) 55%, transparent);
  outline-offset: -2px;
}

.friend-card.is-blocked .friend-avatar,
.friend-card.is-blocked .friend-main {
  opacity: 0.5;
}

.friend-avatar {
  width: 44px;
  height: 44px;
  display: grid;
  overflow: hidden;
  place-items: center;
  border: var(--game-stroke-width) solid var(--game-stroke);
  border-radius: 16px;
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  font-size: var(--text-title, 20px);
}

.friend-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.friend-main {
  min-width: 0;
}

.friend-name-row {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
}

.friend-name {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: var(--text-body, 16px);
  font-weight: var(--fw-650);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.friend-gid {
  flex: none;
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}

.friend-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

/* 标签统一规格：中性信息用灰底，可操作状态用各自的颜色。 */
.f-tag {
  height: 22px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: var(--text-caption, 12px);
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.f-tag img {
  width: 14px;
  height: 14px;
  object-fit: contain;
}

.f-tag > span {
  font-size: var(--text-caption, 12px);
}

.f-tag--level {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.f-tag--pet-unknown {
  color: var(--ui-subtle);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--ui-border);
}

.f-tag--pet-protect {
  color: var(--ui-violet);
  background: var(--ui-violet-soft);
}

.f-tag--gold {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.f-tag--blocked {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

/* 重点监控徽章：与 evolution 版一致用黄色（星标语义），区别于黑名单的灰色。 */
.f-tag--watchlist {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-weight: var(--fw-600);
}

.f-tag--steal {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.f-tag--water {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
  font-weight: var(--fw-600);
}

.f-tag--weed {
  color: #8a6b1f;
  background: var(--ui-warning-soft);
  font-weight: var(--fw-600);
}

.f-tag--bug {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
}

.dark .f-tag--weed {
  color: #e2c36d;
}

.friend-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.friend-chevron {
  justify-self: end;
  color: var(--ui-subtle);
  font-size: var(--text-body, 16px);
  transition: transform 0.2s ease;
}

.friend-card.is-expanded .friend-chevron {
  transform: rotate(180deg);
}

.friend-lands {
  padding: 16px;
  border-top: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);

  background: color-mix(in srgb, var(--ui-surface-soft) 55%, transparent);
}

@media (max-width: 767px) {
  .friend-row {
    grid-template-columns: 40px minmax(0, 1fr) 20px;
    gap: 10px 12px;
    padding: 12px;
  }

  .friend-avatar {
    width: 40px;
    height: 40px;
    border-radius: 12px;
  }

  .friend-chevron {
    grid-row: 1;
    grid-column: 3;
  }

  /* 手机端操作单独一行，三个常用操作等宽，更多菜单收在末尾。 */
  .friend-actions {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .friend-actions > .n-button:not(.n-button--circle) {
    flex: 1 1 0;
    min-width: 0;
  }

  .friend-lands {
    padding: 12px;
  }

  .friends-toolbar {
    width: 100%;
  }

  .friends-search {
    flex: 1;
    width: auto;
  }
}

.gid-entry-card {
  width: min(520px, calc(100vw - 32px));
}

.gid-list-card {
  width: min(760px, calc(100vw - 32px));
}

.gid-list-scroll {
  max-height: min(56vh, 520px);
  overflow-y: auto;
}
</style>
