<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

/**
 * 复制按钮（Lucian UX/UI Prompt #008 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#008）。
 *
 * 按下后图标重绘成对勾、路径扫过一道光、气泡弹出「已复制」，1.8 秒后复原。
 * 写入剪贴板由调用方通过 copy 传入（返回 Promise）；失败时 emit fail，由调用方给全局提示。
 */
const props = withDefaults(defineProps<{
  /** 按钮上方的文案；不传则只显示图标。 */
  label?: string
  /** 复制成功后气泡里的文案。 */
  copiedLabel?: string
  ariaLabel?: string
  disabled?: boolean
  copy: () => Promise<unknown> | unknown
}>(), {
  label: '',
  copiedLabel: '已复制',
  ariaLabel: '复制',
  disabled: false,
})

const emit = defineEmits<{
  (e: 'copied'): void
  (e: 'fail', error: unknown): void
}>()

const rootRef = ref<HTMLElement | null>(null)
const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function onClick() {
  if (props.disabled)
    return
  try {
    await props.copy()
  }
  catch (error) {
    emit('fail', error)
    return
  }
  clearTimeout(timer)
  copied.value = false
  // 让动画从头播一遍
  void rootRef.value?.offsetWidth
  copied.value = true
  emit('copied')
  timer = setTimeout(() => {
    copied.value = false
  }, 1800)
}

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div ref="rootRef" class="copy-button" :class="{ 'is-copied': copied }">
    <button
      type="button"
      class="copy-button__btn"
      :disabled="disabled"
      :aria-label="ariaLabel"
      @click="onClick"
    >
      <svg class="copy-button__icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" /></svg>
      <svg class="copy-button__check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.2 4.2L18.5 8" /></svg>
      <span v-if="label" class="copy-button__label">{{ label }}</span>
    </button>
    <span class="copy-button__tip" role="status">{{ copied ? copiedLabel : '' }}</span>
  </div>
</template>

<style scoped>
.copy-button {
  position: relative;
  display: inline-flex;
}
.copy-button__btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: var(--surface-3);
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.copy-button__btn:hover {
  background: var(--surface-2);
  color: var(--theme-text);
}
.copy-button__btn:active {
  transform: scale(0.88);
}
.copy-button__btn:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}
.copy-button__btn:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
.copy-button__btn svg {
  width: 18px;
  height: 18px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition:
    opacity 0.25s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.5s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.copy-button__check {
  position: absolute;
  opacity: 0;
  transform: scale(0.4) rotate(-30deg);
}
.copy-button__check path {
  stroke-width: 2.6;
  stroke-dasharray: 22;
  stroke-dashoffset: 22;
  transition: stroke-dashoffset 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) 0.1s;
}
.copy-button.is-copied .copy-button__btn {
  background: var(--ui-success);
  color: #fff;
}
.copy-button.is-copied .copy-button__icon {
  opacity: 0;
  transform: scale(0.4) rotate(30deg);
}
.copy-button.is-copied .copy-button__check {
  opacity: 1;
  transform: none;
}
.copy-button.is-copied .copy-button__check path {
  stroke-dashoffset: 0;
}
.copy-button__tip {
  position: absolute;
  right: -6px;
  bottom: calc(100% + 10px);
  padding: 7px 12px;
  border-radius: 10px;
  background: var(--theme-text);
  color: #fff;
  font-size: var(--text-footnote, 13px);
  font-weight: 650;
  white-space: nowrap;
  opacity: 0;
  transform: translateY(8px) scale(0.8);
  transform-origin: 80% 100%;
  pointer-events: none;
  transition:
    opacity 0.25s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.5s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.copy-button__tip::after {
  content: '';
  position: absolute;
  right: 24px;
  bottom: -5px;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: inherit;
  transform: rotate(45deg);
}
.copy-button.is-copied .copy-button__tip {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .copy-button__btn,
  .copy-button__btn svg,
  .copy-button__tip {
    transition: none;
  }
}
</style>
