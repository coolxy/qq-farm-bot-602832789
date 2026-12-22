<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

/**
 * 数量步进器（Lucian UX/UI Prompt #018 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#018）。
 *
 * 加减时数字像里程表滚一格；到最小或最大时整体摇头。数字列数按上限决定（上限 9999 就是四列）。
 * 外面已有的输入框可以留着直接键入，这个组件只负责加减与显示，两者绑同一个值。
 */
const props = withDefaults(defineProps<{
  modelValue: number
  min?: number
  max: number
  disabled?: boolean
  ariaLabel?: string
  /** 读屏播报与无障碍描述用的单位，如「份」。 */
  unit?: string
}>(), {
  min: 1,
  disabled: false,
  ariaLabel: '数量',
  unit: '',
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: number): void
}>()

const rootRef = ref<HTMLElement | null>(null)
const shaking = ref(false)
let shakeTimer: ReturnType<typeof setTimeout> | undefined

const ROW = 34
const digits = computed(() => Math.max(1, String(Math.max(0, Math.floor(props.max))).length))
/** 数字列：每位一列，0–9 各一行，整体上下平移；首位为 0 时把这一列收起来。 */
const columns = computed(() => {
  const text = String(Math.max(0, Math.min(props.max, Math.floor(props.modelValue) || 0))).padStart(digits.value, '0')
  return [...text].map((char, index) => ({
    index,
    offset: Number(char),
    hide: Number(char) === 0 && index < digits.value - 1,
    digits: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  }))
})
const atMin = computed(() => props.modelValue <= props.min)
const atMax = computed(() => props.modelValue >= props.max)
const isDisabled = computed(() => props.disabled || props.max <= props.min)
const valueText = computed(() => `${props.modelValue}${props.unit}`)

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function shake() {
  if (reducedMotion())
    return
  shaking.value = false
  void rootRef.value?.offsetWidth
  shaking.value = true
  clearTimeout(shakeTimer)
  shakeTimer = setTimeout(() => {
    shaking.value = false
  }, 450)
}

function bump(step: number) {
  if (isDisabled.value)
    return
  const next = (Math.floor(props.modelValue) || props.min) + step
  if (next < props.min || next > props.max) {
    shake()
    return
  }
  if (next !== props.modelValue)
    emit('update:modelValue', next)
}

function onKeyDown(event: KeyboardEvent) {
  if (isDisabled.value)
    return
  if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
    event.preventDefault()
    bump(1)
  }
  else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
    event.preventDefault()
    bump(-1)
  }
}

watch(() => props.max, (maximum) => {
  if (props.modelValue > maximum)
    emit('update:modelValue', Math.max(props.min, maximum))
})

onBeforeUnmount(() => clearTimeout(shakeTimer))
</script>

<template>
  <div
    ref="rootRef"
    class="quantity-stepper"
    :class="{ 'is-shake': shaking, 'is-disabled': isDisabled }"
    role="group"
    :aria-label="ariaLabel"
    @keydown="onKeyDown"
  >
    <button type="button" class="quantity-stepper__btn" :disabled="isDisabled" :aria-disabled="atMin" aria-label="减少" @click="bump(-1)">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h10" /></svg>
    </button>
    <span class="quantity-stepper__num" aria-live="polite" aria-atomic="true">
      <span class="quantity-stepper__sr">{{ valueText }}</span>
      <span
        v-for="column in columns"
        :key="column.index"
        class="quantity-stepper__col"
        :class="{ 'is-hide': column.hide }"
        :style="{ transform: `translateY(${-column.offset * ROW}px)` }"
        aria-hidden="true"
      >
        <span v-for="digit in column.digits" :key="digit">{{ digit }}</span>
      </span>
    </span>
    <button type="button" class="quantity-stepper__btn quantity-stepper__btn--plus" :disabled="isDisabled" :aria-disabled="atMax" aria-label="增加" @click="bump(1)">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5v10M5 10h10" /></svg>
    </button>
  </div>
</template>

<style scoped>
.quantity-stepper {
  display: inline-flex;
  align-items: center;
  height: 44px;
  padding: 4px;
  border-radius: 999px;
  background: var(--surface-1);
  box-shadow:
    0 0 0 1px var(--surface-border),
    0 16px 30px -22px rgba(31, 45, 90, 0.3);
}
.quantity-stepper.is-shake {
  animation: quantity-stepper-no 0.42s cubic-bezier(0.2, 0.8, 0.2, 1);
}
@keyframes quantity-stepper-no {
  20% {
    transform: translateX(-6px);
  }
  40% {
    transform: translateX(5px);
  }
  60% {
    transform: translateX(-3px);
  }
  80% {
    transform: translateX(2px);
  }
}
.quantity-stepper.is-disabled {
  opacity: 0.55;
}
.quantity-stepper__btn {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--surface-3);
  color: var(--theme-text);
  cursor: pointer;
  transition:
    transform 0.4s cubic-bezier(0.34, 1.45, 0.64, 1),
    background-color 0.25s cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.quantity-stepper__btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--theme-text) 10%, transparent);
}
.quantity-stepper__btn:active:not(:disabled) {
  transform: scale(0.86);
}
.quantity-stepper__btn:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.quantity-stepper__btn:disabled {
  cursor: not-allowed;
}
.quantity-stepper__btn[aria-disabled='true'] {
  opacity: 0.35;
}
.quantity-stepper__btn svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
}
.quantity-stepper__btn--plus {
  background: var(--theme-primary);
  color: #fff;
}
.quantity-stepper__btn--plus:hover:not(:disabled) {
  background: var(--theme-primary);
  filter: brightness(1.06);
}
.quantity-stepper__num {
  display: flex;
  justify-content: center;
  min-width: 40px;
  height: 34px;
  padding: 0 4px;
  overflow: hidden;
  font-size: 22px;
  font-weight: 780;
  line-height: 34px;
  font-variant-numeric: tabular-nums;
}
.quantity-stepper__col {
  display: flex;
  flex-direction: column;
  width: 14px;
  transition:
    transform 0.55s cubic-bezier(0.34, 1.45, 0.64, 1),
    width 0.4s cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.quantity-stepper__col span {
  height: 34px;
  text-align: center;
}
.quantity-stepper__col.is-hide {
  width: 0;
  opacity: 0;
}
.quantity-stepper__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
