<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

/**
 * 滑块（Lucian UX/UI Prompt #017 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#017）。
 *
 * 数值气泡随拖动速度向反方向倾斜，停手后弹正；填充条、滑块描边走主题色。
 * 气泡只在拖动或键盘聚焦时出现（原件是常驻的，嵌进现有表单会挡住上面的内容）。
 * 键盘：方向键按 step，PageUp / PageDown 走十分之一量程，Home / End 到两端。
 */
const props = withDefaults(defineProps<{
  modelValue: number
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  ariaLabel?: string
  /** 气泡与 aria-valuetext 的文案；不传则显示数字本身。 */
  format?: (value: number) => string
  /** 在轨道下方显示 5 个刻度（最小、25%、50%、75%、最大）。 */
  showTicks?: boolean
}>(), {
  min: 0,
  max: 100,
  step: 1,
  disabled: false,
  ariaLabel: '',
  showTicks: false,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: number): void
}>()

const trackRef = ref<HTMLElement | null>(null)
const thumbRef = ref<HTMLElement | null>(null)
const dragging = ref(false)
const focused = ref(false)
const tilt = ref(0)

let lastX = 0
let lastT = 0
let stillTimer: ReturnType<typeof setTimeout> | undefined

const isDisabled = computed(() => props.disabled || props.max <= props.min)
const ratio = computed(() => {
  const span = props.max - props.min
  if (span <= 0)
    return 0
  return Math.max(0, Math.min(1, (props.modelValue - props.min) / span))
})
const valueText = computed(() => (props.format ? props.format(props.modelValue) : String(props.modelValue)))
const bubbleVisible = computed(() => dragging.value || focused.value)
const tickValues = computed(() => [0, 0.25, 0.5, 0.75, 1].map(p => snap(props.min + (props.max - props.min) * p)))

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** 按 step 取整并夹到 [min, max]；step 带小数时保留对应的小数位。 */
function snap(raw: number) {
  const step = props.step > 0 ? props.step : 1
  const stepped = Math.round((raw - props.min) / step) * step + props.min
  const clamped = Math.max(props.min, Math.min(props.max, stepped))
  const decimals = (String(step).split('.')[1] || '').length
  return Number(clamped.toFixed(decimals))
}

function setValue(raw: number) {
  const next = snap(raw)
  if (next !== props.modelValue)
    emit('update:modelValue', next)
}

function setTilt(deg: number) {
  if (reducedMotion())
    return
  tilt.value = Math.max(-22, Math.min(22, deg))
  clearTimeout(stillTimer)
  stillTimer = setTimeout(() => {
    tilt.value = 0
  }, 90)
}

function fromX(x: number) {
  const rect = trackRef.value?.getBoundingClientRect()
  if (!rect || rect.width <= 0)
    return
  const p = Math.max(0, Math.min(1, (x - rect.left) / rect.width))
  setValue(props.min + p * (props.max - props.min))
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || isDisabled.value)
    return
  try {
    trackRef.value?.setPointerCapture(event.pointerId)
  }
  catch {
    // 指针已经失效，不影响拖动
  }
  dragging.value = true
  lastX = event.clientX
  lastT = performance.now()
  fromX(event.clientX)
  thumbRef.value?.focus({ preventScroll: true })
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value)
    return
  const now = performance.now()
  const velocity = (event.clientX - lastX) / Math.max(8, now - lastT)
  lastX = event.clientX
  lastT = now
  setTilt(-velocity * 14)
  fromX(event.clientX)
}

function endDrag() {
  if (!dragging.value)
    return
  dragging.value = false
  clearTimeout(stillTimer)
  tilt.value = 0
}

function onKeyDown(event: KeyboardEvent) {
  if (isDisabled.value)
    return
  const step = props.step > 0 ? props.step : 1
  const page = Math.max(step, snap((props.max - props.min) / 10) - props.min || step)
  let next: number | undefined
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      next = props.modelValue + step
      break
    case 'ArrowLeft':
    case 'ArrowDown':
      next = props.modelValue - step
      break
    case 'PageUp':
      next = props.modelValue + page
      break
    case 'PageDown':
      next = props.modelValue - page
      break
    case 'Home':
      next = props.min
      break
    case 'End':
      next = props.max
      break
  }
  if (next === undefined)
    return
  event.preventDefault()
  setValue(next)
  setTilt(next > props.modelValue ? -9 : 9)
}

onBeforeUnmount(() => clearTimeout(stillTimer))
</script>

<template>
  <div
    class="range-slider"
    :class="{ 'is-drag': dragging, 'is-disabled': isDisabled }"
    :style="{ '--v': ratio, '--tilt': `${tilt}deg` }"
  >
    <div
      ref="trackRef"
      class="range-slider__track"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="endDrag"
      @pointercancel="endDrag"
    >
      <span class="range-slider__fill" aria-hidden="true" />
      <span class="range-slider__bubble" :class="{ 'is-on': bubbleVisible }" aria-hidden="true"><span>{{ valueText }}</span></span>
      <span
        ref="thumbRef"
        class="range-slider__thumb"
        role="slider"
        :tabindex="isDisabled ? -1 : 0"
        :aria-label="ariaLabel || undefined"
        :aria-valuemin="min"
        :aria-valuemax="max"
        :aria-valuenow="modelValue"
        :aria-valuetext="valueText"
        :aria-disabled="isDisabled || undefined"
        @keydown="onKeyDown"
        @focus="focused = true"
        @blur="focused = false"
      />
    </div>
    <div v-if="showTicks" class="range-slider__ticks" aria-hidden="true">
      <span v-for="(tick, index) in tickValues" :key="index" :class="{ 'is-on': ratio + 0.001 >= index / 4 }">{{ format ? format(tick) : tick }}</span>
    </div>
  </div>
</template>

<style scoped>
.range-slider {
  display: block;
  width: 100%;
  min-width: 0;
}
.range-slider.is-disabled {
  opacity: 0.55;
}
.range-slider__track {
  position: relative;
  height: 12px;
  border-radius: 999px;
  background: var(--surface-3);
  box-shadow: inset 0 1px 2px rgba(31, 45, 90, 0.08);
  cursor: pointer;
  touch-action: none;
}
.range-slider.is-disabled .range-slider__track {
  cursor: not-allowed;
}
.range-slider__fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: calc(var(--v, 0) * 100%);
  border-radius: inherit;
  background: linear-gradient(90deg, color-mix(in srgb, var(--theme-primary) 70%, #ffffff), var(--theme-primary));
}
.range-slider__fill::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.35), transparent 60%);
}
.range-slider__thumb {
  position: absolute;
  left: calc(var(--v, 0) * 100%);
  top: 50%;
  width: 32px;
  height: 32px;
  margin: -16px 0 0 -16px;
  border-radius: 50%;
  background: #fff;
  box-shadow:
    0 0 0 3px var(--theme-primary),
    0 8px 18px -6px rgba(40, 60, 160, 0.5);
  cursor: grab;
  transition:
    transform 0.35s cubic-bezier(0.34, 1.45, 0.64, 1),
    box-shadow 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.range-slider__thumb:hover {
  transform: scale(1.08);
}
.range-slider__thumb:focus-visible {
  outline: none;
  box-shadow:
    0 0 0 3px var(--theme-primary),
    0 0 0 8px color-mix(in srgb, var(--theme-primary) 35%, transparent);
}
.range-slider.is-drag .range-slider__thumb {
  cursor: grabbing;
  transform: scale(1.15);
  box-shadow:
    0 0 0 3px var(--theme-primary),
    0 0 0 10px color-mix(in srgb, var(--theme-primary) 18%, transparent),
    0 8px 18px -6px rgba(40, 60, 160, 0.5);
}
.range-slider.is-disabled .range-slider__thumb {
  cursor: not-allowed;
}
.range-slider__bubble {
  position: absolute;
  left: calc(var(--v, 0) * 100%);
  bottom: 28px;
  z-index: 2;
  opacity: 0;
  transform: translateX(-50%) rotate(var(--tilt, 0deg)) scale(0.8);
  transform-origin: 50% 100%;
  transition:
    opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.55s cubic-bezier(0.34, 1.45, 0.64, 1);
  pointer-events: none;
}
.range-slider__bubble.is-on {
  opacity: 1;
  transform: translateX(-50%) rotate(var(--tilt, 0deg)) scale(1);
}
.range-slider.is-drag .range-slider__bubble.is-on {
  transform: translateX(-50%) rotate(var(--tilt, 0deg)) scale(1.1);
  transition:
    opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.12s linear;
}
.range-slider__bubble span {
  display: block;
  padding: 9px 14px;
  border-radius: 14px;
  background: var(--theme-text);
  color: #fff;
  font-size: var(--text-body, 16px);
  font-weight: 760;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 12px 24px -12px rgba(31, 45, 90, 0.3);
}
.range-slider__bubble::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -5px;
  width: 12px;
  height: 12px;
  margin-left: -6px;
  border-radius: 2px;
  background: var(--theme-text);
  transform: rotate(45deg);
}
.range-slider__ticks {
  display: flex;
  justify-content: space-between;
  margin-top: 18px;
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.range-slider__ticks span {
  position: relative;
  transition: color 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.range-slider__ticks span.is-on {
  color: var(--theme-text);
}
.range-slider__ticks span::before {
  content: '';
  position: absolute;
  left: 50%;
  top: -10px;
  width: 2px;
  height: 5px;
  margin-left: -1px;
  border-radius: 1px;
  background: currentColor;
  opacity: 0.6;
}
</style>
