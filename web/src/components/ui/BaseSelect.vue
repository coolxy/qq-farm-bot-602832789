<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useAttrs, useId, watch } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  label?: string
  options?: { label: string, value: string | number, disabled?: boolean }[]
  disabled?: boolean
  placeholder?: string
  clearable?: boolean
  filterable?: boolean
}>()

const emit = defineEmits<{
  (e: 'change', value: string | number): void
  (e: 'clear'): void
}>()

const attrs = useAttrs()
const model = defineModel<string | number>()
const listboxId = useId()
const containerRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
const searchRef = ref<HTMLInputElement | null>(null)
const valueRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)
const search = ref('')
const activeIndex = ref(-1)

const selected = computed(() => props.options?.find(option => option.value === model.value))
const selectedLabel = computed(() => selected.value?.label || props.placeholder || '请选择')
const hasValue = computed(() => model.value !== undefined && model.value !== null && model.value !== '')
const visibleOptions = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  if (!props.filterable || !keyword)
    return props.options || []
  return (props.options || []).filter(option => option.label.toLowerCase().includes(keyword))
})
const activeOptionId = computed(() => (activeIndex.value >= 0 ? `${listboxId}-o${activeIndex.value}` : undefined))

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** 高亮条对到第 index 个选项：读它的真实 offsetTop，搜索框占位时也不会错位。 */
function markActive(index: number) {
  activeIndex.value = index
  nextTick(() => {
    const list = listRef.value
    const el = list?.querySelector<HTMLElement>(`[data-option-index="${index}"]`)
    if (!list || !el)
      return
    list.style.setProperty('--hl-y', `${el.offsetTop}px`)
    list.style.setProperty('--hl-h', `${el.offsetHeight}px`)
    list.style.setProperty('--hl-o', '1')
    // 只滚列表自己，不带动页面
    const top = el.offsetTop
    const bottom = top + el.offsetHeight
    if (top < list.scrollTop)
      list.scrollTop = Math.max(0, top - 6)
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight + 6
  })
}

function firstEnabledIndex() {
  return visibleOptions.value.findIndex(option => !option.disabled)
}

function openDropdown() {
  if (props.disabled || isOpen.value)
    return
  isOpen.value = true
  search.value = ''
  nextTick(() => {
    const current = visibleOptions.value.findIndex(option => option.value === model.value && !option.disabled)
    const start = current >= 0 ? current : firstEnabledIndex()
    if (start >= 0)
      markActive(start)
    if (props.filterable)
      searchRef.value?.focus()
    else
      listRef.value?.focus({ preventScroll: true })
  })
}

function closeDropdown(refocus = false) {
  if (!isOpen.value)
    return
  isOpen.value = false
  search.value = ''
  activeIndex.value = -1
  listRef.value?.style.removeProperty('--hl-o')
  if (refocus)
    nextTick(() => triggerRef.value?.focus({ preventScroll: true }))
}

function toggleDropdown() {
  if (isOpen.value)
    closeDropdown(true)
  else
    openDropdown()
}

function selectOption(option: { label: string, value: string | number, disabled?: boolean }) {
  if (option.disabled)
    return
  model.value = option.value
  emit('change', option.value)
  closeDropdown(true)
  const el = valueRef.value
  if (el?.animate && !reducedMotion())
    el.animate([{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.34,1.45,.64,1)' })
}

function clearValue() {
  model.value = ''
  emit('clear')
}

function moveActive(step: number) {
  const options = visibleOptions.value
  const total = options.length
  if (!total)
    return
  let index = activeIndex.value < 0 ? (step > 0 ? -1 : total) : activeIndex.value
  for (let tried = 0; tried < total; tried++) {
    index = (index + step + total) % total
    if (!options[index]?.disabled) {
      markActive(index)
      return
    }
  }
}

function jumpActive(from: number, step: number) {
  const options = visibleOptions.value
  const total = options.length
  let index = from
  for (let tried = 0; tried < total; tried++) {
    if (index >= 0 && index < total && !options[index]?.disabled) {
      markActive(index)
      return
    }
    index += step
  }
}

let typed = ''
let typedTimer: ReturnType<typeof setTimeout> | undefined

function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    openDropdown()
  }
  else if (event.key === 'Escape') {
    event.preventDefault()
    closeDropdown()
  }
}

function onPanelKeydown(event: KeyboardEvent) {
  const options = visibleOptions.value
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveActive(1)
  }
  else if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveActive(-1)
  }
  else if (event.key === 'Home') {
    event.preventDefault()
    jumpActive(0, 1)
  }
  else if (event.key === 'End') {
    event.preventDefault()
    jumpActive(options.length - 1, -1)
  }
  else if (event.key === 'Enter' || (event.key === ' ' && !props.filterable)) {
    event.preventDefault()
    const option = options[activeIndex.value]
    if (option)
      selectOption(option)
  }
  else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeDropdown(true)
  }
  else if (event.key === 'Tab') {
    closeDropdown()
  }
  else if (event.key.length === 1 && !props.filterable && !event.ctrlKey && !event.metaKey && !event.altKey) {
    typed += event.key.toLowerCase()
    clearTimeout(typedTimer)
    typedTimer = setTimeout(() => {
      typed = ''
    }, 600)
    const hit = options.findIndex(option => option.label.toLowerCase().startsWith(typed))
    if (hit >= 0)
      markActive(hit)
  }
}

function onOptionPointerMove(index: number) {
  if (activeIndex.value !== index && !visibleOptions.value[index]?.disabled)
    markActive(index)
}

watch(search, () => {
  if (!isOpen.value)
    return
  const start = firstEnabledIndex()
  activeIndex.value = -1
  if (start >= 0)
    markActive(start)
})

function onDocumentClick(event: MouseEvent) {
  if (containerRef.value && !containerRef.value.contains(event.target as Node))
    closeDropdown()
}

onMounted(() => document.addEventListener('click', onDocumentClick))
onUnmounted(() => {
  document.removeEventListener('click', onDocumentClick)
  clearTimeout(typedTimer)
})
</script>

<template>
  <div ref="containerRef" class="base-field" v-bind="attrs">
    <label v-if="label" class="base-field__label">
      {{ label }}
    </label>
    <div class="base-select" :class="{ 'is-open': isOpen }">
      <button
        ref="triggerRef"
        type="button"
        class="base-select-trigger"
        :class="{ 'has-clear': clearable && hasValue }"
        :disabled="disabled"
        aria-haspopup="listbox"
        :aria-expanded="isOpen"
        :aria-controls="listboxId"
        @click="toggleDropdown"
        @keydown="onTriggerKeydown"
      >
        <span ref="valueRef" class="base-select__value" :class="{ 'is-placeholder': !selected }">{{ selectedLabel }}</span>
        <span class="base-select__chevron i-carbon-chevron-down" aria-hidden="true" />
      </button>
      <button
        v-if="clearable && hasValue"
        type="button"
        class="base-select__clear"
        aria-label="清空选择"
        @click="clearValue"
      >
        <span class="i-carbon-close" />
      </button>

      <div class="base-select__panel" :inert="!isOpen" @keydown="onPanelKeydown">
        <div v-if="filterable" class="base-select__search">
          <input
            ref="searchRef"
            v-model="search"
            type="search"
            class="base-input"
            placeholder="搜索选项"
            aria-label="搜索选项"
          >
        </div>
        <ul
          :id="listboxId"
          ref="listRef"
          role="listbox"
          tabindex="-1"
          class="base-select__list custom-scrollbar"
          :aria-activedescendant="activeOptionId"
        >
          <li class="base-select__highlight" aria-hidden="true" />
          <li
            v-for="(option, index) in visibleOptions"
            :id="`${listboxId}-o${index}`"
            :key="option.value"
            :data-option-index="index"
            role="option"
            class="base-select__option"
            :class="{ 'is-selected': model === option.value, 'is-disabled': option.disabled }"
            :aria-selected="model === option.value"
            :aria-disabled="option.disabled || undefined"
            @pointermove="onOptionPointerMove(index)"
            @click="selectOption(option)"
          >
            <span class="base-select__option-label">
              <slot name="option" :option="option" :selected="model === option.value">
                {{ option.label }}
              </slot>
            </span>
            <svg class="base-select__check" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 9.5l3.5 3.5L14 6" /></svg>
          </li>
          <li v-if="!visibleOptions.length" class="base-select__empty">
            暂无选项
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 下拉选择（Lucian UX/UI Prompt #031 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#031）
   触发器沿用项目输入框的尺寸与圆角；列表从触发器下方长出来，高亮条跟着光标和方向键滑。 */
.base-select {
  position: relative;
}
.base-select-trigger,
.base-input {
  color: var(--theme-text);
  background: var(--input-bg);
  border: var(--game-stroke-width) solid var(--game-stroke);
  border-radius: var(--ui-radius-control);
  box-shadow: inset 0 2px 0 color-mix(in srgb, var(--theme-text) 8%, transparent);
}
.base-select-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  width: 100%;
  padding: 8px 12px;
  /* 与 E 版一致：触发器 14px、常规字重，文字不再又粗又大 */
  font-size: 0.875rem;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
  transition:
    box-shadow 0.25s cubic-bezier(0.2, 0.8, 0.2, 1),
    background-color 0.25s;
}
.base-select-trigger.has-clear {
  padding-right: 56px;
}
.base-select-trigger:hover {
  box-shadow:
    inset 0 0 0 1.5px var(--surface-border-strong),
    inset 0 2px 0 color-mix(in srgb, var(--theme-text) 8%, transparent);
}
.base-select-trigger:focus-visible,
.base-select.is-open .base-select-trigger {
  outline: 0;
  box-shadow:
    inset 0 0 0 2px var(--theme-primary),
    0 0 0 5px color-mix(in srgb, var(--theme-primary) 12%, transparent);
}
.base-select-trigger:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.base-select__value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.base-select__value.is-placeholder {
  color: var(--muted-text);
}
.base-select__chevron {
  flex: none;
  color: var(--muted-text);
  font-size: var(--text-title, 20px);
  transition: transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.base-select.is-open .base-select__chevron {
  transform: rotate(180deg);
}
.base-select__clear {
  position: absolute;
  top: 50%;
  right: 36px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--muted-text);
  font-size: var(--text-subhead, 15px);
  transform: translateY(-50%);
}
.base-select__clear:hover {
  color: var(--theme-text);
}
.base-select__panel {
  position: absolute;
  left: 0;
  right: auto;
  width: max-content;
  min-width: 100%;
  max-width: min(92vw, 32rem);
  top: calc(100% + 8px);
  z-index: 80;
  padding: 6px;
  border-radius: 18px;
  background: var(--glass-fill-strong, var(--surface-1));
  box-shadow:
    0 0 0 1px var(--surface-border-strong),
    0 28px 56px -24px rgba(15, 23, 42, 0.3);
  -webkit-backdrop-filter: blur(18px) saturate(1.2);
  backdrop-filter: blur(18px) saturate(1.2);
  transform-origin: 50% 0;
  opacity: 0;
  transform: translateY(-6px) scaleY(0.92);
  visibility: hidden;
  transition:
    opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.4s cubic-bezier(0.34, 1.45, 0.64, 1),
    visibility 0s 0.4s;
}
.base-select.is-open .base-select__panel {
  opacity: 1;
  transform: none;
  visibility: visible;
  transition:
    opacity 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1),
    visibility 0s;
}
.base-select__search {
  padding: 2px 2px 6px;
}
.base-select__search .base-input {
  width: 100%;
  padding: 6px 10px;
  font-size: var(--text-footnote, 13px);
  outline: none;
}
.base-select__search .base-input:focus {
  border-color: var(--theme-primary);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--theme-primary) 20%, transparent);
}
.base-select__list {
  position: relative;
  max-height: 240px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  outline: none;
}
.base-select__highlight {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: var(--hl-h, 46px);
  border-radius: 12px;
  background: color-mix(in srgb, var(--theme-text) 6%, transparent);
  opacity: var(--hl-o, 0);
  transform: translateY(var(--hl-y, 0));
  transition:
    transform 0.35s cubic-bezier(0.34, 1.45, 0.64, 1),
    height 0.35s cubic-bezier(0.34, 1.45, 0.64, 1),
    opacity 0.2s;
  pointer-events: none;
}
.base-select__option {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 46px;
  height: auto;
  padding: 10px;
  border-radius: 12px;
  /* 对照 E 版下拉：14px、400 字重、柔和中性色，避免又黑又重 */
  color: var(--muted-text);
  font-size: 0.875rem;
  font-weight: 400;
  line-height: 1.35;
  cursor: pointer;
}
.base-select__option-label {
  min-width: 0;
  flex: 1;
  white-space: nowrap;
}
.base-select__option.is-disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.base-select__check {
  margin-left: auto;
  margin-block: auto;
  width: 18px;
  height: 18px;
  flex: none;
  fill: none;
  stroke: var(--theme-primary);
  stroke-width: 2.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0;
  transform: scale(0.4);
  transition:
    opacity 0.2s,
    transform 0.4s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.base-select__option[aria-selected='true'] .base-select__check {
  opacity: 1;
  transform: none;
}
.base-select__empty {
  padding: 12px 10px;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  text-align: center;
}
.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.3);
  border-radius: 2px;
}
.custom-scrollbar:hover::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.5);
}
</style>
