<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

/**
 * 滑动确认（Lucian UX/UI Prompt #462 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#462）。
 *
 * 把圆形滑块拖到头才触发 confirm；半路松手会弹回去。完成后变成绿色结果条，2.8 秒后自动复原。
 * 键盘：Enter / 空格 / End 直接确认，方向键分四步推进，停 1.6 秒不动弹回。
 */
const props = withDefaults(defineProps<{
  label?: string
  doneLabel?: string
  disabled?: boolean
}>(), {
  label: '滑动确认',
  doneLabel: '已执行',
  disabled: false,
})

const emit = defineEmits<{
  (e: 'confirm'): void
}>()

const TRACK = 280
const THUMB = 52
const PAD = 4
const MAX = TRACK - THUMB - PAD * 2
const DONE_WIDTH = 172

const rootRef = ref<HTMLElement | null>(null)
const thumbRef = ref<HTMLElement | null>(null)
const x = ref(0)
const squash = ref(0)
const progress = ref(0)
const dragging = ref(false)
const done = ref(false)
const snapping = ref(false)

interface DragState { x0: number, base: number, k: number, lastX: number, lastT: number, vel: number }
let drag: DragState | null = null
let pos = 0
let vel = 0
let target = 0
let raf = 0
let resetTimer: ReturnType<typeof setTimeout> | undefined
let idleTimer: ReturnType<typeof setTimeout> | undefined

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function paint(raw: number) {
  const px = Math.max(0, Math.min(MAX, raw))
  squash.value = Math.min(0.16, Math.max(0, -raw) / 36)
  progress.value = px / MAX
  x.value = px
}

function frame() {
  raf = 0
  for (let i = 0; i < 4; i++) {
    const a = 260 * (target - pos) - 15 * vel
    vel += a / 240
    pos += vel / 240
  }
  paint(pos)
  if (target >= MAX && !drag && !done.value && pos >= MAX - 0.5) {
    finish()
    return
  }
  if (Math.abs(target - pos) < 0.05 && Math.abs(vel) < 0.05) {
    pos = target
    vel = 0
    paint(pos)
    if (target >= MAX && !done.value && !drag)
      finish()
    return
  }
  raf = requestAnimationFrame(frame)
}

function go(to: number) {
  target = to
  if (reducedMotion()) {
    pos = to
    vel = 0
    paint(pos)
    if (target >= MAX && !done.value && !drag)
      finish()
    return
  }
  if (!raf)
    raf = requestAnimationFrame(frame)
}

function finish() {
  done.value = true
  dragging.value = false
  cancelAnimationFrame(raf)
  raf = 0
  pos = DONE_WIDTH - THUMB - PAD * 2
  paint(pos)
  emit('confirm')
  clearTimeout(resetTimer)
  resetTimer = setTimeout(reset, reducedMotion() ? 1600 : 2800)
}

function reset() {
  done.value = false
  snapping.value = true
  pos = 0
  vel = 0
  target = 0
  paint(0)
  setTimeout(() => {
    snapping.value = false
  }, reducedMotion() ? 0 : 700)
}

function onPointerDown(event: PointerEvent) {
  const root = rootRef.value
  if (event.button !== 0 || done.value || props.disabled || !root)
    return
  const rect = root.getBoundingClientRect()
  drag = { x0: event.clientX, base: pos, k: root.offsetWidth / (rect.width || 1), lastX: event.clientX, lastT: performance.now(), vel: 0 }
  cancelAnimationFrame(raf)
  raf = 0
  vel = 0
  dragging.value = true
  clearTimeout(idleTimer)
  try {
    thumbRef.value?.setPointerCapture(event.pointerId)
  }
  catch {
    // 指针已经失效，不影响拖动
  }
}

function onPointerMove(event: PointerEvent) {
  if (!drag)
    return
  const now = performance.now()
  const dt = Math.max(1, now - drag.lastT)
  drag.vel = drag.vel * 0.6 + ((event.clientX - drag.lastX) * drag.k / dt) * 0.4
  drag.lastX = event.clientX
  drag.lastT = now
  const raw = drag.base + (event.clientX - drag.x0) * drag.k
  pos = raw < 0 ? raw * 0.25 : raw > MAX ? MAX + (raw - MAX) * 0.15 : raw
  paint(pos)
  if (raw >= MAX) {
    drag = null
    target = pos
    go(MAX)
  }
}

function onPointerUp() {
  if (!drag)
    return
  const fling = drag.vel * 160
  drag = null
  dragging.value = false
  if (pos + fling >= MAX * 0.9)
    go(MAX)
  else
    go(0)
}

function onKeyDown(event: KeyboardEvent) {
  if (done.value || props.disabled)
    return
  const step = MAX / 4
  const key = event.key
  if (key === 'Enter' || key === ' ' || key === 'End')
    go(MAX)
  else if (key === 'ArrowRight' || key === 'ArrowUp')
    go(Math.min(MAX, target + step))
  else if (key === 'ArrowLeft' || key === 'ArrowDown')
    go(Math.max(0, target - step))
  else if (key === 'Home')
    go(0)
  else
    return
  event.preventDefault()
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (!done.value && target < MAX)
      go(0)
  }, 1600)
}

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  clearTimeout(resetTimer)
  clearTimeout(idleTimer)
})
</script>

<template>
  <div ref="rootRef" class="slide-confirm" :class="{ 'is-run': dragging, 'is-done': done, 'is-back': snapping, 'is-disabled': disabled }">
    <div class="slide-confirm__track">
      <i class="slide-confirm__fill" />
      <span class="slide-confirm__label slide-confirm__shimmer" aria-hidden="true">{{ label }}</span>
      <span class="slide-confirm__label slide-confirm__ok" aria-hidden="true">{{ doneLabel }}</span>
      <div
        ref="thumbRef"
        class="slide-confirm__thumb"
        role="slider"
        :tabindex="disabled ? -1 : 0"
        :aria-label="label"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="Math.round(progress * 100)"
        :aria-valuetext="done ? 'done' : undefined"
        :style="{ '--x': `${x}px`, '--p': progress, '--qx': 1 - squash, '--qy': 1 + squash * 0.5 }"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @keydown="onKeyDown"
      >
        <svg class="slide-confirm__arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /><path d="m4 7 5 5-5 5" transform="translate(-1 0)" /></svg>
        <svg class="slide-confirm__check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5.5 12.5 4.5 4.5 8.5-9.5" /></svg>
      </div>
      <i class="slide-confirm__ring" />
    </div>
    <p class="slide-confirm__live" role="status">
      {{ done ? doneLabel : '' }}
    </p>
  </div>
</template>

<style scoped>
.slide-confirm {
  --slide-w: 280px;
  position: relative;
  width: var(--slide-w);
  max-width: 100%;
}
.slide-confirm.is-disabled {
  opacity: 0.55;
}
.slide-confirm__track {
  position: relative;
  width: var(--slide-w);
  height: 60px;
  border-radius: 30px;
  background: var(--surface-3);
  box-shadow:
    inset 0 1px 3px rgba(31, 45, 90, 0.14),
    inset 0 0 0 1px var(--surface-border);
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  transition:
    width 0.62s cubic-bezier(0.34, 1.32, 0.5, 1),
    background-color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    box-shadow 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.slide-confirm__fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: calc(var(--x, 0px) + 60px);
  border-radius: inherit;
  background: color-mix(in srgb, var(--theme-primary) 16%, transparent);
  opacity: 1;
  pointer-events: none;
}
.slide-confirm__label {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding-left: 52px;
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
  white-space: nowrap;
  pointer-events: none;
}
.slide-confirm__shimmer {
  color: var(--ui-subtle);
  background: linear-gradient(100deg, var(--ui-subtle) 42%, var(--theme-text) 50%, var(--ui-subtle) 58%) 0 0 / 300% 100%
    no-repeat;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: slide-confirm-shimmer 2.6s linear infinite;
  opacity: calc(1 - var(--p, 0) * 1.7);
  transform: translateX(calc(var(--p, 0) * 18px));
  transition: opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
@keyframes slide-confirm-shimmer {
  0% {
    background-position: 100% 0;
  }
  70%,
  100% {
    background-position: 0 0;
  }
}
.slide-confirm__ok {
  padding: 0 52px 0 0;
  color: #fff;
  opacity: 0;
  transform: translateY(6px);
  filter: blur(3px);
  transition:
    opacity 0.25s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1),
    filter 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.slide-confirm__thumb {
  position: absolute;
  left: 4px;
  top: 4px;
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--theme-primary);
  color: #fff;
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.25) inset,
    0 8px 16px -8px var(--theme-primary),
    0 2px 4px -1px rgba(31, 45, 90, 0.14);
  transform-origin: 0 50%;
  transform: translateX(var(--x, 0px)) scale(var(--qx, 1), var(--qy, 1));
  cursor: grab;
  touch-action: none;
  transition:
    background-color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    box-shadow 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.slide-confirm__thumb:active {
  cursor: grabbing;
}
.slide-confirm .slide-confirm__thumb:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}
.slide-confirm__thumb svg {
  position: absolute;
  width: 24px;
  height: 24px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition:
    opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.slide-confirm__arrow {
  animation: slide-confirm-nudge 2.6s cubic-bezier(0.2, 0.8, 0.2, 1) infinite;
}
.slide-confirm__arrow path + path {
  opacity: 0.45;
}
@keyframes slide-confirm-nudge {
  0%,
  55%,
  100% {
    transform: translateX(0);
  }
  70% {
    transform: translateX(3px);
  }
}
.slide-confirm__check {
  opacity: 0;
  transform: scale(0.5) rotate(-20deg);
}
.slide-confirm__check path {
  stroke-dasharray: 22;
  stroke-dashoffset: 22;
  transition: stroke-dashoffset 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) 0.28s;
}
.slide-confirm.is-run .slide-confirm__thumb {
  transition: none;
}
.slide-confirm.is-done .slide-confirm__track {
  width: 172px;
  background: var(--ui-success);
  box-shadow:
    inset 0 0 0 1px transparent,
    0 12px 26px -14px var(--ui-success);
}
.slide-confirm.is-done .slide-confirm__fill {
  opacity: 0;
  transition: opacity 0.2s;
}
.slide-confirm.is-done .slide-confirm__shimmer {
  opacity: 0;
  transition-duration: 0.15s;
}
.slide-confirm.is-done .slide-confirm__ok {
  opacity: 1;
  transform: none;
  filter: none;
  transition-delay: 0.22s;
}
.slide-confirm.is-done .slide-confirm__thumb {
  background: rgba(255, 255, 255, 0.22);
  color: #fff;
  box-shadow: none;
  cursor: default;
  transition:
    transform 0.62s cubic-bezier(0.34, 1.32, 0.5, 1),
    background-color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    box-shadow 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.slide-confirm.is-done .slide-confirm__arrow {
  opacity: 0;
  transform: scale(0.5);
}
.slide-confirm.is-done .slide-confirm__check {
  opacity: 1;
  transform: none;
  transition-delay: 0.18s;
}
.slide-confirm.is-done .slide-confirm__check path {
  stroke-dashoffset: 0;
}
.slide-confirm.is-back .slide-confirm__thumb {
  transition:
    transform 0.62s cubic-bezier(0.34, 1.32, 0.5, 1),
    background-color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    box-shadow 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.slide-confirm__ring {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: 0 0 0 2px var(--ui-success);
  opacity: 0;
  pointer-events: none;
}
.slide-confirm.is-done .slide-confirm__ring {
  animation: slide-confirm-ring 0.8s cubic-bezier(0.2, 0.8, 0.2, 1) 0.35s;
}
@keyframes slide-confirm-ring {
  0% {
    opacity: 0.6;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(1.35, 1.9);
  }
}
.slide-confirm__live {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
