<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

/**
 * 异步动作按钮（Lucian UX/UI Prompt #438 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#438）。
 *
 * 按下后按钮收缩成一个圆转圈；成功时圆变绿画对勾，再展开成原宽度、文案换成完成文案。
 * 失败时直接展开回原状，交给调用方决定怎么提示。
 * 与原件差别：完成态停留 1.2 秒自动复原（原件是永久的），避免按钮长期停在「已完成」。
 */
const props = withDefaults(defineProps<{
  label: string
  doneLabel?: string
  /** 由调用方控制「正在执行」。 */
  loading?: boolean
  /** 一次执行成功的信号：由 false 变 true 时播对勾动画。 */
  succeeded?: boolean
  disabled?: boolean
  ariaLabel?: string
}>(), {
  doneLabel: '已完成',
  loading: false,
  succeeded: false,
  disabled: false,
  ariaLabel: '',
})

const emit = defineEmits<{
  (e: 'click'): void
}>()

const measured = ref('')
const showDone = ref(false)
const buttonRef = ref<HTMLElement | null>(null)
let doneTimer: ReturnType<typeof setTimeout> | undefined

const width = computed(() => {
  if (props.loading)
    return '46px'
  if (showDone.value)
    return measured.value || 'auto'
  return measured.value || 'auto'
})

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** 记下静止态宽度，收起或展开时才有明确的目标值。 */
function measure() {
  const el = buttonRef.value
  if (!el || props.loading || showDone.value)
    return
  measured.value = `${Math.ceil(el.getBoundingClientRect().width)}px`
}

watch(() => props.succeeded, (value) => {
  if (!value) {
    showDone.value = false
    return
  }
  showDone.value = true
  clearTimeout(doneTimer)
  doneTimer = setTimeout(() => {
    showDone.value = false
  }, reducedMotion() ? 400 : 1200)
})

watch(() => props.loading, (value) => {
  if (value) {
    measure()
    showDone.value = false
  }
})

onBeforeUnmount(() => clearTimeout(doneTimer))
</script>

<template>
  <button
    ref="buttonRef"
    type="button"
    class="async-btn"
    :class="{ 'is-busy': loading, 'is-done': showDone }"
    :style="{ '--w': width }"
    :disabled="disabled || loading"
    :aria-label="ariaLabel || label"
    :aria-busy="loading || undefined"
    @click="emit('click')"
  >
    <span class="async-btn__label">{{ showDone ? doneLabel : label }}</span>
    <i class="async-btn__spinner" aria-hidden="true" />
    <svg class="async-btn__check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5.5 12.5 4.5 4.5 8.5-9.5" /></svg>
  </button>
</template>

<style scoped>
.async-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--w, auto);
  height: 44px;
  padding: 0 22px;
  border: 0;
  border-radius: 22px;
  background: var(--theme-primary);
  color: #fff;
  font: inherit;
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
  white-space: nowrap;
  box-shadow: 0 10px 24px -12px color-mix(in srgb, var(--theme-primary) 70%, transparent);
  cursor: pointer;
  transition:
    width 0.46s cubic-bezier(0.65, 0, 0.35, 1),
    background-color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    padding 0.46s cubic-bezier(0.65, 0, 0.35, 1);
}
.async-btn:hover:not(:disabled) {
  filter: brightness(1.04);
}
.async-btn:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}
.async-btn:disabled {
  cursor: not-allowed;
}
.async-btn__label {
  transition:
    opacity 0.22s,
    transform 0.3s;
}
.async-btn.is-busy,
.async-btn.is-done {
  padding: 0;
}
.async-btn.is-busy .async-btn__label,
.async-btn.is-done .async-btn__label {
  opacity: 0;
  transform: scale(0.9);
}
.async-btn__spinner,
.async-btn__check {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 20px;
  height: 20px;
  margin: -10px 0 0 -10px;
  opacity: 0;
  transform: scale(0.4);
  transition:
    opacity 0.2s,
    transform 0.4s cubic-bezier(0.34, 1.6, 0.5, 1);
}
.async-btn__spinner {
  border: 2.5px solid color-mix(in srgb, currentColor 28%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: async-btn-spin 0.75s linear infinite;
}
@keyframes async-btn-spin {
  to {
    rotate: 360deg;
  }
}
.async-btn.is-busy .async-btn__spinner {
  opacity: 1;
  transform: none;
}
.async-btn__check {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.async-btn__check path {
  stroke-dasharray: 20;
  stroke-dashoffset: 20;
  transition: stroke-dashoffset 0.38s cubic-bezier(0.2, 0.8, 0.2, 1) 0.12s;
}
.async-btn.is-done {
  background: var(--ui-success);
  box-shadow: 0 10px 24px -12px color-mix(in srgb, var(--ui-success) 70%, transparent);
}
.async-btn.is-done .async-btn__check {
  opacity: 1;
  transform: none;
}
.async-btn.is-done .async-btn__check path {
  stroke-dashoffset: 0;
}
.async-btn.is-done .async-btn__label {
  opacity: 1;
  transform: none;
  transition-delay: 0.16s;
}
@media (prefers-reduced-motion: reduce) {
  .async-btn,
  .async-btn__label,
  .async-btn__spinner,
  .async-btn__check {
    transition: none;
  }
}
</style>
