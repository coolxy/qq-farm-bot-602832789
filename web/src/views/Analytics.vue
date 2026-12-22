<script setup lang="ts">
import type { PageTabOption } from '@/components/PageTabs.vue'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import PageTabs from '@/components/PageTabs.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import FarmPageHeader from '@/components/ui/FarmPageHeader.vue'
import HoldToConfirm from '@/components/ui/HoldToConfirm.vue'
import SortSegmented from '@/components/ui/SortSegmented.vue'
import { useAccountStore } from '@/stores/account'
import { usePlantBlacklistStore } from '@/stores/plant-blacklist'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import ConfigManage from '@/views/ConfigManage.vue'

const accountStore = useAccountStore()
const plantBlacklistStore = usePlantBlacklistStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const statusStore = useStatusStore()
const { currentAccountId } = storeToRefs(accountStore)
const { blacklist } = storeToRefs(plantBlacklistStore)
const { settings } = storeToRefs(settingStore)
const { status } = storeToRefs(statusStore)

const loading = ref(false)
const list = ref<any[]>([])
const sortKey = ref('exp')
/** 排序方向。后端只认 sort 键，方向在前端重排。 */
const sortDesc = ref(true)
/** 排序键与后端 getPlantRankings 接受的值一致（后端固定降序，升序在前端重排）。 */
const sortOptions = [
  { key: 'exp', label: '经验/时' },
  { key: 'profit', label: '利润/时' },
  { key: 'level', label: '等级' },
]
const SORT_FIELD: Record<string, string> = {
  exp: 'expPerHour',
  profit: 'profitPerHour',
  level: 'level',
}
/** 按当前键与方向排好的列表。 */
const sortedList = computed(() => {
  const field = SORT_FIELD[sortKey.value] || 'expPerHour'
  const dir = sortDesc.value ? -1 : 1
  return [...list.value].sort((a, b) => {
    const av = Number(a?.[field])
    const bv = Number(b?.[field])
    if (!Number.isFinite(av) && !Number.isFinite(bv))
      return 0
    if (!Number.isFinite(av))
      return 1
    if (!Number.isFinite(bv))
      return -1
    return (av - bv) * dir
  })
})
const imageErrors = ref<Record<string | number, boolean>>({})
const batchLoading = ref(false)

type AnalysisTab = 'strategy' | 'blacklist' | 'seeds' | 'fruits' | 'items'
type ConfigSection = 'seeds' | 'fruits' | 'items'

const activeTab = ref<AnalysisTab>('strategy')
const isConfigTab = computed(() => ['seeds', 'fruits', 'items'].includes(activeTab.value))
const configSection = computed(() => activeTab.value as ConfigSection)
const configTabs: Array<{ key: ConfigSection, icon: string, label: string }> = [
  { key: 'seeds', icon: 'i-carbon-sprout', label: '种子' },
  { key: 'fruits', icon: 'i-carbon-apple', label: '果实' },
  { key: 'items', icon: 'i-carbon-tool-box', label: '道具' },
]
const pageTabs = computed<PageTabOption<AnalysisTab>[]>(() => [
  { value: 'strategy', label: '种植策略', icon: 'i-carbon-chart-line' },
  { value: 'blacklist', label: '黑名单', icon: 'i-carbon-user-x-ray', badge: blacklist.value.length || undefined },
  ...configTabs.map(tab => ({ value: tab.key, label: tab.label, icon: tab.icon })),
])

const strategyLevel = ref(1)

watch(() => status.value?.status?.level, (newLevel) => {
  if (newLevel && Number(newLevel) > 0) {
    strategyLevel.value = Number(newLevel)
  }
}, { immediate: true })

const strategies = [
  {
    key: 'max_exp',
    label: '经验/时',
    metric: 'expPerHour',
    color: 'purple',
    icon: 'i-carbon-chart-line',
    unit: 'EXP',
    desc: '每小时经验收益最高',
  },
  {
    key: 'max_profit',
    label: '利润/时',
    metric: 'profitPerHour',
    color: 'amber',
    icon: 'i-carbon-currency-dollar',
    unit: '金币',
    desc: '每小时净利润最高',
  },
  {
    key: 'max_fert_exp',
    label: '普肥经验/时',
    metric: 'normalFertilizerExpPerHour',
    color: 'blue',
    icon: 'i-carbon-chemistry',
    unit: 'EXP',
    desc: '使用普通化肥后经验最高',
  },
  {
    key: 'max_fert_profit',
    label: '普肥利润/时',
    metric: 'normalFertilizerProfitPerHour',
    color: 'green',
    icon: 'i-carbon-money',
    unit: '金币',
    desc: '使用普通化肥后利润最高',
  },
  {
    key: 'level',
    label: '最高等级',
    metric: 'level',
    color: 'rose',
    icon: 'i-carbon-star',
    unit: 'Lv',
    desc: '等级最高的作物',
  },
]

const strategyLabelMap: Record<string, string> = {
  preferred: '优先种植种子',
  level: '最高等级作物',
  max_exp: '最大经验/时',
  max_fert_exp: '最大普通肥经验/时',
  max_profit: '最大净利润/时',
  max_fert_profit: '最大普通肥净利润/时',
  bag_priority: '背包种子优先',
}

const currentStrategy = computed(() => settings.value?.plantingStrategy || 'max_exp')
const currentStrategyLabel = computed(() => strategyLabelMap[currentStrategy.value] || currentStrategy.value)
const preferredSeedId = computed(() => settings.value?.preferredSeedId || 0)

const currentStrategyBestPlant = computed(() => {
  if (currentStrategy.value === 'preferred' && preferredSeedId.value > 0) {
    const found = list.value.find((item: any) => item.seedId === preferredSeedId.value)
    if (found)
      return found
  }
  if (currentStrategy.value === 'bag_priority') {
    return null
  }
  return getStrategyBestPlant(currentStrategy.value)
})

function getStrategyBestPlant(strategyKey: string) {
  const strategy = strategies.find(s => s.key === strategyKey)
  if (!strategy)
    return null

  const metric = strategy.metric
  // 排序条选中的是经验 / 利润 / 等级时，优先用排序后的顺序做候选，让排序真正生效
  const base = sortedList.value.length ? sortedList.value : list.value
  const filtered = base.filter((item) => {
    const level = item.level
    if (level === null || level === undefined)
      return true
    return Number(level) <= strategyLevel.value
  })

  if (filtered.length === 0)
    return null

  if (strategyKey === 'level') {
    return [...filtered].sort((a, b) => {
      const av = a.level ?? -1
      const bv = b.level ?? -1
      return bv - av
    })[0]
  }

  return [...filtered].sort((a, b) => {
    const av = Number(a[metric])
    const bv = Number(b[metric])
    if (!Number.isFinite(av) && !Number.isFinite(bv))
      return 0
    if (!Number.isFinite(av))
      return 1
    if (!Number.isFinite(bv))
      return -1
    return bv - av
  })[0]
}

function getStrategyAvailableCount() {
  return list.value.filter((item) => {
    const level = item.level
    if (level === null || level === undefined)
      return true
    return Number(level) <= strategyLevel.value
  }).length
}

function getColorClass(color: string, type: 'bg' | 'text' | 'border' | 'gradient') {
  const colorMap: Record<string, Record<string, string>> = {
    purple: {
      bg: 'bg-[var(--ui-violet-soft)]',
      text: 'text-[var(--ui-violet)]',
      border: 'border-[var(--surface-border)]',
      gradient: 'from-[var(--ui-violet)] to-[var(--ui-violet)]',
    },
    blue: {
      bg: 'bg-[var(--ui-blue-soft)]',
      text: 'text-[var(--ui-blue)]',
      border: 'border-[var(--surface-border)]',
      gradient: 'from-[var(--ui-blue)] to-[var(--ui-blue)]',
    },
    amber: {
      bg: 'bg-[var(--ui-warning-soft)]',
      text: 'text-[var(--ui-warning)]',
      border: 'border-[var(--surface-border)]',
      gradient: 'from-[var(--ui-warning-fill)] to-[var(--ui-warning-fill)]',
    },
    green: {
      bg: 'bg-[var(--ui-success-soft)]',
      text: 'text-[var(--ui-success)]',
      border: 'border-[var(--surface-border)]',
      gradient: 'from-[var(--ui-success)] to-[var(--ui-success)]',
    },
    rose: {
      bg: 'bg-[var(--ui-danger-soft)]',
      text: 'text-[var(--ui-danger)]',
      border: 'border-[color-mix(in_srgb,var(--ui-danger)_40%,transparent)]',
      gradient: 'from-[var(--ui-danger)] to-[var(--ui-danger)]',
    },
  }
  return colorMap[color]?.[type] || ''
}

async function loadAnalytics() {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get(`/api/analytics`, {
      params: { sort: sortKey.value },
      headers: { 'x-account-id': currentAccountId.value },
    })
    const data = res.data.data
    if (Array.isArray(data)) {
      list.value = data
    }
    else {
      list.value = []
    }
  }
  catch (e) {
    console.error(e)
    list.value = []
  }
  finally {
    loading.value = false
  }
}

async function handleAddAllToBlacklist() {
  if (batchLoading.value)
    return
  batchLoading.value = true
  try {
    const allSeedIds = list.value.map((item: any) => item.seedId)
    await plantBlacklistStore.addAllToBlacklist(allSeedIds)
    toast.success(`已将 ${allSeedIds.length} 种作物加入偷菜黑名单`)
  }
  finally {
    batchLoading.value = false
  }
}

async function handleClearBlacklist() {
  if (batchLoading.value)
    return
  batchLoading.value = true
  try {
    await plantBlacklistStore.clearBlacklist()
    toast.success('已清空偷菜黑名单')
  }
  finally {
    batchLoading.value = false
  }
}

onMounted(() => {
  loadAnalytics()
  plantBlacklistStore.fetchBlacklist()
  if (currentAccountId.value) {
    settingStore.fetchSettings(currentAccountId.value)
  }
})

watch([currentAccountId, sortKey], () => {
  loadAnalytics()
  // 黑名单是按账号存的（后端 /api/plant-blacklist 用 x-account-id 区分）。
  // 少了这一行，切账号后「禁止种植」列表还是上一个号的 —— 用户会以为新号也拉黑了这些种子。
  plantBlacklistStore.fetchBlacklist()
  if (currentAccountId.value) {
    settingStore.fetchSettings(currentAccountId.value)
  }
})

function formatLv(level: any) {
  if (level === null || level === undefined || level === '' || Number(level) < 0)
    return '未知'
  return String(level)
}

function getSeedNameById(seedId: number) {
  const item = list.value.find((i: any) => i.seedId === seedId)
  return item?.name || `蔬菜ID:${seedId}`
}
</script>

<template>
  <div class="page-stack space-y-4">
    <FarmPageHeader title="数据分析" description="种植、收益与好友的统计视图。" icon="i-carbon-chart-line" />
    <PageTabs v-model:value="activeTab" :tabs="pageTabs" />

    <div>
      <div v-if="activeTab === 'strategy'" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-xs text-[var(--muted-text)]">
            按字段排序，再点同一个键反转方向
          </span>
          <SortSegmented
            v-model="sortKey"
            v-model:desc="sortDesc"
            :options="sortOptions"
            aria-label="作物排序方式"
          />
        </div>
        <div class="overflow-hidden border farm-card border-[var(--surface-border)] rounded-2xl bg-[var(--surface-1)] shadow-md">
          <div class="p-4">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-3">
                <span class="i-carbon-center-circle text-xl text-[var(--theme-primary)]" />
                <div>
                  <h3 class="text-[var(--theme-text)] font-semibold">
                    当前策略: {{ currentStrategyLabel }}
                  </h3>
                  <p class="text-xs text-[var(--muted-text)]">
                    与设置页种植策略同步
                  </p>
                </div>
              </div>
            </div>

            <div v-if="currentStrategy === 'bag_priority'" class="mt-3 rounded-lg bg-[var(--ui-warning-soft)] px-3 py-2 text-sm text-[var(--ui-warning)]">
              背包种子优先策略：优先使用背包中的种子，按背包优先级排序，用完后回退到商店购买。具体种植内容取决于背包中实际持有的种子。
            </div>
            <div v-else-if="currentStrategyBestPlant" class="mt-3 flex items-center gap-3">
              <div class="h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden border border-[var(--surface-border)] rounded-lg bg-[var(--surface-1)]">
                <img
                  v-if="currentStrategyBestPlant.image && !imageErrors[currentStrategyBestPlant.seedId]"
                  :src="currentStrategyBestPlant.image"
                  class="h-10 w-10 object-contain"
                  loading="lazy"
                  @error="imageErrors[currentStrategyBestPlant.seedId] = true"
                >
                <span v-else class="i-carbon-sprout text-2xl text-[var(--muted-text)]" />
              </div>
              <div class="flex-1">
                <div class="text-[var(--theme-text)] font-bold">
                  {{ currentStrategyBestPlant.name }}
                  <span class="ml-1 text-xs text-[var(--muted-text)]">Lv{{ formatLv(currentStrategyBestPlant.level) }}</span>
                  <span class="ml-1 text-xs text-[var(--muted-text)]">{{ currentStrategyBestPlant.seasons }}季</span>
                </div>
                <div class="mt-1 flex flex-wrap gap-3 text-xs">
                  <span v-if="currentStrategyBestPlant.expPerHour" class="text-[var(--ui-violet)]">经验/时: {{ currentStrategyBestPlant.expPerHour }}</span>
                  <span v-if="currentStrategyBestPlant.profitPerHour" class="text-[var(--ui-warning)]">利润/时: {{ currentStrategyBestPlant.profitPerHour }}</span>
                  <span v-if="currentStrategyBestPlant.normalFertilizerExpPerHour" class="text-[var(--ui-blue)]">普肥经验/时: {{ currentStrategyBestPlant.normalFertilizerExpPerHour }}</span>
                  <span v-if="currentStrategyBestPlant.normalFertilizerProfitPerHour" class="text-[var(--ui-success)]">普肥利润/时: {{ currentStrategyBestPlant.normalFertilizerProfitPerHour }}</span>
                </div>
              </div>
            </div>
            <div v-else class="mt-3 text-sm text-[var(--muted-text)]">
              暂无可种植作物
            </div>
          </div>
        </div>

        <div class="overflow-hidden border farm-card border-[var(--surface-border)] rounded-2xl bg-[var(--surface-1)] shadow-md">
          <div class="border-b border-[var(--surface-border)] bg-[var(--surface-2)] p-4">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-3">
                <span class="i-carbon-chart-line text-xl text-[var(--ui-blue)]" />
                <div>
                  <h3 class="text-[var(--theme-text)] font-semibold">
                    策略对比
                  </h3>
                  <p class="text-xs text-[var(--muted-text)]">
                    各策略下可种植的最优作物
                  </p>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <span class="text-sm text-[var(--muted-text)]">参考等级:</span>
                <BaseInput
                  v-model="strategyLevel"
                  type="number"
                  class="w-24"
                  :min="1"
                  :max="200"
                />
              </div>
            </div>
          </div>

          <div class="p-4">
            <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div
                v-for="strategy in strategies"
                :key="strategy.key"
                class="overflow-hidden border cartoon-card rounded-2xl bg-[var(--surface-1)] transition-shadow hover:shadow-md"
                :class="[
                  getColorClass(strategy.color, 'border'),
                  currentStrategy === strategy.key ? 'ring-2 ring-[color-mix(in_srgb,var(--theme-primary)_45%,transparent)]' : '',
                ]"
              >
                <div class="p-3">
                  <div class="mb-2 flex items-center gap-2">
                    <div
                      class="h-7 w-7 flex shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-[var(--theme-on-primary)]"
                      :class="getColorClass(strategy.color, 'gradient')"
                    >
                      <div class="text-sm" :class="strategy.icon" />
                    </div>
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-sm text-[var(--theme-text)] font-semibold">
                        {{ strategy.label }}
                      </div>
                      <div v-if="currentStrategy === strategy.key" class="text-[10px] text-[var(--ui-blue)] font-medium">
                        当前策略
                      </div>
                    </div>
                  </div>

                  <div v-if="getStrategyBestPlant(strategy.key)" class="space-y-2">
                    <div class="flex items-center gap-2">
                      <div class="h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden border rounded-lg bg-[var(--surface-2)]" :class="getColorClass(strategy.color, 'border')">
                        <img
                          v-if="getStrategyBestPlant(strategy.key)?.image && !imageErrors[getStrategyBestPlant(strategy.key)?.seedId]"
                          :src="getStrategyBestPlant(strategy.key)?.image"
                          class="h-8 w-8 object-contain"
                          loading="lazy"
                          @error="imageErrors[getStrategyBestPlant(strategy.key)?.seedId] = true"
                        >
                        <span v-else class="i-carbon-sprout text-lg text-[var(--muted-text)]" />
                      </div>
                      <div class="min-w-0 flex-1">
                        <div class="truncate text-sm text-[var(--theme-text)] font-medium">
                          {{ getStrategyBestPlant(strategy.key)?.name }}
                        </div>
                        <div class="text-xs text-[var(--muted-text)]">
                          Lv{{ formatLv(getStrategyBestPlant(strategy.key)?.level) }}
                        </div>
                      </div>
                    </div>
                    <div class="rounded-md bg-[var(--surface-2)] px-2 py-1.5">
                      <div class="flex items-baseline justify-between">
                        <span class="text-xs text-[var(--muted-text)]">{{ strategy.unit }}/时</span>
                        <span class="text-base text-[var(--theme-text)] tabular-nums font-bold">
                          {{ getStrategyBestPlant(strategy.key)?.[strategy.metric] }}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div v-else class="py-3 text-center text-xs text-[var(--muted-text)]">
                    暂无可种植作物
                  </div>
                </div>
              </div>
            </div>

            <div class="mt-3 flex items-center gap-2 text-xs text-[var(--muted-text)]">
              <span class="i-carbon-idea" />
              <span>可种植 {{ getStrategyAvailableCount() }}/{{ list.length }} 种作物 · 蓝色边框为当前设置的种植策略</span>
            </div>
          </div>
        </div>
      </div>

      <div v-if="activeTab === 'blacklist'" class="overflow-hidden border farm-card border-[var(--surface-border)] rounded-2xl bg-[var(--surface-1)] shadow-md">
        <div class="border-b border-[var(--surface-border)] bg-[var(--surface-2)] p-3 sm:p-4">
          <div class="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0 flex items-start gap-3 sm:items-center">
              <span class="i-carbon-user-x-ray text-xl text-[var(--ui-danger)]" />
              <div class="min-w-0">
                <h3 class="text-[var(--theme-text)] font-semibold">
                  偷菜黑名单
                </h3>
                <p class="text-xs text-[var(--muted-text)]">
                  加入黑名单的蔬菜在自动偷菜时会被跳过，但不会影响自己种植
                </p>
              </div>
            </div>
            <div class="w-full flex flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <BaseButton variant="warning" class="w-full sm:w-auto" :disabled="batchLoading || list.length === 0" :loading="batchLoading" @click="handleAddAllToBlacklist">
                <template #icon>
                  <span class="i-carbon-add" />
                </template>
                一键全部加入黑名单
              </BaseButton>
              <HoldToConfirm v-if="blacklist.length > 0" label="按住清空黑名单" done-label="已清空" :disabled="batchLoading" @confirm="handleClearBlacklist" />
            </div>
          </div>
        </div>

        <div class="p-4">
          <div v-if="blacklist.length === 0" class="py-8 text-center text-[var(--muted-text)]">
            暂无黑名单蔬菜
          </div>
          <div v-else class="space-y-3">
            <div
              v-for="seedId in blacklist"
              :key="seedId"
              class="flex flex-col items-stretch gap-3 rounded-lg bg-[var(--surface-2)] px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-4"
            >
              <div class="min-w-0 flex items-center gap-3">
                <div class="relative h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden border border-[var(--surface-border)] rounded-lg bg-[var(--surface-2)]">
                  <img
                    v-if="list.find(i => i.seedId === seedId)?.image"
                    :src="list.find(i => i.seedId === seedId)?.image"
                    class="h-8 w-8 object-contain"
                    loading="lazy"
                  >
                  <span v-else class="i-carbon-sprout text-xl text-[var(--muted-text)]" />
                </div>
                <div class="min-w-0">
                  <div class="truncate text-sm text-[var(--theme-text)] font-medium">
                    {{ getSeedNameById(seedId) }}
                  </div>
                  <div class="text-xs text-[var(--muted-text)]">
                    ID: {{ seedId }}
                  </div>
                </div>
              </div>
              <BaseButton variant="danger" class="w-full sm:w-auto" size="sm" @click="plantBlacklistStore.removeFromBlacklist(seedId)">
                移出黑名单
              </BaseButton>
            </div>
          </div>
        </div>
      </div>

      <ConfigManage v-if="isConfigTab" :section="configSection" />
    </div>
  </div>
</template>
