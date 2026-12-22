<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

/**
 * 按住确认（Lucian UX/UI Prompt #003 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#003）。
 *
 * 按住按钮 1.2 秒，红色从左灌满才触发 confirm；松手就回落。键盘按住空格 / 回车同理。
 * 原件执行后给「撤销」按钮，本项目的清空 / 重置接口无法回滚，所以只保留结果提示，2.6 秒后自动复原。
 */
const props = withDefaults(defineProps<{
  label?: string
  doneLabel?: string
  icon?: string
  holdMs?: number
  disabled?: boolean
}>(), {
  label: '按住确认',
  doneLabel: '已执行',
  icon: 'i-carbon-trash-can',
  holdMs: 1200,
  disabled: false,
})

const emit = defineEmits<{
  (e: 'confirm'): void
}>()

const buttonRef = ref<HTMLButtonElement | null>(null)
const progress = ref(0)
const holding = ref(false)
const done = ref(false)

let raf = 0
let last = 0
let restoreTimer: ReturnType<typeof setTimeout> | undefined

function tick(now: number) {
  const dt = now - (last || now)
  last = now
  if (holding.value)
    progress.value = Math.min(1, progress.value + dt / props.holdMs)
  else
    progress.value = Math.max(0, progress.value - dt / (props.holdMs / 2.4))
  if (progress.value >= 1 && holding.value) {
    complete()
    return
  }
  if (holding.value || progress.value > 0) {
    raf = requestAnimationFrame(tick)
  }
  else {
    raf = 0
    last = 0
  }
}

function start() {
  if (done.value || props.disabled)
    return
  holding.value = true
  if (!raf) {
    last = 0
    raf = requestAnimationFrame(tick)
  }
}

function stop() {
  holding.value = false
  if (!raf && progress.value > 0)
    raf = requestAnimationFrame(tick)
}

function complete() {
  holding.value = false
  done.value = true
  cancelAnimationFrame(raf)
  raf = 0
  last = 0
  progress.value = 0
  emit('confirm')
  clearTimeout(restoreTimer)
  restoreTimer = setTimeout(restore, 2600)
}

function restore() {
  done.value = false
  progress.value = 0
  buttonRef.value?.focus({ preventScroll: true })
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || props.disabled)
    return
  try {
    buttonRef.value?.setPointerCapture(event.pointerId)
  }
  catch {
    // 指针已经失效，不影响按住计时
  }
  start()
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== ' ' && event.key !== 'Enter')
    return
  event.preventDefault()
  if (!event.repeat)
    start()
}

function onKeyUp(event: KeyboardEvent) {
  if (event.key === ' ' || event.key === 'Enter')
    stop()
}

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  clearTimeout(restoreTimer)
})
</script>

<template>
  <div class="hold-confirm" :class="{ 'is-disabled': disabled }">
    <button
      ref="buttonRef"
      type="button"
      class="hold-confirm__btn"
      :class="{ 'is-holding': holding, 'is-done': done }"
      :style="{ '--p': progress, '--shake': holding && progress > 0.55 ? 'running' : 'paused' }"
      :disabled="disabled"
      :tabindex="done ? -1 : undefined"
      :aria-label="label"
      @pointerdown="onPointerDown"
      @pointerup="stop"
      @pointercancel="stop"
      @lostpointercapture="stop"
      @keydown="onKeyDown"
      @keyup="onKeyUp"
      @blur="stop"
      @contextmenu.prevent
      @click.prevent
    >
      <span class="hold-confirm__label"><span :class="icon" aria-hidden="true" />{{ label }}</span>
      <span class="hold-confirm__label hold-confirm__fill" aria-hidden="true"><span :class="icon" />{{ label }}</span>
    </button>
    <div class="hold-confirm__done" :class="{ 'is-on': done }" role="status">
      {{ doneLabel }}
    </div>
  </div>
</template>

<style scoped>
.hold-confirm {
  position: relative;
  width: 268px;
  max-width: 100%;
  height: 56px;
}
.hold-confirm.is-disabled {
  opacity: 0.55;
}
.hold-confirm__btn {
  --p: 0;
  position: absolute;
  inset: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-danger) 12%, var(--surface-1));
  color: var(--ui-danger);
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ui-danger) 40%, transparent);
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  isolation: isolate;
  transition:
    transform 0.5s cubic-bezier(0.34, 1.45, 0.64, 1),
    opacity 0.4s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.hold-confirm__btn:focus-visible {
  outline: 2px solid var(--ui-danger);
  outline-offset: 4px;
}
.hold-confirm__btn:disabled {
  cursor: not-allowed;
}
.hold-confirm__label {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: var(--text-body, 16px);
  font-weight: 700;
  white-space: nowrap;
}
.hold-confirm__label > span {
  font-size: var(--text-title, 20px);
}
.hold-confirm__fill {
  background: var(--ui-danger);
  color: #fff;
  clip-path: inset(0 calc(100% - var(--p) * 100%) 0 0 round 999px);
}
.hold-confirm__btn.is-holding {
  transform: scale(0.97);
  animation: hold-confirm-shake 0.12s linear infinite;
  animation-play-state: var(--shake, paused);
}
@keyframes hold-confirm-shake {
  0%,
  100% {
    translate: 0 0;
  }
  25% {
    translate: -0.6px 0.3px;
  }
  75% {
    translate: 0.6px -0.3px;
  }
}
.hold-confirm__btn.is-done {
  opacity: 0;
  transform: scale(0.9);
  pointer-events: none;
}
.hold-confirm__done {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 22px;
  border-radius: 999px;
  background: var(--theme-text);
  color: #fff;
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
  opacity: 0;
  transform: translateY(10px) scale(0.96);
  pointer-events: none;
  transition:
    opacity 0.4s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.6s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.hold-confirm__done.is-on {
  opacity: 1;
  transform: none;
}
</style>
