<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  label?: string
  disabled?: boolean
}>()

const model = defineModel<boolean>()
/** 按住时滑块拉伸，松开或移开就还原。 */
const pressed = ref(false)

function toggleFromLabel() {
  if (!props.disabled)
    model.value = !model.value
}

function onPointerDown(event: PointerEvent) {
  if (event.button === 0 && !props.disabled)
    pressed.value = true
}
</script>

<template>
  <div class="base-switch" :class="{ 'is-disabled': disabled, 'is-press': pressed }">
    <label
      class="relative inline-flex cursor-pointer items-center"
      @pointerdown="onPointerDown"
      @pointerup="pressed = false"
      @pointerleave="pressed = false"
      @pointercancel="pressed = false"
    >
      <input
        v-model="model"
        type="checkbox"
        class="peer sr-only"
        :disabled="disabled"
        @keydown.space="pressed = true"
        @keyup.space="pressed = false"
      >
      <span class="base-switch-rail" />
    </label>
    <button
      v-if="label"
      type="button"
      class="base-switch__label"
      :disabled="disabled"
      @click="toggleFromLabel"
    >
      {{ label }}
    </button>
  </div>
</template>

<style scoped>
/* 开关（Lucian UX/UI Prompt #433 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#433）
   轨道 44×26、滑块 20px；按下时滑块拉长到 26px 再弹回去。尺寸按项目 13px 字号收小。 */
.base-switch-rail {
  position: relative;
  width: 44px;
  height: 26px;
  border-radius: 999px;
  background: var(--surface-3);
  box-shadow: inset 0 0 0 1px var(--surface-border);
  transition: background-color 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.base-switch-rail::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 3px;
  width: 20px;
  height: 20px;
  border-radius: 10px;
  background: #fff;
  box-shadow:
    0 1px 2px rgba(0, 0, 0, 0.2),
    0 3px 8px -2px rgba(0, 0, 0, 0.25);
  transition:
    transform 0.55s cubic-bezier(0.3, 1.5, 0.5, 1),
    width 0.3s cubic-bezier(0.3, 1.5, 0.5, 1);
}
.peer:checked + .base-switch-rail {
  background: var(--theme-primary);
}
.peer:checked + .base-switch-rail::after {
  transform: translateX(18px);
}
.is-press .base-switch-rail::after {
  width: 26px;
}
.is-press .peer:checked + .base-switch-rail::after {
  transform: translateX(12px);
}
.peer:focus-visible + .base-switch-rail {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}
.is-disabled {
  opacity: 0.55;
}
</style>
