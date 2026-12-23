<script setup lang="ts">
import type { FertilizerTimeUnit } from '@/utils/fertilizer-time'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import MilkTeaActivityPanel from '@/components/settings/MilkTeaActivityPanel.vue'
import StrategySettingsPanel from '@/components/settings/StrategySettingsPanel.vue'
import StrategyTimingPanel from '@/components/settings/StrategyTimingPanel.vue'
import YishuHuanfuActivityPanel from '@/components/settings/YishuHuanfuActivityPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseCheckbox from '@/components/ui/BaseCheckbox.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import HourInput from '@/components/ui/HourInput.vue'
import { MILK_TEA_ACTIVITY_WINDOW, MILK_TEA_AUTOMATION_OPTIONS, SHARE_REWARD_ACTIVITY_WINDOW } from '@/constants/activity-windows'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useFriendStore } from '@/stores/friend'
import { isActivityGameplayEnded } from '@/utils/activity-visibility'
import { FERTILIZER_TIME_UNITS, fertilizerTimeSeconds, fertilizerTimeValue } from '@/utils/fertilizer-time'
import {
  RANCH_AUTOMATION_LIMITS,
  RANCH_AUTOMATION_SWITCHES,
  RANCH_BAG_FALLBACK_OPTIONS,
  RANCH_STRATEGY_OPTIONS,
} from '@/utils/ranch'

type ModuleKey
  = | 'planting'
    | 'fertilizer'
    | 'friends'
    | 'steal'
    | 'merchant'
    | 'daily'
    | 'ranch_husbandry'
    | 'ranch_feed'
    | 'ranch_friends'
    | 'ranch_steal'
    | 'ranch_merchant'
    | 'ranch_daily'
    | 'events'

const props = defineProps<{
  currentAccountName: string | null
  currentAccountId: string | number | null | undefined
  loading: boolean
  saving: boolean
  plantingStrategyOptions: any[]
  bagFallbackStrategyOptions: any[]
  fertilizerLandTypeOptions: any[]
  fertilizerOptions: any[]
  /** 只展示某一组模块：账号设置拆成农场/牧场/活动三个页后按页传入；'all' 保持原来的三组全展示。 */
  group?: 'all' | 'farm' | 'ranch' | 'events'
}>()

const emit = defineEmits<{
  // done 由「保存并关闭」用：只有父组件确认保存成功，才允许关闭弹窗并丢弃编辑快照。
  save: [module: ModuleKey, quiet?: boolean, done?: (ok: boolean) => void]
}>()

const strategy = defineModel<any>('strategy', { required: true })
const automation = defineModel<any>('automation', { required: true })
const activeModule = ref<ModuleKey | null>(null)

// ---- 好友互动自动化：好友列表拉取 + 选定 GID 回写 ----
// 与 AutomationSettingsForm 同一套逻辑：优先用账号 store 的当前账号，
// props.currentAccountId 只在 store 尚未就绪时兜底，避免「id 不匹配 ⇒ 静默 return」。
const accountStore = useAccountStore()
const activityCenterStore = useActivityCenterStore()
const friendStore = useFriendStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activities: activityDirectory, serverClockOffset: activityServerClockOffset, loadedAccountId: activityLoadedAccountId, loading: activityDirectoryLoading } = storeToRefs(activityCenterStore)
const effectiveAccountId = computed(() => String(currentAccountId.value || props.currentAccountId || ''))
const friendsLoading = ref(false)
const friendsError = ref('')
const friendChoices = computed(() => (friendStore.friends || []).map((friend: any) => ({
  label: `${friend.name || `GID:${friend.gid}`}（${friend.gid}）`,
  value: String(friend.gid),
})))
const selectedFriendGids = computed<string[]>(() => {
  const list = automation.value?.automation?.close_friend_auto_gids
  return Array.isArray(list) ? list.map((item: any) => String(item)) : []
})
function onFriendGidsChange(value: Array<string | number>) {
  automation.value.automation.close_friend_auto_gids = value.map(item => String(item))
}
const friendFilter = ref('')
const filteredFriendChoices = computed(() => {
  const keyword = friendFilter.value.trim().toLowerCase()
  return friendChoices.value.filter(option => option.label.toLowerCase().includes(keyword))
})
function selectedFriends(ids: string[]) {
  const choices = new Map(friendChoices.value.map(option => [option.value, option]))
  // 名单未加载 / 好友已不在当前列表时仍显示 ID，不因搜索或刷新丢掉选择。
  return ids.map(value => choices.get(value) || { value, label: `ID:${value}` })
}
const selectedInteractionFriends = computed(() => selectedFriends(selectedFriendGids.value))
function toggleInteractionFriend(gid: string, checked: boolean) {
  const next = selectedFriendGids.value.filter(value => value !== gid)
  if (checked)
    next.push(gid)
  onFriendGidsChange(next)
}
/** 头像加载失败后就一直用首字占位，避免每轮渲染都去重试坏链。 */
const travelAvatarErrors = ref<Set<string>>(new Set())
function markTravelAvatarError(uid: string) {
  travelAvatarErrors.value = new Set([...travelAvatarErrors.value, uid])
}
/**
 * 同游白名单（与上游 li 的「宠物旅行自动化」分区一致）：存的是好友 uid（与密友自动化的 gid 同一套 id）。
 * 空列表 = 谁都不邀请 / 接受，后端也是这么判的，界面必须把这点说清楚。
 */
const travelInviteUids = computed<string[]>({
  get: () => Array.isArray(automation.value.automation.travel_auto_invite_uids) ? automation.value.automation.travel_auto_invite_uids : [],
  set: (value) => { automation.value.automation.travel_auto_invite_uids = [...value] },
})
const travelAcceptUids = computed<string[]>({
  get: () => Array.isArray(automation.value.automation.travel_auto_accept_uids) ? automation.value.automation.travel_auto_accept_uids : [],
  set: (value) => { automation.value.automation.travel_auto_accept_uids = [...value] },
})
const selectedInviteFriends = computed(() => selectedFriends(travelInviteUids.value))
const selectedAcceptFriends = computed(() => selectedFriends(travelAcceptUids.value))
const travelFriendChoices = computed(() => (friendStore.friends || []).map((friend: any) => {
  const gid = String(friend.gid)
  const name = String(friend.name || '').trim() || `GID:${gid}`
  return { label: `${name}（${gid}）`, value: gid, name, avatarUrl: String(friend.avatarUrl || '') }
}))
/** 搜索只影响显示：已勾上但被筛掉的人不会被清掉。 */
const travelFriendFilter = ref('')
const filteredTravelFriends = computed(() => {
  const keyword = travelFriendFilter.value.trim().toLowerCase()
  if (!keyword)
    return travelFriendChoices.value
  return travelFriendChoices.value.filter(option => option.label.toLowerCase().includes(keyword))
})
function travelWhitelistRef(kind: 'invite' | 'accept') {
  return kind === 'invite' ? travelInviteUids : travelAcceptUids
}
/** 单个好友的邀请 / 接受勾选是两份独立名单，这里只改对应那一个。 */
function toggleTravelUid(kind: 'invite' | 'accept', uid: string, checked: boolean) {
  const target = travelWhitelistRef(kind)
  const next = target.value.filter(item => item !== uid)
  if (checked)
    next.push(uid)
  target.value = next
}
/** 批量只作用于当前筛选结果，不会把筛掉的人也顺手勾上。 */
function selectTravelWhitelist(kind: 'invite' | 'accept', checked: boolean) {
  const visible = filteredTravelFriends.value.map(option => option.value)
  const target = travelWhitelistRef(kind)
  if (!checked) {
    target.value = target.value.filter(uid => !visible.includes(uid))
    return
  }
  target.value = [...new Set([...target.value, ...visible])]
}
async function reloadFriends(forceSync = false): Promise<void> {
  const accountId = effectiveAccountId.value
  if (!accountId) {
    friendsError.value = '请先在左上角选择账号'
    return
  }
  friendsLoading.value = true
  friendsError.value = ''
  try {
    await friendStore.fetchFriends(accountId, forceSync)
    // fetchFriends 内部吞掉异常、只写状态，这里回读一次给用户明确结果。
    if (friendStore.friendsListState === 'error')
      friendsError.value = friendStore.friendsError || '读取好友列表失败'
    else if (!friendStore.friends.length)
      friendsError.value = '好友列表为空，确认该账号已登录后再刷新'
  }
  catch (error: any) {
    friendsError.value = error?.message || '读取好友列表失败'
  }
  finally {
    friendsLoading.value = false
  }
}
function friendsNeeded() {
  const config = automation.value?.automation || {}
  return !!config.close_friend_auto_enabled || !!config.travel_auto_invite || !!config.travel_auto_accept_invite
}
onMounted(() => {
  if (friendsNeeded())
    void reloadFriends()
})
watch(effectiveAccountId, () => {
  if (friendsNeeded())
    void reloadFriends()
})

/**
 * 拉一次活动目录，供「活动结束就隐藏开关」的动态判定用。
 *
 * 设置页本身不展示活动列表，需要按账号取目录后再判断开关与摘要是否展示。
 * 牧歌、以薯换福和川蜀纪行使用严格目录策略，目录未就绪时先隐藏；
 * 快乐不独享和奶茶仍保留各自的硬编码窗口兜底。
 */
async function ensureActivityDirectory(): Promise<void> {
  const accountId = effectiveAccountId.value
  if (!accountId)
    return
  try {
    await activityCenterStore.lazyLoad(accountId)
  }
  catch {
    // 目录拿不到不影响设置页主流程；严格目录策略的活动暂时隐藏。
  }
}
onMounted(() => {
  void ensureActivityDirectory()
})
watch(effectiveAccountId, () => {
  void ensureActivityDirectory()
})

// 稀有商店执行时段：每 30 分钟一档，留空表示随轮询立即执行。
const rareExecuteTimeOptions = computed(() => {
  const options: Array<{ label: string, value: string }> = [
    { label: '不限时段（轮询到就执行）', value: '' },
  ]
  for (let minutes = 0; minutes < 24 * 60; minutes += 30) {
    const label = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    options.push({ label, value: label })
  }
  return options
})
const mutationTestActive = ref(false)
const editSnapshot = ref<{ strategy: any, automation: any } | null>(null)
// 活动结束后就不再展示它的自动化开关：留一个怎么点都不会生效的开关只会误导。
// 活动未开始时仍然展示，用户可以提前把配置做好，真正执行由服务端在活动开启后判定。
//
// 判定来源：优先读活动目录里该玩法的真实 endTime（`/api/activity-center/activities`），
// 目录没加载到才退回硬编码窗口常量。之前是纯硬编码，新活动结束后必须手动补常量，
// 牧歌初启与以薯换福就是因为没补而一直显示 —— 改成动态判定后不需要再维护。
const activityClockNow = ref(Date.now())
const activityClockTimer = window.setInterval(() => {
  activityClockNow.value = Date.now()
}, 1000)
onUnmounted(() => window.clearInterval(activityClockTimer))
const activityDirectorySource = computed(() => ({
  activities: activityDirectory.value as any[],
  nowMs: activityClockNow.value + (Number(activityServerClockOffset.value) || 0),
}))
/** 目录查不到时的兜底：这两个活动的窗口常量仍然保留，但只在目录不可用时生效。 */
const ACTIVITY_FALLBACK_WINDOWS: Record<string, { startMs: number, endMs: number }> = {
  happy: SHARE_REWARD_ACTIVITY_WINDOW,
  milk: MILK_TEA_ACTIVITY_WINDOW,
}
const activityDirectoryReady = computed(() => {
  const accountId = effectiveAccountId.value
  return !!accountId
    && String(activityLoadedAccountId.value || '') === accountId
    && !activityDirectoryLoading.value
})
function activityEnded(
  gameplayKey: string,
  identity?: { activityIds?: readonly string[], names?: readonly string[], unknownIsEnded?: boolean },
) {
  return isActivityGameplayEnded(
    gameplayKey,
    activityDirectorySource.value,
    ACTIVITY_FALLBACK_WINDOWS[gameplayKey] || null,
    identity,
  )
}
const shareRewardEnded = computed(() => activityEnded('happy'))
const milkTeaEnded = computed(() => activityEnded('milk'))
// 牧歌 / 以薯换福：目录状态是权威。目录加载期间先隐藏，加载后按 gameplayKey、活动 ID、名称匹配；
// 目录已加载但找不到匹配条目（往期/下架）或条目缺结束时间时，都不再冒险显示开关。
const mugeEnded = computed(() => !activityDirectoryReady.value || activityEnded('muge', {
  activityIds: ['2026111700', '2026111702', '2026111703', '2026111704', '2026111705'],
  names: ['牧歌初启'],
  unknownIsEnded: true,
}))
const yishuEnded = computed(() => !activityDirectoryReady.value || activityEnded('yishuhuanfu', {
  activityIds: ['2026111707', '2026111708', '2026111709'],
  names: ['以薯换福'],
  unknownIsEnded: true,
}))
const showMilkTeaActivity = computed(() => !milkTeaEnded.value)
const milkTeaSettings = computed(() => MILK_TEA_AUTOMATION_OPTIONS)
// 牧歌初启自动化开关（BUGDey 版五个 UI 开关；muge_personality_settle 由自动答题流程内部驱动，不单独展示）。
const mugeSettings = [
  { key: 'muge_task_claim', label: '自动领取成长任务' },
  { key: 'muge_celebration_claim', label: '自动领取庆典奖励' },
  { key: 'muge_friend_claim', label: '自动领取牧友奖励' },
  { key: 'muge_handbook_claim', label: '自动领取成长手册奖励' },
  { key: 'muge_auto_answer', label: '自动答题并领取' },
] as const
const fertilizerSmartUnit = ref<FertilizerTimeUnit>('seconds')
const fertilizerSmartValue = computed({
  get: () => fertilizerTimeValue(automation.value.automation.fertilizer_smart_seconds ?? 300, fertilizerSmartUnit.value),
  set: (value: number) => { automation.value.automation.fertilizer_smart_seconds = fertilizerTimeSeconds(value, fertilizerSmartUnit.value) },
})

const moduleInfo: Record<ModuleKey, { title: string, description: string, icon: string, image: string, tone: string }> = {
  planting: { title: '种植与收获', description: '选种、收获、出售和巡田节奏', icon: 'i-carbon-sprout', image: '/game-config/module_icons/planting.png', tone: 'emerald' },
  fertilizer: { title: '土地与施肥', description: '土地升级、施肥和化肥补充', icon: 'i-carbon-soil-moisture', image: '/game-config/module_icons/fertilizer.png', tone: 'amber' },
  friends: { title: '好友', description: '帮助、捣乱和好友申请', icon: 'i-carbon-user-multiple', image: '/game-config/module_icons/friends-friendship.png', tone: 'sky' },
  steal: { title: '偷菜', description: '巡查频率和操作延迟', icon: 'i-carbon-crop-health', image: '/game-config/module_icons/steal.png', tone: 'lime' },
  merchant: { title: '神秘商人', description: '商品购买和货币范围', icon: 'i-carbon-store', image: '/game-config/module_icons/merchant.png', tone: 'orange' },
  daily: { title: '日常', description: '农场任务、邮件、宠物喂食、旅行与图鉴', icon: 'i-carbon-task', image: '/game-config/module_icons/activity-task.png', tone: 'violet' },
  ranch_husbandry: { title: '养殖与收获', description: '入栏、催产、收获、清理与出售', icon: 'i-carbon-sprout', image: '/game-config/module_icons/planting.png', tone: 'emerald' },
  ranch_feed: { title: '饲料与设施', description: '牧草、罐头桶与设施升级', icon: 'i-carbon-wheat', image: '/game-config/module_icons/fertilizer.png', tone: 'amber' },
  ranch_friends: { title: '牧场好友', description: '照料、清理好友栏舍与放蚊子', icon: 'i-carbon-user-multiple', image: '/game-config/module_icons/friends-friendship.png', tone: 'sky' },
  ranch_steal: { title: '牧场偷取', description: '进入好友牧场偷取货架产物', icon: 'i-carbon-run', image: '/game-config/module_icons/steal.png', tone: 'lime' },
  ranch_merchant: { title: '兑换集市', description: '用便便、松果兑换有机化肥', icon: 'i-carbon-store', image: '/game-config/module_icons/merchant.png', tone: 'orange' },
  ranch_daily: { title: '日常', description: '牧场任务、订单、每日福利与奖励', icon: 'i-carbon-task-complete', image: '/game-config/module_icons/activity-task.png', tone: 'teal' },
  events: { title: '活动', description: '节令与限时活动的自动任务和奖励', icon: 'i-carbon-events', image: '/game-config/module_icons/activity-task.png', tone: 'violet' },
}

/**
 * 牧场六个模块各自负责的开关。
 * 与 `core/src/config/ranch-automation.ts` 的 key 一一对应，分组只影响展示与批量开关。
 */
const RANCH_MODULE_SWITCHES: Record<string, string[]> = {
  ranch_husbandry: ['ranch_harvest', 'ranch_buy', 'ranch_activate_shed', 'ranch_sell', 'ranch_clean', 'ranch_lab_auto', 'ranch_decor_place', 'ranch_decor_gift'],
  ranch_feed: ['ranch_grass', 'ranch_grass_buy', 'ranch_fill_cans', 'ranch_feed_normal', 'ranch_feed_organic', 'ranch_upgrade'],
  ranch_friends: ['ranch_stroke', 'ranch_friend_produce', 'ranch_friend_clean', 'ranch_friend_mosquito'],
  ranch_steal: ['ranch_friend_steal'],
  ranch_merchant: ['ranch_market_organic', 'ranch_market_organic_poop', 'ranch_market_organic_pinecone'],
  ranch_daily: ['ranch_task', 'ranch_share', 'ranch_illustrated', 'ranch_daily_benefit'],
}

const activeInfo = computed(() => activeModule.value ? moduleInfo[activeModule.value] : null)

/** 配置弹窗里当前牧场模块要显示的开关（按 RANCH_MODULE_SWITCHES 的顺序）。 */
const activeRanchSwitches = computed(() => {
  const key = activeModule.value
  if (!key || !(key in RANCH_MODULE_SWITCHES))
    return []
  return RANCH_MODULE_SWITCHES[key]!
    .map(switchKey => RANCH_AUTOMATION_SWITCHES.find(item => item.key === switchKey))
    .filter((item): item is (typeof RANCH_AUTOMATION_SWITCHES)[number] => !!item)
})

/**
 * 功能模块分三大类（参考 BUGDey 版的排序与分类）：
 * 农场 → 牧场 → 活动。分类只影响展示顺序，开关与弹窗逻辑保持原样；
 * 账号设置拆页后，农场/牧场/活动三个设置页各自只传自己的 group。
 */
const MODULE_GROUPS: Array<{ key: 'farm' | 'ranch' | 'events', label: string, icon: string, description: string, modules: ModuleKey[] }> = [
  { key: 'farm', label: '农场', icon: 'i-carbon-sprout', description: '种植、土地、好友互动、神秘商人与日常', modules: ['planting', 'fertilizer', 'friends', 'steal', 'merchant', 'daily'] },
  { key: 'ranch', label: '牧场', icon: 'i-fas-paw', description: '养殖、饲料、好友、偷取、集市与日常', modules: ['ranch_husbandry', 'ranch_feed', 'ranch_friends', 'ranch_steal', 'ranch_merchant', 'ranch_daily'] },
  { key: 'events', label: '活动', icon: 'i-carbon-events', description: '节令与限时活动的自动任务和奖励', modules: ['events'] },
]

/** 当前页要展示的模块全集：拆页后按 group 过滤，'all' 保持原样。 */
const scopedGroupKeys = computed(() => {
  const group = props.group || 'all'
  return group === 'all' ? MODULE_GROUPS.map(item => item.key) : [group]
})

const scopedModuleKeys = computed(() => {
  const keys = scopedGroupKeys.value.flatMap(groupKey =>
    MODULE_GROUPS.find(item => item.key === groupKey)?.modules || [])
  return keys.filter(key => moduleInfo[key])
})

const scopedGroupLabel = computed(() => {
  const group = props.group || 'all'
  if (group === 'all')
    return '农场自动配置'
  return MODULE_GROUPS.find(item => item.key === group)?.label || ''
})

const moduleGroups = computed(() => MODULE_GROUPS
  .filter(group => scopedGroupKeys.value.includes(group.key))
  .map(group => ({
    ...group,
    items: group.modules.filter(key => moduleInfo[key]).map(key => ({ key, info: moduleInfo[key]! })),
  }))
  .filter(group => group.items.length > 0))
const fertilizerName = computed(() => props.fertilizerOptions.find(item => item.value === automation.value.automation.fertilizer)?.label || '未设置')
const selectedLandNames = computed(() => props.fertilizerLandTypeOptions.filter(item => automation.value.automation.fertilizer_land_types?.includes(item.value)).map(item => item.label))
const selectedLandTypeCount = computed(() => Array.isArray(automation.value.automation.fertilizer_land_types) ? automation.value.automation.fertilizer_land_types.length : 0)
function milkTeaOptionEffective(option: { requires?: string }) {
  return !option.requires || !!automation.value.automation[option.requires]
}
const activityKeys = computed(() => [
  'star_solar_claim',
  'star_solar_quiz_claim',
  'chuanshu_auto_claim_pass',
  ...mugeSettings.map(setting => setting.key),
  ...(showMilkTeaActivity.value ? milkTeaSettings.value.filter(milkTeaOptionEffective).map(setting => setting.key) : []),
  'share_reward_share',
  'share_reward_daily',
  'share_reward_milestones',
  // 以薯换福整块归在活动卡片里；对齐上游后没有总开关，用四个子开关判「已配置」。
  'yishu_claim_seed',
  'yishu_share',
  'yishu_claim_commission',
  'yishu_auto_sell',
  // 宠物旅行是常驻长期玩法，总开关与细项均归在农场「日常」，不计入限时活动。
])
/** 已结束活动的开关不再出现在界面上，也不能算进「已开 N 项」。 */
function activityKeyVisible(key: string) {
  if (shareRewardEnded.value && key.startsWith('share_reward_'))
    return false
  if (milkTeaEnded.value && milkTeaSettings.value.some(setting => setting.key === key))
    return false
  if (mugeEnded.value && mugeSettings.some(setting => setting.key === key))
    return false
  if (yishuEnded.value && key.startsWith('yishu_'))
    return false
  return true
}
const visibleActivityKeys = computed(() => activityKeys.value.filter(activityKeyVisible))
const activityEnabledCount = computed(() => visibleActivityKeys.value.filter(key => automation.value.automation[key]).length)
const shareRewardActivityEnabled = computed(() => !shareRewardEnded.value
  && ['share_reward_share', 'share_reward_daily', 'share_reward_milestones'].some(key => automation.value.automation[key]))

function intervalTag(min: number, max: number) {
  if (!Number.isFinite(min) || !Number.isFinite(max))
    return '未设置'
  return `${min}-${max} 秒`
}

function moduleStateLabel(key: ModuleKey) {
  if (key === 'events' || key === 'daily')
    return moduleEnabled(key) ? '已配置' : '未开启'
  return moduleEnabled(key) ? '已开启' : '已关闭'
}

function summaryTags(key: ModuleKey) {
  if (key === 'planting') {
    const primaryStrategy = strategy.value.plantingStrategy
    const hasFallback = primaryStrategy === 'bag_priority'
    const primaryLabel = props.plantingStrategyOptions.find(option => option.value === primaryStrategy)?.label
    const fallbackLabel = props.bagFallbackStrategyOptions.find(option => option.value === strategy.value.bagSeedFallbackStrategy)?.label
    return [
      primaryLabel || '未设置策略',
      ...(strategy.value.prioritize2x2Crops ? ['优先 2×2'] : []),
      ...(hasFallback ? [`第二策略：${fallbackLabel || '未设置'}`] : []),
      automation.value.automation.sell ? '卖果实' : '不卖果实',
      `巡田 ${intervalTag(strategy.value.intervals.farmMin, strategy.value.intervals.farmMax)}`,
    ]
  }
  if (key === 'fertilizer') {
    return [
      fertilizerName.value,
      ...(automation.value.automation.fertilizer_2x2_ripen ? ['2x2催熟'] : []),
      selectedLandNames.value.join('、') || '未选土地',
      automation.value.automation.land_upgrade ? '升级土地' : '不升级',
      automation.value.automation.fertilizer_buy_organic || automation.value.automation.fertilizer_buy_normal ? '自动补肥' : '不补肥',
    ]
  }
  if (key === 'friends') {
    return [
      automation.value.automation.friend_help ? '帮助好友' : '不帮助',
      automation.value.automation.friend_auto_accept ? `自动通过 ${automation.value.autoAcceptFriendMinLevel || 0} 级+` : '不自动通过',
      strategy.value.friendQuietHours?.enabled ? '静默时段' : '无静默',
      `帮助 ${intervalTag(strategy.value.intervals.helpMin, strategy.value.intervals.helpMax)}`,
    ]
  }
  if (key === 'steal') {
    return [
      automation.value.automation.friend_steal ? '偷菜开启' : '偷菜关闭',
      '巡查节奏自动跟随好友作物成熟时间',
    ]
  }
  if (key === 'merchant') {
    const currencies = [
      automation.value.automation.mystery_shop_allow_gold && '金币',
      automation.value.automation.mystery_shop_allow_coupon && '点券',
      automation.value.automation.mystery_shop_allow_gold_bean && '金豆豆',
      automation.value.automation.mystery_shop_allow_diamond && '钻石',
    ].filter(Boolean)
    const notify = [
      automation.value.automation.mystery_shop_arrival_notify && '到货提醒',
      automation.value.automation.mystery_shop_purchase_notify && '购买通知',
    ].filter(Boolean)
    return [
      automation.value.automation.mystery_shop_auto_buy ? '自动购买' : '未开启购买',
      currencies.join('、') || '未选货币',
      notify.join('、') || '未开启提醒',
    ]
  }
  if (key in RANCH_MODULE_SWITCHES) {
    const switches = RANCH_MODULE_SWITCHES[key]!
    const enabledCount = switches.filter(item => automation.value.automation[item]).length
    const strategyLabel = RANCH_STRATEGY_OPTIONS.find(option => option.value === automation.value.automation.ranch_strategy)?.label || '未设置策略'
    const base = [`已开 ${enabledCount}/${switches.length} 项`]
    if (key === 'ranch_husbandry' || key === 'ranch_feed')
      base.unshift(strategyLabel)
    if (key !== 'ranch_merchant')
      base.push(`巡查 ${automation.value.automation.ranch_check_minutes || RANCH_AUTOMATION_LIMITS.checkMinutes.min} 分钟`)
    return base
  }
  if (key === 'daily') {
    return [
      automation.value.automation.task ? '自动完成农场任务' : '不做农场任务',
      `邮件 ${automation.value.automation.emailClaimHour ?? 10} 时`,
      automation.value.automation.pet_feed_dog_food ? '自动喂狗粮' : '不喂狗粮',
      automation.value.automation.illustrated_auto_claim_rewards ? '图鉴自动领奖' : '图鉴不领奖',
      automation.value.automation.travel_auto_enabled ? '宠物旅行自动化已开' : '宠物旅行未开启',
    ]
  }
  if (key === 'events') {
    return [
      (automation.value.automation.chuanshu_auto_claim_pass && '川蜀战令自动领取'),
      (automation.value.automation.star_solar_claim || automation.value.automation.star_solar_quiz_claim) && '节令小札',
      !mugeEnded.value && mugeSettings.some(setting => automation.value.automation[setting.key]) && '牧歌初启',
      showMilkTeaActivity.value && milkTeaSettings.value.some(setting => milkTeaOptionEffective(setting) && automation.value.automation[setting.key]) && '奶茶热销中',
      shareRewardActivityEnabled.value && '快乐不独享',
      // 卡片介绍与对应设置面板共用同一个目录可见性判定，已往期活动不再残留标签。
      !yishuEnded.value && ['yishu_claim_seed', 'yishu_share', 'yishu_claim_commission', 'yishu_auto_sell']
        .some(key => automation.value.automation[key] === true) && '以薯换福',
      activityEnabledCount.value === 0 && '未开启活动',
    ].filter(Boolean)
  }
  return []
}

function moduleEnabled(key: ModuleKey) {
  if (key === 'planting')
    return automation.value.automation.farm
  if (key === 'fertilizer')
    return automation.value.automation.fertilizer !== 'none' || automation.value.automation.land_upgrade || !!automation.value.automation.fertilizer_2x2_ripen
  if (key === 'friends')
    return automation.value.automation.friend
  if (key === 'steal')
    return automation.value.automation.friend && automation.value.automation.friend_steal
  if (key === 'merchant')
    return automation.value.automation.mystery_shop_auto_buy || automation.value.automation.mystery_shop_arrival_notify
  if (key === 'daily')
    return !!automation.value.automation.task || !!automation.value.automation.pet_feed_dog_food || !!automation.value.automation.travel_auto_enabled
  if (key in RANCH_MODULE_SWITCHES)
    return RANCH_MODULE_SWITCHES[key]!.some(item => !!automation.value.automation[item])
  // 活动卡片只统计仍可见的限时活动；常驻宠物旅行归在农场日常卡片。
  return activityEnabledCount.value > 0
}

function setModuleEnabled(key: ModuleKey, enabled: boolean) {
  if (mutationTestActive.value && (key === 'planting' || key === 'fertilizer'))
    return
  if (key === 'planting') {
    automation.value.automation.farm = enabled
  }
  else if (key === 'fertilizer') {
    automation.value.automation.fertilizer = enabled ? (automation.value.automation.fertilizer === 'none' ? 'normal' : automation.value.automation.fertilizer) : 'none'
    if (!enabled) {
      automation.value.automation.land_upgrade = false
      automation.value.automation.fertilizer_2x2_ripen = false
    }
  }
  else if (key === 'friends') {
    automation.value.automation.friend = enabled
  }
  else if (key === 'steal') {
    automation.value.automation.friend_steal = enabled
    if (enabled)
      automation.value.automation.friend = true
  }
  else if (key === 'merchant') {
    automation.value.automation.mystery_shop_auto_buy = enabled
    if (!enabled) {
      automation.value.automation.mystery_shop_arrival_notify = false
      automation.value.automation.mystery_shop_purchase_notify = false
    }
  }
  else if (key === 'daily') {
    automation.value.automation.task = enabled
    automation.value.automation.travel_auto_enabled = enabled
    if (!enabled) {
      automation.value.automation.task_after_farm = false
      automation.value.automation.pet_feed_dog_food = false
      automation.value.automation.pet_feed_dog_food_auto_buy = false
    }
  }
  else if (key in RANCH_MODULE_SWITCHES) {
    for (const switchKey of RANCH_MODULE_SWITCHES[key]!)
      automation.value.automation[switchKey] = enabled
  }
  else {
    // 活动卡片的总开关只批量控制「限时活动」开关，两条排除：
    // 1) 已结束的活动（活动卡片里根本不渲染这些开关）不能写 —— 否则「一键开启活动」
    //    会往 share_reward_* 之类的键里塞 true，等活动复办时会莫名其妙自动跑起来。
    // 2) 宠物旅行已归入农场日常，活动总开关绝不会改动常驻旅行配置。
    visibleActivityKeys.value.forEach((activityKey) => {
      automation.value.automation[activityKey] = enabled
    })
    if (!enabled)
      automation.value.automation.mall_coupon_gift_buy = false
  }
  emit('save', key, true)
}

function isFertilizerLandSelected(value: string | number) {
  return Array.isArray(automation.value.automation.fertilizer_land_types)
    && automation.value.automation.fertilizer_land_types.includes(value)
}

function toggleFertilizerLand(value: string | number) {
  const current = Array.isArray(automation.value.automation.fertilizer_land_types)
    ? automation.value.automation.fertilizer_land_types
    : []
  automation.value.automation.fertilizer_land_types = current.includes(value)
    ? current.filter((item: string | number) => item !== value)
    : [...current, value]
}

async function finish() {
  const module = activeModule.value
  if (!module)
    return
  // 显式「保存并关闭」不是静默保存，父组件会给成功反馈。
  // 更重要的是必须等结果：校验失败时若照样关掉弹窗、清掉 editSnapshot，
  // 非法草稿会留在模型里，之后连拨卡片开关都会被前置校验拦住，所有设置都存不了。
  const ok = await new Promise<boolean>(resolve => emit('save', module, false, resolve))
  if (!ok)
    return
  editSnapshot.value = null
  activeModule.value = null
}
function openModule(key: ModuleKey) {
  editSnapshot.value = {
    strategy: JSON.parse(JSON.stringify(strategy.value)),
    automation: JSON.parse(JSON.stringify(automation.value)),
  }
  activeModule.value = key
}
function cancel() {
  if (editSnapshot.value) {
    strategy.value = editSnapshot.value.strategy
    automation.value = editSnapshot.value.automation
  }
  editSnapshot.value = null
  activeModule.value = null
}
</script>

<template>
  <div class="space-y-5">
    <div v-if="loading && !saving" class="py-12 text-center text-[var(--muted-text)]">
      <span class="i-svg-spinners-ring-resize mb-2 inline-block text-2xl" /><div>加载中...</div>
    </div>
    <div v-else-if="!currentAccountId" class="py-12 text-center text-[var(--muted-text)]">
      请先选择账号
    </div>
    <template v-else>
      <div class="flex flex-wrap items-center gap-2 text-sm text-[var(--muted-text)]">
        <span class="text-[var(--theme-text)] font-medium">{{ scopedGroupLabel }}自动配置</span>
        <span class="h-1 w-1 rounded-full bg-[var(--surface-3)]" />
        <span>{{ currentAccountName ? `正在配置：${currentAccountName}` : '请先在账号管理中选择账号' }}</span>
        <span class="settings-count-badge ml-auto" :title="`当前分组共 ${scopedModuleKeys.length} 个模块，已开启 ${scopedModuleKeys.filter(key => moduleEnabled(key as ModuleKey)).length} 个`">
          已开启 <strong>{{ scopedModuleKeys.filter(key => moduleEnabled(key as ModuleKey)).length }}</strong> / {{ scopedModuleKeys.length }} 项
        </span>
      </div>

      <div v-for="moduleGroup in moduleGroups" :key="moduleGroup.key" class="space-y-3">
        <div v-if="(props.group || 'all') === 'all'" class="flex flex-wrap items-center gap-3">
          <!-- 渐变底不能走 bg-[var(--theme-gradient)]：UnoCSS 会编译成 background-color，对 gradient 值无效，白图标会落在白底上看不见。
               尺寸与右侧标题文字齐平（容器 = text-sm 行高 20px，图标 = text-sm 字号）。 -->
          <span class="inline-grid h-5 w-5 shrink-0 place-items-center rounded-md text-sm text-[var(--theme-on-primary)]" :class="moduleGroup.icon" :style="{ background: 'var(--theme-gradient)' }" aria-hidden="true" />
          <h4 class="text-base text-[var(--theme-text)] font-bold">
            {{ moduleGroup.label }}
          </h4>
          <span class="text-xs text-[var(--muted-text)]">{{ moduleGroup.description }}</span>
          <span class="settings-count-badge ml-auto"><strong>{{ moduleGroup.items.length }}</strong> 个模块</span>
        </div>
        <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <article
            v-for="{ key, info } in moduleGroup.items"
            :key="key"
            class="group min-h-[184px] flex flex-col border border-[var(--surface-border)] rounded-lg bg-[var(--surface-1)] p-4 transition hover:border-[var(--theme-primary)] hover:shadow-sm"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex items-center gap-3">
                <img v-if="info.image" :src="info.image" alt="" class="h-10 w-10 shrink-0 rounded-lg bg-[var(--surface-2)] object-contain p-1.5">
                <span v-else class="inline-grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--surface-2)] text-xl" :class="info.icon" />
                <div>
                  <h4 class="text-[var(--theme-text)] font-semibold">
                    {{ info.title }}
                  </h4>
                  <p class="mt-0.5 text-xs text-[var(--muted-text)]">
                    {{ info.description }}
                  </p>
                </div>
              </div>
              <BaseSwitch
                :aria-label="`${info.title}自动化`"
                :model-value="moduleEnabled(key as ModuleKey)"
                :disabled="saving || (mutationTestActive && (key === 'planting' || key === 'fertilizer'))"
                @update:model-value="setModuleEnabled(key as ModuleKey, !!$event)"
              />
            </div>

            <div class="mt-4 min-h-[56px] flex flex-wrap content-start gap-2">
              <span
                v-for="tag in summaryTags(key as ModuleKey)"
                :key="tag"
                class="max-w-full truncate rounded-md bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--muted-text)]"
              >
                {{ tag }}
              </span>
            </div>

            <div class="mt-auto flex items-center justify-between pt-4">
              <span class="flex items-center gap-1.5 text-xs text-[var(--muted-text)]">
                <span class="h-2 w-2 rounded-full" :class="moduleEnabled(key as ModuleKey) ? 'bg-[var(--ui-success)]' : 'bg-[var(--surface-3)]'" />
                {{ moduleStateLabel(key as ModuleKey) }}
              </span>
              <BaseButton variant="secondary" size="sm" @click="openModule(key as ModuleKey)">
                配置
              </BaseButton>
            </div>
          </article>
        </div>
      </div>
    </template>

    <Teleport to="body">
      <div v-if="activeModule && activeInfo" class="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[rgb(var(--scrim-rgb)/0.45)] p-3 backdrop-blur-[2px] sm:p-6" @click.self="cancel">
        <section class="max-h-[94vh] max-w-4xl w-full flex flex-col overflow-hidden border border-[var(--surface-border)] rounded-lg bg-[var(--surface-1)] shadow-2xl">
          <header class="flex items-start justify-between gap-4 border-b border-[var(--surface-border)] px-5 py-4 sm:px-6">
            <div class="min-w-0 flex items-start gap-3">
              <img v-if="activeInfo.image" :src="activeInfo.image" alt="" class="h-11 w-11 shrink-0 rounded-lg bg-[var(--surface-2)] object-contain p-1.5">
              <span v-else class="inline-grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-[var(--surface-2)] text-xl" :class="activeInfo.icon" />
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="text-lg text-[var(--theme-text)] font-semibold">
                    {{ activeInfo.title }}
                  </h3>
                  <span class="rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--muted-text)]">
                    {{ moduleStateLabel(activeModule as ModuleKey) }}
                  </span>
                </div>
                <p class="mt-1 text-sm text-[var(--muted-text)]">
                  {{ activeInfo.description }}
                </p>
              </div>
            </div>
            <button class="rounded-lg p-2 text-[var(--muted-text)] hover:bg-[var(--surface-2)]" @click="cancel">
              <span class="i-carbon-close text-xl" />
            </button>
          </header>

          <div class="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
            <div class="mb-5 flex flex-wrap gap-2">
              <span
                v-for="tag in summaryTags(activeModule as ModuleKey)"
                :key="tag"
                class="max-w-full truncate rounded-md bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--muted-text)]"
              >
                {{ tag }}
              </span>
            </div>

            <div v-if="activeModule === 'planting'" class="space-y-4">
              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  基础功能
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.sell" label="卖果实" />
                  <BaseSwitch v-model="automation.automation.golden_bug_clear" label="祛除黄金虫" />
                  <BaseSwitch v-model="automation.automation.farm_push" label="推送触发巡田" />
                  <BaseSwitch v-model="automation.automation.skip_own_weed_bug" label="保留自己农场的草虫" />
                  <BaseSwitch v-model="automation.automation.farm_harvest_tiangong" label="自动收获天工作物" />
                  <BaseSwitch v-model="strategy.prioritize2x2Crops" label="优先种植 2×2 作物" />
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  优先种植 2×2 作物开启后，选种时占地 2×2 的四格作物拥有最高优先级，排在优先种子与单格作物前面；土地不够放 2×2 时自动回落到单格作物。
                </p>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  选种策略与巡田频率
                </div>
                <StrategySettingsPanel
                  v-model:settings="strategy"
                  :current-account-id="currentAccountId"
                  :planting-strategy-options="plantingStrategyOptions"
                  :bag-fallback-strategy-options="bagFallbackStrategyOptions"
                  :land-type-options="fertilizerLandTypeOptions"
                />
              </section>
            </div>

            <div v-else-if="activeModule === 'fertilizer'" class="space-y-5">
              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  基础功能
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.land_upgrade" label="升级土地" />
                  <BaseSwitch v-model="automation.automation.fertilizer_gift" label="填充化肥" />
                  <BaseSwitch v-model="automation.automation.fertilizer_buy_organic" label="购买有机肥" />
                  <BaseSwitch v-model="automation.automation.fertilizer_buy_normal" label="购买无机肥" />
                </div>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="flex items-center justify-between gap-3">
                  <div class="text-sm text-[var(--theme-text)] font-medium">
                    施肥范围
                  </div>
                  <div class="text-xs text-[var(--muted-text)]">
                    已选 {{ selectedLandTypeCount }}/{{ fertilizerLandTypeOptions.length }}
                  </div>
                </div>
                <div class="grid grid-cols-2 gap-2 lg:grid-cols-5">
                  <button
                    v-for="option in fertilizerLandTypeOptions"
                    :key="option.value"
                    type="button"
                    class="min-h-11 flex items-center justify-between gap-3 border rounded-lg px-3 py-2 text-left text-sm transition"
                    :class="isFertilizerLandSelected(option.value)
                      ? 'border-[var(--theme-primary)] bg-[color-mix(in_srgb,var(--theme-primary)_10%,transparent)] text-[var(--theme-text)] shadow-sm'
                      : 'border-[var(--surface-border)] bg-[var(--surface-1)] text-[var(--muted-text)] hover:border-[var(--surface-border)] hover:bg-[var(--surface-2)]'"
                    @click="toggleFertilizerLand(option.value)"
                  >
                    <span class="truncate font-medium">{{ option.label }}</span>
                    <span
                      class="grid h-5 w-5 shrink-0 place-items-center border rounded-full text-xs transition"
                      :class="isFertilizerLandSelected(option.value)
                        ? 'border-[var(--theme-primary)] bg-[var(--theme-primary)] text-[var(--theme-on-primary)]'
                        : 'border-[var(--surface-border)] text-transparent'"
                    >
                      <span class="i-carbon-checkmark text-sm" />
                    </span>
                  </button>
                </div>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSelect v-model="automation.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
                  <div v-if="['smart', 'smart_only', 'smart_normal'].includes(automation.automation.fertilizer)" class="flex items-end gap-2">
                    <BaseInput v-model.number="fertilizerSmartValue" label="快成熟判定" type="number" min="1" max="7200" step="0.5" class="flex-1" />
                    <BaseSelect v-model="fertilizerSmartUnit" label="单位" :options="FERTILIZER_TIME_UNITS" class="w-32" />
                  </div>
                </div>
                <p v-if="['smart', 'smart_only', 'smart_normal'].includes(automation.automation.fertilizer)" class="mt-2 text-xs text-[var(--muted-text)]">
                  快成熟判定填的是固定秒数：作物剩余生长时间不超过该值时才用有机化肥催熟，默认 300 秒。模拟显示常规巡查负载下 60 秒与 300 秒的有机肥消耗相同，但巡查周期变长时 300 秒仍保持 100% 催熟命中、缩短成熟后等待收获的被偷窗口。旧账号若手动改过 60 秒，请改回 300 秒。
                </p>
                <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <BaseSwitch v-model="automation.automation.fertilizer_2x2_ripen" label="2x2催熟" :disabled="mutationTestActive" />
                  <BaseSwitch v-model="automation.automation.fertilizer_multi_season" label="多季补肥" />
                </div>
                <!--
                  show_manual_fertilizer 此前只挂在 AutomationSettingsForm.vue，
                  而该组件已不被 Settings.vue 引用、唯一调用方 RanchStrategy 恒传 in-ranch，
                  组件内 v-if="!inRanch" 的分区恒假 → 用户看不到也改不了。
                  单独一行，避免打断上面两个开关的固定间距布局（fertilizer-switch-spacing.test.mjs）。
                -->
                <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <BaseSwitch v-model="automation.automation.show_manual_fertilizer" label="显示手动施肥按钮" />
                </div>
              </section>

              <section v-if="automation.automation.fertilizer_buy_organic || automation.automation.fertilizer_buy_normal" class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="text-sm font-medium">
                  自动补肥参数
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseInput v-if="automation.automation.fertilizer_buy_organic" v-model.number="automation.fertilizerBuyOrganicCount" label="有机肥购买数量" type="number" min="1" />
                  <BaseInput v-if="automation.automation.fertilizer_buy_organic" v-model.number="automation.fertilizerBuyOrganicThresholdHours" label="有机肥触发阈值（小时）" type="number" min="1" />
                  <BaseInput v-if="automation.automation.fertilizer_buy_normal" v-model.number="automation.fertilizerBuyNormalCount" label="无机肥购买数量" type="number" min="1" />
                  <BaseInput v-if="automation.automation.fertilizer_buy_normal" v-model.number="automation.fertilizerBuyNormalThresholdHours" label="无机肥触发阈值（小时）" type="number" min="1" />
                  <BaseInput v-model.number="automation.fertilizerBuyCheckIntervalMinutes" label="检测间隔（分钟）" type="number" min="1" />
                </div>
              </section>
            </div>

            <div v-else-if="activeModule === 'friends'" class="space-y-5">
              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  好友互动
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <!--
                    friend 是好友互动的**总开关**（默认 true）：friend/golden-bug.ts、friend/scheduler.ts
                    都用 isAutomationOn('friend') 做前置闸门，关掉后下面的子开关全部失效。
                    它此前只挂在死代码 AutomationSettingsForm.vue 的 v-if="!inRanch" 分区里，
                    用户既看不到也关不掉 —— 与 farm_illustrated 同一类断链。
                  -->
                  <BaseSwitch v-model="automation.automation.friend" label="启用好友互动（总开关）" />
                  <BaseSwitch v-model="automation.automation.friend_help" label="帮助好友" />
                  <BaseSwitch v-model="automation.automation.friend_bad" label="好友捣乱" />
                  <BaseSwitch v-model="automation.automation.friend_golden_bug" label="放黄金虫" />
                  <BaseSwitch v-model="automation.automation.friend_help_exp_limit" label="经验满只帮护主犬" />
                  <!--
                    friend_steal 与 friend_help_protect_dog_ignore_exp_limit 此前只挂在
                    AutomationSettingsForm.vue 的 v-if="!inRanch" 分区里（恒假），
                    用户看不到 → 偷菜与护主犬帮忙策略一直无法调整。
                  -->
                  <BaseSwitch v-model="automation.automation.friend_steal" label="自动偷菜" />
                  <BaseSwitch v-model="automation.automation.friend_help_protect_dog_ignore_exp_limit" label="护主犬经验满仍帮忙" />
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  关掉「启用好友互动」后，帮助、捣乱、放虫、偷菜与护主犬策略全部停止，子开关的取值会保留、重新打开即恢复。
                </p>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  好友申请
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.friend_auto_accept" label="自动通过好友申请" />
                  <BaseInput v-if="automation.automation.friend_auto_accept" v-model.number="automation.autoAcceptFriendMinLevel" label="自动通过好友最低等级" type="number" min="0" max="200" />
                </div>
              </section>

              <section v-if="automation.automation.friend_golden_bug" class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  黄金虫策略
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseInput v-model.number="automation.goldenBugKeepCount" label="黄金虫保留数量" type="number" min="0" />
                  <BaseInput v-model.number="automation.goldenBugRoundLimit" label="黄金虫单轮上限" type="number" min="1" />
                </div>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <div class="text-sm text-[var(--theme-text)] font-medium">
                      好友互动自动化
                    </div>
                    <div class="mt-1 text-xs text-[var(--muted-text)]">
                      对选定好友放自有农场级互动道具，领取密友互动奖励与等级提升奖励；目标好友从好友列表多选，普通好友即可。
                    </div>
                  </div>
                  <BaseSwitch v-model="automation.automation.close_friend_auto_enabled" label="开启" />
                </div>
                <div v-if="automation.automation.close_friend_auto_enabled" class="pt-1 space-y-3">
                  <div class="grid gap-3 sm:grid-cols-2">
                    <BaseInput
                      v-model.number="automation.automation.close_friend_auto_interval_minutes"
                      label="运行间隔（分钟）"
                      type="number"
                      min="5"
                      max="1440"
                    />
                  </div>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <BaseSwitch v-model="automation.automation.close_friend_auto_place_item" label="自动对选定好友放互动道具" />
                    <BaseSwitch v-model="automation.automation.close_friend_auto_claim_reward" label="自动领取互动 / 等级提升奖励" />
                  </div>
                  <div v-if="automation.automation.close_friend_auto_place_item" class="space-y-2">
                    <!--
                      好友列表沿用 404 版的版式：标题行（说明 + 刷新）→ 搜索 → 带边框的两列勾选框 → 已选名单。
                      每行「昵称（GID）」等高对齐、超长昵称截断，列表限高内部滚动，不再随昵称长短参差。
                    -->
                    <div class="flex items-center justify-between gap-3">
                      <span class="text-xs text-[var(--muted-text)] font-medium">
                        选定好友（只有勾选的才会放道具，普通好友即可）
                      </span>
                      <BaseButton size="sm" variant="ghost" :loading="friendsLoading" @click="reloadFriends()">
                        刷新好友列表
                      </BaseButton>
                    </div>
                    <p v-if="friendsError" class="text-xs text-[var(--ui-danger)]">
                      {{ friendsError }}
                    </p>
                    <p v-else-if="!friendsLoading && !friendChoices.length" class="text-xs text-[var(--muted-text)]">
                      暂无好友数据，请先让该账号登录游戏后点「刷新好友列表」。
                    </p>
                    <template v-else>
                      <BaseInput v-model="friendFilter" placeholder="搜索好友昵称或 ID" clearable />
                      <div
                        v-if="filteredFriendChoices.length"
                        class="grid grid-cols-1 max-h-56 gap-1 overflow-auto border border-[var(--surface-border)] rounded p-2 sm:grid-cols-2"
                      >
                        <label
                          v-for="option in filteredFriendChoices"
                          :key="option.value"
                          class="min-h-7 flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-xs text-[var(--theme-text)] hover:bg-[var(--surface-2)]"
                          :title="option.label"
                        >
                          <input
                            type="checkbox"
                            class="h-3.5 w-3.5 shrink-0 accent-[var(--theme-primary)]"
                            :checked="selectedFriendGids.includes(option.value)"
                            @change="toggleInteractionFriend(option.value, ($event.target as HTMLInputElement).checked)"
                          >
                          <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
                        </label>
                      </div>
                      <p v-else class="text-xs text-[var(--muted-text)]">
                        没有匹配「{{ friendFilter }}」的好友
                      </p>
                    </template>
                    <div class="border border-[var(--surface-border)] rounded p-2 text-xs space-y-1.5">
                      <div class="text-[var(--muted-text)]">
                        已选好友（{{ selectedInteractionFriends.length }}）
                      </div>
                      <div v-if="selectedInteractionFriends.length" class="grid grid-cols-1 gap-1 sm:grid-cols-2">
                        <button
                          v-for="option in selectedInteractionFriends"
                          :key="option.value"
                          type="button"
                          class="h-7 min-w-0 flex items-center justify-between gap-2 rounded bg-[var(--surface-2)] px-2 text-left text-xs text-[var(--theme-text)] hover:bg-[var(--surface-2)]"
                          :title="`移除 ${option.label}`"
                          @click="toggleInteractionFriend(option.value, false)"
                        >
                          <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
                          <span class="shrink-0 text-[var(--muted-text)]" aria-hidden="true">×</span>
                        </button>
                      </div>
                      <p v-else class="text-[var(--muted-text)]">
                        尚未选择好友
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg p-4">
                <StrategyTimingPanel v-model:settings="strategy" section="friends" />
              </section>
            </div>
            <div v-else-if="activeModule === 'steal'" class="space-y-5">
              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-2">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  巡查节奏说明
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  偷菜巡查不再使用固定的巡查间隔或延迟设置。系统会根据已知好友农场的作物成熟时间动态计算下一次巡查的时机，成熟越近巡查越勤，避免固定间隔造成的空跑或错过窗口。开启右上角的开关即可自动运行。
                </p>
              </section>
            </div>

            <div v-else-if="activeModule === 'merchant'" class="space-y-4">
              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="mb-2 text-sm text-[var(--theme-text)] font-medium">
                    自动购买
                  </div>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <!--
                      mystery_shop_auto_buy 是神秘商人自动购买的**总开关**：下面「允许使用的货币」
                      与「购买通知」都依赖它。它此前只挂在死代码 AutomationSettingsForm.vue 里，
                      导致面板上能选货币、能开购买通知，却没有任何地方能打开自动购买本身。
                    -->
                    <BaseSwitch v-model="automation.automation.mystery_shop_auto_buy" label="自动购买商品" />
                    <BaseSwitch
                      v-model="automation.automation.skip_auto_social_cleanup"
                      label="巡田时保留农场放置道具"
                    />
                    <BaseSwitch v-model="automation.automation.farm_clear_props" label="巡田时清理自家小兔子和发疯大葱" />
                    <BaseSwitch v-model="automation.automation.farm_light_fireworks" label="巡田时点燃自家烟花（点燃后移除）" />
                  </div>
                  <p class="mt-2 text-xs text-[var(--muted-text)]">
                    自动购买关闭时，下面勾选的货币不会生效；「保留农场放置道具」开启后，巡田清理不会移除自己农场上摆放的道具（烟花、兔子、大葱、青蛙等）。
                  </p>
                </div>
              </section>
              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="mb-2 text-sm text-[var(--theme-text)] font-medium">
                    允许使用的货币
                  </div>
                  <div class="grid gap-3 lg:grid-cols-4 sm:grid-cols-2">
                    <BaseSwitch v-model="automation.automation.mystery_shop_allow_gold" label="金币" />
                    <BaseSwitch v-model="automation.automation.mystery_shop_allow_coupon" label="点券" />
                    <BaseSwitch v-model="automation.automation.mystery_shop_allow_gold_bean" label="金豆豆" />
                    <BaseSwitch v-model="automation.automation.mystery_shop_allow_diamond" label="钻石" />
                  </div>
                </div>
              </section>
              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="mb-2 text-sm text-[var(--theme-text)] font-medium">
                    消息与外部推送
                  </div>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <BaseSwitch v-model="automation.automation.mystery_shop_arrival_notify" label="到货提醒" />
                    <BaseSwitch v-model="automation.automation.mystery_shop_purchase_notify" label="购买通知" />
                  </div>
                  <p class="mt-2 text-xs text-[var(--muted-text)]">
                    神秘商人到货、自动购买成功都会记入顶栏「消息」，无需配置任何推送渠道。下面两个开关控制是否额外推送到外部渠道（渠道在「设置 → 下线提醒」配置）：到货提醒单独开启也会启动每 10 分钟巡查；购买通知需配合自动购买，仅在买成功后推送。
                  </p>
                </div>
              </section>

              <!-- 稀有商店（每周一/周五 00:00 刷新，看广告换架暂不支持） -->
              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <div class="text-sm text-[var(--theme-text)] font-medium">
                      稀有商店
                    </div>
                    <div class="mt-1 text-xs text-[var(--muted-text)]">
                      每周一、周五 00:00 刷新；看广告换架目前不支持。到点后每 30 分钟轮询一次，先买当前货架，每个自然日只做一次。
                    </div>
                  </div>
                  <BaseSwitch v-model="automation.automation.rare_shop_auto_refresh" label="每日自动刷新并购买" />
                </div>
                <div v-if="automation.automation.rare_shop_auto_refresh" class="pt-1 space-y-3">
                  <div class="grid gap-3 sm:grid-cols-2">
                    <BaseSelect
                      v-model="automation.automation.rare_shop_execute_time"
                      label="执行时段"
                      :options="rareExecuteTimeOptions"
                    />
                    <BaseInput
                      v-model.number="automation.automation.rare_shop_stagger_minutes"
                      label="错峰（分钟，0~59）"
                      type="number"
                      min="0"
                      max="59"
                    />
                  </div>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <BaseSwitch v-model="automation.automation.rare_shop_only_missing_illustrated" label="仅购买图鉴未解锁的种子" />
                    <BaseSwitch
                      v-model="automation.automation.rare_shop_purchase_notify"
                      label="购买提醒"
                      :disabled="!automation.automation.rare_shop_auto_refresh"
                    />
                  </div>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <BaseSwitch v-model="automation.automation.rare_shop_allow_gold" label="允许使用金币" />
                    <BaseSwitch v-model="automation.automation.rare_shop_allow_diamond" label="允许使用钻石" />
                  </div>
                  <p class="text-xs text-[var(--muted-text)]">
                    错峰会按账号固定偏移 0~N 分钟，避免多账号同分钟撞服务端。看广告刷新本身需要手机端完成，自动流程大概率失败，失败不影响后续读取。
                  </p>
                </div>
              </section>
            </div>

            <!-- 农场日常：任务、邮件、喂食、常驻宠物旅行与图鉴。 -->
            <div v-else-if="activeModule === 'daily'" class="space-y-4">
              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  日常任务
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.task" label="自动完成日常任务" />
                  <BaseSwitch v-model="automation.automation.task_after_farm" label="种植收获后巡查任务" />
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  每轮自动种植收获结束后巡查一次日常任务，任务奖励领取遵循日常任务开关。
                </p>
              </section>

              <section class="border border-[color-mix(in_srgb,var(--ui-blue)_40%,transparent)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="text-sm text-[var(--theme-text)] font-medium">
                    宠物旅行自动化
                  </div>
                  <div class="mt-1 text-xs text-[var(--muted-text)]">
                    按加点自动选狗出游、缺货买食物，并自动领信件 / 游历结算 / 川蜀纪行奖励。10 分钟检查一轮，首跑在连接就绪后约 3 分钟。
                  </div>
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.travel_auto_enabled" label="开启宠物旅行自动化" />
                  <BaseSwitch v-model="automation.automation.travel_auto_claim_letter" label="自动领取信件奖励" />
                  <BaseSwitch v-model="automation.automation.travel_auto_claim_settle" label="自动领取游历结算 / 日记奖励" />
                  <BaseSwitch v-model="automation.automation.travel_auto_claim_initial" label="自动领取初始道具（见面礼）" />
                  <BaseSwitch v-model="automation.automation.travel_auto_claim_card" label="自动收取好友赠送的明信片" />
                  <BaseSwitch v-model="automation.automation.travel_auto_claim_book_progress" label="自动领取图鉴进度奖励" />
                  <BaseSwitch v-model="automation.automation.travel_auto_activate_collection" label="自动激活收集到的文创藏品" />
                  <BaseSwitch v-model="automation.automation.travel_auto_claim_collection_score" label="自动领取藏品评分奖励" />
                </div>

                <div v-if="automation.automation.travel_auto_enabled" class="border-t border-[var(--surface-border)] pt-3 space-y-3">
                  <div class="grid gap-3 sm:grid-cols-2">
                    <BaseSwitch v-model="automation.automation.travel_auto_guard_swap" label="守护中的狗先收回再出游，出发后自动补看护" />
                    <BaseSwitch v-model="automation.automation.travel_auto_buy_food" label="食物库存为 0 时自动购买" />
                  </div>
                  <div v-if="automation.automation.travel_auto_buy_food">
                    <div class="mb-2 text-sm text-[var(--theme-text)] font-medium">
                      允许用来买食物的货币（默认只开金币）
                    </div>
                    <div class="grid gap-3 sm:grid-cols-3">
                      <BaseSwitch v-model="automation.automation.travel_auto_buy_allow_gold" label="金币" />
                      <BaseSwitch v-model="automation.automation.travel_auto_buy_allow_coupon" label="点券" />
                      <BaseSwitch v-model="automation.automation.travel_auto_buy_allow_diamond" label="钻石" />
                    </div>
                  </div>

                  <!-- 同游邀请：默认关，必须先勾好友，空列表谁都不处理 -->
                  <div class="travel-whitelist">
                    <div class="grid gap-3 sm:grid-cols-2">
                      <BaseSwitch v-model="automation.automation.travel_auto_invite" label="自动邀请指定好友同游" />
                      <BaseSwitch v-model="automation.automation.travel_auto_accept_invite" label="自动接受指定好友的同游邀请" />
                    </div>

                    <div class="travel-whitelist__head">
                      <div class="travel-whitelist__title">
                        <span class="travel-whitelist__name">同游白名单</span>
                        <span class="travel-whitelist__hint">不勾 = 谁都不邀请 / 不接受</span>
                      </div>
                      <BaseInput v-model="travelFriendFilter" class="travel-whitelist__search" placeholder="搜昵称或 ID" clearable />
                      <div class="travel-whitelist__tools">
                        <span class="travel-whitelist__count">邀请 {{ travelInviteUids.length }} · 接受 {{ travelAcceptUids.length }}</span>
                        <BaseButton size="sm" variant="ghost" :loading="friendsLoading" @click="reloadFriends(true)">
                          刷新好友
                        </BaseButton>
                      </div>
                    </div>

                    <div class="mt-2 rounded-lg bg-[var(--surface-2)] p-2 text-xs space-y-3">
                      <div>
                        <div class="mb-1">
                          已选邀请好友（{{ selectedInviteFriends.length }}）
                        </div>
                        <div class="flex flex-wrap gap-2">
                          <button v-for="option in selectedInviteFriends" :key="option.value" type="button" class="border border-[var(--surface-border)] rounded px-2 py-1" :title="`移除 ${option.label}`" @click="toggleTravelUid('invite', option.value, false)">
                            {{ option.label }} ×
                          </button>
                          <span v-if="!selectedInviteFriends.length" class="text-[var(--muted-text)]">尚未选择邀请好友</span>
                        </div>
                      </div>
                      <div>
                        <div class="mb-1">
                          已选接受好友（{{ selectedAcceptFriends.length }}）
                        </div>
                        <div class="flex flex-wrap gap-2">
                          <button v-for="option in selectedAcceptFriends" :key="option.value" type="button" class="border border-[var(--surface-border)] rounded px-2 py-1" :title="`移除 ${option.label}`" @click="toggleTravelUid('accept', option.value, false)">
                            {{ option.label }} ×
                          </button>
                          <span v-if="!selectedAcceptFriends.length" class="text-[var(--muted-text)]">尚未选择接受好友</span>
                        </div>
                      </div>
                      <p class="text-[var(--muted-text)]">
                        选择后点击底部“保存”或“保存并关闭”生效；搜索不会清除已选好友。
                      </p>
                    </div>

                    <p v-if="friendsError" class="mt-2 text-xs text-[var(--ui-danger)]">
                      {{ friendsError }}
                    </p>
                    <p v-else-if="travelFriendChoices.length === 0" class="mt-2 text-xs text-[var(--muted-text)]">
                      没有读到好友列表。确认该账号已连接后点「刷新好友」。
                    </p>

                    <div v-else class="travel-whitelist__table">
                      <div class="travel-whitelist__row travel-whitelist__row--head">
                        <span class="travel-whitelist__col-who">
                          <span>好友</span>
                          <em v-if="filteredTravelFriends.length !== travelFriendChoices.length">
                            {{ filteredTravelFriends.length }} / {{ travelFriendChoices.length }}
                          </em>
                        </span>
                        <span class="travel-whitelist__col-act" :class="{ 'is-on': automation.automation.travel_auto_invite }">
                          邀请
                        </span>
                        <span class="travel-whitelist__col-act" :class="{ 'is-on': automation.automation.travel_auto_accept_invite }">
                          接受
                        </span>
                      </div>
                      <div class="travel-whitelist__body">
                        <div
                          v-for="option in filteredTravelFriends"
                          :key="option.value"
                          class="travel-whitelist__row"
                          :class="{ 'is-picked': travelInviteUids.includes(option.value) || travelAcceptUids.includes(option.value) }"
                        >
                          <div class="travel-whitelist__who" :title="`${option.name}（${option.value}）`">
                            <img
                              v-if="option.avatarUrl && !travelAvatarErrors.has(option.value)"
                              class="travel-whitelist__avatar"
                              :src="option.avatarUrl"
                              alt=""
                              loading="lazy"
                              @error="markTravelAvatarError(option.value)"
                            >
                            <span v-else class="travel-whitelist__avatar is-empty">{{ option.name.slice(0, 1) }}</span>
                            <span class="travel-whitelist__nick">{{ option.name }}</span>
                            <span class="travel-whitelist__uid">{{ option.value }}</span>
                          </div>
                          <span class="travel-whitelist__col-act">
                            <BaseCheckbox
                              :model-value="travelInviteUids.includes(option.value)"
                              :aria-label="`邀请 ${option.name} 同游`"
                              @update:model-value="value => toggleTravelUid('invite', option.value, Boolean(value))"
                            />
                          </span>
                          <span class="travel-whitelist__col-act">
                            <BaseCheckbox
                              :model-value="travelAcceptUids.includes(option.value)"
                              :aria-label="`接受 ${option.name} 的同游邀请`"
                              @update:model-value="value => toggleTravelUid('accept', option.value, Boolean(value))"
                            />
                          </span>
                        </div>
                        <p v-if="!filteredTravelFriends.length" class="travel-whitelist__empty">
                          没有匹配「{{ travelFriendFilter }}」的好友
                        </p>
                      </div>
                    </div>

                    <div v-if="travelFriendChoices.length" class="travel-whitelist__bulk">
                      <span class="travel-whitelist__bulk-label">邀请</span>
                      <button type="button" class="travel-whitelist__link" @click="selectTravelWhitelist('invite', true)">
                        全选
                      </button>
                      <button type="button" class="travel-whitelist__link" @click="selectTravelWhitelist('invite', false)">
                        清空
                      </button>
                      <span class="travel-whitelist__bulk-label">接受</span>
                      <button type="button" class="travel-whitelist__link" @click="selectTravelWhitelist('accept', true)">
                        全选
                      </button>
                      <button type="button" class="travel-whitelist__link" @click="selectTravelWhitelist('accept', false)">
                        清空
                      </button>
                      <span class="travel-whitelist__hint">批量只作用于当前筛选结果</span>
                    </div>

                    <p class="travel-whitelist__note">
                      邀请只在出发后 60 分钟内发出，且只发给「当前可邀请」的好友；已经发过、正在等对方响应的人不会重复邀请。接受邀请会直接进入好友的行程，所以自己已经在旅行时不会接受。
                    </p>
                  </div>

                  <p class="text-xs text-[var(--muted-text)]">
                    先按「旅行加快 +X%」从高到低选狗：旅行中、休息中、疲劳中、未解锁、守护中的都不出游；加点最高的狗正在看护时先收回它，出发成功后让另一条空闲狗接替看护。食物优先选已解锁的高等级，库存为 0 时按上面允许的货币买 1 份并重读状态确认；玩具只从有库存的里挑。领取 / 出发 / 购买串行执行，笔间隔 800ms，和其它自动任务共用同一把锁。
                  </p>
                </div>
                <p v-else class="text-xs text-[var(--muted-text)]">
                  关闭后可在「宠物 → 宠物旅行」里手动出发与领取游历结算。
                </p>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  每日邮箱奖励
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  每天到设定时刻检查一次邮箱并领取可领邮件；当天检查完（含无奖励、失败）就不再重复请求，次日同一时刻再来。
                </p>
                <HourInput
                  v-model="automation.emailClaimHour"
                  class="w-full sm:max-w-xs"
                  label="自动邮箱领取（时）"
                  help="默认 10 时，0 时为午夜；加减到边界会循环。"
                />
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  宠物喂食
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.pet_feed_dog_food" label="自动喂狗粮" />
                  <BaseSwitch v-model="automation.automation.pet_feed_dog_food_auto_buy" label="狗粮不足自动购买礼包" />
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  保持上场宠物的看护时长：不足一周时自动用背包狗粮补满；狗粮不足时自动从商城购买狗粮礼包（每次检查最多买 2 个）。每小时检查并喂食一次，上线时立即检查一次。
                </p>
              </section>

              <!-- 宠物看护自动化（上游 2026-12-18 新增）：按目标看护天数补狗粮，与上面的「宠物喂食」是两条链路。 -->
              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="text-sm text-[var(--theme-text)] font-medium">
                    宠物看护自动化
                  </div>
                  <div class="mt-1 text-xs text-[var(--muted-text)]">
                    看护剩余时长不足时自动补狗粮：背包优先，不足时按允许的币种买 1 份；点券开关打开时组合包会一次全喂完。30 分钟一轮，一轮最多买 1 份。
                  </div>
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.pet_auto_feed" label="看护不足时自动买狗粮并喂食" />
                  <BaseSwitch v-model="automation.automation.pet_auto_feed_use_coupon" label="允许用点券购买狗粮" />
                </div>
                <div v-if="automation.automation.pet_auto_feed" class="grid gap-3 sm:grid-cols-2">
                  <BaseInput
                    v-model.number="automation.automation.pet_auto_feed_target_days"
                    label="目标看护时长（天）"
                    type="number"
                    :min="1"
                    :max="30"
                    :step="1"
                  />
                </div>
                <p v-if="automation.automation.pet_auto_feed" class="text-xs text-[var(--muted-text)]">
                  默认只使用金币购买狗粮。打开「允许用点券购买狗粮」后才会花点券（1002），同档次优先点券；点券买的是 1/3/5 天组合包（共 9 天），触发时会把背包里可用狗粮一次全部喂完（不按缺口截断，仍受 30 天上限约束）。钻石与币种未确认的商品一律不买，余额不足直接跳过。没有上场犬只时不喂食。
                </p>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="text-sm text-[var(--theme-text)] font-medium">
                    收藏图鉴
                  </div>
                  <div class="mt-1 text-xs text-[var(--muted-text)]">
                    每天检查一次：自动领取可领的作物 / 超变图鉴奖励，并自动购买「未点亮 + 可下单 + 背包里没有」的种子（每种 1 个）。开关由关变开后保存会立即检查一次，自动购买会实际消耗金币。
                  </div>
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <!--
                    farm_illustrated 是图鉴领奖的**总开关**：后端 illustrated-automation.ts 的
                    enabled() 只认这个键，默认 true、每 5 分钟巡检一次，且带「发出前落盘 + 回读确认」
                    的防重放保护。它此前只挂在 AutomationSettingsForm.vue，而那个组件自 v3.30.0
                    起不再被 Settings.vue 引用、唯一调用方 RanchStrategy 又恒传 in-ranch
                    （组件内 7 处 v-if="!inRanch" 恒假），所以用户**根本关不掉自动领奖**。
                    下面三个 illustrated_* 是「每日一次性任务」的子开关（默认 false），
                    与这个高频巡检不是同一条链路，必须分开呈现，不能合并。
                  -->
                  <BaseSwitch v-model="automation.automation.farm_illustrated" label="自动领取图鉴奖励（每 5 分钟巡检）" />
                  <BaseSwitch v-model="automation.automation.illustrated_auto_claim_rewards" label="每日自动领取图鉴奖励" />
                  <BaseSwitch v-model="automation.automation.illustrated_auto_buy_missing_seeds" label="自动购买未点亮种子" />
                  <BaseSwitch v-model="automation.automation.illustrated_buy_skip_bag" label="一键购买跳过背包已有" />
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  「每 5 分钟巡检」走高频通道，带发出前落盘与回读确认，领奖结果未确认时会自动暂停重试；「每日」那条每天只跑一次。两条链路互不替代，关掉其中一个不会影响另一个。
                </p>
              </section>
            </div>

            <!-- 牧场：按 养殖与收获 / 饲料与设施 / 牧场好友 / 牧场偷取 / 兑换集市 / 日常 六个模块分别配置 -->
            <div v-else-if="activeModule && activeModule.startsWith('ranch_')" class="space-y-4">
              <section
                v-if="activeModule === 'ranch_husbandry' || activeModule === 'ranch_feed'"
                class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3"
              >
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  巡查与养殖策略
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseInput
                    v-model="automation.automation.ranch_check_minutes"
                    type="number"
                    :min="RANCH_AUTOMATION_LIMITS.checkMinutes.min"
                    :max="RANCH_AUTOMATION_LIMITS.checkMinutes.max"
                    label="巡查间隔（分钟）"
                  />
                  <BaseSelect v-model="automation.automation.ranch_strategy" label="养殖策略" :options="RANCH_STRATEGY_OPTIONS" />
                  <BaseSelect v-model="automation.automation.ranch_bag_fallback" label="缺货回退" :options="RANCH_BAG_FALLBACK_OPTIONS" />
                </div>
                <p class="text-xs text-[var(--muted-text)]">
                  牧场按上面的间隔巡查；除「牧场任务」「每日分享」外，其余动作默认关闭，开启后才会自动执行。
                </p>
              </section>

              <section class="border border-[var(--surface-border)] rounded-lg bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] p-4 space-y-3">
                <div class="text-sm text-[var(--theme-text)] font-medium">
                  {{ activeInfo?.title }}开关
                </div>
                <p v-if="activeModule === 'ranch_daily'" class="text-xs text-[var(--muted-text)]">
                  牧场任务、订单、每日福利与奖励：任务奖励与分享礼包按巡查间隔复查，每日福利与图鉴奖励每天各检查一次。
                </p>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch
                    v-for="item in activeRanchSwitches"
                    :key="item.key"
                    v-model="automation.automation[item.key]"
                    :label="item.label"
                  />
                </div>
              </section>
            </div>

            <!-- 活动：限时活动自动化开关。 -->
            <div v-else-if="activeModule === 'events'" class="space-y-4">
              <section class="border border-[color-mix(in_srgb,var(--ui-warning-fill)_40%,transparent)] rounded-lg p-4 space-y-3">
                <div>
                  <h3 class="text-sm text-[var(--theme-text)] font-medium">
                    川蜀纪行战令
                  </h3>
                  <p class="mt-1 text-xs text-[var(--muted-text)]">
                    活动开放期间定期检查并领取已达成的战令档位；不购买进阶资格，不依赖宠物旅行自动化总开关。
                  </p>
                </div>
                <BaseSwitch v-model="automation.automation.chuanshu_auto_claim_pass" label="自动领取川蜀纪行战令" />
              </section>
              <section class="border border-[var(--surface-border)] rounded-lg p-4 space-y-3">
                <h3 class="text-sm font-medium">
                  节令小札
                </h3>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.star_solar_claim" label="自动领取节令小礼" />
                  <BaseSwitch v-model="automation.automation.star_solar_quiz_claim" label="自动领取答题附加奖励" />
                </div>
              </section>

              <section v-if="!mugeEnded" class="border border-[color-mix(in_srgb,var(--ui-success)_40%,transparent)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="text-sm text-[var(--theme-text)] font-medium">
                    牧歌初启
                  </div>
                  <div class="mt-1 text-xs text-[var(--muted-text)]">
                    开关可以提前设置，自动化仅在活动开放时运行。自动答题保留已保存的答案，未答题目默认选第一项，完整保存后再结算领取；不清空进度，已结算不重复提交。
                  </div>
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-for="item in mugeSettings" :key="item.key" v-model="automation.automation[item.key]" :label="item.label" />
                </div>
              </section>

              <section v-if="!shareRewardEnded" class="border border-[color-mix(in_srgb,var(--ui-warning-fill)_40%,transparent)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="text-sm text-[var(--theme-text)] font-medium">
                    快乐不独享
                  </div>
                  <div class="mt-1 text-xs text-[var(--muted-text)]">
                    自动分享领取首次分享快乐值，无需好友点击；自动领取每日快乐值和已达成的档位奖励。
                  </div>
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.share_reward_share" label="自动分享" />
                  <BaseSwitch v-model="automation.automation.share_reward_daily" label="自动领取每日快乐值" />
                  <BaseSwitch v-model="automation.automation.share_reward_milestones" label="自动领取档位奖励" />
                </div>
              </section>

              <MilkTeaActivityPanel v-if="!milkTeaEnded" v-model:automation="automation" />

              <YishuHuanfuActivityPanel v-if="!yishuEnded" v-model:automation="automation" />

              <!-- 琼酿换万金（上游 2026-12-18 新增活动）：黑布林种子 + 三轮酿造 + 分享出售。 -->
              <section class="border border-[color-mix(in_srgb,var(--ui-success)_40%,transparent)] rounded-lg p-4 space-y-3">
                <div>
                  <div class="text-sm text-[var(--theme-text)] font-medium">
                    琼酿换万金
                  </div>
                  <div class="mt-1 text-xs text-[var(--muted-text)]">
                    10 分钟检查一次；黑布林种子按天领取，领过不会重复发请求。有黑布林时自动全选投入，逐轮酿造至第 3 轮后执行分享并以 1.5 倍奖励出售；若上次中途中断，会从当前轮次继续完成。
                  </div>
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <BaseSwitch v-model="automation.automation.qingmei_auto_claim_seed" label="每天自动领取黑布林种子" />
                  <BaseSwitch v-model="automation.automation.qingmei_auto_brew_sell" label="自动三轮酿造并在分享后出售" />
                  <BaseSwitch v-model="automation.automation.qingmei_auto_plant" label="自动巡田时优先在空地播种黑布林" />
                </div>
              </section>
            </div>
          </div>
          <footer class="flex justify-end gap-2 border-t bg-[color-mix(in_srgb,var(--surface-2)_70%,transparent)] px-5 py-4 sm:px-6">
            <BaseButton variant="secondary" size="sm" @click="cancel">
              取消
            </BaseButton>
            <BaseButton size="sm" :loading="saving" @click="finish">
              保存并关闭
            </BaseButton>
          </footer>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* 宠物旅行自动化 · 同游白名单（与上游 li 的 AutomationSettingsForm 同一套样式） */
.travel-whitelist {
  display: flex;
  margin-top: 16px;
  flex-direction: column;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: color-mix(in srgb, var(--ui-surface-soft) 78%, transparent);
}

.travel-whitelist__head {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px 10px;
  margin-top: 12px;
}

.travel-whitelist__title {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
  margin-right: auto;
}

.travel-whitelist__name {
  color: var(--ui-ink);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
}

.travel-whitelist__hint {
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  line-height: 16px;
}

.travel-whitelist__search {
  flex: 0 0 auto;
  width: 168px;
}

.travel-whitelist__tools {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}

.travel-whitelist__count {
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}

.travel-whitelist__table {
  margin-top: 10px;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  /* 用比卡片高一级的表面色：深色主题下才和卡片分得开。 */
  background: var(--ui-surface-strong);
}

.travel-whitelist__body {
  max-height: 220px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.travel-whitelist__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 72px 72px;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 10px;
}

.travel-whitelist__row--head {
  min-height: 30px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-table-head);
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  font-weight: 600;
}

.travel-whitelist__col-who {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.travel-whitelist__col-who em {
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  font-style: normal;
  font-variant-numeric: tabular-nums;
  font-weight: 400;
}

.travel-whitelist__col-act {
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 列头跟着开关状态变色，省掉「生效中 / 未开启」这类占字的说明。 */
.travel-whitelist__row--head .travel-whitelist__col-act.is-on {
  color: var(--ui-primary);
}

.travel-whitelist__row:not(.travel-whitelist__row--head):hover {
  background: color-mix(in srgb, var(--ui-primary-soft) 45%, transparent);
}

.travel-whitelist__row.is-picked {
  background: color-mix(in srgb, var(--ui-primary-soft) 28%, transparent);
}

.travel-whitelist__who {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.travel-whitelist__avatar {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  border-radius: 7px;
  background: var(--ui-surface-soft);
  object-fit: cover;
}

.travel-whitelist__avatar.is-empty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  font-weight: 600;
}

.travel-whitelist__nick {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: var(--text-footnote, 13px);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.travel-whitelist__uid {
  flex: 0 0 auto;
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}

.travel-whitelist__empty {
  padding: 12px 10px;
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
}

.travel-whitelist__bulk {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.travel-whitelist__bulk-label {
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
}

.travel-whitelist__link {
  padding: 0;
  border: none;
  background: none;
  color: var(--ui-primary);
  cursor: pointer;
  font-size: var(--text-caption, 12px);
}

.travel-whitelist__link:hover {
  text-decoration: underline;
}

.travel-whitelist__link:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.travel-whitelist__bulk .travel-whitelist__hint {
  margin-left: 4px;
}

.travel-whitelist__note {
  margin-top: 8px;
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  line-height: 18px;
}
.settings-tools-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 5px;
}
.settings-tools-heading h3 {
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
}
.settings-tools-heading span {
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}
.settings-tools-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: start;
}
@media (max-width: 1023px) {
  .settings-tools-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
