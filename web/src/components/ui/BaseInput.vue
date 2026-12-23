<script setup lang="ts">
import { computed, ref, useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  type?: string
  placeholder?: string
  label?: string
  disabled?: boolean
  clearable?: boolean
  min?: string | number
  max?: string | number
  step?: string | number
  /** 数字输入的小数位；给了就按它四舍五入。 */
  precision?: number
  /** 配合 maxlength 显示字数。 */
  showCount?: boolean
}>()

const emit = defineEmits<{
  (e: 'clear'): void
}>()

const attrs = useAttrs()
const [model, modelModifiers] = defineModel<string | number>()
const generatedId = useId()
const inputId = computed(() => String(attrs.id || generatedId))
const showPassword = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)
const inputType = computed(() => props.type === 'password' && showPassword.value ? 'text' : (props.type || 'text'))

function updateModel(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  let value: string | number = (props.type === 'number' || modelModifiers.number) && raw !== '' ? Number(raw) : raw
  if (props.precision !== undefined && typeof value === 'number' && Number.isFinite(value))
    value = Number(value.toFixed(props.precision))
  model.value = value
}

function clear() {
  model.value = ''
  emit('clear')
}

function focus() {
  inputRef.value?.focus()
}

function select() {
  inputRef.value?.select()
}

defineExpose({ focus, select })
</script>

<template>
  <div class="base-field">
    <label v-if="label" :for="inputId" class="base-field__label">
      {{ label }}
    </label>
    <div class="relative">
      <span v-if="$slots.prefix" class="base-input__affix base-input__affix--prefix">
        <slot name="prefix" />
      </span>
      <input
        v-bind="attrs"
        :id="inputId"
        ref="inputRef"
        :value="model"
        :type="inputType"
        :placeholder="placeholder"
        :disabled="disabled"
        :min="min"
        :max="max"
        :step="step"
        class="base-input w-full border border-[var(--surface-border-strong)] rounded-lg px-3 py-2 text-sm outline-none transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-60"
        :class="{ 'pr-10': type === 'password' || (clearable && model), 'pr-14': $slots.suffix, 'pl-9': $slots.prefix }"
        @input="updateModel"
      >
      <span v-if="$slots.suffix" class="base-input__affix base-input__affix--suffix">
        <slot name="suffix" />
      </span>
      <button
        v-if="type === 'password'"
        type="button"
        class="base-input__eye"
        :aria-pressed="showPassword"
        :aria-label="showPassword ? '隐藏密码' : '显示密码'"
        @click="showPassword = !showPassword"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g class="base-input__lid"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></g>
          <path class="base-input__slash" d="M4 4l16 16" />
        </svg>
      </button>
      <button
        v-else-if="clearable && model"
        type="button"
        class="absolute right-3 top-1/2 text-[var(--muted-text)] -translate-y-1/2 hover:text-[var(--theme-text)]"
        aria-label="清空输入"
        @click="clear"
      >
        <span class="i-carbon-close" />
      </button>
    </div>
    <span v-if="showCount && attrs.maxlength" class="base-input__count">{{ String(model ?? '').length }}/{{ attrs.maxlength }}</span>
  </div>
</template>

<style scoped>
.base-input::-ms-reveal,
.base-input::-ms-clear {
  display: none;
}

.base-input {
  color: var(--theme-text);
  background: var(--input-bg);
  border: var(--game-stroke-width) solid var(--game-stroke);
  border-radius: var(--ui-radius-control);
  box-shadow: inset 0 2px 0 color-mix(in srgb, var(--theme-text) 8%, transparent);
  line-height: 1.5;
  caret-color: var(--theme-primary);
}

.base-input::placeholder {
  color: var(--muted-text);
  opacity: 0.75;
}

.base-input:focus {
  border-color: var(--theme-primary);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--theme-primary) 20%, transparent),
    inset 0 2px 0 color-mix(in srgb, var(--theme-text) 6%, transparent);
}

.base-input__affix {
  position: absolute;
  top: 50%;
  display: inline-flex;
  align-items: center;
  color: var(--muted-text);
  transform: translateY(-50%);
}

/* 密码可见性开关（Lucian UX/UI Prompt #062 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#062）
   眼睛按下去时眼睑合上一半，斜线划掉；再按一次眼睑睁开、斜线收起。 */
.base-input__eye {
  position: absolute;
  right: 6px;
  top: 50%;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--muted-text);
  transform: translateY(-50%);
  transition: color 0.2s;
}
.base-input__eye:hover {
  color: var(--theme-text);
}
.base-input__eye:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
}
.base-input__eye svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.base-input__lid {
  transform-origin: 12px 12px;
  transition: transform 0.35s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.base-input__eye[aria-pressed='false'] .base-input__lid {
  transform: scaleY(0.5);
}
.base-input__slash {
  stroke-dasharray: 24;
  stroke-dashoffset: 0;
  transition: stroke-dashoffset 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.base-input__eye[aria-pressed='true'] .base-input__slash {
  stroke-dashoffset: 24;
}

.base-input__affix--prefix {
  left: 10px;
}

.base-input__affix--suffix {
  right: 10px;
}

.base-input__count {
  align-self: flex-end;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}
</style>
