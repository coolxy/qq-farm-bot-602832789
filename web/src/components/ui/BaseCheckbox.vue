<script setup lang="ts" generic="T extends string | number = string | number">
import type { BaseCheckboxGroupContext } from '@/components/ui/group-context'
import { computed, inject } from 'vue'

/**
 * 复选框：单独使用时是布尔模型；放进 BaseCheckboxGroup 时按 value 增删组成员。
 * 不再依赖 naive-ui，颜色与描边全部走设计令牌。
 */
const props = defineProps<{
  /** 组内成员的值。 */
  value?: T
  disabled?: boolean
  label?: string
  indeterminate?: boolean
}>()

const model = defineModel<boolean>()
const group = inject<BaseCheckboxGroupContext<T> | null>('base-checkbox-group', null)
const checked = computed(() => (group
  ? (group.model.value ?? []).includes(props.value as T)
  : model.value === true))

function toggle(event: Event) {
  if (props.disabled)
    return
  const target = event.target as HTMLInputElement
  if (group)
    group.toggle(props.value as T, target.checked)
  else
    model.value = target.checked
}
</script>

<template>
  <label class="base-checkbox" :class="{ 'is-disabled': disabled }">
    <input
      type="checkbox"
      class="base-checkbox__input"
      :checked="checked"
      :disabled="disabled"
      :indeterminate="indeterminate"
      @change="toggle"
    >
    <span class="base-checkbox__box" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path class="base-checkbox__check" d="m5.5 12.5 4 4 9-9.5" />
        <path class="base-checkbox__dash" d="M7 12h10" />
      </svg>
    </span>
    <span class="base-checkbox__label"><slot>{{ label }}</slot></span>
  </label>
</template>

<style scoped>
/* 复选框（Lucian UX/UI Prompt #433 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#433）
   20px 方框、6px 圆角；勾是画出来的，按下时缩一下再弹回。尺寸按项目 13px 字号收小。 */
.base-checkbox {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 500;
  cursor: pointer;
}

.base-checkbox.is-disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.base-checkbox__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.base-checkbox__box {
  position: relative;
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  color: var(--theme-on-primary);
  background: var(--input-bg);
  box-shadow: inset 0 0 0 1.5px var(--surface-border-strong);
  transition:
    background-color 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    box-shadow 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.5s cubic-bezier(0.3, 1.6, 0.5, 1);
}

.base-checkbox:not(.is-disabled):hover .base-checkbox__box {
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--theme-text) 40%, transparent);
}

.base-checkbox:not(.is-disabled):active .base-checkbox__box {
  transform: scale(0.88);
  transition-duration: 0.2s, 0.2s, 0.1s;
}

.base-checkbox__box svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.base-checkbox__check {
  stroke-dasharray: 22;
  stroke-dashoffset: 22;
  transition: stroke-dashoffset 0.12s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.base-checkbox__dash {
  opacity: 0;
  transition: opacity 0.15s;
}

.base-checkbox__input:checked + .base-checkbox__box {
  background: var(--theme-primary);
  box-shadow: inset 0 0 0 1.5px var(--theme-primary);
}

.base-checkbox__input:checked + .base-checkbox__box .base-checkbox__check {
  stroke-dashoffset: 0;
  transition: stroke-dashoffset 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) 0.08s;
}

.base-checkbox__input:indeterminate + .base-checkbox__box {
  color: var(--muted-text);
  background: var(--surface-3);
  box-shadow: inset 0 0 0 1.5px var(--surface-border-strong);
}

.base-checkbox__input:indeterminate + .base-checkbox__box .base-checkbox__dash {
  opacity: 1;
}

.base-checkbox__input:focus-visible + .base-checkbox__box {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}

.base-checkbox__label {
  min-width: 0;
}
</style>
