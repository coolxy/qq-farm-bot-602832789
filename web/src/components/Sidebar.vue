<script setup lang="ts">
import type { GameScene } from '@/stores/scene'
import { useDateFormat, useIntervalFn, useMediaQuery, useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import ThemeToggle from '@/components/ThemeToggle.vue'
import SceneSwitch from '@/components/ui/SceneSwitch.vue'
import { isMenuActive, menuLink, visibleMenuRoutes } from '@/router/menu'
import { isRanchMenuActive, ranchMenu } from '@/router/ranch-menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { SCENE_BRAND, useSceneStore } from '@/stores/scene'
import { useStatusStore } from '@/stores/status'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const appStore = useAppStore()
const sceneStore = useSceneStore()
const route = useRoute()
const router = useRouter()
const { currentAccount } = storeToRefs(accountStore)
const { status, realtimeConnected } = storeToRefs(statusStore)
const { sidebarOpen } = storeToRefs(appStore)
const { scene } = storeToRefs(sceneStore)

const systemConnected = ref(true)
const serverUptimeBase = ref(0)
const lastPingTime = ref(Date.now())
const now = useNow()
const formattedTime = useDateFormat(now, 'YYYY-MM-DD HH:mm:ss')

async function checkConnection() {
  try {
    const res = await api.get('/api/ping')
    systemConnected.value = true
    if (res.data.ok && res.data.data) {
      if (res.data.data.uptime) {
        serverUptimeBase.value = res.data.data.uptime
        lastPingTime.value = Date.now()
      }
    }
    const accountRef = currentAccount.value?.id || currentAccount.value?.uin
    if (accountRef) {
      statusStore.connectRealtime(String(accountRef))
    }
  }
  catch {
    systemConnected.value = false
  }
}

async function refreshStatusFallback() {
  if (realtimeConnected.value)
    return

  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  if (accountRef) {
    await statusStore.fetchStatus(String(accountRef))
  }
}

onMounted(() => {
  accountStore.fetchAccounts()
  checkConnection()
})

onBeforeUnmount(() => {
  statusStore.disconnectRealtime()
})

useIntervalFn(checkConnection, 30000)
useIntervalFn(() => {
  refreshStatusFallback()
  accountStore.fetchAccounts()
}, 10000)

watch(() => currentAccount.value?.id || currentAccount.value?.uin || '', () => {
  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  statusStore.connectRealtime(String(accountRef || ''))
  refreshStatusFallback()
}, { immediate: true })

const uptime = computed(() => {
  const diff = Math.floor(serverUptimeBase.value + (now.value.getTime() - lastPingTime.value) / 1000)
  const h = Math.floor(diff / 3600)
  const m = Math.floor((diff % 3600) / 60)
  const s = diff % 60
  return `${h}h ${m}m ${s}s`
})

const connectionStatus = computed(() => {
  if (!systemConnected.value) {
    return {
      text: '系统离线',
      color: 'bg-[var(--ui-danger)]',
      pulse: false,
    }
  }

  if (!currentAccount.value?.id) {
    return {
      text: '请添加账号',
      color: 'bg-[var(--surface-3)]',
      pulse: false,
    }
  }

  const isConnected = status.value?.connection?.connected
  if (isConnected) {
    return {
      text: '运行中',
      color: 'bg-[var(--ui-success)]',
      pulse: true,
    }
  }

  return {
    text: '未连接',
    color: 'bg-[var(--surface-3)]',
    pulse: false,
  }
})

/** 侧栏导航项：农场用 menuRoutes 的一份投影，牧场用 ranchMenu，两者结构对齐后共用同一份渲染。 */
interface NavItem {
  key: string
  to: ReturnType<typeof menuLink> | string
  label: string
  icon: string
  active: boolean
}

const farmItems = computed<NavItem[]>(() => visibleMenuRoutes().map(item => ({
  key: item.name,
  to: menuLink(item),
  label: item.label,
  icon: item.icon,
  active: isMenuActive(item, route.path),
})))

const ranchItems = computed<NavItem[]>(() => ranchMenu.map(item => ({
  key: item.name,
  to: item.path,
  label: item.label,
  icon: item.icon,
  active: isRanchMenuActive(item, route.path),
})))

const navItems = computed(() => (scene.value === 'ranch' ? ranchItems.value : farmItems.value))
const brand = computed(() => SCENE_BRAND[scene.value])

const SCENE_OPTIONS: Array<{ key: GameScene, label: string, icon: string }> = [
  { key: 'farm', label: '农场', icon: 'i-carbon-sprout' },
  { key: 'ranch', label: '牧场', icon: 'i-carbon-wheat' },
]

/**
 * 场景切换 = 换整套侧栏 + 跳到该场景的首页。
 * 只改 scene 不跳转会出现「侧栏已经是牧场菜单、页面还停在农场」的错位。
 */
function switchScene(option: GameScene) {
  if (scene.value === option)
    return
  sceneStore.select(option)
  void router.push(option === 'ranch' ? '/ranch' : '/')
}

const desktop = useMediaQuery('(min-width: 1024px)')
const sidebarElement = ref<HTMLElement | null>(null)

/** 侧栏折叠成图标栏（导航项换成 Lucian #417 样式后新增）。 */
const rail = ref(false)
const navElement = ref<HTMLElement | null>(null)

/** 把药丸对到当前选中项：读选中项的 offsetTop，滑动交给 CSS。 */
function syncPill() {
  const nav = navElement.value
  const pill = nav?.querySelector<HTMLElement>('.farm-nav-pill')
  const active = nav?.querySelector<HTMLElement>('.farm-nav-item.is-active')
  if (!pill || !active)
    return
  pill.style.setProperty('--py', `${active.offsetTop}px`)
}

function toggleRail() {
  rail.value = !rail.value
}

onMounted(() => {
  void nextTick(syncPill)
})
watch(() => route.path, () => {
  void nextTick(syncPill)
})
watch(navItems, () => {
  void nextTick(syncPill)
})
watch(rail, () => {
  void nextTick(syncPill)
})

function onDrawerKeydown(event: KeyboardEvent) {
  if (desktop.value || !sidebarOpen.value || event.key !== 'Tab')
    return
  const focusable = sidebarElement.value?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')
  if (!focusable?.length)
    return
  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  }
  else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

watch(sidebarOpen, async (open) => {
  if (open && !desktop.value) {
    await nextTick()
    sidebarElement.value?.querySelector<HTMLElement>('a[href], button:not([disabled])')?.focus()
  }
})
watch(desktop, () => appStore.closeSidebar())

/**
 * 面板版本号：构建期常量只作首屏兜底，拿到 `/api/version` 后以服务端为准。
 *
 * `__APP_VERSION_LABEL__` 是 vite `define` 烘焙进来的，只有 `pnpm build:web` 才会变；
 * 而提交钩子每次提交都会 bump 版本号。只显示构建常量的话，改完代码提交、后端也重启了，
 * 面板上还挂着旧版本号，看着像改动没生效——所以运行时再问一次服务端。
 */
const versionLabel = ref(__APP_VERSION_LABEL__)

async function loadVersionLabel() {
  try {
    const res = await api.get('/api/version')
    const label = String(res.data?.data?.label || '').trim()
    if (label)
      versionLabel.value = label
  }
  catch {
    // 服务暂时不可达就保持构建期常量，不要因此把版本号整行清空。
  }
}
onMounted(() => {
  void loadVersionLabel()
})

watch(
  () => route.path,
  () => {
    if (window.innerWidth < 1024)
      appStore.closeSidebar()
  },
)
</script>

<template>
  <aside
    id="farm-sidebar"
    ref="sidebarElement"
    class="farm-sidebar"
    :class="{ 'is-open': sidebarOpen, 'is-rail': rail }"
    :inert="!desktop && !sidebarOpen"
    :aria-hidden="!desktop && !sidebarOpen ? true : undefined"
    :role="!desktop && sidebarOpen ? 'dialog' : undefined"
    :aria-modal="!desktop && sidebarOpen ? true : undefined"
    aria-label="庄园导航"
    @keydown="onDrawerKeydown"
    @keydown.esc="appStore.closeSidebar"
  >
    <div class="farm-brand">
      <div class="farm-brand-logo">
        <img src="/icon.png" alt="" aria-hidden="true">
      </div>
      <div class="min-w-0 flex-1">
        <div class="farm-brand-title">
          {{ brand.title }}
        </div>
        <div class="farm-brand-caption">
          {{ brand.subtitle }}
        </div>
      </div>
    </div>

    <div class="farm-brand-divider" aria-hidden="true" />

    <!-- 场景开关：农场 / 牧场各有一套侧栏与页面，这里切的是整个应用的浏览场景。 -->
    <div class="farm-scene-slot">
      <SceneSwitch :model-value="scene" :options="SCENE_OPTIONS" :vertical="rail" @update:model-value="switchScene" />
    </div>

    <nav ref="navElement" class="farm-navigation" aria-label="主导航">
      <span class="farm-nav-pill" aria-hidden="true" />
      <RouterLink
        v-for="item in navItems"
        :key="item.key"
        :to="item.to"
        class="farm-nav-item"
        :class="{ 'is-active': item.active }"
        :aria-current="item.active ? 'page' : undefined"
        :title="rail ? item.label : undefined"
        @click="appStore.closeSidebar"
      >
        <span :class="item.icon" class="farm-nav-icon" aria-hidden="true" />
        <span class="farm-nav-label min-w-0 flex-1 truncate">{{ item.label }}</span>
      </RouterLink>
    </nav>

    <button
      v-glide-tooltip="rail ? '展开侧栏' : '折叠侧栏'"
      type="button"
      class="farm-nav-toggle"
      :aria-expanded="!rail"
      aria-controls="farm-sidebar"
      :aria-label="rail ? '展开侧栏' : '折叠侧栏'"
      @click="toggleRail"
    >
      <span class="i-carbon-chevron-left" aria-hidden="true" />
    </button>

    <div class="farm-sidebar-footer">
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="flex items-center gap-2">
          <span class="h-2 w-2 rounded-full" :class="[connectionStatus.color, { 'animate-pulse': connectionStatus.pulse }]" />
          {{ connectionStatus.text }}
        </span>
        <span class="text-xs text-[var(--muted-text)] tabular-nums">{{ uptime }}</span>
      </div>
      <div class="mt-3 flex items-center justify-between gap-1">
        <span class="text-[11px] text-[var(--muted-text)] tabular-nums">{{ formattedTime }}</span>
        <ThemeToggle />
      </div>
      <div class="mt-2 flex items-center justify-between text-[11px] text-[var(--muted-text)]">
        <span>{{ versionLabel }}</span>
        <a href="https://github.com/602832789/qq-farm-bot" target="_blank" rel="noopener noreferrer" aria-label="打开 GitHub 项目主页">GitHub ↗</a>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.farm-sidebar {
  position: fixed;
  /* 顶部与底部一致：四周留 12px，整块做圆角悬浮板，不再贴窗口顶边 */
  inset: 12px auto 12px 12px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  width: min(272px, 90vw);
  /* 高度交给 top / bottom 两条 inset 决定（各 12px），
     这样底部留白与顶部严格对称，不再依赖 dvh 计算导致底部贴边。 */
  height: auto;
  /* 顶部/底部内边距一致，底部再加一点，让页脚与圆角之间留出和顶部品牌区等同的空隙 */
  padding: 16px 12px 20px;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: var(--surface-1);
  box-shadow: var(--glass-edge), var(--glass-shadow);
  -webkit-backdrop-filter: var(--glass-blur);
  backdrop-filter: var(--glass-blur);
  transform: translateX(-100%);
  transition: transform 180ms ease;
}
.farm-sidebar.is-open {
  transform: translateX(0);
}
.farm-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 4px 4px 12px;
}
.farm-brand-logo {
  width: 40px;
  height: 40px;
  flex: none;
  overflow: hidden;
  border-radius: 14px;
}
.farm-brand-logo img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.farm-brand-title {
  color: var(--theme-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 750;
  letter-spacing: 0;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.farm-brand-caption {
  margin-top: 2px;
  color: var(--muted-text);
  /* 原 9px 低于 HIG 的 11px 最小号，抬到 caption 档；用字距而非缩小字号来保持克制 */
  font-size: var(--text-caption, 12px);
  letter-spacing: 0.08em;
  opacity: 0.8;
  /* 场景英文副标题必须单行：QQ RANCH ASSISTANT 比 FARM 长，
     换行会把品牌区撑高，导致农场/牧场左上角高度不一致。 */
  white-space: nowrap;
}
.farm-brand-divider {
  height: 1px;
  flex: none;
  margin: 0 4px 8px;
  background: linear-gradient(90deg, color-mix(in srgb, var(--theme-primary) 30%, transparent), transparent);
}
.farm-scene-slot {
  margin: 0 4px 12px;
}
.farm-navigation {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 2px 4px;
}
/* 选中态药丸：绝对定位在导航里，靠 --py 滑到当前项（#417 的做法）。 */
.farm-nav-pill {
  position: absolute;
  left: 2px;
  right: 2px;
  top: 0;
  height: 44px;
  border-radius: 11px;
  /* 浅强调底，不再叠内描边与高光 */
  background: color-mix(in srgb, var(--theme-primary) 11%, transparent);
  box-shadow: none;
  transform: translateY(var(--py, 0px));
  transition: transform 0.55s cubic-bezier(0.3, 1.45, 0.5, 1);
  pointer-events: none;
}
.farm-nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 44px;
  margin-bottom: 2px;
  padding: 0 10px 0 13px;
  border: 0;
  border-radius: 11px;
  color: var(--ui-subtle);
  font-size: var(--text-subhead, 15px);
  font-weight: 500;
  transition:
    color 0.2s,
    background-color 0.2s;
}
.farm-nav-item:hover {
  color: var(--theme-text);
  background: color-mix(in srgb, var(--theme-text) 5%, transparent);
}
.farm-nav-icon {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  flex: none;
  font-size: var(--text-title, 20px);
  transition:
    color 0.2s,
    transform 0.45s cubic-bezier(0.34, 1.45, 0.64, 1);
}
.farm-nav-item:active .farm-nav-icon {
  transform: scale(0.85);
}
.farm-nav-item.is-active {
  color: var(--theme-text);
  /* 底色由 .farm-nav-pill 统一画，这里只加字重，避免双重叠色 */
  font-weight: 600;
}
.farm-nav-item.is-active .farm-nav-icon {
  color: var(--theme-primary);
}
.farm-nav-toggle {
  position: absolute;
  right: -12px;
  top: 96px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 50%;
  background: var(--surface-1);
  box-shadow:
    0 0 0 1px var(--surface-border-strong),
    0 2px 6px -2px rgba(31, 45, 90, 0.3);
  color: var(--muted-text);
  transition:
    transform 0.5s cubic-bezier(0.3, 1.6, 0.5, 1),
    color 0.2s;
}
.farm-nav-toggle:hover {
  color: var(--theme-text);
  transform: scale(1.12);
}
.farm-nav-toggle > span {
  transition: transform 0.55s cubic-bezier(0.3, 1.6, 0.5, 1);
}
/* 折叠成图标栏：只留图标，宽度收到 64px。 */
.farm-sidebar.is-rail {
  width: 64px;
  padding: 16px 8px;
}
.farm-sidebar.is-rail .farm-brand > div:not(.farm-brand-logo),
.farm-sidebar.is-rail .farm-brand-divider,
.farm-sidebar.is-rail .farm-nav-label,
.farm-sidebar.is-rail .farm-sidebar-footer {
  display: none;
}
.farm-sidebar.is-rail .farm-nav-item {
  justify-content: center;
  padding: 0;
}
.farm-sidebar.is-rail .farm-nav-toggle > span {
  transform: rotate(180deg);
}
.farm-sidebar-footer {
  position: relative;
  flex: none;
  margin-top: 10px;
  padding: 12px 8px 0;
  border-top: 1px solid var(--surface-border);
}
/* 移动端是抽屉模式：抽屉收起时这个折叠箭头只会从侧栏右侧探出，成了多余的悬浮小圆点，隐藏掉。 */
@media (max-width: 1023px) {
  .farm-nav-toggle {
    display: none;
  }
}
@media (min-width: 1024px) {
  .farm-sidebar {
    position: relative;
    /* 桌面端回到文档流：必须清掉移动端的 fixed inset，否则 top:12 会和 margin:12
       叠加、height:calc(100%-24px) 再叠 margin-bottom，整块超出 shell 被裁掉，
       底部留白就消失了。清掉后由 margin 统一给上下各 12px。 */
    inset: auto;
    z-index: 35;
    flex-shrink: 0;
    width: 240px;
    height: calc(100% - 24px);
    margin: 12px 0 12px 12px;
    transform: none;
  }
}
</style>
