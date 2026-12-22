<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'

/**
 * 危险操作确认（Lucian UX/UI Prompt #269 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#269）。
 *
 * 比通用确认框多一道门槛：必须把目标名字原样敲一遍才解锁执行按钮，敲错时输入框摇头、
 * 名字里已经对上的部分变红。
 * 与原件差别：不做「删除后碎片消散 + 撤销条」—— 删除账号 / 清空这类接口没有回滚能力，
 * 撤销是假的；执行成功后直接关闭，结果由调用方的全局提示交代。
 */
const props = withDefaults(defineProps<{
  show: boolean
  title: string
  /** 必须原样输入的名字（账号名 / uin 等）。 */
  targetName: string
  /** 补充说明，如「删除后需要重新扫码登录」。 */
  description?: string
  confirmText?: string
  cancelText?: string
  loading?: boolean
}>(), {
  description: '',
  confirmText: '永久删除',
  cancelText: '取消',
  loading: false,
})

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

const titleId = useId()
const inputRef = ref<HTMLInputElement | null>(null)
const input = ref('')
const shaking = ref(false)
let lastLength = 0

/** 逐字符比对，返回「前面连续对上的字符数」，用来给名字上半段上色。 */
const matchedCount = computed(() => {
  const value = input.value
  let matched = 0
  while (matched < value.length && value[matched] === props.targetName[matched])
    matched += 1
  return matched
})

const chars = computed(() => [...props.targetName])
const unlocked = computed(() => input.value === props.targetName && props.targetName.length > 0)

function reset() {
  input.value = ''
  lastLength = 0
  shaking.value = false
}

watch(() => props.show, async (open) => {
  if (!open) {
    reset()
    return
  }
  reset()
  await nextTick()
  inputRef.value?.focus()
})

function onInput() {
  const value = input.value
  // 只在「多打了一个错字符」时摇头；退格不摇
  if (value.length > lastLength && matchedCount.value < value.length)
    shaking.value = true
  lastLength = value.length
}

function onAnimationEnd() {
  shaking.value = false
}

function cancel() {
  if (!props.loading)
    emit('cancel')
}

function confirm() {
  if (props.loading || !unlocked.value)
    return
  emit('confirm')
}
</script>

<template>
  <Teleport to="body">
    <div v-if="show" class="danger-confirm" @keydown.esc.stop.prevent="cancel">
      <div class="danger-confirm__mask" @click="cancel" />
      <div
        class="danger-confirm__card"
        role="alertdialog"
        aria-modal="true"
        :aria-labelledby="titleId"
      >
        <h3 :id="titleId" class="danger-confirm__title">
          <i aria-hidden="true">!</i>{{ title }}
        </h3>
        <p class="danger-confirm__desc">
          {{ description || '此操作不可撤销。请在下面原样输入目标名称确认。' }}
        </p>

        <div class="danger-confirm__name" aria-hidden="true">
          <span
            v-for="(char, index) in chars"
            :key="index"
            :class="{ 'is-ok': index < matchedCount }"
          >{{ char }}</span>
        </div>

        <input
          ref="inputRef"
          v-model="input"
          type="text"
          class="danger-confirm__input"
          :class="{ 'is-shake': shaking }"
          :aria-label="`输入 ${targetName} 以确认`"
          autocomplete="off"
          spellcheck="false"
          :disabled="loading"
          @input="onInput"
          @animationend="onAnimationEnd"
          @keydown.enter.prevent="confirm"
        >

        <div class="danger-confirm__actions">
          <button type="button" class="danger-confirm__cancel" :disabled="loading" @click="cancel">
            {{ cancelText }}
          </button>
          <button
            type="button"
            class="danger-confirm__go"
            :disabled="!unlocked || loading"
            @click="confirm"
          >
            <span v-if="loading" class="danger-confirm__spinner" aria-hidden="true" />
            <span>{{ loading ? '处理中' : confirmText }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.danger-confirm {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: grid;
  place-items: center;
  padding: 20px;
}
.danger-confirm__mask {
  position: absolute;
  inset: 0;
  background: rgba(9, 19, 31, 0.5);
}
.danger-confirm__card {
  position: relative;
  width: min(400px, 100%);
  padding: 20px;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-2);
  box-shadow: var(--glass-edge), var(--glass-shadow);
  animation: danger-confirm-in 0.28s cubic-bezier(0.3, 1.3, 0.5, 1);
}
@keyframes danger-confirm-in {
  from {
    opacity: 0;
    transform: translateY(12px) scale(0.97);
  }
}
.danger-confirm__title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--theme-text);
  font-size: var(--text-body, 16px);
  font-weight: 750;
}
.danger-confirm__title i {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 7px;
  background: color-mix(in srgb, var(--ui-danger) 15%, transparent);
  color: var(--ui-danger);
  font-size: var(--text-caption, 12px);
  font-style: normal;
  font-weight: 800;
}
.danger-confirm__desc {
  margin: 8px 0 0;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  line-height: 1.6;
}
.danger-confirm__name {
  display: inline-flex;
  margin-top: 12px;
  padding: 5px 9px;
  border-radius: 8px;
  background: var(--surface-3);
  color: var(--ui-subtle);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--text-footnote, 13px);
  font-weight: 700;
}
.danger-confirm__name span {
  transition: color 0.15s;
}
.danger-confirm__name span.is-ok {
  color: var(--ui-danger);
}
.danger-confirm__input {
  display: block;
  width: 100%;
  height: 40px;
  margin-top: 8px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--ui-radius-control);
  background: var(--input-bg);
  color: var(--theme-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  outline: none;
  box-shadow: inset 0 2px 0 color-mix(in srgb, var(--theme-text) 8%, transparent);
}
.danger-confirm__input:focus {
  box-shadow: inset 0 0 0 2px var(--ui-danger);
}
.danger-confirm__input.is-shake {
  animation: danger-confirm-shake 0.35s;
}
@keyframes danger-confirm-shake {
  25%,
  75% {
    transform: translateX(-4px);
  }
  50% {
    transform: translateX(4px);
  }
}
.danger-confirm__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
.danger-confirm__cancel,
.danger-confirm__go {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 38px;
  padding: 0 18px;
  border: 0;
  border-radius: 999px;
  font: inherit;
  font-size: var(--text-footnote, 13px);
  font-weight: 650;
  cursor: pointer;
}
.danger-confirm__cancel {
  background: var(--surface-3);
  color: var(--theme-text);
}
.danger-confirm__go {
  background: var(--ui-danger);
  color: #fff;
}
.danger-confirm__go:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.danger-confirm__cancel:focus-visible,
.danger-confirm__go:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.danger-confirm__spinner {
  width: 13px;
  height: 13px;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: danger-confirm-spin 0.7s linear infinite;
}
@keyframes danger-confirm-spin {
  to {
    rotate: 360deg;
  }
}
@media (prefers-reduced-motion: reduce) {
  .danger-confirm__card,
  .danger-confirm__input.is-shake,
  .danger-confirm__spinner {
    animation: none;
  }
}
</style>
