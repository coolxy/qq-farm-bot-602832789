<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { isMenuActive, menuLink, visibleMenuRoutes } from '@/router/menu'
import { isRanchMenuActive, ranchMenu } from '@/router/ranch-menu'
import { useSceneStore } from '@/stores/scene'

/**
 * 手机底部导航（悬浮圆角胶囊 + #039 滑动药丸）。
 *
 * 外层是 Lucian 之前那版浮起的圆角胶囊，里层选中项换成 #039 的主题色实心药丸，
 * 随当前页面在各项之间滑动。入口按场景区分：农场取带手机标签的菜单，牧场取牧场菜单。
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

const innerRef = ref<HTMLElement | null>(null)
const highlight = ref<Record<string, string>>({
  width: '0px',
  height: '0px',
  top: '0px',
  transform: 'translateX(0px)',
  opacity: '0',
})

/** 把药丸对齐到当前选中项：读它的真实尺寸与位置，窗口缩放 / 切场景都会重算。 */
function layoutHighlight() {
  const inner = innerRef.value
  if (!inner)
    return
  const tab = inner.querySelector<HTMLElement>('.notched-tabbar__tab.is-active')
  if (!tab || tab.offsetWidth === 0) {
    highlight.value = { ...highlight.value, opacity: '0' }
    return
  }
  const innerRect = inner.getBoundingClientRect()
  const tabRect = tab.getBoundingClientRect()
  const insetX = 2
  const insetY = 2
  highlight.value = {
    width: `${Math.max(0, tabRect.width - insetX * 2)}px`,
    height: `${Math.max(0, tabRect.height - insetY * 2)}px`,
    top: `${tabRect.top - innerRect.top + insetY}px`,
    transform: `translateX(${tabRect.left - innerRect.left + insetX}px)`,
    opacity: '1',
  }
}

let resizeObserver: ResizeObserver | undefined

onMounted(() => {
  nextTick(layoutHighlight)
  if (typeof ResizeObserver !== 'undefined' && innerRef.value) {
    resizeObserver = new ResizeObserver(() => layoutHighlight())
    resizeObserver.observe(innerRef.value)
  }
})

onBeforeUnmount(() => resizeObserver?.disconnect())

watch(
  () => [route.path, sceneStore.scene],
  () => nextTick(layoutHighlight),
)
</script>

<template>
  <nav class="notched-tabbar" aria-label="快捷导航">
    <div ref="innerRef" class="notched-tabbar__inner">
      <span class="notched-tabbar__hl" aria-hidden="true" :style="highlight" />
      <ul class="notched-tabbar__tabs">
        <li v-for="item in items" :key="item.key">
          <RouterLink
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
    </div>
  </nav>
</template>

<style scoped>
.notched-tabbar {
  flex-shrink: 0;
  margin: 0 12px calc(10px + env(safe-area-inset-bottom));
  padding: 6px;
  border: 1px solid var(--surface-border-strong);
  border-radius: 999px;
  background: var(--surface-2);
  box-shadow: 0 12px 30px -16px color-mix(in srgb, var(--theme-text) 30%, transparent);
}
.notched-tabbar__inner {
  position: relative;
  display: flex;
  width: 100%;
}
.notched-tabbar__hl {
  position: absolute;
  left: 0;
  z-index: 0;
  border-radius: 999px;
  background: var(--theme-primary);
  box-shadow: 0 8px 18px -10px color-mix(in srgb, var(--theme-primary) 70%, transparent);
  transition:
    transform 0.5s cubic-bezier(0.34, 1.56, 0.64, 1),
    width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1),
    height 0.5s cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 0.25s ease;
  pointer-events: none;
}
.notched-tabbar__tabs {
  position: relative;
  z-index: 1;
  display: flex;
  width: 100%;
  margin: 0;
  padding: 0;
  gap: 2px;
  list-style: none;
}
.notched-tabbar__tabs > li {
  display: flex;
  flex: 1;
  min-width: 0;
}
.notched-tabbar__tab {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  min-height: 46px;
  padding: 4px 2px;
  border-radius: 999px;
  color: var(--ui-subtle);
  font-size: 11px;
  text-decoration: none;
  transition: color 0.3s ease;
  -webkit-tap-highlight-color: transparent;
}
.notched-tabbar__tab:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
  border-radius: 999px;
}
.notched-tabbar__ic {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  font-size: 22px;
  line-height: 1;
}
.notched-tabbar__lab {
  max-width: 100%;
  overflow: hidden;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.1;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.notched-tabbar__tab.is-active {
  color: #fff;
}
</style>
