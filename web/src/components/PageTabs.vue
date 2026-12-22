<script setup lang="ts" generic="T extends string | number">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * 页面页签（Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039）。
 *
 * 药丸拉伸着滑到当前项，标签从次要色变成主题底上的白字。
 * 原件里「下方内容按方向逐行滑入」要求页签自己持有内容区；这里只负责页签栏，
 * 内容仍由各页面自己渲染，切换时不做位移。
 */
export interface PageTabOption<V extends string | number = string | number> {
  value: V
  label: string
  icon?: string
  disabled?: boolean
  /** 标签右侧的角标（数量等），给了才显示。 */
  badge?: string | number
}

const props = withDefaults(defineProps<{
  tabs: PageTabOption<T>[]
  ariaLabel?: string
}>(), {
  ariaLabel: '页面页签',
})

const value = defineModel<T>('value', { required: true })

const trackRef = ref<HTMLElement | null>(null)
const tabRefs = ref<(HTMLElement | null)[]>([])
const pill = ref({ x: 0, w: 0, ready: false })

const activeIndex = computed(() => props.tabs.findIndex(tab => tab.value === value.value))

function setTabRef(el: unknown, index: number) {
  tabRefs.value[index] = (el as HTMLElement | null) ?? null
}

/** 把药丸对到当前选中项：读它的 offsetLeft / offsetWidth，滑动交给 CSS。 */
function measure(animate: boolean) {
  const el = tabRefs.value[activeIndex.value]
  if (!el)
    return
  pill.value = { x: el.offsetLeft, w: el.offsetWidth, ready: animate }
}

/** 页签栏放不下时横向滚动，只滚页签栏自己，不带动页面。 */
function revealTab(el: HTMLElement) {
  const track = trackRef.value
  if (!track || track.scrollWidth <= track.clientWidth)
    return
  const left = el.offsetLeft
  const right = left + el.offsetWidth
  if (left < track.scrollLeft)
    track.scrollLeft = Math.max(0, left - 8)
  else if (right > track.scrollLeft + track.clientWidth)
    track.scrollLeft = right - track.clientWidth + 8
}

function select(index: number, focus = false) {
  const tab = props.tabs[index]
  if (!tab)
    return
  if (focus) {
    const el = tabRefs.value[index]
    el?.focus({ preventScroll: true })
    if (el)
      revealTab(el)
  }
  if (tab.disabled || tab.value === value.value)
    return
  value.value = tab.value
}

function onKeydown(event: KeyboardEvent, index: number) {
  const total = props.tabs.length
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  const to = step ? index + step : event.key === 'Home' ? 0 : event.key === 'End' ? total - 1 : null
  if (to === null)
    return
  event.preventDefault()
  // 跳过禁用的页签；一整圈都禁用就原地不动
  for (let tried = 0; tried < total; tried++) {
    const candidate = (to + tried * (step || 1) + total * total) % total
    if (!props.tabs[candidate]?.disabled) {
      select(candidate, true)
      return
    }
  }
}

let observer: ResizeObserver | null = null

function observe() {
  observer?.disconnect()
  if (typeof ResizeObserver === 'undefined')
    return
  const next = new ResizeObserver(() => measure(false))
  observer = next
  if (trackRef.value)
    next.observe(trackRef.value)
  tabRefs.value.forEach(el => el && next.observe(el))
}

watch(activeIndex, () => nextTick(() => measure(true)))
watch(() => props.tabs.map(tab => tab.value).join('\u0000'), () => nextTick(() => {
  measure(false)
  observe()
}))

onMounted(() => nextTick(() => {
  measure(false)
  observe()
}))

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="trackRef" class="page-tabs" role="tablist" :aria-label="ariaLabel">
    <span
      class="page-tabs__pill"
      :class="{ 'is-ready': pill.ready }"
      :style="{ '--x': `${pill.x}px`, '--w': `${pill.w}px` }"
      aria-hidden="true"
    />
    <button
      v-for="(tab, index) in tabs"
      :key="tab.value"
      :ref="el => setTabRef(el, index)"
      type="button"
      role="tab"
      class="page-tabs__tab"
      :aria-selected="tab.value === value"
      :tabindex="tab.value === value ? 0 : -1"
      :disabled="tab.disabled"
      @click="select(index)"
      @keydown="onKeydown($event, index)"
    >
      <span v-if="tab.icon" :class="tab.icon" class="page-tabs__icon" aria-hidden="true" />
      <span class="page-tabs__label">{{ tab.label }}</span>
      <span v-if="tab.badge !== undefined && tab.badge !== ''" class="page-tabs__badge">{{ tab.badge }}</span>
    </button>
  </div>
</template>

<style scoped>
.page-tabs {
  position: relative;
  display: flex;
  min-width: 0;
  margin: 8px 0 0;
  padding: 5px;
  overflow-x: auto;
  border-radius: 999px;
  background: color-mix(in srgb, var(--surface-1) 97%, transparent);
  box-shadow: 0 0 0 1px var(--surface-border);
  scrollbar-width: none;
}
.page-tabs::-webkit-scrollbar {
  display: none;
}
.page-tabs__pill {
  position: absolute;
  left: 0;
  top: 5px;
  bottom: 5px;
  width: var(--w, 0);
  border-radius: 999px;
  background: var(--theme-primary);
  box-shadow: 0 8px 16px -10px color-mix(in srgb, var(--theme-primary) 60%, transparent);
  transform: translateX(var(--x, 0));
  pointer-events: none;
}
.page-tabs__pill.is-ready {
  transition:
    transform 0.5s cubic-bezier(0.34, 1.45, 0.64, 1),
    width 0.5s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.page-tabs__tab {
  position: relative;
  display: inline-flex;
  flex: 1 0 auto;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 42px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--muted-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 680;
  white-space: nowrap;
  transition: color 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.page-tabs__tab:not([aria-selected='true']):not(:disabled):hover {
  color: var(--theme-text);
}
.page-tabs__tab[aria-selected='true'] {
  color: var(--theme-on-primary);
}
.page-tabs__tab:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.page-tabs__tab:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
.page-tabs__icon {
  font-size: var(--text-body, 16px);
}
.page-tabs__badge {
  padding: 2px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-danger) 16%, transparent);
  color: var(--ui-danger);
  font-size: var(--text-caption, 12px);
  font-weight: 700;
  line-height: 1.2;
}
.page-tabs__tab[aria-selected='true'] .page-tabs__badge {
  background: color-mix(in srgb, #ffffff 24%, transparent);
  color: var(--theme-on-primary);
}
</style>
