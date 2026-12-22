<script setup lang="ts">
import type { CSSProperties } from 'vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

/**
 * 日期选择（Lucian UX/UI Prompt #431 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#431）。
 *
 * 单月日历：点一天，选中圆点弹过去；换月时日历横滑；今天带圆点；min 之前、max 之后的日期不能选。
 * 弹层 Teleport 到 body 并按触发器定位（面板祖先有 overflow 裁剪，不能就地展开）。
 */
const props = withDefaults(defineProps<{
  /** yyyy-MM-dd；空串表示未选择。 */
  modelValue: string
  /** 最早可选日期 yyyy-MM-dd；不传则不限。 */
  min?: string
  /** 最晚可选日期 yyyy-MM-dd；不传则不限。 */
  max?: string
  disabled?: boolean
  placeholder?: string
  ariaLabel?: string
}>(), {
  min: '',
  max: '',
  disabled: false,
  placeholder: '选择日期',
  ariaLabel: '选择日期',
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'change', value: string): void
}>()

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

const popoverId = useId()
const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const gridRef = ref<HTMLElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)
const view = ref(new Date(0, 0, 1))
const selected = ref<Date | null>(null)
const popoverPos = ref({ top: 0, left: 0, ready: false })
const selPos = ref({ x: 0, y: 0, show: false, jump: true })

const today = startOfDay(new Date())
let lastViewKey = ''
let closeTimer: ReturnType<typeof setTimeout> | undefined

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}
function parseDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match)
    return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? null : date
}
function formatDate(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
function dayKey(date: Date) {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()
}
function ariaLabelOf(date: Date, isToday: boolean) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 周${WEEKDAYS[date.getDay()]}${isToday ? '，今天' : ''}`
}

const minDate = computed(() => parseDate(props.min))
const maxDate = computed(() => parseDate(props.max))
const triggerLabel = computed(() => (selected.value ? formatDate(selected.value) : props.placeholder))

function isSelectable(date: Date) {
  const key = dayKey(date)
  return (!minDate.value || key >= dayKey(minDate.value)) && (!maxDate.value || key <= dayKey(maxDate.value))
}

interface Cell { date: Date | null, label: string, selectable: boolean, today: boolean, selected: boolean, key: string }

const cells = computed<Cell[]>(() => {
  const y = view.value.getFullYear()
  const m = view.value.getMonth()
  const offset = new Date(y, m, 1).getDay()
  const days = new Date(y, m + 1, 0).getDate()
  const list: Cell[] = []
  for (let i = 0; i < 42; i++) {
    const day = i - offset + 1
    if (day < 1 || day > days) {
      list.push({ date: null, label: '', selectable: false, today: false, selected: false, key: `empty-${i}` })
      continue
    }
    const date = new Date(y, m, day)
    list.push({
      date,
      label: String(day),
      selectable: isSelectable(date),
      today: dayKey(date) === dayKey(today),
      selected: !!selected.value && dayKey(date) === dayKey(selected.value),
      key: formatDate(date),
    })
  }
  return list
})

const viewTitle = computed(() => `${view.value.getFullYear()}年${view.value.getMonth() + 1}月`)
const canPrev = computed(() => {
  if (!minDate.value)
    return true
  const prev = new Date(view.value.getFullYear(), view.value.getMonth() - 1, 1)
  return dayKey(prev) >= dayKey(new Date(minDate.value.getFullYear(), minDate.value.getMonth(), 1))
})
const canNext = computed(() => {
  if (!maxDate.value)
    return true
  const next = new Date(view.value.getFullYear(), view.value.getMonth() + 1, 1)
  return dayKey(next) <= dayKey(new Date(maxDate.value.getFullYear(), maxDate.value.getMonth(), 1))
})
const popoverStyle = computed<CSSProperties>(() => ({
  top: `${popoverPos.value.top}px`,
  left: `${popoverPos.value.left}px`,
  visibility: popoverPos.value.ready ? 'visible' : 'hidden',
}))
const selStyle = computed<CSSProperties>(() => ({
  '--sx': `${selPos.value.x}px`,
  '--sy': `${selPos.value.y}px`,
  '--ss': selPos.value.show ? 1 : 0,
}))

/** 弹层定位：优先在触发器下方，放不下就翻到上方；左右不出视口。 */
function updatePosition() {
  const el = triggerRef.value
  const pop = popoverRef.value
  if (!el || !pop)
    return
  const rect = el.getBoundingClientRect()
  const gap = 8
  const width = pop.offsetWidth
  const height = pop.offsetHeight
  const left = Math.max(gap, Math.min(window.innerWidth - width - gap, rect.left))
  const below = rect.bottom + gap
  const top = below + height <= window.innerHeight - gap ? below : Math.max(gap, rect.top - height - gap)
  popoverPos.value = { top: Math.round(top), left: Math.round(left), ready: true }
}

function onViewportChange() {
  if (isOpen.value)
    updatePosition()
}

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** 选中圆点对到当前选中项；换月时直接跳过去，不滑动。 */
function syncSelection() {
  const viewKey = `${view.value.getFullYear()}-${view.value.getMonth()}`
  const jump = viewKey !== lastViewKey
  lastViewKey = viewKey
  const btn = gridRef.value?.querySelector<HTMLElement>('.date-picker__day[aria-selected="true"]')
  selPos.value = btn
    ? { x: btn.offsetLeft, y: btn.offsetTop, show: true, jump }
    : { x: 0, y: 0, show: false, jump: true }
}

function focusCell(key?: string) {
  const grid = gridRef.value
  if (!grid)
    return
  const byKey = key ? grid.querySelector<HTMLElement>(`.date-picker__day[data-key="${key}"]:not(:disabled)`) : null
  const target = byKey
    || grid.querySelector<HTMLElement>('.date-picker__day[aria-selected="true"]:not(:disabled)')
    || grid.querySelector<HTMLElement>('.date-picker__day[aria-current="date"]:not(:disabled)')
    || grid.querySelector<HTMLElement>('.date-picker__day:not(:disabled)')
  target?.focus({ preventScroll: true })
}

async function open() {
  if (props.disabled || isOpen.value)
    return
  clearTimeout(closeTimer)
  const base = selected.value || (isSelectable(today) ? today : (minDate.value || today))
  view.value = new Date(base.getFullYear(), base.getMonth(), 1)
  isOpen.value = true
  popoverPos.value.ready = false
  await nextTick()
  updatePosition()
  syncSelection()
  focusCell()
}

function close(refocus = false) {
  clearTimeout(closeTimer)
  if (!isOpen.value)
    return
  isOpen.value = false
  if (refocus)
    nextTick(() => triggerRef.value?.focus({ preventScroll: true }))
}

function pick(cell: Cell) {
  if (!cell.date || !cell.selectable)
    return
  selected.value = cell.date
  const value = formatDate(cell.date)
  emit('update:modelValue', value)
  emit('change', value)
  // 留一点时间让圆点弹过去，再收起
  clearTimeout(closeTimer)
  closeTimer = setTimeout(() => close(true), reducedMotion() ? 0 : 220)
}

function shiftMonth(step: number) {
  if ((step < 0 && !canPrev.value) || (step > 0 && !canNext.value))
    return
  view.value = new Date(view.value.getFullYear(), view.value.getMonth() + step, 1)
  const grid = gridRef.value
  if (grid && !reducedMotion()) {
    grid.classList.remove('is-prev', 'is-next')
    void grid.offsetWidth
    grid.classList.add(step > 0 ? 'is-next' : 'is-prev')
  }
  nextTick(() => focusCell())
}

function moveFocus(index: number, step: number) {
  const total = cells.value.length
  let cursor = index
  for (let tried = 0; tried < total; tried++) {
    cursor = (cursor + step + total) % total
    const cell = cells.value[cursor]
    if (!cell?.date || !cell.selectable)
      continue
    if (cell.date.getMonth() !== view.value.getMonth() || cell.date.getFullYear() !== view.value.getFullYear()) {
      view.value = new Date(cell.date.getFullYear(), cell.date.getMonth(), 1)
      nextTick(() => focusCell(cell.key))
    }
    else {
      gridRef.value?.querySelector<HTMLElement>(`.date-picker__day[data-key="${cell.key}"]`)?.focus({ preventScroll: true })
    }
    return
  }
}

function onGridKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement
  if (!target.hasAttribute('data-cell-index'))
    return
  const index = Number(target.getAttribute('data-cell-index'))
  if (Number.isNaN(index))
    return
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[event.key]
  if (step) {
    event.preventDefault()
    moveFocus(index, step)
  }
  else if (event.key === 'PageDown' || event.key === 'PageUp') {
    event.preventDefault()
    shiftMonth(event.key === 'PageDown' ? 1 : -1)
  }
  else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close(true)
  }
  else if (event.key === 'Tab') {
    close()
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!isOpen.value)
    return
  const target = event.target as Node
  if (rootRef.value?.contains(target) || popoverRef.value?.contains(target))
    return
  close()
}

watch(() => props.modelValue, (value) => {
  const date = parseDate(value)
  selected.value = date
  if (date && !isOpen.value)
    view.value = new Date(date.getFullYear(), date.getMonth(), 1)
}, { immediate: true })

watch([view, selected], () => nextTick(syncSelection))

onMounted(() => {
  window.addEventListener('scroll', onViewportChange, true)
  window.addEventListener('resize', onViewportChange)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
})

onBeforeUnmount(() => {
  clearTimeout(closeTimer)
  window.removeEventListener('scroll', onViewportChange, true)
  window.removeEventListener('resize', onViewportChange)
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
})
</script>

<template>
  <div ref="rootRef" class="date-picker" :class="{ 'is-open': isOpen }">
    <button
      ref="triggerRef"
      type="button"
      class="date-picker__trigger"
      :disabled="disabled"
      aria-haspopup="dialog"
      :aria-expanded="isOpen"
      :aria-controls="popoverId"
      :aria-label="ariaLabel"
      @click="isOpen ? close(true) : open()"
      @keydown.arrow-down.prevent="open()"
      @keydown.arrow-up.prevent="open()"
      @keydown.escape.prevent="close()"
    >
      <span class="date-picker__value" :class="{ 'is-placeholder': !selected }">{{ triggerLabel }}</span>
      <span class="date-picker__chevron i-carbon-chevron-down" aria-hidden="true" />
    </button>

    <Teleport to="body">
      <div
        v-if="isOpen"
        :id="popoverId"
        ref="popoverRef"
        class="date-picker__popover"
        role="dialog"
        :aria-label="ariaLabel"
        :style="popoverStyle"
      >
        <div class="date-picker__head">
          <b aria-live="polite">{{ viewTitle }}</b>
          <button type="button" class="date-picker__nav" :disabled="!canPrev" aria-label="上个月" @click="shiftMonth(-1)">
            <span class="i-carbon-chevron-left" aria-hidden="true" />
          </button>
          <button type="button" class="date-picker__nav" :disabled="!canNext" aria-label="下个月" @click="shiftMonth(1)">
            <span class="i-carbon-chevron-right" aria-hidden="true" />
          </button>
        </div>
        <div class="date-picker__weekdays" aria-hidden="true">
          <span v-for="weekday in WEEKDAYS" :key="weekday">{{ weekday }}</span>
        </div>
        <div class="date-picker__grid-wrap">
          <div ref="gridRef" class="date-picker__grid" role="grid" :aria-label="viewTitle" @keydown="onGridKeydown">
            <i class="date-picker__sel" :class="{ 'is-jump': selPos.jump }" :style="selStyle" aria-hidden="true" />
            <template v-for="(cell, index) in cells" :key="cell.key">
              <button
                v-if="cell.date"
                type="button"
                role="gridcell"
                class="date-picker__day"
                :data-cell-index="index"
                :data-key="cell.key"
                :tabindex="-1"
                :disabled="!cell.selectable"
                :aria-selected="cell.selected"
                :aria-current="cell.today ? 'date' : undefined"
                :aria-label="ariaLabelOf(cell.date, cell.today)"
                @click="pick(cell)"
              >
                {{ cell.label }}
              </button>
              <span v-else class="date-picker__empty" role="gridcell" />
            </template>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.date-picker {
  position: relative;
  display: inline-flex;
}
.date-picker__trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--surface-border-strong);
  border-radius: var(--ui-radius-control);
  background: var(--input-bg);
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  cursor: pointer;
  transition:
    box-shadow 0.25s cubic-bezier(0.2, 0.8, 0.2, 1),
    background-color 0.25s;
}
.date-picker__trigger:hover {
  box-shadow: inset 0 0 0 1.5px var(--surface-border-strong);
}
.date-picker__trigger:focus-visible,
.date-picker.is-open .date-picker__trigger {
  outline: 0;
  box-shadow:
    inset 0 0 0 2px var(--theme-primary),
    0 0 0 5px color-mix(in srgb, var(--theme-primary) 12%, transparent);
}
.date-picker__trigger:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
.date-picker__value {
  font-variant-numeric: tabular-nums;
}
.date-picker__value.is-placeholder {
  color: var(--muted-text);
}
.date-picker__chevron {
  color: var(--muted-text);
  font-size: var(--text-body, 16px);
  transition: transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.date-picker.is-open .date-picker__chevron {
  transform: rotate(180deg);
}

.date-picker__popover {
  position: fixed;
  z-index: 9999;
  width: 292px;
  padding: 12px 12px 10px;
  border-radius: 20px;
  background: color-mix(in srgb, var(--surface-1) 97%, transparent);
  box-shadow:
    0 0 0 1px var(--surface-border-strong),
    0 20px 44px -22px rgba(15, 23, 42, 0.3);
  animation: date-picker-pop 0.3s cubic-bezier(0.34, 1.45, 0.64, 1);
}
@keyframes date-picker-pop {
  from {
    opacity: 0;
    transform: translateY(-6px) scale(0.96);
  }
}
.date-picker__head {
  display: flex;
  align-items: center;
  height: 32px;
  padding: 0 2px 0 8px;
}
.date-picker__head b {
  flex: 1;
  font-size: var(--text-subhead, 15px);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.date-picker__nav {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--muted-text);
  font-size: var(--text-body, 16px);
  transition:
    background-color 0.15s,
    color 0.15s,
    opacity 0.15s,
    transform 0.4s cubic-bezier(0.34, 1.7, 0.5, 1);
}
.date-picker__nav:hover:not(:disabled) {
  background: var(--surface-3);
  color: var(--theme-text);
}
.date-picker__nav:active:not(:disabled) {
  transform: scale(0.86);
  transition-duration: 0.1s;
}
.date-picker__nav:disabled {
  opacity: 0.25;
  cursor: default;
}
.date-picker__nav:focus-visible,
.date-picker__day:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 1px;
}
.date-picker__weekdays,
.date-picker__grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
}
.date-picker__weekdays {
  margin-top: 4px;
}
.date-picker__weekdays span {
  display: grid;
  place-items: center;
  height: 24px;
  color: var(--ui-subtle);
  font-size: var(--text-caption, 12px);
  font-weight: 600;
}
.date-picker__grid-wrap {
  position: relative;
  overflow: hidden;
}
.date-picker__grid {
  position: relative;
  grid-template-rows: repeat(6, 34px);
}
.date-picker__grid.is-next {
  animation: date-picker-slide-next 0.42s cubic-bezier(0.25, 1, 0.4, 1);
}
.date-picker__grid.is-prev {
  animation: date-picker-slide-prev 0.42s cubic-bezier(0.25, 1, 0.4, 1);
}
@keyframes date-picker-slide-next {
  from {
    opacity: 0;
    transform: translateX(44px);
  }
}
@keyframes date-picker-slide-prev {
  from {
    opacity: 0;
    transform: translateX(-44px);
  }
}
.date-picker__sel {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 0;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--theme-primary);
  box-shadow: 0 6px 14px -6px var(--theme-primary);
  transform: translate(var(--sx, 0px), var(--sy, 0px)) scale(var(--ss, 0));
  transition: transform 0.5s cubic-bezier(0.3, 1.45, 0.5, 1);
  pointer-events: none;
}
.date-picker__sel.is-jump {
  transition: none;
}
.date-picker__day,
.date-picker__empty {
  position: relative;
  z-index: 1;
  justify-self: center;
  width: 32px;
  height: 32px;
}
.date-picker__day {
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  transition:
    color 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
    background-color 0.15s,
    transform 0.5s cubic-bezier(0.3, 1.45, 0.5, 1);
}
.date-picker__day:hover:not(:disabled):not([aria-selected='true']) {
  background: color-mix(in srgb, var(--theme-text) 7%, transparent);
}
.date-picker__day:active:not(:disabled) {
  transform: scale(0.88);
}
.date-picker__day:disabled {
  color: var(--ui-subtle);
  opacity: 0.5;
  cursor: default;
}
.date-picker__day[aria-selected='true'] {
  color: var(--theme-on-primary);
  font-weight: 700;
  transition: color 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) 0.12s;
}
.date-picker__day[aria-current='date']:not([aria-selected='true']) {
  color: var(--theme-primary);
  font-weight: 700;
}
.date-picker__day[aria-current='date']::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 3px;
  width: 4px;
  height: 4px;
  margin-left: -2px;
  border-radius: 50%;
  background: currentColor;
}
</style>
