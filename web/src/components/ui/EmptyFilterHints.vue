<script setup lang="ts">
/**
 * 无结果时给出可放宽的筛选（Lucian UX/UI Prompt #092 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#092）。
 *
 * 每个按钮上直接写明「去掉这一条能出多少条」，点一下就地放宽，不用自己猜该改哪一项。
 * 与原件差别：原件还会驱动搜索框与筛选器联动；这里只把候选交给调用方，由它决定放宽方式。
 */
export interface FilterHint {
  /** 调用方用于识别要放宽哪一条。 */
  key: string
  /** 按钮文案，如「去掉「可偷」」。 */
  label: string
  /** 放宽后会有多少条。 */
  count: number
}

withDefaults(defineProps<{
  title?: string
  description?: string
  hints: FilterHint[]
  icon?: string
}>(), {
  title: '没有匹配的结果',
  description: '放宽任意一条筛选就能看到内容',
  icon: 'i-carbon-search',
})

const emit = defineEmits<{
  (e: 'pick', key: string): void
}>()
</script>

<template>
  <div class="empty-filter" role="status">
    <span class="empty-filter__icon"><span :class="icon" aria-hidden="true" /></span>
    <b class="empty-filter__title">{{ title }}</b>
    <p v-if="description" class="empty-filter__desc">
      {{ description }}
    </p>
    <div v-if="hints.length" class="empty-filter__hints">
      <button
        v-for="hint in hints"
        :key="hint.key"
        type="button"
        class="empty-filter__hint"
        @click="emit('pick', hint.key)"
      >
        {{ hint.label }} · {{ hint.count }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.empty-filter {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 26px 18px;
  text-align: center;
}
.empty-filter__icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--theme-primary) 10%, transparent);
  color: var(--theme-primary);
  font-size: 23px;
}
.empty-filter__title {
  color: var(--theme-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 750;
}
.empty-filter__desc {
  margin: 0;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  line-height: 1.6;
}
.empty-filter__hints {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: center;
  margin-top: 2px;
}
.empty-filter__hint {
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: var(--surface-3);
  color: var(--theme-text);
  font: inherit;
  font-size: var(--text-caption, 12px);
  font-weight: 650;
  cursor: pointer;
  transition:
    background-color 0.18s,
    color 0.18s;
}
.empty-filter__hint:hover {
  background: color-mix(in srgb, var(--theme-primary) 14%, transparent);
  color: var(--theme-primary);
}
.empty-filter__hint:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
</style>
