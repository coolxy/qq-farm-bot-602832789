<script setup lang="ts">
/**
 * 排序分段控件（Lucian UX/UI Prompt #317 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#317）。
 *
 * 点一个键按它升序排，再点同一个键反转方向；箭头跟着方向翻。
 * 与 #317 原件的差别：飞行动画由列表自己负责（这里只管键与方向），
 * 原件里「按移动距离标 ▲n / ▼n」也不在这里 —— 那需要列表拿到前后顺序。
 */
export interface SortOption {
  key: string
  label: string
}

withDefaults(defineProps<{
  options: SortOption[]
  modelValue: string
  desc?: boolean
  ariaLabel?: string
}>(), {
  desc: false,
  ariaLabel: '排序方式',
})

const emit = defineEmits<{
  (e: 'update:modelValue', key: string): void
  (e: 'update:desc', desc: boolean): void
  (e: 'change', payload: { key: string, desc: boolean }): void
}>()

function select(key: string, current: string, desc: boolean) {
  if (key === current) {
    const next = !desc
    emit('update:desc', next)
    emit('change', { key, desc: next })
    return
  }
  // 换成别的键时默认升序
  emit('update:modelValue', key)
  emit('update:desc', false)
  emit('change', { key, desc: false })
}
</script>

<template>
  <div class="sort-seg" role="group" :aria-label="ariaLabel">
    <button
      v-for="option in options"
      :key="option.key"
      type="button"
      class="sort-seg__item"
      :class="{ 'is-active': option.key === modelValue, 'is-desc': option.key === modelValue && desc }"
      :aria-pressed="option.key === modelValue"
      :aria-label="option.key === modelValue ? `${option.label}（${desc ? '降序' : '升序'}，再按一次反转）` : `按${option.label}排序`"
      @click="select(option.key, modelValue, desc)"
    >
      <span>{{ option.label }}</span>
      <svg class="sort-seg__arrow" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 8V2M2 5l3-3 3 3" /></svg>
    </button>
  </div>
</template>

<style scoped>
.sort-seg {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 13px;
  background: var(--surface-3);
}
.sort-seg__item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--muted-text);
  font: inherit;
  font-size: var(--text-footnote, 13px);
  font-weight: 750;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.2s,
    color 0.2s,
    box-shadow 0.25s;
}
.sort-seg__item:hover:not(.is-active) {
  color: var(--theme-text);
}
.sort-seg__item.is-active {
  background: var(--surface-1);
  color: var(--theme-text);
  box-shadow: 0 0 0 1px var(--surface-border-strong);
}
.sort-seg__item:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 1px;
}
.sort-seg__arrow {
  width: 9px;
  height: 9px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  opacity: 0;
  transition:
    transform 0.35s cubic-bezier(0.34, 1.45, 0.64, 1),
    opacity 0.2s;
}
.sort-seg__item.is-active .sort-seg__arrow {
  opacity: 1;
}
.sort-seg__item.is-desc .sort-seg__arrow {
  transform: rotate(180deg);
}
</style>
