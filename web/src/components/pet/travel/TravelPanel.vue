<script setup lang="ts">
import type { TravelCardDto } from '@/stores/travel'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChuanshuMemoryTab } from '@/components/activity/gameplays/chuanshu'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useCollectionsStore } from '@/stores/collections'
import { useTravelStore } from '@/stores/travel'
import { formatDuration } from '@/utils/duration'
import { dogStateName, stageOf, toParty } from './adapt'
import TravelAtlas from './TravelAtlas.vue'
import TravelParty from './TravelParty.vue'

/**
 * evolution 版「宠物游历」页，数据全部走 404 基线 `/api/activity-center/travel/*`。
 * 版式与 six tab 结构沿用 evolution：行程与行囊 / 好友同游 / 明信片 / 探索地图 / 游历日记。
 * 托管设置页未移植：404 的游历没有 policy 概念，避免出现假开关。
 */

interface Props {
  accountId?: string
}
const props = defineProps<Props>()

const accountStore = useAccountStore()
const travelStore = useTravelStore()
const collectionsStore = useCollectionsStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activity, pass, loading, error, pending } = storeToRefs(travelStore)
const { data: collectionSnapshot, pending: collectionPending } = storeToRefs(collectionsStore)
const memoryActivity = computed(() => {
  const base = activity.value
  if (!base)
    return base
  const live = new Map<number, any>()
  for (const series of collectionSnapshot.value?.series ?? []) {
    for (const item of series.items ?? [])
      live.set(Number(item.id), item)
  }
  if (!live.size)
    return base
  return {
    ...base,
    collections: (base.collections ?? []).map((row) => {
      const state = live.get(Number(row.id))
      if (!state)
        return row
      return {
        ...row,
        count: Number(state.ownCount) || 0,
        owned: state.starLevel > 0 || Number(state.ownCount) > 0,
        starLevel: Number(state.starLevel) || 0,
        maxStarLevel: state.maxStarLevel,
        activated: !!state.activated,
        displayed: !!state.displayed,
        canUpgrade: !!state.canUpgrade,
        unlocked: !!state.unlocked,
        nextStarCosts: state.nextStarCosts ?? [],
        score: Number(state.score) || 0,
      }
    }),
  }
})

const tabs = [
  { key: 'trip', label: '行程与行囊', icon: 'i-carbon-map' },
  { key: 'party', label: '好友同游', icon: 'i-carbon-user-multiple' },
  { key: 'book', label: '明信片', icon: 'i-carbon-image' },
  { key: 'atlas', label: '探索地图', icon: 'i-carbon-location' },
  { key: 'diary', label: '游历日记', icon: 'i-carbon-book' },
] as const
type Tab = typeof tabs[number]['key']
const tab = ref<Tab>('trip')

function accountId() {
  return String(props.accountId || currentAccountId.value || '')
}

/** 服务端秒级时钟 + 本地流逝秒数，避免每分钟重拉接口 */
const tick = ref(0)
let timer: ReturnType<typeof setInterval> | undefined
const now = computed(() => (activity.value?.serverTime ?? 0) + tick.value)

const stage = computed(() => stageOf(activity.value))
const stageNames: Record<string, string> = {
  home: '在家',
  preparing: '准备出发',
  traveling: '游历中',
  settle: '待结算',
  returning: '归家中',
}
const trip = computed(() => activity.value?.trip ?? null)
const left = computed(() => Math.max(0, (trip.value?.endTime ?? 0) - now.value))
const progressRatio = computed(() => {
  const row = trip.value
  if (!row || row.status !== 2 || row.endTime <= row.beginTime)
    return 0
  return Math.min(100, Math.max(0, ((now.value - row.beginTime) * 100) / (row.endTime - row.beginTime)))
})

const dogId = ref(0)
const foodId = ref('')
const toyId = ref('')
const selectedCompanion = ref<{ uid: string, inviteCode: string, nickname: string } | null>(null)
const foodCount = ref(1)
const dogOptions = computed(() => (activity.value?.dogs || []).filter(dog => dog.unlocked))
const availableDogs = computed(() => dogOptions.value.filter(dog => dog.state === 0 && !dog.guarding))
const foodOptions = computed(() => (activity.value?.foods || []).filter(food => food.unlocked))
const toyOptions = computed(() => activity.value?.toys || [])
const pickedDog = computed(() => dogOptions.value.find(dog => Number(dog.id) === dogId.value) || null)
const pickedFood = computed(() => foodOptions.value.find(food => food.id === foodId.value) || null)
const pickedToy = computed(() => toyOptions.value.find(toy => toy.id === toyId.value) || null)
const canStart = computed(() => {
  const food = pickedFood.value
  return !!pickedDog.value && !!food && Number(food.owned) > 0 && Number(foodCount.value) > 0
    && Number(foodCount.value) <= Number(food.owned) && (!toyId.value || Number(pickedToy.value?.count ?? 0) > 0)
})
const plannedMinutes = computed(() => (pickedFood.value?.travelMinutes ?? 0) * foodCount.value)

const letters = computed(() => (activity.value?.letters || []).filter(row => row.state === 1))
const collectionRewards = computed(() => activity.value?.collection.rewards || [])
const needsInitial = computed(() => !!activity.value && !dogOptions.value.some(dog => dog.unlocked) && !foodOptions.value.some(food => food.owned > 0))
const passClaimable = computed(() => pass.value?.claimable.length || 0)
const companions = computed(() => (activity.value?.invites.companions || []).map(row => row.nickname))
const inviteCode = computed(() => activity.value?.invites.inviteCode || '')
const inviteOpen = computed(() => !!activity.value?.invites.inviteOpen)
const inviteDeadline = computed(() => activity.value?.invites.inviteDeadline || 0)

const party = computed(() => toParty(activity.value, now.value))
const atlasFoods = computed(() => foodOptions.value.map(food => ({
  id: Number(food.id) || 0,
  name: food.name,
  count: food.owned,
  unlocked: food.unlocked,
})))
const keepsakes = computed(() => (activity.value?.collections || []).map(row => ({ id: Number(row.id) || 0, name: row.name })))
const skills = computed(() => (activity.value?.levelSkills || []).map(row => ({
  level: activity.value?.level ?? 1,
  name: row.name,
  effect: row.desc,
})))

const busy = computed(() => Object.values(pending.value).some(Boolean))

async function refresh(force = true) {
  const id = accountId()
  if (!id)
    return
  await travelStore.load(id, force)
  await travelStore.loadPass(id)
}

function start() {
  const dog = pickedDog.value
  const food = pickedFood.value
  if (!dog || !food || !canStart.value)
    return
  travelStore.place(accountId(), {
    dogId: dog.id,
    foodId: food.id,
    foodCount: foodCount.value,
    toyId: toyId.value || undefined,
    companionUid: selectedCompanion.value?.uid,
    inviteCode: selectedCompanion.value?.inviteCode,
  }).then((result) => {
    if (result)
      selectedCompanion.value = null
  })
}

function inviteFriend(person: { ref: string }) {
  if (!person.ref)
    return
  void travelStore.sendInvite(accountId(), person.ref)
}

async function joinFriend(offer: { ref: string }) {
  const id = accountId()
  if (!offer.ref || !id)
    return
  const invite = activity.value?.invites.received.find(row => row.uid === offer.ref)
  const accepted = await travelStore.replyInvite(id, offer.ref)
  if (!accepted || !invite?.inviteCode)
    return
  selectedCompanion.value = { uid: offer.ref, inviteCode: invite.inviteCode, nickname: invite.nickname || offer.ref }
  tab.value = 'trip'
  if (invite.gifts.length)
    foodCount.value = Math.max(1, Math.min(9, invite.gifts.length))
}

function upgradeCollection(item: any) {
  const id = accountId()
  if (!id)
    return
  void collectionsStore.operate(id, 'upgrade', {
    collectionId: Number(item.id),
    expectedStarLevel: Number(item.starLevel) || 0,
    expectedCosts: (item.nextStarCosts ?? []).map((cost: any) => ({ itemId: Number(cost.itemId), count: Number(cost.count) })),
  })
}

function displayCollection(item: any, displayed: boolean) {
  const id = accountId()
  if (!id)
    return
  void collectionsStore.operate(id, 'display', {
    collectionId: Number(item.id),
    displayed,
    expectedDisplayItemId: collectionSnapshot.value?.display?.itemId ?? '0',
  })
}

function reloadCollections() {
  const id = accountId()
  if (id)
    void collectionsStore.fetch(id)
}

watch(() => accountId(), (id) => {
  collectionsStore.reset()
  if (!id)
    return
  tab.value = 'trip'
  void refresh(true)
  if (!travelStore.pass)
    void travelStore.loadPass(id)
}, { immediate: true })

function timeOf(seconds?: number) {
  if (!seconds || !Number.isSafeInteger(seconds))
    return ''
  return new Date(seconds * 1000).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function rewardText(rows: Array<{ name: string, count: number | string }>) {
  return rows.map(row => `${row.name || '道具'} ×${row.count}`).join('、')
}

watch(tab, (value) => {
  if (value === 'book' && accountId() && !collectionSnapshot.value)
    void collectionsStore.fetch(accountId())
}, { immediate: true })

watch(dogOptions, (rows) => {
  if (dogId.value && rows.some(dog => Number(dog.id) === dogId.value))
    return
  dogId.value = Number(rows.find(dog => dog.state === 0 && !dog.guarding)?.id || 0)
})

watch(foodOptions, (rows) => {
  if (foodId.value && rows.some(food => food.id === foodId.value))
    return
  foodId.value = rows[0]?.id || ''
})

onMounted(() => {
  timer = setInterval(() => {
    tick.value += 1
  }, 1000)
})
onBeforeUnmount(() => {
  if (timer)
    clearInterval(timer)
})

const cardRows = computed<TravelCardDto[]>(() => activity.value?.collection.cards || [])
</script>

<template>
  <section class="travel space-y-4">
    <header class="travel-hero relative overflow-hidden border border-emerald-200/70 rounded-2xl p-5 dark:border-emerald-800/60">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="flex items-center gap-2 text-lg font-bold">
            <span class="i-fas-paw text-amber-600" />
            宠物游历
            <span class="rounded-lg bg-emerald-600/10 px-2 py-0.5 text-xs text-emerald-800 font-semibold dark:text-emerald-200">
              {{ stageNames[stage] }}
            </span>
          </h2>
          <p class="travel-hint mt-1">
            探索 Lv.{{ activity?.level ?? '—' }} · 经验 {{ activity?.exp ?? '—' }}<template v-if="activity?.nextLevelExp">
              / {{ activity.nextLevelExp }}
            </template>
            · 到访 {{ activity?.cities.filter(city => city.discovered).length ?? 0 }} 座城市 · 明信片 {{ activity?.collection.owned ?? 0 }} / {{ cardRows.length }}
          </p>
          <p v-if="trip && stage === 'traveling'" class="travel-hint mt-1">
            {{ trip.dogName }} 预计 {{ timeOf(trip.endTime) }} 归家，剩余 {{ formatDuration(left) }}
          </p>
          <p v-else-if="companions.length" class="travel-hint mt-1">
            同行伙伴 {{ companions.join('、') }}
          </p>
        </div>
        <BaseButton variant="outline" :loading="loading" @click="refresh()">
          刷新行程
        </BaseButton>
      </div>
    </header>

    <p v-if="!accountId()" class="rounded-xl bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      请先选择账号，再查看游历数据。
    </p>
    <template v-else>
      <p v-if="error" role="alert" class="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/25 dark:text-amber-200">
        {{ error }}
      </p>

      <nav class="flex flex-wrap gap-2" aria-label="游历分区">
        <button
          v-for="item in tabs" :key="item.key" type="button" class="min-h-11 inline-flex items-center gap-1.5 border rounded-lg px-3 text-sm"
          :class="tab === item.key ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200' : 'border-slate-200 dark:border-slate-600'"
          :aria-pressed="tab === item.key" @click="tab = item.key"
        >
          <span :class="item.icon" />
          {{ item.label }}
        </button>
      </nav>

      <!-- 行程与行囊 -->
      <div v-if="tab === 'trip'" class="space-y-4">
        <div v-if="needsInitial" class="flex flex-wrap items-center justify-between gap-3 border border-emerald-200 rounded-xl bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
          <p class="text-sm">
            初次开启游历可领取宠物、食物与玩具。
          </p>
          <BaseButton :disabled="busy" @click="travelStore.claimInitial(accountId())">
            领取初始行囊
          </BaseButton>
        </div>
        <div v-if="trip" class="border border-slate-200 rounded-xl p-4 dark:border-slate-600">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-semibold">
              本次行程 · {{ trip.dogName || '未选择宠物' }}
            </h3>
            <span class="travel-hint">{{ stageNames[stage] }}</span>
          </div>
          <p class="travel-hint mt-1">
            {{ timeOf(trip.beginTime) || '未出发' }} → {{ timeOf(trip.endTime) || '未出发' }}
            <template v-if="trip.travelMinutes">
              · 计划 {{ trip.travelMinutes }} 分钟
            </template>
          </p>
          <progress
            v-if="stage === 'traveling'" aria-label="游历进度" class="mt-3 h-2 w-full accent-emerald-600"
            max="100" :value="progressRatio"
          />
          <div class="mt-3 flex flex-wrap gap-2">
            <BaseButton v-if="travelStore.settlePending" :disabled="busy" @click="travelStore.claimSettle(accountId())">
              领取归家奖励
            </BaseButton>
            <BaseButton v-if="letters.length" variant="secondary" :disabled="busy" @click="travelStore.claimLetter(accountId())">
              领取来信（{{ letters.length }}）
            </BaseButton>
            <BaseButton
              v-if="activity?.guardDogId" variant="outline" :disabled="busy"
              @click="travelStore.withdrawGuardDog(accountId())"
            >
              收回守护犬
            </BaseButton>
          </div>
        </div>

        <div class="grid gap-2 sm:grid-cols-3">
          <article class="border border-slate-200 rounded-xl p-3 dark:border-slate-600">
            <h4 class="text-xs text-slate-500 dark:text-slate-300">
              川蜀纪行
            </h4>
            <p class="mt-1 text-sm font-semibold">
              {{ pass ? `进度 ${pass.progress}` : '未开启' }} · 可领 {{ passClaimable }} 档
            </p>
            <BaseButton
              v-if="passClaimable" class="mt-2" size="sm" :disabled="busy || !pass"
              @click="travelStore.claimPass(accountId())"
            >
              领取纪行奖励
            </BaseButton>
          </article>
          <article class="border border-slate-200 rounded-xl p-3 dark:border-slate-600">
            <h4 class="text-xs text-slate-500 dark:text-slate-300">
              明信片图册
            </h4>
            <p class="mt-1 text-sm font-semibold">
              {{ activity?.collection.owned ?? 0 }} / {{ cardRows.length }} 已收录
            </p>
            <p class="travel-hint mt-1">
              碎片 {{ activity?.cardChip?.count ?? '—' }} · 每张 {{ activity?.cardChip?.minCost ?? '—' }}~{{ activity?.cardChip?.maxCost ?? '—' }}
            </p>
          </article>
          <article class="border border-slate-200 rounded-xl p-3 dark:border-slate-600">
            <h4 class="text-xs text-slate-500 dark:text-slate-300">
              图册里程碑
            </h4>
            <p v-if="!collectionRewards.length" class="travel-hint mt-1">
              暂无可读里程碑
            </p>
            <ul v-else class="mt-1 text-xs space-y-1">
              <li v-for="(row, index) in collectionRewards.slice(0, 4)" :key="index" class="flex items-center justify-between gap-2">
                <span>收集 {{ row.target }}</span>
                <span :class="row.state === 'claimable' ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'">
                  {{ row.state === 'claimable' ? '可领取（游戏内）' : '未达成' }}
                </span>
              </li>
            </ul>
          </article>
        </div>

        <div class="grid gap-5 lg:grid-cols-2">
          <div class="min-w-0">
            <div class="mb-2.5 flex items-center justify-between gap-2">
              <h3 class="text-sm font-semibold">
                出行伙伴
              </h3>
              <span class="travel-hint">同时只能有一只在外游历</span>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="row in dogOptions" :key="row.id" type="button" class="dog-choice flex flex-col items-start gap-1 p-3 text-left"
                :aria-pressed="Number(row.id) === dogId" :disabled="busy || row.state !== 0 || row.guarding" @click="dogId = Number(row.id)"
              >
                <span class="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span class="i-fas-paw" :class="row.state === 0 && !row.guarding ? 'text-amber-500' : 'text-slate-400'" />
                  {{ row.name }}
                  <span v-if="Number(row.id) === dogId" class="i-carbon-checkmark-filled text-emerald-600" />
                </span>
                <span class="travel-hint">{{ row.skillDesc }}</span>
                <span class="text-xs" :class="row.state === 0 && !row.guarding ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'">
                  {{ dogStateName(row.state, row.guarding) }}
                  <template v-if="row.resting && row.restRemainingSec">· 还需 {{ formatDuration(row.restRemainingSec) }}</template>
                </span>
              </button>
            </div>
            <p v-if="!dogOptions.length" class="travel-hint mt-2">
              还没有可参与游历的宠物，请先在游戏内开启游历。
            </p>
            <p v-else-if="!availableDogs.length" class="travel-hint mt-2">
              暂无空闲宠物。守卫中的狗会继续留在农场。
            </p>
          </div>

          <div v-if="stage === 'home'" class="min-w-0">
            <h3 class="mb-2 text-sm font-semibold">
              整理行囊
            </h3>
            <div class="grid grid-cols-[minmax(0,1fr)_5rem] gap-2.5">
              <label>食物
                <select v-model="foodId" :disabled="busy">
                  <option v-for="row in foodOptions" :key="row.id" :value="row.id">
                    {{ row.name }} × {{ row.owned }} · {{ row.desc }}
                  </option>
                </select>
              </label>
              <label>份数
                <select v-model.number="foodCount" :disabled="busy">
                  <option v-for="n in 9" :key="n" :value="n">
                    {{ n }}
                  </option>
                </select>
              </label>
              <label class="col-span-2">玩具
                <select v-model="toyId" :disabled="busy">
                  <option value="">
                    不带玩具
                  </option>
                  <option v-for="row in toyOptions" :key="row.id" :value="row.id">
                    {{ row.name }} × {{ row.count }}
                  </option>
                </select>
              </label>
            </div>
            <p class="travel-hint mt-2">
              <template v-if="plannedMinutes">
                预计行程 {{ plannedMinutes }} 分钟（{{ formatDuration(plannedMinutes * 60) }}）
              </template>
              <template v-else>
                选择食物后可看到预计行程时长。
              </template>
              <template v-if="inviteOpen">
                · 邀请窗口开放至 {{ timeOf(inviteDeadline) }}
              </template>
            </p>
            <p v-if="selectedCompanion" class="travel-hint mt-2">
              将与 {{ selectedCompanion.nickname }} 同游。确认宠物与行囊后出发。
              <button type="button" class="underline" @click="selectedCompanion = null">
                取消同行
              </button>
            </p>
            <BaseButton class="mt-3" :disabled="busy || !canStart" @click="start">
              {{ selectedCompanion ? '接受并结伴出发' : '出发游历' }}
            </BaseButton>
          </div>

          <div v-else class="min-w-0">
            <h3 class="mb-2 text-sm font-semibold">
              行囊与来信
            </h3>
            <p class="travel-hint">
              {{ stage === 'settle' ? '宠物已归家，先领取归家奖励再出发。' : '宠物在外游历，归家后可以整理行囊再次出发。' }}
            </p>
            <ul v-if="letters.length" class="mt-2 text-xs space-y-1">
              <li v-for="row in letters" :key="row.letterId" class="flex items-center justify-between gap-2">
                <span>{{ row.dogName }} 寄来的信</span>
                <span class="travel-hint">{{ rewardText(row.rewards) }}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <!-- 好友同游 -->
      <div v-else-if="tab === 'party'" class="space-y-3">
        <div class="flex flex-wrap items-center gap-3 border border-slate-200 rounded-xl p-3 text-sm dark:border-slate-600">
          <span class="travel-hint">
            邀请码 <b class="tabular-nums">{{ inviteCode || '—' }}</b>
          </span>
          <span class="travel-hint">
            {{ inviteOpen ? `邀请窗口开放至 ${timeOf(inviteDeadline)}` : '当前没有开放的邀请窗口' }}
          </span>
          <span v-if="selectedCompanion" class="travel-hint">
            待同行：{{ selectedCompanion.nickname }}
            <button type="button" class="ml-2 underline" @click="selectedCompanion = null">取消</button>
          </span>
          <span v-else-if="companions.length" class="travel-hint">
            同行：{{ companions.join('、') }}
          </span>
          <BaseButton size="sm" variant="outline" :disabled="busy" @click="travelStore.loadInvites(accountId())">
            刷新名单
          </BaseButton>
        </div>
        <TravelParty
          :info="party" :now="now" :companions="companions" :busy="busy" @invite="inviteFriend" @join="joinFriend"
          @settings="tab = 'trip'"
        />
      </div>

      <!-- 明信片 -->
      <div v-else-if="tab === 'book'" class="space-y-3">
        <ChuanshuMemoryTab
          section="memory" :activity="memoryActivity" :pending="pending" :card-holders="travelStore.cardHolders"
          :collection-pending="collectionPending || undefined"
          @unlock-card="(id: string) => travelStore.unlockCard(accountId(), id)"
          @load-holders="(id: string) => travelStore.loadCardHolders(accountId(), id)"
          @request-card="(uid: string, id: string) => travelStore.requestCard(accountId(), uid, id)"
          @gift-card="(uid: string, id: string) => travelStore.giftCard(accountId(), uid, id)"
          @claim-gift="(message: string) => travelStore.claimCardGift(accountId(), message)"
          @agree-request="(message: string) => travelStore.agreeCardRequest(accountId(), message)"
          @decline-request="(message: string) => travelStore.declineCardRequest(accountId(), message)"
          @mark-read="(ids: string[]) => travelStore.markCardsRead(accountId(), ids)"
          @claim-progress="(target: number) => travelStore.claimBookProgress(accountId(), target)"
          @upgrade-collection="upgradeCollection"
          @display-collection="displayCollection"
          @reload-collections="reloadCollections"
        />
      </div>

      <!-- 探索地图 -->
      <TravelAtlas
        v-else-if="tab === 'atlas'" :progress="{
          atlas: (activity?.cities || []).map((city, index) => ({
            id: index + 1,
            name: city.name,
            visits: city.discovered ? 1 : null,
            collected: city.cards.filter(card => card.owned).length,
            total: city.cards.length,
            food: 0,
          })),
          skills,
          keepsakes,
          nextExp: activity?.nextLevelExp ?? null,
          cities: activity?.cities.filter(city => city.discovered).length ?? null,
          cards: activity?.collection.owned ?? null,
          bookReady: collectionRewards.filter(row => row.state === 'claimable').length,
          passReady: passClaimable,
        }" :level="activity?.level ?? 1" :exp="String(activity?.exp ?? '')" :foods="atlasFoods" :busy="busy"
        @pack="(id: number) => { foodId = String(id); tab = 'trip' }"
      />

      <!-- 游历日记 -->
      <ChuanshuMemoryTab v-else section="diary" :activity="memoryActivity" :pending="pending" />
    </template>
  </section>
</template>

<style scoped>
.travel {
  scroll-margin-top: 5rem;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
}
.travel-hero {
  color: #18493d;
  background: linear-gradient(108deg, #deefdc, #e4f5e9 39%, #fff5cf 85%);
}
.travel-hint {
  font-size: 0.8rem;
  line-height: 1.6;
  color: #586878;
}
.dog-choice {
  border: 1px solid var(--surface-border, #dce4e5);
  border-radius: 0.875rem;
  transition:
    border-color 0.18s,
    background-color 0.18s;
}
.dog-choice[aria-pressed='true'],
.dog-choice:enabled:hover {
  border-color: #28916c;
  background: #18af8310;
}
.travel :deep(button) {
  min-height: 44px;
}
.travel label {
  display: block;
  min-width: 0;
  font-size: 0.875rem;
}
.travel select {
  display: block;
  width: 100%;
  min-height: 44px;
  margin-top: 0.25rem;
  padding: 0.4rem;
  border: 1px solid var(--surface-border, #cbd5e1);
  border-radius: 0.7rem;
  background-color: transparent;
  color: inherit;
}
:global(.dark .travel .travel-hint) {
  color: #bdccdb;
}
:global(.dark .travel select) {
  color-scheme: dark;
}
</style>
