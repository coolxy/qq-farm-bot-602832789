<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

/**
 * 失败可重试（Lucian UX/UI Prompt #090 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#090）。
 *
 * 失败时给一个明确的重试按钮，并在旁边显示自动重试倒计时；倒计时走完自动重试一次。
 * 与原件差别：只自动重试一次就停（原件会一直循环）—— 后端持续故障时无限自动重试只会
 * 把请求打满；手动点按钮不受次数限制。
 */
const props = withDefaults(defineProps<{
  title: string
  description?: string
  retryText?: string
  /** 自动重试秒数；0 表示不自动重试。 */
  autoRetrySeconds?: number
  busy?: boolean
  /** 每次失败后是否重新开始倒计时（由调用方在失败时递增）。 */
  attempt?: number
}>(), {
  description: '',
  retryText: '重试',
  autoRetrySeconds: 8,
  busy: false,
  attempt: 0,
})

const emit = defineEmits<{
  (e: 'retry'): void
}>()

const remaining = ref(props.autoRetrySeconds)
const autoUsed = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

const countdownOn = computed(() => props.autoRetrySeconds > 0 && !autoUsed.value && !props.busy)

function stop() {
  clearInterval(timer)
  timer = undefined
}

function start() {
  stop()
  remaining.value = props.autoRetrySeconds
  if (!countdownOn.value)
    return
  timer = setInterval(() => {
    if (remaining.value > 1) {
      remaining.value -= 1
      return
    }
    stop()
    remaining.value = 0
    autoUsed.value = true
    emit('retry')
  }, 1000)
}

watch(() => [props.attempt, props.busy, props.autoRetrySeconds], () => {
  // 新一轮失败（attempt 变化）才会重置自动重试次数
  if (props.attempt > 0)
    autoUsed.value = false
  start()
}, { immediate: true })

onBeforeUnmount(stop)
</script>

<template>
  <div class="retry-state" role="alert">
    <span class="retry-state__icon" aria-hidden="true"><i>!</i></span>
    <b class="retry-state__title">{{ title }}</b>
    <p v-if="description" class="retry-state__desc">
      {{ description }}
    </p>
    <div class="retry-state__actions">
      <button type="button" class="retry-state__btn" :disabled="busy" @click="emit('retry')">
        <span v-if="busy" class="retry-state__spinner" aria-hidden="true" />
        <span>{{ busy ? '正在重试' : retryText }}</span>
      </button>
      <span v-if="countdownOn && remaining > 0" class="retry-state__hint">
        {{ remaining }} 秒后自动重试
      </span>
      <span v-else-if="autoUsed && !busy" class="retry-state__hint">已自动重试过一次，可手动再试</span>
    </div>
  </div>
</template>

<style scoped>
.retry-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px 18px;
  text-align: center;
}
.retry-state__icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--ui-danger) 12%, transparent);
}
.retry-state__icon i {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--ui-danger);
  color: #fff;
  font-size: var(--text-footnote, 13px);
  font-style: normal;
  font-weight: 800;
}
.retry-state__title {
  color: var(--theme-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 750;
}
.retry-state__desc {
  margin: 0;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.retry-state__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 2px;
}
.retry-state__btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  background: var(--surface-3);
  color: var(--theme-text);
  font: inherit;
  font-size: var(--text-footnote, 13px);
  font-weight: 650;
  cursor: pointer;
  transition:
    background-color 0.18s,
    color 0.18s;
}
.retry-state__btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--theme-primary) 14%, transparent);
  color: var(--theme-primary);
}
.retry-state__btn:disabled {
  opacity: 0.6;
  cursor: progress;
}
.retry-state__btn:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.retry-state__spinner {
  width: 12px;
  height: 12px;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: retry-state-spin 0.7s linear infinite;
}
@keyframes retry-state-spin {
  to {
    rotate: 360deg;
  }
}
.retry-state__hint {
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}
@media (prefers-reduced-motion: reduce) {
  .retry-state__spinner {
    animation: none;
  }
}
</style>
