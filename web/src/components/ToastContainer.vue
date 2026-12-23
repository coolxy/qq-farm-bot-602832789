<script setup lang="ts">
import type { Toast } from '@/stores/toast'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useToastStore } from '@/stores/toast'

/**
 * 通知（Lucian UX/UI Prompt #435 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#435）。
 *
 * 固定在右上角弹出、图标自绘勾/叹号/叉、底部一条计时条；最多叠三条，再多就挤掉最旧的。
 * 悬停或键盘聚焦时展开成列表，并把每条的剩余时间冻住；离开后继续倒数。
 * 库里的「撤销」按钮没有移植：本项目的通知没有可撤销的动作。
 */
const toastStore = useToastStore()
const { toasts } = storeToRefs(toastStore)

const MAX_VISIBLE = 3
const H = 56
const GAP = 8
const DEFAULT_DURATION = 3000

const regionRef = ref<HTMLElement | null>(null)
const expanded = ref(false)
/** 每条的剩余毫秒。key 是 toast.id。 */
const remaining = ref<Record<number, number>>({})
const timers = new Map<number, ReturnType<typeof setTimeout>>()
let resumeAt = 0

const visible = computed(() => toasts.value.slice(-MAX_VISIBLE))
/** 收起时只留最上面一条的高度（下面几条缩在后面），展开时按条数撑开。 */
const regionHeight = computed(() => {
  const count = visible.value.length
  if (!count)
    return 0
  return expanded.value && count > 1 ? count * H + (count - 1) * GAP : H
})

const ICONS: Record<string, string> = {
  success: 'M5.5 12.5l4.2 4.2L18.5 8',
  error: 'M6 6l12 12M18 6 6 18',
  warning: 'M12 4.5v9M12 17.2v.1',
  info: 'M12 10.5v7M12 6.8v.1',
}

function lifeOf(toast: Toast) {
  return toast.duration && toast.duration > 0 ? toast.duration : DEFAULT_DURATION
}

function remainingOf(toast: Toast) {
  return remaining.value[toast.id] ?? lifeOf(toast)
}

function schedule(toast: Toast) {
  const id = toast.id
  clearTimeout(timers.get(id))
  timers.delete(id)
  if (expanded.value)
    return
  const left = Math.max(0, remainingOf(toast))
  timers.set(id, setTimeout(() => {
    timers.delete(id)
    dismiss(id)
  }, left))
  // 计时条的播放进度从当前剩余时间接着走
  resumeAt = Date.now()
}

function dismiss(id: number) {
  clearTimeout(timers.get(id))
  timers.delete(id)
  const next = { ...remaining.value }
  delete next[id]
  remaining.value = next
  toastStore.remove(id)
}

/** 展开：把每条剩余时间按已过去的时间扣掉，然后停表。 */
function pauseAll() {
  const now = Date.now()
  const elapsed = resumeAt ? now - resumeAt : 0
  const next: Record<number, number> = {}
  for (const toast of toasts.value) {
    const left = remainingOf(toast) - elapsed
    next[toast.id] = Math.max(400, left)
    clearTimeout(timers.get(toast.id))
    timers.delete(toast.id)
  }
  remaining.value = next
  resumeAt = 0
}

function resumeAll() {
  resumeAt = Date.now()
  for (const toast of toasts.value)
    schedule(toast)
}

function setExpanded(value: boolean) {
  if (expanded.value === value)
    return
  expanded.value = value
  if (value)
    pauseAll()
  else
    resumeAll()
}

watch(toasts, (list) => {
  const alive = new Set(list.map(toast => toast.id))
  for (const id of Object.keys(remaining.value).map(Number)) {
    if (!alive.has(id)) {
      clearTimeout(timers.get(id))
      timers.delete(id)
      const next = { ...remaining.value }
      delete next[id]
      remaining.value = next
    }
  }
  for (const toast of list) {
    if (remaining.value[toast.id] === undefined && !timers.has(toast.id)) {
      remaining.value = { ...remaining.value, [toast.id]: lifeOf(toast) }
      schedule(toast)
    }
  }
}, { deep: true })

function onPointerEnter() {
  setExpanded(true)
}

function onPointerLeave() {
  setExpanded(false)
}

function onFocusIn() {
  setExpanded(true)
}

function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null
  if (next && regionRef.value?.contains(next))
    return
  setExpanded(false)
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !expanded.value)
    return
  event.preventDefault()
  const id = visible.value[visible.value.length - 1]?.id
  if (id !== undefined)
    dismiss(id)
}

function stackStyle(index: number) {
  const depth = visible.value.length - 1 - index
  const y = expanded.value ? depth * (H + GAP) : depth * 11
  const scale = expanded.value ? 1 : 1 - depth * 0.055
  return {
    '--y': `${y}px`,
    '--s': String(scale),
    '--o': depth < MAX_VISIBLE ? '1' : '0',
    'z-index': String(20 - depth),
  }
}

function barStyle(toast: Toast) {
  const life = lifeOf(toast)
  const left = remainingOf(toast)
  // 展开时冻住条长，收起后按剩余时间继续跑
  return {
    animationDuration: `${life}ms`,
    animationDelay: `-${Math.max(0, life - left)}ms`,
    animationPlayState: expanded.value ? 'paused' : 'running',
  }
}

onBeforeUnmount(() => {
  for (const timer of timers.values())
    clearTimeout(timer)
  timers.clear()
})
</script>

<template>
  <div
    ref="regionRef"
    class="toast-region"
    role="region"
    aria-label="通知"
    :class="{ 'is-open': expanded }"
    :style="{ height: `${regionHeight}px` }"
    @pointerenter="onPointerEnter"
    @pointerleave="onPointerLeave"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
    @keydown="onKeydown"
  >
    <TransitionGroup name="toast">
      <div
        v-for="(toast, index) in visible"
        :key="toast.id"
        class="toast-item"
        :class="[`is-${toast.type}`, { 'is-back': !expanded && index < visible.length - 1 }]"
        :style="stackStyle(index)"
        role="status"
      >
        <span class="toast-item__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path :d="ICONS[toast.type]" /></svg>
        </span>
        <span class="toast-item__text">{{ toast.message }}</span>
        <button type="button" class="toast-item__close" aria-label="关闭通知" @click="dismiss(toast.id)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
        <span class="toast-item__bar" aria-hidden="true">
          <i :style="barStyle(toast)" />
        </span>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-region {
  position: fixed;
  right: 16px;
  top: calc(72px + env(safe-area-inset-top));
  bottom: auto;
  z-index: 9997;
  width: min(360px, calc(100vw - 32px));
  min-height: 56px;
  transition: height 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.toast-item {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: auto;
  display: flex;
  align-items: center;
  gap: 11px;
  height: 56px;
  padding: 0 8px 0 14px;
  border-radius: 16px;
  background: var(--surface-1);
  color: var(--theme-text);
  box-shadow:
    0 0 0 1px var(--surface-border-strong),
    0 14px 30px -14px rgba(31, 45, 90, 0.3),
    0 2px 6px -2px rgba(31, 45, 90, 0.14);
  transform-origin: 50% 0;
  transform: translate3d(0, var(--y, 0), 0) scale(var(--s, 1));
  opacity: var(--o, 1);
  transition:
    transform 0.62s cubic-bezier(0.3, 1.42, 0.52, 1),
    opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.toast-item.is-back > * {
  opacity: 0;
}
.toast-item > * {
  transition: opacity 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.toast-item__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  color: #fff;
}
.toast-item.is-success .toast-item__icon {
  background: var(--ui-success);
}
.toast-item.is-error .toast-item__icon {
  background: var(--ui-danger);
}
.toast-item.is-warning .toast-item__icon {
  background: var(--ui-warning);
}
.toast-item.is-info .toast-item__icon {
  background: var(--ui-blue);
}
.toast-item__icon svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.toast-item__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toast-item__close {
  display: grid;
  place-items: center;
  flex: none;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--ui-subtle);
  cursor: pointer;
  transition:
    background-color 0.15s,
    color 0.15s;
}
.toast-item__close:hover {
  background: var(--surface-3);
  color: var(--theme-text);
}
.toast-item__close:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 1px;
}
.toast-item__close svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
}
.toast-item__bar {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 0;
  height: 2px;
  overflow: hidden;
  border-radius: 2px;
}
.toast-item__bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ui-success);
  opacity: 0.75;
  transform-origin: 0 50%;
  animation-name: toast-bar;
  animation-timing-function: linear;
  animation-fill-mode: forwards;
}
.toast-item.is-error .toast-item__bar i {
  background: var(--ui-danger);
}
.toast-item.is-warning .toast-item__bar i {
  background: var(--ui-warning);
}
.toast-item.is-info .toast-item__bar i {
  background: var(--ui-blue);
}
@keyframes toast-bar {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}
.toast-enter-active,
.toast-leave-active {
  transition:
    transform 0.55s cubic-bezier(0.34, 1.45, 0.64, 1),
    opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.toast-enter-from {
  opacity: 0;
  transform: translate3d(0, -84px, 0) scale(0.9);
}
.toast-leave-to {
  opacity: 0;
  transform: translate3d(0, -14px, 0) scale(0.94);
}
@media (max-width: 639px) {
  .toast-region {
    right: 12px;
    top: calc(66px + env(safe-area-inset-top));
    bottom: auto;
    width: calc(100vw - 24px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .toast-item,
  .toast-item__bar i,
  .toast-enter-active,
  .toast-leave-active {
    transition: none;
    animation: none;
  }
}
</style>
