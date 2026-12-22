<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Sidebar from '@/components/Sidebar.vue'
import TopAccountMenu from '@/components/TopAccountMenu.vue'
import NotchedTabBar from '@/components/ui/NotchedTabBar.vue'
import SceneSwitch from '@/components/ui/SceneSwitch.vue'
import { useAccountSwitchScrollPreserve } from '@/composables/useAccountSwitchScroll'
import { matchMenu, menuGroups } from '@/router/menu'
import { matchRanchMenu } from '@/router/ranch-menu'
import { useAppStore } from '@/stores/app'
import { useSceneStore } from '@/stores/scene'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const appStore = useAppStore()
const sceneStore = useSceneStore()
const userStore = useUserStore()
const route = useRoute()
const router = useRouter()
// 布局级常驻：切换账号后保持当前页面与滚动位置，所有页面统一生效
useAccountSwitchScrollPreserve()
const { sidebarOpen, activityDetailOpen } = storeToRefs(appStore)
const desktop = useMediaQuery('(min-width: 1024px)')
const loggingOut = ref(false)
let drawerTrigger: HTMLElement | null = null

const currentMenu = computed(() => (sceneStore.scene === 'ranch' ? matchRanchMenu(route.path) : matchMenu(route.path)))
const currentGroup = computed(() => {
  if (sceneStore.scene === 'ranch')
    return '我的牧场'
  const item = currentMenu.value
  const group = item && 'group' in item ? item.group : undefined
  return menuGroups.find(entry => entry.key === group)?.label || '我的庄园'
})
const currentLabel = computed(() => {
  const item = currentMenu.value
  if (!item)
    return '农场'
  return ('navLabel' in item && item.navLabel) || item.label
})
// 手机顶部：农场/牧场分段切换（与侧栏同一份 sceneStore，切场景即换整套页面）。
const SCENE_OPTIONS: Array<{ key: 'farm' | 'ranch', label: string, icon: string }> = [
  { key: 'farm', label: '农场', icon: 'i-carbon-sprout' },
  { key: 'ranch', label: '牧场', icon: 'i-carbon-wheat' },
]

function switchScene(key: 'farm' | 'ranch') {
  if (sceneStore.scene === key)
    return
  sceneStore.select(key)
  router.push(key === 'ranch' ? '/ranch' : '/')
}
// 路由是场景的真值来源：直接点菜单进「牧场」也要把开关切过去，
// 否则会出现「页面已经在牧场、侧栏还写着农场」的矛盾状态。
// 设置页两个场景共用，停在设置页时保持进来时的场景，不强行切回农场。
watch(() => route.path, (path) => {
  if (path === '/settings')
    return
  sceneStore.setScene(path.startsWith('/ranch') ? 'ranch' : 'farm')
}, { immediate: true })
// 活动详情自带标题栏并要求撑满内容区，这时把滚动交给活动自己的外壳。
// 农场 `/activity` 与牧场 `/ranch/activity` 是两套路由、同一个活动详情组件。
// 只认 `activity-center` 会让牧场进来的详情页拿不到 is-activity-detail：
// 外层仍是普通滚动容器，而页面内部的 `.muge-content` / `.yshf-view` 又各自
// `overflow-y:auto + overscroll-behavior:contain`，结果整页滑不动。
const activityDetail = computed(() =>
  (route.name === 'activity-center' || route.name === 'ranch-activity') && activityDetailOpen.value,
)

watch(sidebarOpen, async (open) => {
  if (open && !desktop.value) {
    drawerTrigger = document.activeElement as HTMLElement | null
  }
  else if (!open && !desktop.value) {
    await nextTick()
    drawerTrigger?.focus()
  }
})

async function logout() {
  if (loggingOut.value)
    return
  loggingOut.value = true
  try {
    await userStore.logout()
    await router.push('/login')
  }
  catch {
    useToastStore().error('退出失败，请重试')
  }
  finally {
    loggingOut.value = false
  }
}
</script>

<template>
  <div class="farm-shell">
    <a href="#farm-page-content" class="farm-skip-link">跳到页面内容</a>
    <button v-if="sidebarOpen && !desktop" type="button" class="farm-drawer-overlay" tabindex="-1" aria-label="关闭导航" @click="appStore.closeSidebar" />
    <Sidebar />
    <div class="farm-workspace" :inert="sidebarOpen && !desktop">
      <header class="farm-topbar">
        <!-- 手机端：农场/牧场分段 + 账号头像（复刻 App 顶栏） -->
        <div class="farm-topbar-mobile lg:hidden">
          <button type="button" aria-label="打开导航" :aria-expanded="sidebarOpen" aria-controls="farm-sidebar" class="farm-icon-button farm-topbar-mobile__menu" @click="appStore.openSidebar">
            <span class="i-carbon-menu" aria-hidden="true" />
          </button>
          <SceneSwitch :model-value="sceneStore.scene" :options="SCENE_OPTIONS" compact @update:model-value="switchScene" />
          <div class="mob-account">
            <TopAccountMenu />
          </div>
        </div>

        <!-- 桌面端：面包屑 + 账号菜单 + 退出验证 -->
        <div class="farm-topbar-desktop hidden w-full items-center justify-between gap-3 lg:flex">
          <div class="farm-breadcrumb">
            <span v-if="currentMenu" class="farm-page-icon" aria-hidden="true"><span :class="currentMenu.icon" /></span>
            <span>{{ currentGroup }}</span><span class="opacity-40" aria-hidden="true">/</span>
            <strong>{{ currentLabel }}</strong>
          </div>
          <div class="farm-topbar-actions">
            <TopAccountMenu />
            <button v-glide-tooltip="loggingOut ? '正在退出' : '退出验证'" class="farm-icon-button" type="button" aria-label="退出验证" :disabled="loggingOut" @click="logout">
              <span :class="loggingOut ? 'i-svg-spinners-ring-resize' : 'i-carbon-logout'" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      <main id="farm-page-content" class="farm-page-content" :class="{ 'is-activity-detail': activityDetail }" tabindex="-1">
        <RouterView v-slot="{ Component, route: pageRoute }">
          <component :is="Component" :key="pageRoute.path" class="farm-page" />
        </RouterView>
      </main>
      <NotchedTabBar />
    </div>
  </div>
</template>

<style scoped>
.farm-shell {
  position: fixed;
  inset: 0;
  display: flex;
  width: 100%;
  height: 100dvh;
  overflow: clip;
}
.farm-workspace {
  display: flex;
  flex: 1;
  min-width: 0;
  height: 100%;
  flex-direction: column;
}
.farm-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 56px;
  padding: 6px 20px;
  flex-shrink: 0;
  /* 顶栏用一条细分隔线，不再靠背景色或阴影区分 */
  border-bottom: 1px solid var(--surface-border);
  background: transparent;
  position: relative;
  z-index: 30;
}
.farm-breadcrumb {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  font-size: var(--text-footnote, 13px);
  color: var(--muted-text);
}
.farm-page-icon {
  display: inline-grid;
  width: 30px;
  height: 30px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
  font-size: var(--text-title, 20px);
}
.farm-breadcrumb strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--theme-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
}
.farm-topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.farm-icon-button {
  display: inline-grid;
  width: 38px;
  height: 38px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 999px;
  color: var(--muted-text);
  background: var(--surface-3);
  font-size: var(--text-title, 20px);
  transition:
    color 150ms,
    background 150ms;
}
.farm-icon-button:hover {
  color: var(--theme-primary);
  background: var(--surface-2);
}
.farm-icon-button:disabled {
  opacity: 0.55;
}
.farm-page-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--page-pad-y) var(--page-pad-x) calc(var(--page-pad-y) + 8px);
  scroll-padding-top: 16px;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
}
.farm-page-content:focus {
  outline: none;
}
.farm-page-content.is-activity-detail {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: 16px;
}
.farm-page-content.is-activity-detail > :deep(*) {
  flex: 1;
  min-height: 0;
}
.notched-tabbar {
  display: none;
}
.farm-drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgba(9, 19, 31, 0.55);
}
.farm-skip-link {
  position: fixed;
  top: -100px;
  left: 16px;
  z-index: 80;
  padding: 12px 18px;
  border-radius: 10px;
  background: var(--surface-1);
  color: var(--theme-primary);
}
.farm-skip-link:focus {
  top: 10px;
}
@media (min-width: 1800px) {
  .farm-page-content {
    padding-inline: max(var(--page-pad-x), calc((100vw - 1850px) / 2));
  }
}
@media (max-width: 1023px) {
  .farm-topbar {
    min-height: 58px;
    padding: 4px 10px;
    gap: 4px;
  }
  /* 手机顶栏：菜单 + 农场/牧场分段 + 账号胶囊（复刻 App） */
  .farm-topbar-mobile {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
  }
  .farm-topbar-mobile__menu {
    flex: none;
  }
  .mob-account {
    min-width: 0;
    margin-left: auto;
  }
  /* 账号入口只剩头像按钮，尺寸与左侧菜单按钮一致，不需要再覆盖。 */
  .farm-page-content {
    padding: 16px 16px 22px;
  }
  /* 底部导航：悬浮玻璃胶囊，当前项用主题淡色。 */
}
@media (max-width: 639px) {
  .farm-topbar {
    padding-inline: 10px;
  }
  .farm-topbar-actions {
    gap: 2px;
  }
  .farm-topbar-actions .farm-icon-button {
    width: 34px;
    height: 34px;
    font-size: var(--text-headline, 17px);
  }
  .farm-breadcrumb strong {
    max-width: 84px;
    font-size: var(--text-footnote, 13px);
  }
  .farm-page-content {
    padding: 16px 14px 22px;
  }
  /* 手机端才显示底部导航；桌面端由上面的 .notched-tabbar 规则隐藏。 */
  .notched-tabbar {
    display: block;
  }
}
</style>
