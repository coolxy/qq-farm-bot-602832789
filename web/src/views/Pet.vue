<script setup lang="ts">
import type { BuyDialogItem } from '@/components/commerce/ShopBuyDialog.vue'
import type { ActivityPetDto, PetShopGoodsDto } from '@/stores/commerce'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import PetShopPanel from '@/components/commerce/PetShopPanel.vue'
import ShopBuyDialog from '@/components/commerce/ShopBuyDialog.vue'
import PageTabs from '@/components/PageTabs.vue'
import PetTravelPanel from '@/components/pet/PetTravelPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import FarmPageHeader from '@/components/ui/FarmPageHeader.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { usePetStore } from '@/stores/pet'
import { useToastStore } from '@/stores/toast'

type PetTab = 'pets' | 'travel' | 'shop' | 'logs' | 'capital'

const route = useRoute()
const accountStore = useAccountStore()
const petStore = usePetStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { snapshot, dogs, foods, protectLogs, loading, usingFood, operatingDogId, protectLogsLoading, capitalMode, claimingGifts, giftError } = storeToRefs(petStore)
const { petShop, purchasingGoodsId, error: commerceStoreError } = storeToRefs(commerceStore)
// 「宠物装扮」原在「个人 → 宠物 → 商店」（上游），本地宠物相关玩法统一收在宠物页；兼容 /game-mall?tab=petshop 的跳转。
const PET_TABS: PetTab[] = ['pets', 'travel', 'shop', 'logs', 'capital']
const tab = ref<PetTab>(PET_TABS.includes(route.query.tab as PetTab) ? route.query.tab as PetTab : 'pets')
const travelPanel = ref<{ refresh: (resetPolicy?: boolean) => Promise<void> | void, busy?: boolean } | null>(null)
const feedCounts = reactive<Record<number, number>>({})
const capitalDraft = reactive({ enabled: false, dogId: 0, leadSeconds: 10 })
const savingCapital = ref(false)

/**
 * 牧场概览「守卫犬与喂食」的落点。
 *
 * evolution 的 `views/Ranch.vue:96` 跳 `/activity?panel=dog`，由 `Activity.vue` 里的
 * `GameUpdatePanel` 读 `$route.query.panel === 'dog'` 展开守卫犬区并 `scrollIntoView`。
 * 本地没有 `GameUpdatePanel.vue`，守卫犬状态 / 喂食补给 / 同气连枝礼包都落在本页「宠物管理」
 * 页签右侧那块，所以牧场概览改为跳 `/pet?section=feed`，由这里滚动到喂食补给区。
 *
 * 必须监听 `route.query.section` 而不只读一次：牧场概览 → 本页是同路由不同 query 的跳转，
 * 组件不会重新挂载，只读一次会漏掉第二次点击。
 */
const feedSection = ref<HTMLElement | null>(null)
async function focusFeedSection() {
  if (route.query.section !== 'feed')
    return
  tab.value = 'pets'
  await nextTick()
  feedSection.value?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
}

const tabs: { key: PetTab, label: string, icon: string }[] = [
  { key: 'pets', label: '宠物管理', icon: 'i-fas-paw' },
  // 「宠物旅行」原挂在「个人」页，现统一收进宠物页：宠物相关玩法集中在一处。
  { key: 'travel', label: '宠物旅行', icon: 'i-carbon-dog-walker' },
  { key: 'shop', label: '宠物装扮', icon: 'i-carbon-paint-brush' },
  { key: 'logs', label: '守护记录', icon: 'i-carbon-security' },
  { key: 'capital', label: '资本模式', icon: 'i-carbon-time' },
]
const pageTabs = computed(() => tabs.map(tab => ({ value: tab.key, label: tab.label, icon: tab.icon })))
const sortedDogs = computed(() => [...dogs.value].sort((a, b) => Number(b.active) - Number(a.active) || Number(b.owned) - Number(a.owned) || Number(b.activatable) - Number(a.activatable) || b.rarity - a.rarity))
const ownedCount = computed(() => dogs.value.filter(dog => dog.owned).length)
const deployed = computed(() => dogs.value.find(dog => dog.active) || null)
const remainSeconds = computed(() => Math.max(0, Number(snapshot.value?.remainingDuration) || 0))
const maxSeconds = computed(() => Math.max(0, Number(snapshot.value?.maxProtectDuration) || 0))
const foodPercent = computed(() => {
  const maximum = Math.max(maxSeconds.value || 0, 1)
  return Math.min(100, Math.max(0, (remainSeconds.value / maximum) * 100))
})
// 上游 PR #125 的 durationLow：守护剩余不足一天时给出醒目提示，避免宠物断粮。
const durationLow = computed(() => !!deployed.value && remainSeconds.value < 86400)
// 待领「同气连枝礼包」份数：后端 getPetInfo 已下发 pendingGiftCount，
// evolution 的 GameUpdatePanel 用它显示「待领技能礼包 N 份」，本地此前没有任何 UI 展示。
const pendingGiftCount = computed(() => Math.max(0, Number(snapshot.value?.pendingGiftCount) || 0))

// 上游 PR #125 的 rarityTone：稀有度药丸徽章，4+ 金 / 3 蓝 / 2 绿 / 其余灰。
// rarity 与 rarityLabel 后端和 store 早已下发，这里只补显示，不动接口与数据结构。
type RarityTone = 'gold' | 'blue' | 'green' | 'plain'
function rarityTone(rarity: number): RarityTone {
  if (rarity >= 4)
    return 'gold'
  if (rarity === 3)
    return 'blue'
  if (rarity === 2)
    return 'green'
  return 'plain'
}

/* —— 犬只购买 / 品质显示（同步上游 PR #20）：宠物管理里的 dog.id 即宠物店 goods.itemId —— */
/** 在售犬只：按 itemId 索引宠物店商品（含货币图标、价格、限购）。 */
const shopDogById = computed(() => {
  const map = new Map<number, PetShopGoodsDto>()
  for (const g of petShop.value?.dogs || [])
    map.set(g.itemId, g)
  return map
})
/** 活动限时犬只：按 itemId 索引（如护主犬、比熊犬）。 */
const activityDogById = computed(() => {
  const map = new Map<number, ActivityPetDto>()
  for (const a of petShop.value?.activityPets || []) {
    if (a.kind === 'dog')
      map.set(a.itemId, a)
  }
  return map
})
function shopDogOf(dog: { id: number }) {
  return shopDogById.value.get(dog.id)
}
function activityDogOf(dog: { id: number }) {
  return activityDogById.value.get(dog.id)
}
/** 品质星级颜色优先取商店/活动数据里的官方 rarityColor。 */
function petRarityColor(dog: { id: number }) {
  return shopDogOf(dog)?.rarityColor || activityDogOf(dog)?.rarityColor || ''
}

/** 购买确认弹窗（复用商城购买弹窗，含货币图标/品质/价格/限购）。 */
const buyShow = ref(false)
const buyItem = ref<BuyDialogItem | null>(null)
const buyGoods = ref<PetShopGoodsDto | null>(null)
function openBuy(g: PetShopGoodsDto) {
  buyGoods.value = g
  buyItem.value = {
    key: `pet-${g.id}`,
    name: g.name,
    image: g.image,
    rarity: g.rarity,
    rarityColor: g.rarityColor,
    price: g.price,
    currencyName: g.currency?.name || '金币',
    currencyImage: g.currency?.image || '',
    limitRemaining: g.limitCount ? Math.max(0, g.limitCount - g.bought) : null,
    owned: g.owned,
  }
  buyShow.value = true
}
async function confirmBuy(count: number) {
  const id = String(currentAccountId.value || '')
  const g = buyGoods.value
  if (!id || !g)
    return
  const ok = await commerceStore.buyShopGoods(id, 3, g, count)
  if (ok) {
    toast.success(`购买成功：${g.name}`)
    buyShow.value = false
    // 购买后刷新宠物列表（可能已拥有/可激活）与商店限购状态
    await Promise.all([load(), commerceStore.fetchPetShop(id)])
  }
  else {
    toast.error(commerceStoreError.value || '购买失败')
  }
}

function getFeedCount(foodId: number) {
  return feedCounts[foodId] ?? 1
}

function setFeedCount(foodId: number, value: number, available: number) {
  const maximum = Math.max(1, Math.min(available, 99))
  feedCounts[foodId] = Math.min(maximum, Math.max(1, Math.trunc(Number(value) || 1)))
}

function invalidFeedCount(foodId: number, available: number) {
  const count = getFeedCount(foodId)
  return !Number.isInteger(count) || count < 1 || count > Math.min(available, 99)
}

/** 上游 PR #125 的 feedTitle：按钮灰着时告诉用户具体原因，可用时说明本次份数。 */
function feedTitle(food: { id: number, count: number }) {
  if (food.count <= 0)
    return '狗盆中没有该狗粮'
  if (usingFood.value)
    return '正在喂食中'
  if (invalidFeedCount(food.id, food.count))
    return '喂食份数需为 1–库存之间的整数'
  return `立即喂食 ${getFeedCount(food.id)} 份`
}

function duration(seconds: number) {
  if (seconds <= 0)
    return '未补充'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days)
    return `${days}天 ${hours}小时`
  if (hours)
    return `${hours}小时 ${minutes}分钟`
  return `${minutes}分钟`
}

function logTime(timestamp: number) {
  const ms = Number(timestamp) > 1e12 ? Number(timestamp) : Number(timestamp) * 1000
  return new Date(ms).toLocaleString()
}

async function load() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  try {
    await Promise.all([
      petStore.fetchPetInfo(id),
      tab.value === 'logs' ? petStore.fetchProtectLogs(id) : Promise.resolve(true),
      petStore.fetchCapitalMode(id),
      commerceStore.fetchPetShop(id), // 犬只购买所需：货币图标/价格/限购/活动犬
    ])
    Object.assign(capitalDraft, {
      enabled: capitalMode.value.enabled,
      dogId: capitalMode.value.dogId,
      leadSeconds: capitalMode.value.leadSeconds,
    })
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '加载失败')
  }
  // 数据到位后再滚动：首次挂载时锚点已在 DOM 里，但喂食清单要等 fetchPetInfo 才填充。
  await focusFeedSection()
}

const pageRefreshing = computed(() => loading.value || (tab.value === 'travel' && travelPanel.value?.busy === true))
const pageRefreshDisabled = computed(() => !currentAccountId.value
  || (tab.value !== 'travel' && (usingFood.value || operatingDogId.value > 0)))

async function refreshCurrentPage() {
  if (tab.value === 'travel') {
    await travelPanel.value?.refresh()
    return
  }
  await load()
}

/**
 * 手动拾取全部待领「同气连枝礼包」。
 *
 * evolution 由 `GameUpdatePanel` 的守卫犬区展示「待领技能礼包 N 份」并可手动拾取；
 * 本地 store 早有 `claimDogSkillGifts` 却零 UI 调用，只能靠 Worker 收到
 * `dogSkillGiftPending` 事件时自动领。补上这一环，让牧场概览的入口真正能操作。
 */
async function claimSkillGifts() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  try {
    const data = await petStore.claimDogSkillGifts(id)
    if (data === null) {
      toast.error(giftError.value || '拾取礼包失败')
      return
    }
    const claimed = Math.max(0, Number(data.claimed) || 0)
    toast.success(claimed > 0 ? `已拾取同气连枝礼包 x${claimed}` : '当前没有待领的同气连枝礼包')
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '拾取礼包失败')
  }
}

async function saveCapitalSettings() {
  if (savingCapital.value)
    return
  savingCapital.value = true
  try {
    await petStore.saveCapitalMode(String(currentAccountId.value), { ...capitalDraft })
    toast.success('设置已保存')
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '保存失败')
  }
  finally {
    savingCapital.value = false
  }
}

async function action(run: () => Promise<any>, message: string) {
  try {
    const result = await run()
    if (result === null)
      toast.error(petStore.error || '操作失败')
    else
      toast.success(message)
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '操作失败')
  }
}

// 切页签不要重新拉整份数据，更不能用服务端值覆盖「资本模式」里还没保存的草稿；
// 只有切换账号 / 首次进入 / 手动点刷新才重新同步配置。日志页单独补拉一次即可。
watch(currentAccountId, load)
watch(tab, (next) => {
  const id = String(currentAccountId.value || '')
  if (!id || next !== 'logs')
    return
  void Promise.resolve(petStore.fetchProtectLogs(id)).catch(() => null)
})
// 牧场概览的「守卫犬与喂食」是同路由不同 query 的跳转（/pet?section=feed），组件不会重新挂载，
// 只在 onMounted 里读一次会漏掉第二次点击，必须监听 query 变化。
watch(() => route.query.section, () => {
  void focusFeedSection()
})
onMounted(load)
</script>

<template>
  <section class="pet-page flex flex-col gap-3 lg:h-full lg:min-h-0 lg:flex-1 lg:overflow-hidden">
    <FarmPageHeader scene title="宠物小屋" description="照顾守护伙伴，备好每一天的补给。" icon="i-fas-paw">
      <BaseButton variant="primary" size="sm" :loading="pageRefreshing" :disabled="pageRefreshDisabled" aria-label="刷新宠物数据" @click="refreshCurrentPage">
        <span v-if="!pageRefreshing" class="i-carbon-renew mr-1" />刷新
      </BaseButton>
    </FarmPageHeader>

    <PageTabs v-model:value="tab" :tabs="pageTabs" aria-label="宠物功能" class="shrink-0" />

    <div v-if="!currentAccountId" class="min-h-72 flex flex-1 flex-col items-center justify-center farm-card rounded-lg p-8 text-center">
      <span class="i-carbon-user-avatar mb-3 text-4xl text-[var(--ui-subtle)]" />
      <h2 class="text-[length:var(--text-headline)] text-[var(--theme-text)] font-semibold">
        请选择农场账号
      </h2>
      <p class="mt-1 text-sm text-[var(--muted-text)]">
        选择账号后即可管理宠物与守护状态
      </p>
    </div>

    <ListSkeleton v-else-if="loading && !dogs.length" :rows="5" />

    <template v-else-if="tab === 'pets'">
      <div class="pet-workspace flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,0.85fr)] lg:min-h-0 lg:flex-1">
        <section class="flex flex-col farm-card rounded-lg lg:min-h-0 lg:overflow-hidden">
          <div class="pet-guardian-strip guardian-strip flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--surface-border)] p-3 sm:flex-nowrap sm:p-4">
            <div class="grid h-16 w-16 shrink-0 place-items-center rounded-lg bg-[var(--surface-2)]">
              <img v-if="deployed?.image" :src="deployed.image" :alt="deployed.name" class="h-14 w-14 object-contain">
              <span v-else class="i-fas-paw text-2xl text-[var(--ui-subtle)]" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="mb-1 flex flex-wrap items-center gap-2">
                <span class="text-xs text-[var(--muted-text)]">当前守护</span>
                <span class="rounded px-1.5 py-0.5 text-[11px] font-medium" :class="deployed ? 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]' : 'bg-[var(--surface-2)] text-[var(--muted-text)]'">
                  {{ deployed ? '守护中' : '未派出' }}
                </span>
              </div>
              <div class="min-w-0 flex items-center gap-2">
                <h2 class="min-w-0 truncate text-[length:var(--text-title)] text-[var(--theme-text)] font-semibold">
                  {{ deployed?.name || '选择一只宠物开始守护' }}
                </h2>
                <span v-if="deployed" class="pet-rarity" :class="`pet-rarity--${rarityTone(deployed.rarity)}`">{{ deployed.rarityLabel }}</span>
              </div>
              <p class="mt-0.5 hidden truncate text-xs text-[var(--muted-text)] sm:block">
                {{ deployed?.skillDescription || `已拥有 ${ownedCount} 只宠物` }}
              </p>
            </div>
            <BaseButton v-if="deployed" variant="primary" size="sm" :disabled="operatingDogId > 0" @click="action(() => petStore.withdrawDog(String(currentAccountId), deployed?.id || 0), '宠物已召回')">
              <span class="i-carbon-pause mr-1" />召回
            </BaseButton>
          </div>

          <div class="flex shrink-0 items-center justify-between gap-3 px-3 pb-1 pt-3 sm:px-4">
            <div>
              <h2 class="text-[length:var(--text-headline)] text-[var(--theme-text)] font-semibold">
                宠物伙伴
              </h2>
              <p class="text-xs text-[var(--muted-text)]">
                已拥有 {{ ownedCount }} / {{ dogs.length }}
              </p>
            </div>
            <span class="hidden text-xs text-[var(--muted-text)] sm:block">选择伙伴切换守护</span>
          </div>

          <div v-if="!dogs.length" class="flex flex-1 items-center justify-center p-8 text-sm text-[var(--muted-text)]">
            暂无宠物数据，请刷新重试
          </div>
          <div v-else class="dog-grid p-3 pt-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto sm:p-4 sm:pt-2">
            <article
              v-for="dog in sortedDogs"
              :key="dog.id"
              class="dog-card min-w-0 flex flex-col border rounded-lg p-2.5 transition sm:p-3"
              :class="dog.active
                ? 'border-[var(--theme-primary)] bg-[color-mix(in_srgb,var(--theme-primary)_7%,transparent)] shadow-sm'
                : dog.owned || dog.activatable
                  ? 'border-[var(--surface-border)] bg-[var(--surface-1)] hover:border-[var(--theme-primary)]'
                  : 'border-[var(--surface-border)] bg-[var(--surface-2)] opacity-65'"
            >
              <div class="min-w-0 flex items-start gap-2.5">
                <div class="grid h-14 w-14 shrink-0 place-items-center rounded-lg bg-[var(--surface-2)]">
                  <img v-if="dog.image" :src="dog.image" :alt="dog.name" loading="lazy" class="h-13 w-13 object-contain">
                  <span v-else class="i-fas-paw text-xl text-[var(--ui-subtle)]" />
                </div>
                <div class="min-w-0 flex-1 pt-0.5">
                  <div class="min-w-0 flex items-start justify-between gap-1">
                    <div class="min-w-0 flex items-center gap-1">
                      <h3 class="min-w-0 truncate text-sm text-[var(--theme-text)] font-semibold" :title="dog.name">
                        {{ dog.name }}
                      </h3>
                      <RarityStars :rarity="dog.rarity" :color="petRarityColor(dog)" :size="12" />
                      <span class="pet-rarity" :class="`pet-rarity--${rarityTone(dog.rarity)}`">{{ dog.rarityLabel }}</span>
                    </div>
                    <span v-if="dog.owned" class="shrink-0 text-[11px] text-[var(--muted-text)]">Lv.{{ dog.level || 1 }}</span>
                  </div>
                  <p class="dog-description line-clamp-2 mt-1 text-[11px] text-[var(--muted-text)] leading-4" :title="(dog.skillDescription || dog.obtainCondition) || undefined">
                    {{ dog.skillDescription || (dog.owned ? '农场守护伙伴' : dog.activatable ? '背包中有宠物卡，可激活' : '尚未获得该宠物') }}
                  </p>
                  <!-- 在售犬只：货币图标 + 价格（购买按钮在卡片底部） -->
                  <div v-if="!dog.owned && shopDogOf(dog)" class="mt-1 flex items-center gap-1 text-xs text-[var(--ui-warning)] font-medium">
                    <CommerceItemImage :src="shopDogOf(dog)?.currency?.image || ''" :alt="shopDogOf(dog)?.currency?.name || '金币'" size="sm" />
                    <span class="font-mono">{{ shopDogOf(dog)?.price?.toLocaleString() }}</span>
                    <span v-if="shopDogOf(dog)?.limitCount" class="text-[11px] text-[var(--muted-text)]">限购 {{ shopDogOf(dog)?.limitCount }}</span>
                  </div>
                  <span v-else-if="!dog.owned && activityDogOf(dog)" class="mt-1 inline-block rounded-full from-[var(--ui-violet)] to-[var(--ui-blue)] bg-gradient-to-r px-2 py-0.5 text-[10px] text-[var(--theme-on-primary)]">限时活动获得</span>
                </div>
              </div>
              <button
                v-if="!dog.owned && !dog.activatable && shopDogOf(dog)"
                type="button"
                class="mt-2 h-8 w-full flex items-center justify-center gap-1 rounded-md bg-[var(--theme-primary)] text-xs text-[var(--theme-on-primary)] transition font-medium disabled:cursor-not-allowed disabled:opacity-55 hover:opacity-90"
                :disabled="!shopDogOf(dog)?.unlocked || purchasingGoodsId !== null"
                @click="openBuy(shopDogOf(dog)!)"
              >
                <span class="i-carbon-shopping-cart" />
                {{ shopDogOf(dog)?.unlocked ? (purchasingGoodsId === shopDogOf(dog)?.id ? '购买中…' : '购买') : '未解锁' }}
              </button>
              <button
                v-else
                type="button"
                class="mt-2 h-8 w-full flex items-center justify-center gap-1 rounded-md text-xs transition font-medium disabled:cursor-not-allowed disabled:opacity-55"
                :class="dog.active
                  ? 'bg-[color-mix(in_srgb,var(--theme-primary)_14%,transparent)] text-[var(--theme-primary)]'
                  : dog.owned || dog.activatable
                    ? 'bg-[var(--surface-2)] text-[var(--theme-text)] hover:bg-[var(--theme-primary)] hover:text-[var(--theme-on-primary)]'
                    : 'bg-[var(--surface-2)] text-[var(--muted-text)]'"
                :disabled="(!dog.owned && !dog.activatable) || dog.active || operatingDogId > 0"
                @click="dog.activatable && !dog.owned
                  ? action(() => petStore.activateDog(String(currentAccountId), dog.id), `${dog.name}已激活`)
                  : action(() => petStore.deployDog(String(currentAccountId), dog.id), `${dog.name}已派出`)"
              >
                <span :class="dog.active ? 'i-carbon-checkmark-filled' : dog.owned ? 'i-carbon-play-filled' : dog.activatable ? 'i-carbon-unlocked' : 'i-carbon-locked'" />
                {{ dog.active ? '正在守护' : dog.owned ? '派出守护' : dog.activatable ? '激活宠物' : '尚未获得' }}
              </button>
            </article>
          </div>
        </section>

        <section class="flex flex-col farm-card rounded-lg lg:min-h-0 lg:overflow-hidden">
          <div class="shrink-0 border-b border-[var(--surface-border)] p-3 sm:p-4">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="flex items-center gap-1.5 text-xs text-[var(--muted-text)]">
                  <span class="i-carbon-time" />守护剩余时长
                </p>
                <strong
                  class="mt-1 block truncate text-xl font-mono font-bold"
                  :class="durationLow ? 'text-[var(--ui-danger)]' : 'text-[var(--theme-text)]'"
                  :title="duration(remainSeconds)"
                >{{ duration(remainSeconds) }}</strong>
              </div>
              <span class="rounded-md bg-[var(--surface-2)] px-2 py-1 text-xs text-[var(--muted-text)]">上限 {{ duration(maxSeconds) }}</span>
            </div>
            <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
              <div
                class="h-full rounded-full transition-all"
                :class="durationLow ? 'bg-[var(--ui-danger)]' : 'bg-[var(--theme-primary)]'"
                :style="{ width: `${foodPercent}%` }"
              />
            </div>
            <p v-if="durationLow" class="mt-2 flex items-center gap-1 text-xs text-[var(--ui-danger)]">
              <span class="i-carbon-warning-alt" />守护剩余不足 1 天，建议补充狗粮
            </p>
            <!-- 待领「同气连枝礼包」：evolution 的 GameUpdatePanel 守卫犬区展示并可手动拾取，
                 本地此前只有 Worker 自动领，没有手动入口。 -->
            <div v-if="pendingGiftCount > 0" class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--ui-warning-soft)] px-3 py-2">
              <p class="flex items-center gap-1.5 text-xs text-[var(--ui-warning)]">
                <span class="i-carbon-gift" />待领同气连枝礼包 {{ pendingGiftCount }} 份
              </p>
              <BaseButton size="sm" :loading="claimingGifts" :disabled="!currentAccountId" @click="claimSkillGifts">
                全部拾取
              </BaseButton>
            </div>
          </div>

          <!-- 牧场概览「守卫犬与喂食」（/pet?section=feed）的滚动落点。 -->
          <div ref="feedSection" class="feed-section flex shrink-0 items-center justify-between px-3 pb-1 pt-3 sm:px-4">
            <div>
              <h2 class="text-[length:var(--text-headline)] text-[var(--theme-text)] font-semibold">
                喂食补给
              </h2>
              <p class="text-xs text-[var(--muted-text)]">
                选择数量后立即补充
              </p>
            </div>
            <span class="i-carbon-restaurant text-lg text-[var(--muted-text)]" />
          </div>

          <div v-if="!foods.length" class="flex flex-1 items-center justify-center p-8 text-sm text-[var(--muted-text)]">
            暂无狗粮数据
          </div>
          <div v-else class="food-list p-3 pt-2 lg:min-h-0 lg:flex-1 space-y-2 lg:overflow-y-auto sm:p-4 sm:pt-2">
            <article v-for="food in foods" :key="food.id" class="food-card border border-[var(--surface-border)] rounded-lg p-2.5">
              <div class="min-w-0 flex items-center gap-2.5">
                <div class="grid h-11 w-11 shrink-0 place-items-center rounded-md bg-[var(--surface-2)]">
                  <img v-if="food.image" :src="food.image" :alt="food.name" loading="lazy" class="h-10 w-10 object-contain">
                  <span v-else class="i-carbon-restaurant text-lg text-[var(--muted-text)]" />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="truncate text-sm text-[var(--theme-text)] font-medium" :title="food.name">
                      {{ food.name }}
                    </h3>
                    <span class="shrink-0 text-xs text-[var(--muted-text)]">库存 <b class="text-[var(--theme-text)]">{{ food.count }}</b></span>
                  </div>
                  <p class="food-duration mt-0.5 text-[11px] text-[var(--muted-text)]">
                    每份延长 {{ food.duration }} 天
                  </p>
                </div>
              </div>
              <div class="mt-2 flex items-center gap-2">
                <div class="h-8 flex flex-1 items-center overflow-hidden border border-[var(--surface-border)] rounded-md">
                  <button type="button" class="grid h-full w-8 shrink-0 place-items-center text-[var(--muted-text)] hover:bg-[var(--surface-2)] disabled:opacity-35" :disabled="!food.count || usingFood || getFeedCount(food.id) <= 1" :aria-label="`减少${food.name}数量`" @click="setFeedCount(food.id, getFeedCount(food.id) - 1, food.count)">
                    <span class="i-carbon-subtract" />
                  </button>
                  <input
                    :value="getFeedCount(food.id)"
                    type="number"
                    inputmode="numeric"
                    min="1"
                    :max="Math.min(food.count, 99)"
                    :aria-label="`${food.name}喂食数量`"
                    class="h-full min-w-0 w-full border-x border-y-0 border-[var(--surface-border)] bg-transparent px-1 text-center text-xs text-[var(--theme-text)] outline-none focus:border-[var(--theme-primary)]"
                    :disabled="!food.count || usingFood"
                    @input="setFeedCount(food.id, Number(($event.target as HTMLInputElement).value), food.count)"
                  >
                  <button type="button" class="grid h-full w-8 shrink-0 place-items-center text-[var(--muted-text)] hover:bg-[var(--surface-2)] disabled:opacity-35" :disabled="!food.count || usingFood || getFeedCount(food.id) >= Math.min(food.count, 99)" :aria-label="`增加${food.name}数量`" @click="setFeedCount(food.id, getFeedCount(food.id) + 1, food.count)">
                    <span class="i-carbon-add" />
                  </button>
                </div>
                <BaseButton size="sm" class="h-8 shrink-0 px-3!" :title="feedTitle(food)" :disabled="!food.count || usingFood || invalidFeedCount(food.id, food.count)" @click="action(() => petStore.useDogFood(String(currentAccountId), food.id, getFeedCount(food.id)), '喂食成功')">
                  喂食
                </BaseButton>
              </div>
            </article>
          </div>
        </section>
      </div>
    </template>

    <PetTravelPanel v-else-if="tab === 'travel'" ref="travelPanel" />

    <PetShopPanel v-else-if="tab === 'shop'" />

    <section v-else-if="tab === 'logs'" class="flex flex-col farm-card rounded-lg lg:min-h-0 lg:flex-1 lg:overflow-hidden">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--surface-border)] px-4 py-3">
        <div>
          <h2 class="flex items-center gap-2 text-[length:var(--text-headline)] text-[var(--theme-text)] font-semibold">
            <span class="i-carbon-security text-[var(--theme-primary)]" />守护记录
          </h2>
          <p class="mt-0.5 text-xs text-[var(--muted-text)]">
            最近 {{ protectLogs.length }} 条守护结果
          </p>
        </div>
        <BaseButton variant="primary" size="sm" :loading="protectLogsLoading" :disabled="!currentAccountId" @click="petStore.fetchProtectLogs(String(currentAccountId))">
          刷新
        </BaseButton>
      </div>
      <div v-if="!protectLogs.length" class="flex flex-1 flex-col items-center justify-center p-8 text-center">
        <span class="i-carbon-document-blank mb-3 text-4xl text-[var(--ui-subtle)]" />
        <h3 class="text-sm text-[var(--theme-text)] font-medium">
          暂无守护记录
        </h3>
        <p class="mt-1 text-xs text-[var(--muted-text)]">
          宠物完成守护后会显示在这里
        </p>
      </div>
      <div v-else class="lg:min-h-0 lg:flex-1 divide-y divide-[var(--surface-border)] lg:overflow-y-auto">
        <article v-for="item in protectLogs" :key="item.id" class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 hover:bg-[var(--surface-2)]">
          <div class="grid h-9 w-9 place-items-center rounded-lg bg-[var(--ui-success-soft)] text-[var(--ui-success)]">
            <span class="i-carbon-security" />
          </div>
          <div class="min-w-0">
            <h3 class="truncate text-sm text-[var(--theme-text)] font-medium">
              {{ item.friendName || `好友 ${item.friendGid}` }}
            </h3>
            <p class="mt-0.5 truncate text-xs text-[var(--muted-text)]">
              {{ item.dogName || '宠物守护' }} · {{ logTime(item.timestamp) }}
            </p>
          </div>
          <div class="shrink-0 text-right">
            <strong class="block text-sm text-[var(--ui-warning)] font-mono font-semibold">{{ item.protectedGold }}</strong>
            <span class="text-[11px] text-[var(--muted-text)]">守护金币</span>
          </div>
        </article>
      </div>
    </section>

    <!-- 资本模式：按作物成熟时间自动派出守护宠物，收获完成后自动召回。 -->
    <section v-else class="flex flex-col farm-card rounded-lg lg:min-h-0 lg:flex-1 lg:overflow-hidden">
      <div class="grid lg:grid-cols-[minmax(260px,0.75fr)_minmax(0,1.25fr)] lg:min-h-0 lg:flex-1">
        <div class="flex flex-col justify-between border-b border-[var(--surface-border)] p-5 lg:overflow-y-auto lg:border-b-0 lg:border-r sm:p-6">
          <div>
            <div class="grid h-12 w-12 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--theme-primary)_12%,transparent)] text-[var(--theme-primary)]">
              <span class="i-carbon-time text-2xl" />
            </div>
            <h2 class="mt-4 text-xl text-[var(--theme-text)] font-semibold">
              定时守护
            </h2>
            <p class="mt-2 max-w-sm text-sm text-[var(--muted-text)] leading-6">
              按作物成熟时间提前派出守护宠物，缩小成熟后被偷的窗口；收获完成 5 秒后自动召回。
            </p>
          </div>
          <div class="mt-6 flex items-center gap-2 text-xs text-[var(--muted-text)]">
            <span class="h-2 w-2 rounded-full" :class="capitalDraft.enabled ? 'bg-[var(--ui-success)]' : 'bg-[var(--surface-3)]'" />当前状态：{{ capitalDraft.enabled ? '已启用' : '未启用' }}
          </div>
        </div>

        <div class="p-5 lg:min-h-0 lg:overflow-y-auto sm:p-6">
          <label class="flex items-center justify-between gap-4 border border-[var(--surface-border)] rounded-lg px-4 py-3">
            <span class="min-w-0">
              <strong class="block text-sm text-[var(--theme-text)] font-medium">启用资本模式</strong>
              <small class="mt-0.5 block text-xs text-[var(--muted-text)]">根据成熟时间自动安排守护</small>
            </span>
            <BaseSwitch v-model="capitalDraft.enabled" aria-label="启用宠物自动化" :disabled="savingCapital" />
          </label>

          <div class="grid mt-5 gap-4 sm:grid-cols-2">
            <label class="min-w-0 text-sm text-[var(--theme-text)] font-medium">
              守护宠物
              <select v-model.number="capitalDraft.dogId" class="mt-2 h-10 w-full border border-[var(--surface-border)] rounded-lg bg-[var(--input-bg)] px-3 text-sm text-[var(--theme-text)] outline-none focus:border-[var(--theme-primary)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--theme-primary)_18%,transparent)]">
                <option :value="0">请选择宠物</option>
                <option v-for="dog in dogs.filter(dog => dog.owned)" :key="dog.id" :value="dog.id">{{ dog.name }}</option>
              </select>
            </label>
            <label class="min-w-0 text-sm text-[var(--theme-text)] font-medium">
              提前派出时间
              <div class="relative mt-2">
                <input v-model.number="capitalDraft.leadSeconds" type="number" min="5" max="300" class="h-10 w-full border border-[var(--surface-border)] rounded-lg bg-[var(--input-bg)] px-3 pr-10 text-sm text-[var(--theme-text)] outline-none focus:border-[var(--theme-primary)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--theme-primary)_18%,transparent)]">
                <span class="absolute right-3 top-1/2 text-xs text-[var(--muted-text)] -translate-y-1/2">秒</span>
              </div>
              <small class="mt-1.5 block text-xs text-[var(--muted-text)]">成熟前这么久提前派狗防偷；允许范围 5–300 秒</small>
            </label>
          </div>

          <div class="mt-5 flex items-start gap-2 rounded-lg bg-[var(--surface-2)] px-3 py-2.5 text-xs text-[var(--muted-text)] leading-5">
            <span class="i-carbon-information mt-0.5 shrink-0 text-[var(--theme-primary)]" />已有手动派出的宠物不会被自动替换。
          </div>

          <div class="mt-5 flex justify-end border-t border-[var(--surface-border)] pt-4">
            <BaseButton :loading="savingCapital" :disabled="loading || (capitalDraft.enabled && !capitalDraft.dogId) || !Number.isInteger(capitalDraft.leadSeconds) || capitalDraft.leadSeconds < 5 || capitalDraft.leadSeconds > 300" @click="saveCapitalSettings">
              <span v-if="!savingCapital" class="i-carbon-save mr-1" />保存设置
            </BaseButton>
          </div>
        </div>
      </div>
    </section>

    <ShopBuyDialog v-model:show="buyShow" :item="buyItem" :pending="purchasingGoodsId !== null" @confirm="confirmBuy" />
  </section>
</template>

<style scoped>
.pet-page {
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
}

/* 牧场概览「守卫犬与喂食」滚动落点：留出页头 / 页签高度，smooth 滚动后不被遮住。 */
.feed-section {
  scroll-margin-top: 5rem;
}

.pet-page :deep(.farm-page-header) {
  margin-bottom: 7px;
}

.dog-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: 0.5rem;
}

.dog-card {
  min-height: 116px;
}

/* 上游 PR #125 的稀有度药丸徽章：配色沿用本地 --ui-* 令牌，亮/暗模式自动切换。 */
.pet-rarity {
  display: inline-flex;
  flex: none;
  align-items: center;
  padding: 0 6px;
  border-radius: 999px;
  font-size: var(--text-caption, 12px);
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
}

.pet-rarity--gold {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.pet-rarity--blue {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
}

.pet-rarity--green {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.pet-rarity--plain {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

.pet-guardian-strip {
  border: var(--game-stroke-width) solid var(--game-stroke);
  border-radius: var(--ui-radius-inner);
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--surface-1));
}

.guardian-strip > div:first-child {
  border: var(--game-stroke-width) solid var(--game-stroke);
  border-radius: 16px;
  background: color-mix(in srgb, var(--theme-primary) 12%, var(--surface-1));
}

input[type='number']::-webkit-inner-spin-button,
input[type='number']::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}

input[type='number'] {
  appearance: textfield;
}

button:focus-visible,
input:focus-visible,
select:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}

@media (min-width: 1280px) {
  .dog-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 639px) {
  .pet-page {
    gap: 0.5rem;
  }

  .dog-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.375rem;
  }

  .dog-card {
    min-height: 0;
    padding: 0.5rem;
  }

  .dog-card > :first-child {
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    text-align: center;
  }

  .dog-card > :first-child > :first-child {
    width: 2.75rem;
    height: 2.75rem;
  }

  .dog-card > :first-child > :first-child img {
    width: 2.5rem;
    height: 2.5rem;
  }

  .dog-card > :first-child > :last-child {
    width: 100%;
    padding-top: 0;
  }

  .dog-card > :first-child > :last-child > div {
    display: block;
  }

  .dog-card > :first-child > :last-child > div > span {
    display: none;
  }

  .dog-card .dog-description {
    display: none;
  }

  .dog-card > button {
    height: 1.75rem;
    margin-top: 0.375rem;
  }

  .food-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem;
  }

  .food-card > :first-child {
    gap: 0.375rem;
  }

  .food-card > :first-child > :first-child {
    width: 2.25rem;
    height: 2.25rem;
  }

  .food-card > :first-child > :first-child img {
    width: 2rem;
    height: 2rem;
  }

  .food-card > :last-child {
    width: 8.75rem;
    margin-top: 0;
    gap: 0.375rem;
  }

  .food-card > :last-child > :first-child {
    height: 1.75rem;
  }

  .food-card .food-duration {
    display: none;
  }

  .food-card > :first-child > :last-child > div {
    display: block;
  }

  .food-card > :first-child > :last-child > div > span {
    display: block;
    margin-top: 0.125rem;
    font-size: var(--text-caption, 12px);
  }

  .food-card h3 {
    font-size: var(--text-caption, 12px);
  }

  .guardian-strip {
    min-height: 0;
    align-items: center;
    padding: 0.625rem 0.75rem;
  }

  .guardian-strip > :first-child {
    width: 3rem;
    height: 3rem;
  }

  .guardian-strip > :first-child img {
    width: 2.75rem;
    height: 2.75rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before {
    transition: none !important;
    animation: none !important;
  }
}
</style>
