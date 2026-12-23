<script setup lang="ts">
import { computed } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRanchConsoleStore } from '@/stores/ranch-console'

// 闪耀图鉴页：读取后端 `album` 视图（ranchBook type=102 折叠结果）展示多色系收集进度，
// 可领取时走报价流程领取（claimAlbum）；下方「培育闪耀」读 `state.lab`，点培育走
// researchLab 报价流程（确认后才真正写）。没有培育所时不显示培育区。
const ranch = useRanchConsoleStore()
const album = computed<any>(() => ranch.state?.album)
const lab = computed<any>(() => ranch.state?.lab)
const labAnimals = computed<any[]>(() => (lab.value?.animals || []).filter((row: any) => row.available || lab.value?.active))
const labReady = computed(() => lab.value?.active === true && Number(lab.value?.quota?.remaining || 0) > 0)
const exhibit = computed<any>(() => ranch.state?.exhibit)
const decorBusy = computed(() => ranch.blocked || !!ranch.quote)
const entries = computed<any[]>(() => album.value?.entries || [])
const canClaim = computed(() => album.value?.canClaim === true && !ranch.blocked && !ranch.quote)
const progressPct = computed(() => {
  const next = Number(album.value?.next) || 0
  const points = Number(album.value?.points) || 0
  return next > 0 ? Math.min(100, Math.round(points / next * 100)) : 0
})
const COLOR_TONES: Record<number, string> = { 1: '#e0a32e', 2: '#8b5cf6', 3: '#3b82f6', 4: '#cbd5e1', 5: '#334155' }
const colorTone = (id: number) => COLOR_TONES[id] || '#94a3b8'
function claim() {
  if (album.value?.canClaim === true)
    ranch.prepare('claimAlbum')
}
function research(animal: any) {
  if (labReady.value && !ranch.blocked && !ranch.quote)
    ranch.prepare('researchLab', { animalId: animal.animalId })
}
function placeDecor(entry: any) {
  if (!decorBusy.value && entry?.uid && exhibit.value && exhibit.value.used < exhibit.value.limit)
    ranch.prepare('displayShine', { uid: entry.uid })
}
</script>

<template>
  <section class="ranch-album" aria-label="闪耀图鉴">
    <template v-if="album && album.unlocked !== false">
      <header class="ranch-album__head">
        <div class="ranch-album__title">
          <span class="i-fas-star" aria-hidden="true" />
          <span>闪耀图鉴</span>
          <span class="ranch-album__level">Lv.{{ album.level }}</span>
        </div>
        <BaseButton v-if="album.canClaim === true" :disabled="!canClaim" @click="claim">
          领取图鉴奖励
        </BaseButton>
      </header>
      <div v-if="(album.next || 0) > 0" class="ranch-album__progress" :title="`${album.points} / ${album.next}`">
        <div class="ranch-album__bar">
          <span :style="{ width: `${progressPct}%` }" />
        </div>
        <span class="ranch-album__count">{{ album.points }} / {{ album.next }}</span>
      </div>
      <p v-if="!entries.length" class="ranch-album__empty">
        暂无闪耀图鉴记录。获得闪耀变异动物后会在此按色系累积。
      </p>
      <div v-else class="ranch-album__grid">
        <article v-for="entry in entries" :key="entry.id" class="ranch-album__card">
          <div class="ranch-album__thumb">
            <img v-if="entry.image" :src="entry.image" alt="" loading="lazy">
            <span v-else class="i-fas-star" aria-hidden="true" />
          </div>
          <div class="ranch-album__info">
            <div class="ranch-album__name">
              <span class="truncate">{{ entry.name }}</span>
              <span class="ranch-album__collen">{{ entry.collected }} / {{ entry.shades?.length || 5 }}</span>
            </div>
            <div class="ranch-album__dots">
              <span
                v-for="shade in entry.shades"
                :key="shade.color"
                class="ranch-album__dot"
                :class="{ 'is-on': shade.count > 0 }"
                :style="shade.count > 0 ? { background: colorTone(shade.color) } : {}"
                :title="`${shade.name}${shade.count > 0 ? ` · ×${shade.count}${shade.tier ? ` · ${shade.tier}` : ''}` : ' · 未收集'}`"
              />
            </div>
          </div>
        </article>
      </div>
    </template>
    <p v-else class="ranch-album__empty">
      闪耀图鉴需牧场 26 级解锁培育所后开放。
    </p>

    <!-- 培育闪耀：仅当培育所存在时显示 -->
    <section v-if="lab && lab.available" class="ranch-album__lab" aria-label="培育闪耀动物">
      <header class="ranch-album__lab-head">
        <span class="ranch-album__lab-title"><span class="i-carbon-flask" aria-hidden="true" /> 培育闪耀动物</span>
        <span class="ranch-album__lab-quota">
          <template v-if="lab.active">
            本周剩余 {{ lab.quota.remaining }} 次（免费 {{ lab.quota.freeRemaining }} · 金券 {{ lab.quota.paidRemaining }}）
          </template>
          <template v-else>
            培育所未激活（需 Lv.{{ lab.requiredLevel }}，当前 Lv.{{ lab.level }}）
          </template>
        </span>
      </header>
      <div v-if="lab.active" class="ranch-album__lab-grid">
        <article v-for="animal in labAnimals" :key="animal.animalId" class="ranch-album__lab-card">
          <div class="ranch-album__thumb">
            <img v-if="animal.image" :src="animal.image" alt="" loading="lazy">
            <span v-else class="i-fas-star" aria-hidden="true" />
          </div>
          <div class="ranch-album__info">
            <div class="ranch-album__name">
              <span class="truncate">{{ animal.name }}</span>
            </div>
            <span class="ranch-album__lab-cost">金券 ×{{ animal.tickets }}{{ lab.quota.couponPrice && lab.quota.freeRemaining <= 0 ? ` / 点券 ×${lab.quota.couponPrice}` : '' }}</span>
          </div>
          <BaseButton :disabled="!animal.available || !labReady || !!ranch.quote" @click="research(animal)">
            培育
          </BaseButton>
        </article>
      </div>
      <p v-else class="ranch-album__empty">
        培育所需等级 Lv.{{ lab.requiredLevel }}；当前等级 Lv.{{ lab.level }}。
      </p>
    </section>

    <!-- 闪耀装扮：展示位 + 可放置候选 + 展示加成 -->
    <section v-if="exhibit && exhibit.available" class="ranch-album__decor" aria-label="闪耀装扮">
      <header class="ranch-album__lab-head">
        <span class="ranch-album__lab-title"><span class="i-carbon-paint-brush" aria-hidden="true" /> 闪耀装扮</span>
        <span class="ranch-album__lab-quota">已放置 {{ exhibit.used }} / {{ exhibit.limit }}</span>
      </header>
      <div v-if="exhibit.effects?.length" class="ranch-album__effects">
        <span v-for="(effect, i) in exhibit.effects" :key="i" class="ranch-album__effect">
          <strong v-if="effect.colorName">{{ effect.colorName }}</strong>
          {{ effect.name }} +{{ (effect.value / 100).toFixed(effect.value % 100 ? 2 : 0) }}% · {{ effect.count }} 件
        </span>
      </div>
      <p v-if="!exhibit.placed.length && !exhibit.availableItems.length" class="ranch-album__empty">
        暂无可放置的闪耀动物。培育并收获闪耀动物后，装扮会出现在这里。
      </p>
      <div v-if="exhibit.placed.length" class="ranch-album__decor-placed">
        <span class="ranch-album__decor-label">已放置</span>
        <span v-for="entry in exhibit.placed" :key="`p${entry.slot}`" class="ranch-album__decor-item">
          <span class="ranch-album__dot is-on" :style="{ background: colorTone(entry.colorId) }" />
          {{ entry.slot }} 号位 · {{ entry.colorName }}{{ entry.tierName }} · {{ entry.effect || '—' }}
        </span>
      </div>
      <div v-if="exhibit.availableItems.length" class="ranch-album__lab-grid">
        <article v-for="entry in exhibit.availableItems" :key="entry.uid" class="ranch-album__lab-card">
          <div class="ranch-album__thumb">
            <img v-if="entry.image" :src="entry.image" alt="" loading="lazy">
            <span v-else class="i-carbon-paint-brush" aria-hidden="true" />
          </div>
          <div class="ranch-album__info">
            <div class="ranch-album__name">
              <span class="truncate">{{ entry.colorName }}{{ entry.tierName }}</span>
            </div>
            <span class="ranch-album__lab-cost">{{ entry.effect || '未知加成' }} · {{ entry.score }} 分</span>
          </div>
          <BaseButton :disabled="decorBusy || exhibit.used >= exhibit.limit" @click="placeDecor(entry)">
            放置
          </BaseButton>
        </article>
      </div>
    </section>
  </section>
</template>

<style scoped>
.ranch-album {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.ranch-album__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ranch-album__title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-subhead, 15px);
  font-weight: 700;
  color: var(--theme-text);
}
.ranch-album__title > .i-fas-star {
  color: var(--ui-warning, #e0a32e);
}
.ranch-album__level {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--surface-2, #f1f5f9);
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
  font-weight: 600;
}
.ranch-album__progress {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ranch-album__bar {
  flex: 1;
  height: 8px;
  border-radius: 999px;
  background: var(--surface-2, #eef2f7);
  overflow: hidden;
}
.ranch-album__bar > span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--ui-warning, #e0a32e), #f2c14e);
  transition: width 0.3s ease;
}
.ranch-album__count {
  flex: none;
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
  color: var(--muted-text);
}
.ranch-album__empty {
  padding: 20px 0;
  font-size: var(--text-footnote, 13px);
  color: var(--muted-text);
}
.ranch-album__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr));
  gap: 10px;
}
.ranch-album__card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
}
.ranch-album__thumb {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: 10px;
  background: var(--surface-2, #f1f5f9);
  overflow: hidden;
  color: var(--ui-warning, #e0a32e);
  font-size: 20px;
}
.ranch-album__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ranch-album__info {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ranch-album__name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  color: var(--theme-text);
}
.ranch-album__collen {
  flex: none;
  font-size: var(--text-caption, 12px);
  font-weight: 500;
  color: var(--muted-text);
  font-variant-numeric: tabular-nums;
}
.ranch-album__dots {
  display: flex;
  gap: 5px;
}
.ranch-album__dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--surface-2, #e2e8f0);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--theme-text) 10%, transparent);
}
.ranch-album__dot.is-on {
  box-shadow: none;
}

.ranch-album__lab {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--surface-border);
}
.ranch-album__lab-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ranch-album__lab-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-subhead, 15px);
  font-weight: 700;
  color: var(--theme-text);
}
.ranch-album__lab-quota {
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
  font-variant-numeric: tabular-nums;
}
.ranch-album__lab-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr));
  gap: 10px;
}
.ranch-album__lab-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
}
.ranch-album__lab-cost {
  font-size: var(--text-caption, 12px);
  color: var(--muted-text);
  font-variant-numeric: tabular-nums;
}

.ranch-album__decor {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--surface-border);
}
.ranch-album__effects {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.ranch-album__effect {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--surface-2, #f1f5f9);
  font-size: var(--text-caption, 12px);
  color: var(--theme-text);
}
.ranch-album__decor-placed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: var(--text-footnote, 13px);
}
.ranch-album__decor-label {
  color: var(--muted-text);
}
.ranch-album__decor-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--theme-text);
}
</style>
