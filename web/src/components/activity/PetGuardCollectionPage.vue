<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'

// 宠物守护 · 珍藏（只读）：读取 /api/pets（守卫犬快照）与 /api/collections（珍藏室），
// 对应 E 版活动页「守卫犬 / 珍藏室只读视图」。只读展示，不触发任何领取/激活写操作。
const props = defineProps<{ accountId: string }>()
const emit = defineEmits<{ back: [] }>()
const tab = ref<'guard' | 'collection'>('guard')
const pets = ref<any>(null)
const collections = ref<any>(null)
const loading = ref(false)
const error = ref('')
const turn = ref(0)

const dogs = computed<any[]>(() => pets.value?.dogs || [])
const activeDog = computed(() => dogs.value.find(dog => dog.active) || null)
const ownedDogs = computed(() => dogs.value.filter(dog => dog.owned))
const foods = computed<any[]>(() => pets.value?.foods || [])
const series = computed<any[]>(() => collections.value?.series || [])
const activeCount = computed(() => `${collections.value?.activatedCount ?? 0}/${collections.value?.totalCount ?? 0}`)

function fmtDuration(sec: number) {
  const value = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  if (h > 0)
    return `${h} 小时 ${m} 分`
  return `${m} 分`
}

async function load() {
  if (!props.accountId || loading.value)
    return
  const my = ++turn.value
  loading.value = true
  error.value = ''
  const headers = { 'x-account-id': props.accountId }
  try {
    const [petRes, colRes] = await Promise.allSettled([
      api.get('/api/pets', { headers, timeout: 60000 }),
      api.get('/api/collections', { headers, timeout: 60000 }),
    ])
    if (my !== turn.value)
      return
    if (petRes.status === 'fulfilled' && petRes.value.data?.ok)
      pets.value = petRes.value.data.data
    if (colRes.status === 'fulfilled' && colRes.value.data?.ok)
      collections.value = colRes.value.data.data
    if (!pets.value && !collections.value) {
      const reason = (petRes.status === 'rejected' && (petRes.reason?.response?.data?.error || petRes.reason?.message))
        || (colRes.status === 'rejected' && (colRes.reason?.response?.data?.error || colRes.reason?.message))
        || '读取失败'
      throw new Error(reason)
    }
  }
  catch (cause: any) {
    if (my === turn.value)
      error.value = cause?.response?.data?.error || cause?.message || '读取失败'
  }
  finally {
    if (my === turn.value)
      loading.value = false
  }
}

watch(() => props.accountId, () => {
  void load()
})
onMounted(() => {
  void load()
})
defineExpose({ load })
</script>

<template>
  <section class="guard-collection" aria-label="宠物守护与珍藏室">
    <header class="gc-head">
      <button type="button" class="gc-back" aria-label="返回活动列表" @click="emit('back')">
        <span class="i-carbon-arrow-left" aria-hidden="true" />
      </button>
      <div class="gc-titles">
        <h2>宠物守护 · 珍藏室</h2>
        <p>守卫犬状态与珍藏室收集进度（只读）</p>
      </div>
      <button type="button" class="gc-refresh" :disabled="loading" @click="load">
        {{ loading ? '读取中…' : '刷新' }}
      </button>
    </header>

    <nav class="gc-tabs" role="tablist" aria-label="视图切换">
      <button type="button" role="tab" :aria-selected="tab === 'guard'" :class="{ 'is-active': tab === 'guard' }" @click="tab = 'guard'">
        <span class="i-carbon-security" aria-hidden="true" /> 守卫犬
      </button>
      <button type="button" role="tab" :aria-selected="tab === 'collection'" :class="{ 'is-active': tab === 'collection' }" @click="tab = 'collection'">
        <span class="i-carbon-cube" aria-hidden="true" /> 珍藏室
      </button>
    </nav>

    <p v-if="error" class="gc-error" role="alert">
      {{ error }}
    </p>

    <!-- 守卫犬 -->
    <template v-if="tab === 'guard'">
      <div class="gc-summary">
        <div class="gc-summary__item">
          <span class="gc-summary__label">当前守护</span>
          <span class="gc-summary__value">{{ activeDog?.name || '未部署' }}</span>
        </div>
        <div class="gc-summary__item">
          <span class="gc-summary__label">剩余守护时长</span>
          <span class="gc-summary__value">{{ fmtDuration(pets?.remainingDuration) }}</span>
        </div>
        <div class="gc-summary__item">
          <span class="gc-summary__label">待领礼包</span>
          <span class="gc-summary__value">{{ pets?.pendingGiftCount ?? 0 }}</span>
        </div>
      </div>

      <p v-if="!ownedDogs.length" class="gc-empty">
        暂未获得守卫犬。可在宠物页通过活动或购买获得后再部署。
      </p>
      <div v-else class="gc-grid">
        <article v-for="dog in ownedDogs" :key="dog.id" class="gc-card" :class="{ 'is-active': dog.active }">
          <div class="gc-thumb">
            <img v-if="dog.image" :src="dog.image" alt="" loading="lazy">
            <span v-else class="i-carbon-security" aria-hidden="true" />
          </div>
          <div class="gc-card__body">
            <div class="gc-card__name">
              <span class="truncate">{{ dog.name }}</span>
              <span v-if="dog.active" class="gc-badge">守护中</span>
              <span v-else-if="dog.activatable" class="gc-badge is-soft">可激活</span>
            </div>
            <p class="gc-card__desc">
              {{ dog.skillDescription }}
            </p>
          </div>
        </article>
      </div>

      <div v-if="foods.length" class="gc-foods">
        <h3>守护犬粮</h3>
        <div class="gc-food-row">
          <span v-for="food in foods" :key="food.id" class="gc-food">
            <span class="gc-food__name">{{ food.name }}</span>
            <span class="gc-food__count">×{{ food.count }}</span>
          </span>
        </div>
      </div>
    </template>

    <!-- 珍藏室 -->
    <template v-else>
      <div class="gc-summary">
        <div class="gc-summary__item">
          <span class="gc-summary__label">藏品评分</span>
          <span class="gc-summary__value">{{ collections?.score ?? '—' }}</span>
        </div>
        <div class="gc-summary__item">
          <span class="gc-summary__label">已激活</span>
          <span class="gc-summary__value">{{ activeCount }}</span>
        </div>
        <div class="gc-summary__item">
          <span class="gc-summary__label">下档奖励</span>
          <span class="gc-summary__value">{{ collections?.nextRewardScore ?? '—' }}</span>
        </div>
      </div>

      <p v-if="!series.length" class="gc-empty">
        暂无珍藏室系列。可在游戏内收集藏品后查看。
      </p>
      <div v-else class="gc-series">
        <article v-for="group in series" :key="group.id" class="gc-series__card">
          <div class="gc-series__head">
            <strong>{{ group.name }}</strong>
            <span class="gc-series__meta">{{ group.activatedCount }} / {{ group.totalCount }}</span>
          </div>
          <div class="gc-series__bar">
            <span :style="{ width: `${group.totalCount > 0 ? Math.round(group.activatedCount / group.totalCount * 100) : 0}%` }" />
          </div>
          <div v-if="group.items?.length" class="gc-series__items">
            <span
              v-for="item in group.items"
              :key="item.id"
              class="gc-series__item"
              :class="{ 'is-on': item.activated }"
              :title="`${item.name}${item.activated ? ' · 已激活' : ' · 未激活'}`"
            >
              <img v-if="item.image" :src="item.image" alt="" loading="lazy">
            </span>
          </div>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.guard-collection {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.gc-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.gc-back {
  flex: none;
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--surface-border);
  border-radius: 999px;
  background: var(--surface-2, #f1f5f9);
  color: var(--theme-text);
  font-size: 16px;
  cursor: pointer;
}
.gc-titles {
  flex: 1;
  min-width: 0;
}
.gc-titles h2 {
  font-size: var(--text-headline, 17px);
  font-weight: 700;
  color: var(--theme-text);
}
.gc-titles p {
  margin-top: 2px;
  font-size: var(--text-footnote, 13px);
  color: var(--muted-text);
}
.gc-refresh {
  flex: none;
  padding: 7px 14px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-control, 10px);
  background: var(--surface-2, #f1f5f9);
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  cursor: pointer;
}
.gc-refresh:disabled {
  opacity: 0.6;
  cursor: default;
}
.gc-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 999px;
  background: var(--surface-2, #f1f5f9);
  align-self: flex-start;
}
.gc-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 16px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  cursor: pointer;
}
.gc-tabs button.is-active {
  background: var(--surface-1);
  color: var(--theme-text);
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}
.gc-error {
  color: var(--ui-danger, #e03131);
  font-size: var(--text-footnote, 13px);
}
.gc-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
  gap: 10px;
}
.gc-summary__item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
}
.gc-summary__label {
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
}
.gc-summary__value {
  font-size: var(--text-headline, 17px);
  font-weight: 700;
  color: var(--theme-text);
  font-variant-numeric: tabular-nums;
}
.gc-empty {
  padding: 18px 0;
  font-size: var(--text-footnote, 13px);
  color: var(--muted-text);
}
.gc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
  gap: 10px;
}
.gc-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
}
.gc-card.is-active {
  border-color: color-mix(in srgb, var(--theme-primary) 45%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--theme-primary) 18%, transparent);
}
.gc-thumb {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 12px;
  background: var(--surface-2, #f1f5f9);
  overflow: hidden;
  color: var(--muted-text);
  font-size: 22px;
}
.gc-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.gc-card__body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.gc-card__name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  color: var(--theme-text);
}
.gc-badge {
  flex: none;
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--theme-primary) 16%, transparent);
  color: var(--theme-primary);
  font-size: 11px;
  font-weight: 600;
}
.gc-badge.is-soft {
  background: color-mix(in srgb, var(--ui-success, #2f9e44) 16%, transparent);
  color: var(--ui-success, #2f9e44);
}
.gc-card__desc {
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
  line-height: 1.4;
}
.gc-foods h3 {
  margin-bottom: 8px;
  font-size: var(--text-footnote, 13px);
  font-weight: 700;
  color: var(--theme-text);
}
.gc-food-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.gc-food {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--surface-2, #f1f5f9);
  font-size: var(--text-caption, 12px);
  color: var(--theme-text);
}
.gc-food__count {
  color: var(--muted-text);
  font-variant-numeric: tabular-nums;
}
.gc-series {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
  gap: 10px;
}
.gc-series__card {
  padding: 12px 14px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
}
.gc-series__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-footnote, 13px);
  color: var(--theme-text);
}
.gc-series__meta {
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
  font-variant-numeric: tabular-nums;
}
.gc-series__bar {
  margin: 8px 0;
  height: 6px;
  border-radius: 999px;
  background: var(--surface-2, #eef2f7);
  overflow: hidden;
}
.gc-series__bar > span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--theme-primary);
  transition: width 0.3s ease;
}
.gc-series__items {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.gc-series__item {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--surface-2, #f1f5f9);
  overflow: hidden;
  opacity: 0.45;
  filter: grayscale(1);
}
.gc-series__item.is-on {
  opacity: 1;
  filter: none;
}
.gc-series__item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
