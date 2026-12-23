<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { isMenuActive, menuLink, visibleMenuRoutes } from '@/router/menu'
import { isRanchMenuActive, ranchMenu } from '@/router/ranch-menu'
import { useSceneStore } from '@/stores/scene'

/**
 * 手机底部导航（简洁贴底平栏）。
 *
 * 按需求移除了 Lucian #041 的「缺口 + 圆形浮起按钮」：蓝色半圆装饰、缺口遮罩、
 * 图标上浮导致白色图标看不清的问题都去掉了。现在是一条贴底的平栏，铺满宽度、
 * 选中项用主题色高亮，图标始终清晰可见。入口仍按场景区分：农场取带手机标签的菜单，
 * 牧场取牧场菜单。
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
</script>

<template>
  <nav class="notched-tabbar" aria-label="快捷导航">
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
  </nav>
</template>

<style scoped>
.notched-tabbar {
  flex-shrink: 0;
  width: 100%;
  background: var(--surface-1);
  border-top: 1px solid var(--surface-border);
  padding-bottom: env(safe-area-inset-bottom);
}
.notched-tabbar__tabs {
  display: flex;
  margin: 0;
  padding: 0;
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
  gap: 3px;
  padding: 8px 0 6px;
  color: var(--ui-subtle);
  text-decoration: none;
  -webkit-tap-highlight-color: transparent;
}
.notched-tabbar__tab:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -4px;
  border-radius: 12px;
}
.notched-tabbar__ic {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  font-size: 24px;
  line-height: 1;
}
.notched-tabbar__lab {
  max-width: 100%;
  overflow: hidden;
  font-size: var(--text-caption, 12px);
  font-weight: 600;
  line-height: 1.1;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.notched-tabbar__tab.is-active {
  color: var(--theme-primary);
}
</style>
