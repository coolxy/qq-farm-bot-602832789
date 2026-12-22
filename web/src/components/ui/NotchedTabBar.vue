<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { isMenuActive, menuLink, visibleMenuRoutes } from '@/router/menu'
import { isRanchMenuActive, ranchMenu } from '@/router/ranch-menu'
import { useSceneStore } from '@/stores/scene'

/**
 * 手机底部导航（Lucian UX/UI Prompt #041 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#041）。
 *
 * 选中项的圆形按钮升到栏的上方，栏的顶边用径向渐变遮罩挖出一个缺口，缺口跟着选中项滑过去。
 * 入口仍按场景区分：农场取菜单里带手机标签的五项，牧场取牧场菜单。
 */
const sceneStore = useSceneStore()
const route = useRoute()

const items = computed(() => {
  if (sceneStore.scene === 'ranch') {
    return ranchMenu.filter(item => item.mobileLabel).map(item => ({
      key: item.name,
      to: item.path,
      label: item.mobileLabel || item.label,
      icon: item.icon,
      active: isRanchMenuActive(item, route.path),
    }))
  }
  // 农场底部导航按手机端习惯排序：总览 / 农场 / 发现 / 好友 / 我的。
  const ORDER = ['dashboard', 'personal', 'activity-center', 'friends', 'Settings']
  return visibleMenuRoutes()
    .filter(item => item.mobileLabel)
    .sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name))
    .map(item => ({
      key: item.name,
      to: menuLink(item),
      label: item.mobileLabel || item.label,
      icon: item.icon,
      active: isMenuActive(item, route.path),
    }))
})

const rootRef = ref<HTMLElement | null>(null)
const linkRefs = ref<(HTMLElement | null)[]>([])
/** 缺口与圆形按钮的横坐标（px）。 */
const notchX = ref(0)

const activeIndex = computed(() => items.value.findIndex(item => item.active))

function setLinkRef(el: unknown, index: number) {
  linkRefs.value[index] = (el as HTMLElement | null) ?? null
}

/** 把缺口对到当前选中项的中心：读它的 offsetLeft 与宽度。 */
function measure() {
  const el = linkRefs.value[activeIndex.value]
  if (!el)
    return
  notchX.value = el.offsetLeft + el.offsetWidth / 2
}

watch(activeIndex, () => nextTick(measure))
watch(items, () => nextTick(measure))

let observer: ResizeObserver | null = null

onMounted(() => nextTick(() => {
  measure()
  if (typeof ResizeObserver === 'undefined' || !rootRef.value)
    return
  observer = new ResizeObserver(() => measure())
  observer.observe(rootRef.value)
}))

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <nav
    ref="rootRef"
    class="notched-tabbar"
    aria-label="快捷导航"
    :style="{ '--notch-x': `${notchX}px` }"
  >
    <span class="notched-tabbar__shadow" aria-hidden="true" />
    <span class="notched-tabbar__bar" aria-hidden="true" />
    <span class="notched-tabbar__bubble" aria-hidden="true" />
    <ul class="notched-tabbar__tabs">
      <li v-for="(item, index) in items" :key="item.key">
        <RouterLink
          :ref="el => setLinkRef(el, index)"
          :to="item.to"
          class="notched-tabbar__tab"
          :class="{ 'is-active': item.active }"
          :aria-current="item.active ? 'page' : undefined"
        >
          <span class="notched-tabbar__ic" aria-hidden="true"><span :class="item.icon" /></span>
          <span class="notched-tabbar__lab">{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.notched-tabbar {
  --notch-x: 34px;
  position: relative;
  flex-shrink: 0;
  height: 84px;
  margin: 0 12px calc(12px + env(safe-area-inset-bottom));
}
.notched-tabbar__shadow {
  position: absolute;
  inset: 0;
  border-radius: 28px;
  box-shadow: 0 24px 40px -24px rgba(31, 45, 90, 0.3);
  pointer-events: none;
}
.notched-tabbar__bar {
  position: absolute;
  inset: 0;
  border-radius: 28px;
  background: var(--surface-1);
  box-shadow: 0 0 0 1px var(--surface-border);
  -webkit-mask: radial-gradient(circle 42px at var(--notch-x) -4px, transparent 96%, #000 100%);
  mask: radial-gradient(circle 42px at var(--notch-x) -4px, transparent 96%, #000 100%);
}
.notched-tabbar__bubble {
  position: absolute;
  left: var(--notch-x);
  top: -35px;
  width: 62px;
  height: 62px;
  margin-left: -31px;
  border-radius: 50%;
  /* 实色强调，不再用渐变和彩色投影 */
  background: var(--theme-primary);
  box-shadow: 0 6px 16px -8px rgba(0, 0, 0, 0.35);
  transition:
    left 0.5s cubic-bezier(0.34, 1.45, 0.64, 1),
    box-shadow 0.3s;
}
.notched-tabbar__tabs {
  position: absolute;
  inset: 0;
  display: flex;
  margin: 0;
  padding: 0 14px;
  list-style: none;
}
.notched-tabbar__tabs > li {
  display: flex;
  flex: 1;
  min-width: 0;
}
.notched-tabbar__tab {
  position: relative;
  flex: 1;
  min-width: 0;
  text-decoration: none;
  color: var(--ui-subtle);
  -webkit-tap-highlight-color: transparent;
}
.notched-tabbar__tab:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -6px;
  border-radius: 18px;
}
.notched-tabbar__ic {
  position: absolute;
  left: 50%;
  top: 22px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  margin-left: -13px;
  font-size: 24px;
  line-height: 1;
  transition:
    transform 0.55s cubic-bezier(0.34, 1.45, 0.64, 1),
    color 0.3s;
}
.notched-tabbar__lab {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 12px;
  overflow: hidden;
  color: var(--theme-text);
  font-size: var(--text-caption, 12px);
  font-weight: 700;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0;
  transform: translateY(6px);
  transition:
    opacity 0.3s,
    transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.notched-tabbar__tab:hover .notched-tabbar__ic {
  color: var(--theme-text);
}
.notched-tabbar__tab.is-active .notched-tabbar__ic {
  color: var(--theme-on-gradient, #fff);
  transform: translateY(-39px);
}
.notched-tabbar__tab.is-active .notched-tabbar__lab {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .notched-tabbar__bubble,
  .notched-tabbar__ic,
  .notched-tabbar__lab {
    transition: none;
  }
}
</style>
