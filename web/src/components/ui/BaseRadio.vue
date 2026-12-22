<script setup lang="ts">
import type { BaseRadioContext } from '@/components/ui/group-context'
import { computed, inject } from 'vue'

const props = defineProps<{ value: string | number, disabled?: boolean }>()

const group = inject<BaseRadioContext | null>('base-radio', null)
const checked = computed(() => group?.model.value === props.value)
const isDisabled = computed(() => Boolean(props.disabled || group?.disabled.value))
</script>

<template>
  <label class="base-radio" :class="{ 'is-disabled': isDisabled }">
    <input
      type="radio"
      class="base-radio__input"
      :name="group?.name.value"
      :value="value"
      :checked="checked"
      :disabled="isDisabled"
      @change="group && (group.model.value = value)"
    >
    <span class="base-radio__dot" aria-hidden="true" />
    <span class="base-radio__label"><slot /></span>
  </label>
</template>

<style scoped>
/* 单选（Lucian UX/UI Prompt #433 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#433）
   20px 圆框，选中时 8px 圆点弹出来。尺寸按项目 13px 字号收小。 */
.base-radio {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 500;
  cursor: pointer;
}

.base-radio.is-disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.base-radio__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.base-radio__dot {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: var(--input-bg);
  box-shadow: inset 0 0 0 1.5px var(--surface-border-strong);
  transition:
    background-color 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    box-shadow 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.5s cubic-bezier(0.3, 1.6, 0.5, 1);
}

.base-radio__dot::after {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--theme-on-primary);
  transform: scale(0);
  transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.base-radio:not(.is-disabled):hover .base-radio__dot {
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--theme-text) 40%, transparent);
}

.base-radio:not(.is-disabled):active .base-radio__dot {
  transform: scale(0.88);
  transition-duration: 0.2s, 0.2s, 0.1s;
}

.base-radio__input:checked + .base-radio__dot {
  background: var(--theme-primary);
  box-shadow: inset 0 0 0 1.5px var(--theme-primary);
}

.base-radio__input:checked + .base-radio__dot::after {
  transform: scale(1);
  transition: transform 0.55s cubic-bezier(0.3, 1.9, 0.5, 1);
}

.base-radio__input:focus-visible + .base-radio__dot {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}

.base-radio__label {
  min-width: 0;
}
</style>
