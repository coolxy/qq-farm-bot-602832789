<script setup lang="ts" generic="T extends string">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * 农场 / 牧场场景切换（Lucian UX/UI Prompt #416 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#416）。
 *
 * 沿用项目原有的全胶囊造型与配色，只把「选中项整块换底」换成 #416 的滑块：
 * 滑块先从 leading edge 拉出，尾边稍后追上。原件下方的内容面板这里用不到。
 */
export interface SceneSwitchOption<V extends string = string> {
  key: V
  label: string
  icon: string
}

const props = withDefaults(defineProps<{
  options: SceneSwitchOption<T>[]
  modelValue: T
  /** 侧栏折叠成图标栏：单列，只留图标。 */
  vertical?: boolean
  /** 手机顶栏的紧凑尺寸。 */
  compact?: boolean
  ariaLabel?: string
}>(), {
  vertical: false,
  compact: false,
  ariaLabel: '农牧场切换',
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: T): void
}>()

const trackRef = ref<HTMLElement | null>(null)
const optionRefs = ref<(HTMLElement | null)[]>([])
const thumb = ref({ t: 4, r: 4, b: 4, l: 4, tt: 0, tr: 0, tb: 0, tl: 0 })

const activeIndex = computed(() => props.options.findIndex(option => option.key === props.modelValue))

const thumbStyle = computed(() => ({
  '--t': `${thumb.value.t}px`,
  '--r': `${thumb.value.r}px`,
  '--b': `${thumb.value.b}px`,
  '--l': `${thumb.value.l}px`,
  '--tt': `${thumb.value.tt}s`,
  '--tr': `${thumb.value.tr}s`,
  '--tb': `${thumb.value.tb}s`,
  '--tl': `${thumb.value.tl}s`,
}))

function setOptionRef(el: unknown, index: number) {
  optionRefs.value[index] = (el as HTMLElement | null) ?? null
}

/**
 * 滑块四条边对到当前选中项。
 * horizontal / vertical 是这次移动的方向（-1 / 0 / 1）：leading edge 走 0.62s，trailing edge 走 0.38s；
 * animate=false 时四条边都瞬移（首帧、窗口变化、折叠切换）。
 */
function measure(horizontal: number, vertical: number, animate: boolean) {
  const el = optionRefs.value[activeIndex.value]
  const track = trackRef.value
  if (!el || !track)
    return
  const edge = (leading: boolean, moved: boolean) => (animate && moved ? (leading ? 0.62 : 0.38) : 0)
  thumb.value = {
    t: el.offsetTop,
    l: el.offsetLeft,
    r: track.clientWidth - el.offsetLeft - el.offsetWidth,
    b: track.clientHeight - el.offsetTop - el.offsetHeight,
    tl: edge(horizontal > 0, horizontal !== 0),
    tr: edge(horizontal < 0, horizontal !== 0),
    tt: edge(vertical > 0, vertical !== 0),
    tb: edge(vertical < 0, vertical !== 0),
  }
}

function select(index: number, focus = false) {
  const option = props.options[index]
  if (!option)
    return
  if (focus)
    optionRefs.value[index]?.focus({ preventScroll: true })
  if (option.key !== props.modelValue)
    emit('update:modelValue', option.key)
}

function onKeydown(event: KeyboardEvent) {
  const total = props.options.length
  const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
  const to = step ? activeIndex.value + step : event.key === 'Home' ? 0 : event.key === 'End' ? total - 1 : null
  if (to === null)
    return
  event.preventDefault()
  select((to + total) % total, true)
}

watch(activeIndex, (next, prev) => measure(props.vertical ? 0 : next - prev, props.vertical ? next - prev : 0, true))
watch(() => [props.vertical, props.compact, props.options.length], () => nextTick(() => measure(0, 0, false)))

let observer: ResizeObserver | null = null

onMounted(() => nextTick(() => {
  measure(0, 0, false)
  if (typeof ResizeObserver === 'undefined' || !trackRef.value)
    return
  observer = new ResizeObserver(() => measure(0, 0, false))
  observer.observe(trackRef.value)
}))

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div
    ref="trackRef"
    class="scene-switch"
    :class="{ 'is-vertical': vertical, 'is-compact': compact }"
    role="group"
    :aria-label="ariaLabel"
    @keydown="onKeydown"
  >
    <span class="scene-switch__thumb" :style="thumbStyle" aria-hidden="true" />
    <button
      v-for="(option, index) in options"
      :key="option.key"
      :ref="el => setOptionRef(el, index)"
      type="button"
      class="scene-switch__option"
      :class="{ 'is-active': option.key === modelValue }"
      :aria-pressed="option.key === modelValue"
      @click="select(index)"
    >
      <span :class="option.icon" aria-hidden="true" />
      <span class="scene-switch__label">{{ option.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.scene-switch {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px;
  padding: 4px;
  border-radius: 999px;
  background: var(--surface-3);
}
.scene-switch.is-vertical {
  grid-template-columns: minmax(0, 1fr);
}
.scene-switch.is-compact {
  display: inline-flex;
  flex: none;
  gap: 2px;
  padding: 3px;
}
.scene-switch__thumb {
  position: absolute;
  top: var(--t, 4px);
  right: var(--r, 4px);
  bottom: var(--b, 4px);
  left: var(--l, 4px);
  border-radius: 999px;
  background: var(--glass-fill-strong);
  box-shadow: var(--glass-edge), var(--glass-shadow-soft);
  pointer-events: none;
  transition:
    top var(--tt, 0s) cubic-bezier(0.3, 1.25, 0.45, 1),
    right var(--tr, 0s) cubic-bezier(0.3, 1.25, 0.45, 1),
    bottom var(--tb, 0s) cubic-bezier(0.3, 1.25, 0.45, 1),
    left var(--tl, 0s) cubic-bezier(0.3, 1.25, 0.45, 1);
}
.scene-switch__option {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 650;
  white-space: nowrap;
  transition: color 0.25s;
}
.scene-switch__option:hover {
  color: var(--theme-text);
}
.scene-switch__option.is-active {
  color: var(--theme-primary);
}
.scene-switch__option:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.scene-switch__option > span:first-child {
  font-size: var(--text-body, 16px);
}
.scene-switch.is-vertical .scene-switch__label {
  display: none;
}
.scene-switch.is-compact .scene-switch__option {
  min-height: 0;
  padding: 7px 13px;
  font-weight: 600;
  line-height: 1;
}
</style>
