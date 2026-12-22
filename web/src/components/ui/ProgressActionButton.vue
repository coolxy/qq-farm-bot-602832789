<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

/**
 * 进度动作按钮（Lucian UX/UI Prompt #004 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#004）。
 *
 * 平时是普通胶囊按钮；按下后箭头落下去，按钮本身变成进度条；结束时收成一个圆形对勾，
 * 再把文案展开成「已完成」。与 #004 原件的差别：
 *   - 进度由业务侧的阶段驱动（`progress`），不是自己跑一遍假动画；
 *   - 不提供「再点一次取消」—— 这个动作（安装并重启服务）中断后状态不可知，
 *     给一个看起来能取消的按钮反而误导。
 */
const props = withDefaults(defineProps<{
  label: string
  /** 0–1。接近 1 时视为仍在等最后一步（服务重启），不会自动跳到完成。 */
  progress?: number
  /** 业务确认完成时置 true，按钮收成对勾。 */
  done?: boolean
  /** 进度中显示的文字，如「下载更新」。 */
  phaseText?: string
  disabled?: boolean
  ariaLabel?: string
}>(), {
  progress: 0,
  done: false,
  phaseText: '',
  disabled: false,
  ariaLabel: '',
})

const emit = defineEmits<{
  (e: 'click'): void
}>()

const running = ref(false)
const pct = computed(() => Math.round(Math.max(0, Math.min(1, props.progress)) * 100))
const isDone = computed(() => props.done || (running.value && props.progress >= 1))

/** 外部开始跑进度时自动进入运行态；结束或被清空则退出。 */
watch(() => props.progress, (value) => {
  if (value > 0 && value < 1)
    running.value = true
})

watch(isDone, (value) => {
  if (value)
    running.value = true
})

function onClick() {
  if (props.disabled || running.value)
    return
  running.value = true
  emit('click')
}

onBeforeUnmount(() => {
  running.value = false
})
</script>

<template>
  <button
    type="button"
    class="progress-action"
    :class="{ 'is-running': running && !isDone, 'is-done': isDone }"
    :style="{ '--p': Math.max(0.02, Math.min(1, progress)) }"
    :disabled="disabled"
    :aria-label="ariaLabel || label"
    :aria-live="running ? 'polite' : undefined"
    @click="onClick"
  >
    <span class="progress-action__track" aria-hidden="true"><span class="progress-action__bar" /></span>
    <span class="progress-action__idle">
      <span class="progress-action__arrow" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M12 4.5v11M7 11l5 5 5-5" /><path d="M5 19.5h14" /></svg>
      </span>
      <b>{{ label }}</b>
    </span>
    <span class="progress-action__run" aria-hidden="true">
      <b>{{ pct }}%</b>
      <small>{{ phaseText || '处理中' }}</small>
    </span>
    <span class="progress-action__ok" aria-hidden="true">
      <i><svg viewBox="0 0 16 16"><path d="M3.5 8.4l3 3 6-6.4" /></svg></i>
      <span>已完成</span>
    </span>
  </button>
</template>

<style scoped>
.progress-action {
  --p: 0.02;
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 220px;
  height: 46px;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 999px;
  background: var(--theme-primary);
  color: #fff;
  font: inherit;
  isolation: isolate;
  box-shadow: 0 14px 28px -18px color-mix(in srgb, var(--theme-primary) 70%, transparent);
  cursor: pointer;
  transition:
    transform 0.4s cubic-bezier(0.34, 1.45, 0.64, 1),
    background-color 0.4s cubic-bezier(0.2, 0.8, 0.2, 1),
    min-width 0.5s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.progress-action:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.03);
}
.progress-action:active:not(:disabled) {
  transform: scale(0.98);
}
.progress-action:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}
.progress-action:disabled {
  cursor: progress;
}
.progress-action.is-done {
  min-width: 132px;
  background: var(--ui-success);
  cursor: default;
}
.progress-action__track {
  position: absolute;
  inset: 0;
  opacity: 0;
  background: color-mix(in srgb, var(--theme-primary) 90%, #ffffff);
  transition: opacity 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.progress-action__bar {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 100%;
  border-radius: inherit;
  background: var(--theme-gradient);
  transform-origin: 0 50%;
  transform: scaleX(var(--p));
  transition: transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.progress-action__idle,
.progress-action__run,
.progress-action__ok {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  transition:
    opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.progress-action__idle {
  gap: 10px;
  padding: 0 18px 0 6px;
}
.progress-action__arrow {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 50%;
  background: color-mix(in srgb, #fff 18%, transparent);
}
.progress-action__arrow svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.3;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.progress-action__idle b {
  font-size: var(--text-subhead, 15px);
  font-weight: 700;
  white-space: nowrap;
}
.progress-action__run {
  justify-content: space-between;
  padding: 0 20px;
  opacity: 0;
  transform: translateY(10px);
}
.progress-action__run b {
  font-size: var(--text-body, 16px);
  font-weight: 760;
  font-variant-numeric: tabular-nums;
}
.progress-action__run small {
  font-size: var(--text-caption, 12px);
  font-weight: 600;
  opacity: 0.85;
}
.progress-action__ok {
  justify-content: center;
  gap: 8px;
  opacity: 0;
  transform: scale(0.7);
}
.progress-action__ok i {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: color-mix(in srgb, #fff 20%, transparent);
}
.progress-action__ok svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.progress-action__ok span {
  font-size: var(--text-footnote, 13px);
  font-weight: 700;
  white-space: nowrap;
}
.progress-action.is-running .progress-action__track {
  opacity: 1;
}
.progress-action.is-running .progress-action__idle {
  opacity: 0;
  transform: translateY(-10px);
}
.progress-action.is-running .progress-action__arrow svg {
  transform: translateY(24px);
}
.progress-action.is-running .progress-action__run {
  opacity: 1;
  transform: none;
}
.progress-action.is-done .progress-action__track,
.progress-action.is-done .progress-action__idle,
.progress-action.is-done .progress-action__run {
  opacity: 0;
}
.progress-action.is-done .progress-action__ok {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .progress-action,
  .progress-action__bar,
  .progress-action__idle,
  .progress-action__run,
  .progress-action__ok,
  .progress-action__arrow svg {
    transition: none;
  }
}
</style>
