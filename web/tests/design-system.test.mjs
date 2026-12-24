// 设计系统守卫：八套主题、游戏化令牌、插画着色、基础组件不依赖 naive-ui、
// 药丸页签，以及页面 chrome 不再残留农场绿硬编码。
// 这些是「看起来是一套设计」的硬约束，改设计系统时必须同步改这里的断言。
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

import test from 'node:test'

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const theme = read('src/utils/theme.ts')
const store = read('src/stores/app.ts')
const html = read('index.html')
const design = read('src/styles/evolution-design.css')
const game = read('src/styles/game-design.css')
const glass = read('src/styles/liquid-glass.css')
const main = read('src/main.ts')
const personal = read('src/views/Personal.vue')
const pet = read('src/views/Pet.vue')
const settings = read('src/views/Settings.vue')
const sidebar = read('src/components/Sidebar.vue')
const accountMenu = read('src/components/TopAccountMenu.vue')
const themeToggle = read('src/components/ThemeToggle.vue')
const pageTabs = read('src/components/PageTabs.vue')
const sceneSwitch = read('src/components/ui/SceneSwitch.vue')
const baseSwitch = read('src/components/ui/BaseSwitch.vue')
const baseCheckbox = read('src/components/ui/BaseCheckbox.vue')
const baseRadio = read('src/components/ui/BaseRadio.vue')
const baseSelect = read('src/components/ui/BaseSelect.vue')
const toast = read('src/components/ToastContainer.vue')
const runLogCard = read('src/components/RunLogCard.vue')
const illustration = read('src/components/ui/GameIllustration.vue')
const emptyState = read('src/components/ui/EmptyState.vue')
const header = read('src/components/ui/FarmPageHeader.vue')
const layout = read('src/layouts/DefaultLayout.vue')
const login = read('src/views/Login.vue')
const dashboard = read('src/views/Dashboard.vue')
const friends = read('src/views/Friends.vue')
const gameMall = read('src/views/GameMall.vue')
const illustrated = read('src/views/Illustrated.vue')
const analytics = read('src/views/Analytics.vue')
const ranch = read('src/views/Ranch.vue')
const farmScene = read('src/components/FarmScene.vue')
const ranchPanel = read('src/components/ranch/RanchPanel.vue')
const farmLandCard = read('src/components/FarmLandCard.vue')
const ranchAnimalCard = read('src/components/ranch/RanchAnimalCard.vue')
const activityCenter = read('src/views/ActivityCenter.vue')
const activityDirectory = read('src/views/activity-center/ActivityDirectoryPage.vue')
const activityHeader = read('src/components/activity/ActivityHeader.vue')
const solarCalendar = read('src/views/SolarCalendar.vue')
const configManage = read('src/views/ConfigManage.vue')
const baseComponents = {
  BaseButton: read('src/components/ui/BaseButton.vue'),
  BaseInput: read('src/components/ui/BaseInput.vue'),
  BaseSelect: read('src/components/ui/BaseSelect.vue'),
  BaseSwitch: read('src/components/ui/BaseSwitch.vue'),
  BaseTextarea: read('src/components/ui/BaseTextarea.vue'),
}

const THEME_KEYS = [
  'light-blue',
  'light-green',
  'light-pink',
  'dark-blue',
  'dark-purple',
  'dark-teal',
  'dark-orange',
  'dark-red',
]

// 旧版农场绿：一旦重新出现在页面 chrome 上，就说明设计风格又漂回去了。
const FARM_GREEN = /#edf3e4|#e0e9d4|#f4f7ec|#e6efd8|#438d63|#cfe8f9|#dcedc8|#81c784|rgba\(67, ?141, ?99/i

function illustrations() {
  const dir = new URL('../src/assets/illustrations/', import.meta.url)
  return readdirSync(dir)
    .filter(name => name.endsWith('.svg'))
    .map(name => ({ name, source: readFileSync(new URL(name, dir), 'utf8') }))
}

function collectSourceFiles(dir = new URL('../src/', import.meta.url), acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir)
    if (entry.isDirectory())
      collectSourceFiles(full, acc)
    else if (/\.(?:vue|css|ts)$/.test(entry.name))
      acc.push(full)
  }
  return acc
}

/** 与 evolution 逐字锁定的文件：有对照测试钉住，保留上游原样的调色板类。 */
const FROZEN_FILES = new Set([
  'components/DailyEarnings.vue',
  'components/SessionRuntimeStatus.vue',
  'components/overview/ResourceBalances.vue',
  'components/settings/HarvestLinkSettings.vue',
  'components/ranch/RanchPanel.vue',
  'components/ranch/RanchStats.vue',
  'components/ranch/RanchAutomationSettings.vue',
  'views/RanchOverview.vue',
  'components/pet/travel/TravelPanel.vue',
  'components/pet/travel/TravelAtlas.vue',
  'components/pet/travel/TravelParty.vue',
  'components/pet/travel/TravelPostcards.vue',
  'components/activity/ActivityCenterHeader.vue',
  'components/activity/GameUpdatePanel.vue',
  'components/activity/PetTravelPanel.vue',
  'components/activity/QingmeiActivityPanel.vue',
  'components/activity/TravelAtlas.vue',
  'components/activity/TravelParty.vue',
  'components/activity/TravelPostcards.vue',
  'components/ranch/RanchAlbum.vue',
  'views/Activity.vue',
  'components/friends/FriendItems.vue',
])

const PALETTE_UTIL_RE = /(?:[a-z-]+:)*(?:text|bg|border|ring|divide|from|to|via|fill|stroke)-(?:gray|slate|zinc|neutral|stone|green|emerald|red|rose|amber|yellow|orange|blue|sky|indigo|violet|purple|pink|teal|cyan|lime|fuchsia)-\d{2,3}(?:\/\d{1,3})?/g
const SRC_ROOT = new URL('../src/', import.meta.url)

/**
 * 已知「用了但源码里没有定义」的令牌：
 * - Naive UI 运行时注入的内部变量；
 * - 由脚本或内联 style 动态写入的变量（扫描只看静态定义）；
 * - `var(--chuanshu-${x})` 这类动态拼接被正则截断出的前缀。
 * 新增名字必须先给定义，确实是动态写入的再登记到这里。
 */
const ALLOWED_UNDEFINED_TOKENS = [
  '--chuanshu-',
  '--n-border-color',
  '--n-text-color-2',
  '--n-text-color-3',
  '--ov-exp-from',
  '--ov-exp-to',
  '--page-pad',
  '--panel-pad',
  '--panel-sticky-bg',
  '--run-log-mobile-height',
  '--sticky-top',
  '--text-primary',
  '--text-secondary',
]

test('八套主题，默认晴空蓝', () => {
  assert.match(theme, /export const THEME_KEY = 'ui_theme'/)
  assert.match(theme, /export const DEFAULT_THEME = 'light-blue'/)
  assert.match(theme, /'light-blue': \{ name: '晴空蓝', isDark: false, bg: '#f4f7fb'/)
  for (const key of THEME_KEYS)
    assert.match(theme, new RegExp(`'${key}':`), `主题定义缺少 ${key}`)
})

test('首屏脚本按 ui_theme 上色，并兼容旧 theme_mode', () => {
  for (const key of THEME_KEYS)
    assert.match(html, new RegExp(`'${key}':`), `首屏脚本缺少 ${key}`)
  assert.match(html, /localStorage\.getItem\('ui_theme'\)/)
  assert.match(html, /localStorage\.getItem\('theme_mode'\)/)
  assert.match(html, /meta\[name="theme-color"\]/)
  assert.match(html, /<meta name="theme-color" content="#f4f7fb" \/>/)
})

test('首屏脚本认识 auto 档位，且配对表与 theme.ts 一致', () => {
  // 首帧和 main.ts 的 resolveInitialTheme() 必须同口径：只认 ui_theme 会在
  // 「跟随系统」下先闪一帧浅色，这正是这次要杜绝的体验。
  assert.match(html, /localStorage\.getItem\('ui_theme_mode'\) === 'auto'/)
  assert.match(html, /localStorage\.getItem\('ui_theme_light'\)/)
  assert.match(html, /localStorage\.getItem\('ui_theme_dark'\)/)
  assert.match(html, /prefers-color-scheme: dark/)

  // 从 theme.ts 抽出 pairedTheme 的真值表，和 index.html 里的表逐项比对，
  // 避免两边各写一份、改了一边忘另一边。
  const fnBody = theme.slice(theme.indexOf('export function pairedTheme'))
  const tsPairs = {}
  for (const m of fnBody.matchAll(/'([a-z-]+)': '([a-z-]+)'/g))
    tsPairs[m[1]] = m[2]
  const htmlBody = html.slice(html.indexOf('var pairs = {'))
  const htmlPairs = {}
  for (const m of htmlBody.slice(0, htmlBody.indexOf('}')).matchAll(/'([a-z-]+)': '([a-z-]+)'/g))
    htmlPairs[m[1]] = m[2]

  assert.deepEqual(htmlPairs, tsPairs, '首屏配对表必须与 theme.ts 的 pairedTheme 完全一致')
})

test('主题 store 接主题系统，并守住服务端回包', () => {
  assert.match(store, /from '@\/utils\/theme'/)
  assert.match(store, /createRequestGuard\(\)/)
  assert.match(store, /const ticket = themeGuard\.next\(\)/)
  assert.match(store, /!themeGuard\.isStale\(ticket\)/)
  // 旧 light / dark 账号设置映射到蓝色主题，老用户不会被甩回旧绿色。
  assert.match(store, /stored === 'dark' \? 'dark-blue' : stored === 'light' \? 'light-blue' : null/)
  // 本地后端没有登录页品牌接口，store 不应再去请求它。
  assert.doesNotMatch(store, /login-links/)
})

test('设计令牌：液态玻璃的圆角与材质，描边与按压已停用', () => {
  assert.match(glass, /--ui-radius-card: 28px/)
  assert.match(glass, /--ui-radius-control: 18px/)
  // 墨线与按压整体停用：页面里引用这些令牌的规则自动变平。
  assert.match(glass, /--game-stroke-width: 0/)
  assert.match(glass, /--game-press-shadow: none/)
  for (const token of ['--glass-fill', '--glass-edge', '--glass-blur', '--glass-shadow', '--tone-blue'])
    assert.match(glass, new RegExp(`${token}:`), `缺少令牌 ${token}`)
  // 农场全屏背景保持关闭：插画只出现在空态，不铺满整页。
  assert.match(design, /\.app-shell::before \{\s*display: none !important;/)
  // 设计层必须按顺序导入：旧样式 → evolution 令牌 → 游戏化层 → 液态玻璃层。
  const styleIndex = main.indexOf(`'./style.css'`)
  const designIndex = main.indexOf(`'./styles/evolution-design.css'`)
  const gameIndex = main.indexOf(`'./styles/game-design.css'`)
  const glassIndex = main.indexOf(`'./styles/liquid-glass.css'`)
  assert.ok(styleIndex >= 0 && designIndex > styleIndex && gameIndex > designIndex && glassIndex > gameIndex, '设计层必须按顺序导入')
})

test('插画只用 CSS 变量着色，且不带 id', () => {
  const files = illustrations()
  assert.ok(files.length >= 16, `插画数量不足：${files.length}`)
  for (const { name, source } of files) {
    assert.doesNotMatch(source, /\sid=/, `${name} 不能带 id（内联多份会撞名）`)
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}|rgba\(/, `${name} 不能写死颜色`)
    assert.match(source, /var\(--/, `${name} 必须用 CSS 变量着色`)
  }
  assert.match(illustration, /import\.meta\.glob\('\.\.\/\.\.\/assets\/illustrations\/\*\.svg'/)
  assert.match(illustration, /query: '\?raw'/)
  assert.match(emptyState, /<GameIllustration/)
})

test('页签统一成胶囊：页面页签换成 Lucian #039 药丸', () => {
  // 页面页签：药丸是主题色滑块，标签在药丸上变白；分段控件与个人页仍是玻璃胶囊。
  assert.match(pageTabs, /\.page-tabs__pill \{[\s\S]{0,320}background: var\(--theme-primary\)/)
  assert.match(pageTabs, /\.page-tabs__tab\[aria-selected='true'\] \{[\s\S]{0,120}color: var\(--theme-on-primary\)/)
  assert.match(glass, /\.segmented-item\[aria-pressed='true'\][\s\S]{0,200}background: var\(--glass-fill-strong\)/)
  assert.match(personal, /\.personal-tab\.is-active \{[\s\S]{0,200}background: var\(--glass-fill-strong\)/)
  // 五个页面与宠物页都走同一个页签组件，不再各自画页签。
  for (const source of [analytics, friends, gameMall, illustrated, ranch, pet]) {
    assert.match(source, /<PageTabs\b[\s\S]{0,120}:tabs="pageTabs"/)
    assert.doesNotMatch(source, /NTab\b/)
  }
  assert.doesNotMatch(glass, /\.page-tabs \.n-tabs-tab/)
})

test('外壳与页头走液态玻璃令牌', () => {
  // 侧栏：四边统一留 12px 的圆角悬浮玻璃板（顶部与底部一致），选中项是玻璃胶囊。
  assert.match(sidebar, /border: 1px solid var\(--glass-border\)/)
  assert.match(sidebar, /backdrop-filter: var\(--glass-blur\)/)
  assert.match(sidebar, /inset: 12px auto 12px 12px/)
  assert.match(sidebar, /margin: 12px 0 12px 12px/)
  assert.match(sidebar, /border-radius: var\(--ui-radius-card\)/)
  // 导航项换成 Lucian #417 样式：药丸滑块 + 强调色图标，可折叠成图标栏。
  assert.match(sidebar, /\.farm-nav-pill \{[\s\S]{0,240}transform: translateY\(var\(--py/)
  assert.match(sidebar, /\.farm-nav-item\.is-active \.farm-nav-icon \{[\s\S]{0,120}color: var\(--theme-primary\)/)
  assert.match(sidebar, /\.farm-sidebar\.is-rail \{/)
  // 顶栏透明、页面容器留白不变。
  assert.match(layout, /background: transparent/)
  assert.match(layout, /padding: var\(--page-pad-y\) var\(--page-pad-x\)/)
  // 页头不再挂插画牌匾，只保留标题、描述与操作区。
  assert.doesNotMatch(header, /GameIllustration/)
  assert.match(header, /\.farm-page-header--scene \{[\s\S]{0,240}background: var\(--surface-1\)/)
  assert.doesNotMatch(personal, /art="scene-farm"/)
  assert.doesNotMatch(pet, /art="scene-ranch"/)
})

test('右上角账号切换换成 Lucian #408：头像按钮 + 从头像弹出的面板', () => {
  // 触发器只剩头像按钮与状态圆点，名称、平台、uin 收进悬停提示。
  assert.match(accountMenu, /class="account-avatar-button"/)
  assert.match(accountMenu, /aria-label="选择和管理账号"/)
  assert.match(accountMenu, /class="account-status-dot"/)
  assert.match(accountMenu, /:title="[^"]*triggerTitle"/)
  assert.doesNotMatch(accountMenu, /top-account-trigger|top-account-subtitle/)
  assert.doesNotMatch(layout, /top-account-trigger/)
  // 面板从头像弹出：缩放原点与小箭头都对准头像中心。
  assert.match(accountMenu, /transform-origin: var\(--menu-origin-x/)
  assert.match(accountMenu, /\.account-menu-enter-from \{[\s\S]{0,80}transform: scale\(0\.16\)/)
  // 功能不丢：切号、改备注、添加账号、管理账号都还在。
  assert.match(accountMenu, /@click="selectAccount\(acc\)"/)
  assert.match(accountMenu, /@click\.stop="openRemarkModal\(acc\)"/)
  assert.match(accountMenu, /@click="openAddAccount"/)
  assert.match(accountMenu, /to="\/settings"/)
})

test('基础控件换成 Lucian：场景切换 #416、选择控件 #433、下拉 #031', () => {
  // 场景切换：全胶囊造型不变，滑块两端一快一慢；侧栏与手机顶栏走同一个组件。
  assert.match(sceneSwitch, /border-radius: 999px/)
  assert.match(sceneSwitch, /transition:[\t\v\f\r \xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\n\s*top var\(--tt, 0s\)[\s\S]{0,260}left var\(--tl, 0s\)/)
  assert.match(sidebar, /<SceneSwitch :model-value="scene" :options="SCENE_OPTIONS" :vertical="rail"/)
  assert.match(layout, /<SceneSwitch :model-value="sceneStore\.scene" :options="SCENE_OPTIONS" compact/)
  assert.doesNotMatch(sidebar, /farm-scene-option/)
  assert.doesNotMatch(layout, /mob-scene-option/)

  // 选择控件：开关 44×26、按压时滑块拉伸；复选框的勾是画出来的；单选圆点弹出。
  assert.match(baseSwitch, /width: 44px;[\t\v\f\r \xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\n\s*height: 26px;/)
  assert.match(baseSwitch, /\.is-press \.base-switch-rail::after \{[\t\v\f\r \xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\n\s*width: 26px;/)
  assert.match(baseCheckbox, /stroke-dashoffset: 22/)
  assert.match(baseRadio, /transform: scale\(1\)/)

  // 下拉：触发器沿用输入框圆角，列表从下方长出来，高亮条跟着方向键走。
  assert.match(baseSelect, /border-radius: var\(--ui-radius-control\)/)
  assert.match(baseSelect, /transform: translateY\(-6px\) scaleY\(0\.92\)/)
  assert.match(baseSelect, /aria-activedescendant/)
})

test('表面轻透明：玻璃令牌保留内容和主题之间的层次，不退回灰色实底', () => {
  // 亮色表面带少量透明度和背景模糊，主题色只做极淡着色。
  assert.match(glass, /--glass-fill: color-mix\(in srgb, #ffffff 92%, transparent\);/)
  assert.match(glass, /--glass-fill-strong: color-mix\(in srgb, #ffffff 96%, transparent\);/)
  assert.match(glass, /--glass-blur: blur\(18px\) saturate\(1\.16\);/)
  assert.match(glass, /--surface-3: color-mix\(in srgb, var\(--theme-primary\) 6%, var\(--glass-fill\)\);/)
  assert.match(glass, /\.dark \{[\s\S]{0,500}--glass-fill: color-mix\(in srgb, color-mix\(in srgb, #ffffff 8%, #0b0d14\) 92%, transparent\);/)
  assert.match(glass, /\.dark \{[\s\S]{0,800}--glass-fill-strong: color-mix\(in srgb, color-mix\(in srgb, #ffffff 14%, #0b0d14\) 96%, transparent\);/)
  // 重复卡片只保留轻透明，模糊留给侧栏 / 下拉 / 通知这些浮层，避免滚动掉帧。
  assert.match(glass, /\.ui-card,[\s\S]{0,700}backdrop-filter: none;/)
  // 外壳里不再写死背景模糊。
  assert.doesNotMatch(layout, /backdrop-filter: blur\(6px\)/)
  assert.doesNotMatch(accountMenu, /backdrop-filter: blur\(4px\)/)
  assert.doesNotMatch(baseSelect, /backdrop-filter: blur\(20px\)/)
})

test('本轮本地版细节：登录无感叹号、下拉可换行、日志铺满、通知在右上角', () => {
  assert.doesNotMatch(login, /error-message[\s\S]{0,180}i-carbon-warning-alt/)
  assert.match(baseSelect, /\.base-select__option \{[\s\S]{0,240}min-height: 46px;[\s\S]{0,240}height: auto;/)
  assert.match(baseSelect, /\.base-select__option-label \{[\s\S]{0,160}white-space: nowrap;/)
  const logShellClasses = runLogCard.match(/<div class="([^"]*dash-logs[^"]*)"/)?.[1].split(/\s+/) || []
  assert.ok(logShellClasses.includes('w-full'))
  assert.doesNotMatch(runLogCard, /md:w-3\/4/)
  assert.doesNotMatch(runLogCard, /md:overflow-hidden/)
  assert.match(toast, /\.toast-region \{[\s\S]{0,180}top: calc\(72px \+ env\(safe-area-inset-top\)\);/)
  assert.match(toast, /const y = expanded\.value \? depth \* \(H \+ GAP\) : depth \* 11/)
})

test('登录页对照 E 版双栏插画，场景视图不再画矩形底，牧场三设施同排', () => {
  // 登录页：左栏品牌 + 风景插画，右栏表单；窄屏收起插画回到单列。
  assert.match(login, /class="farm-cover"/)
  assert.match(login, /class="landscape"/)
  assert.match(login, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/)
  assert.match(login, /@media \(max-width: 760px\) \{[\s\S]{0,400}\.landscape \{\s*display: none;/)
  // 场景视图：命中区不能再有实心白底矩形，否则等距菱形上会叠出错位白块。
  assert.match(farmScene, /\.scene-plot \{[\s\S]{0,700}background: transparent;/)
  assert.doesNotMatch(farmScene, /\.scene-plot \{[\s\S]{0,400}background: color-mix\(in srgb, #ffffff 45%, transparent\)/)
  // 场景底图使用官方高清农场背景，不再是代码画的浅色渐变。
  assert.match(farmScene, /SCENE_BACKGROUND = '\/game-config\/scene_images\/farm-field-base\.png'/)
  // 底图按 E 版口径放大 1.16 倍并偏移，让菱形田块与 24 块等距土地对齐（不再是 1:1 铺满）。
  assert.match(farmScene, /const scale = 1\.16/)
  assert.match(farmScene, /context\.drawImage\(background, \(CANVAS_W - CANVAS_W \* scale\)/)
  assert.doesNotMatch(farmScene, /USE_OFFICIAL_FIELD_BASE = false/)
  // 牧场设施：沿用 E 版布局（facilities 卡片网格，桌面两列）。
  assert.match(ranchPanel, /v-for="facility in facilities"/)
  assert.match(ranchPanel, /class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"/)
})

test('第二批 Lucian：危险操作 #003 / #462、图标提示 #076、复制 #008、日期 #431、滑块 #017、登录 #062 / #067', () => {
  const hold = read('src/components/ui/HoldToConfirm.vue')
  const slide = read('src/components/ui/SlideToConfirm.vue')
  const copy = read('src/components/ui/CopyButton.vue')
  const datePicker = read('src/components/ui/DatePicker.vue')
  const range = read('src/components/ui/RangeSlider.vue')
  const glide = read('src/directives/glide-tooltip.ts')
  const baseInput = read('src/components/ui/BaseInput.vue')
  const milkTeaContent = read('src/views/activity-center/MilkTeaContent.vue')
  const milkTeaPage = read('src/views/activity-center/MilkTeaPage.vue')
  const milkTeaPanel = read('src/components/activity/MilkTeaActivityPanel.vue')
  const chuanshu = read('src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue')
  const syncPanel = read('src/components/settings/GameResourceSyncPanel.vue')
  const mainEntry = read('src/main.ts')

  // 危险操作：按住 1.2 秒灌满才触发；滑动拖到头才触发。都不再弹确认框。
  assert.match(hold, /holdMs: 1200/)
  assert.match(hold, /clip-path: inset\(0 calc\(100% - var\(--p\) \* 100%\) 0 0 round 999px\)/)
  assert.match(analytics, /<HoldToConfirm[\s\S]{0,200}@confirm="handleClearBlacklist"/)
  assert.match(slide, /const MAX = TRACK - THUMB - PAD \* 2/)
  assert.match(settings, /<SlideToConfirm[\s\S]{0,200}@confirm="handleResetSystemConfig"/)

  // 图标提示：指令已注册，三个图标按钮都挂了；带 title 的原生提示已去掉。
  assert.match(mainEntry, /app\.directive\('glide-tooltip', vGlideTooltip\)/)
  assert.match(glide, /const DELAY = 450/)
  assert.match(layout, /v-glide-tooltip="loggingOut \? '正在退出' : '退出验证'"/)
  assert.match(sidebar, /v-glide-tooltip="rail \? '展开侧栏' : '折叠侧栏'"/)
  assert.match(themeToggle, /v-glide-tooltip:bottom="appStore\.showThemePanel \? '' : '主题设置'"/)

  // 复制：图标变对勾 + 气泡；写入剪贴板的逻辑抽成函数，失败仍出全局提示。
  assert.match(copy, /\.copy-button\.is-copied \.copy-button__check path/)
  assert.match(syncPanel, /<CopyButton[\s\S]{0,260}:copy="writeQqSettingsDir"/)
  assert.match(syncPanel, /@fail="toast\.warning/)

  // 日期：弹层 Teleport 到 body，奶茶日志不再用原生日期框。
  assert.match(datePicker, /<Teleport to="body">/)
  assert.match(milkTeaContent, /<DatePicker v-model="logDate" :max="logDateMax"/)
  assert.doesNotMatch(milkTeaContent, /type="date"/)

  // 滑块：接在奶茶确认弹窗的数量框下方（上限大于 1 时才显示）。
  assert.match(range, /rotate\(var\(--tilt, 0deg\)\)/)
  assert.match(milkTeaPage, /<RangeSlider :model-value="count"[\s\S]{0,160}@update:model-value="setCount"/)
  // 全站不再有原生滑块。
  assert.doesNotMatch(milkTeaPanel, /type="range"/)
  assert.doesNotMatch(chuanshu, /type="range"/)

  // 登录页：出错时卡片摇头、提示剩余次数、锁定时显示环形倒计时；密码可见性开关换成会眨眼的眼睛。
  assert.match(login, /\.login-card\.is-shaking \{[\s\S]{0,80}animation: login-shake/)
  assert.match(login, /还剩 \{\{ remainingAttempts \}\} 次/)
  assert.match(login, /class="lockout__ring"/)
  assert.match(login, /lockoutUntil\.value = Date\.now\(\) \+ result\.remainingMs/, '锁定时要拿到剩余毫秒才能倒计时')
  assert.match(baseInput, /class="base-input__lid"/)
})

test('第三批 Lucian：通知 #435、手机底部导航 #041、数量步进器 #018', () => {
  const quantity = read('src/components/ui/QuantityStepper.vue')
  const notched = read('src/components/ui/NotchedTabBar.vue')
  const toastStore = read('src/stores/toast.ts')
  const shopBuy = read('src/components/commerce/ShopBuyDialog.vue')
  const rareShop = read('src/components/commerce/RareShopPanel.vue')
  const illustratedPanel = read('src/components/IllustratedPanel.vue')
  const qingMei = read('src/components/activity/QingMeiBrewTab.vue')
  const ranchAmount = read('src/components/ranch/RanchAmountDialog.vue')
  const petDiary = read('src/views/activity-center/PetDiaryPage.vue')

  // 通知：从底部弹出、计时条、悬停展开并暂停，最多三条。
  assert.match(toast, /class="toast-item__bar"/)
  assert.match(toast, /setExpanded\(true\)/)
  assert.match(toast, /const MAX_VISIBLE = 3/)
  assert.match(toast, /animationPlayState: expanded\.value \? 'paused' : 'running'/)
  // 自动消失改由容器调度，store 里不能再挂一份定时器（否则暂停无效）。
  assert.doesNotMatch(toastStore, /setTimeout\(\(\) => \{\s*remove\(id\)/)

  // 底部导航：改为简洁贴底平栏（已移除 #041 缺口/蓝色半圆浮起），选中项用主题色高亮。
  assert.match(layout, /<NotchedTabBar \/>/)
  assert.doesNotMatch(notched, /__bubble/)
  assert.match(notched, /\.notched-tabbar__tab\.is-active \{/)
  assert.match(notched, /to: menuLink\(item\)/)
  assert.doesNotMatch(layout, /farm-mobile-nav/, '旧胶囊导航已移除')

  // 数量步进器：里程表式滚动、到边界摇头，数字列按上限展开。
  assert.match(quantity, /translateY\(\$\{-column\.offset \* ROW\}px\)/)
  assert.match(quantity, /quantity-stepper-no/)
  assert.match(quantity, /String\(Math\.max\(0, Math\.floor\(props\.max\)\)\)\.length/)

  // 六处数量输入已换成步进器，其余原生数字框不再出现在这些位置。
  for (const [name, source] of Object.entries({ shopBuy, rareShop, illustratedPanel, qingMei, ranchAmount, petDiary }))
    assert.match(source, /<QuantityStepper/, `${name} 应使用数量步进器`)
  assert.doesNotMatch(shopBuy, /type="number"/)
  assert.doesNotMatch(rareShop, /type="number"/)
  assert.doesNotMatch(illustratedPanel, /type="number"/)
  assert.doesNotMatch(qingMei, /type="number"/)
  assert.doesNotMatch(ranchAmount, /type="number"/)
  assert.doesNotMatch(petDiary, /type="number"/)
})

test('第四批 Lucian：程序更新 #004 进度按钮、排序 #317 分段控件', () => {
  const progressAction = read('src/components/ui/ProgressActionButton.vue')
  const programUpdate = read('src/components/settings/ProgramUpdateCard.vue')
  const sortSeg = read('src/components/ui/SortSegmented.vue')

  // #004：按钮本身变进度条，结束时收成对勾；进度由阶段驱动，不是自己跑的假动画。
  assert.match(progressAction, /class="progress-action__bar"/)
  assert.match(progressAction, /class="progress-action__ok"/)
  assert.match(progressAction, /scaleX\(var\(--p\)\)/)
  assert.match(programUpdate, /<ProgressActionButton/)
  assert.match(programUpdate, /const INSTALL_PROGRESS: Record<string, number>/)
  assert.match(programUpdate, /phase === 'applied'/, '只有 applied 才算完成')
  assert.doesNotMatch(progressAction, /setTimeout|requestAnimationFrame/, '进度必须由业务阶段驱动')

  // #317：点同一键反转方向，换键回升序；箭头跟着翻。
  assert.match(sortSeg, /if \(key === current\)/)
  assert.match(sortSeg, /emit\('update:desc', next\)/)
  assert.match(sortSeg, /\.sort-seg__item\.is-desc \.sort-seg__arrow \{[\s\S]{0,80}rotate\(180deg\)/)
  assert.match(analytics, /<SortSegmented/)
  assert.match(analytics, /const sortedList = computed/)
  // 排序要真的影响取数：最优作物候选来自排序后的顺序
  assert.match(analytics, /const base = sortedList\.value\.length \? sortedList\.value : list\.value/)
})

test('第五批 Lucian：异步按钮 #438、列表骨架 #439', () => {
  const asyncBtn = read('src/components/ui/AsyncActionButton.vue')
  const skeleton = read('src/components/ui/ListSkeleton.vue')
  const illustratedPanel = read('src/components/IllustratedPanel.vue')

  // #438：收缩成圆转圈 → 变绿画对勾 → 展开复原；完成态是脉冲，会自己复位。
  assert.match(asyncBtn, /class="async-btn__spinner"/)
  assert.match(asyncBtn, /class="async-btn__check"/)
  assert.match(asyncBtn, /\.async-btn\.is-done \{[\s\S]{0,80}background: var\(--ui-success\)/)
  assert.match(asyncBtn, /setTimeout\(\(\) => \{\s*showDone\.value = false/)
  assert.match(settings, /<AsyncActionButton/)
  assert.match(settings, /const systemConfigSaved = ref\(false\)/)
  assert.match(settings, /systemConfigSaved\.value = true/)

  // #439：骨架与真实行同高同宽，加载完原地替换；好友列表不再用居中大 spinner。
  assert.match(skeleton, /height: 64px/, '骨架行高要与好友卡片一致')
  assert.match(skeleton, /list-skeleton-sh/)
  assert.match(friends, /<ListSkeleton v-if="loading \|\| interactLoading"/)
  assert.doesNotMatch(friends, /NSpin/, '好友页不再用 naive 的 spinner')
  // 图鉴与宠物也有整页加载态，同样换成骨架；图鉴用方块网格版式。
  assert.match(skeleton, /grid-template-columns: repeat\(auto-fill, minmax\(112px, 1fr\)\)/, '图鉴是方块网格')
  assert.match(illustratedPanel, /<ListSkeleton v-else-if="loading && !data" layout="grid"/)
  assert.match(pet, /<ListSkeleton v-else-if="loading && !dogs\.length"/)
  assert.doesNotMatch(illustratedPanel, /i-svg-spinners-90-ring-with-bg/)
})

test('第五批 Lucian：危险确认 #269、放宽筛选 #092、失败重试 #090', () => {
  const danger = read('src/components/ui/DangerConfirmDialog.vue')
  const hints = read('src/components/ui/EmptyFilterHints.vue')
  const retry = read('src/components/ui/RetryState.vue')
  const accounts = read('src/components/settings/AccountManagementPanel.vue')
  const confirmModal = read('src/components/ConfirmModal.vue')

  // #269：必须原样输入名字才解锁；敲错摇头、对上的字符变红；不做假撤销。
  assert.match(danger, /const unlocked = computed\(\(\) => input\.value === props\.targetName/)
  assert.match(danger, /danger-confirm__input\.is-shake|is-shake/)
  assert.match(danger, /span\.is-ok/)
  assert.doesNotMatch(danger, /<button[^>]*>\s*(撤销|Undo)/, '删除接口无法回滚，不给假撤销按钮')
  assert.match(accounts, /<DangerConfirmDialog/)
  assert.match(accounts, /const deleteTargetName = computed/)

  // #092：每个候选上写明放宽后有多少条。
  assert.match(hints, /hint\.count/)
  assert.match(hints, /@click="emit\('pick', hint\.key\)"/)
  assert.match(friends, /<EmptyFilterHints/)
  assert.match(friends, /const emptyFilterHints = computed/)

  // #090：失败态给重试按钮 + 自动重试倒计时，且只自动重试一次。
  assert.match(retry, /autoUsed/)
  assert.match(retry, /秒后自动重试/)
  assert.match(friends, /<RetryState/)
  assert.match(friends, /const friendLandsAttempt = ref/)

  // #336 简化：手机端确认弹窗改成从底部升起的面板，桌面与 alert 保持居中卡片。
  assert.match(confirmModal, /confirm-modal--sheet/)
  assert.match(confirmModal, /@media \(max-width: 639px\) \{[\s\S]{0,600}confirm-sheet-up/)
  assert.match(confirmModal, /align-items: flex-end/)
})

test('基础组件是原生控件，不再套 naive-ui', () => {
  for (const [name, source] of Object.entries(baseComponents)) {
    assert.doesNotMatch(source, /naive-ui/, `${name} 不应再依赖 naive-ui`)
    assert.doesNotMatch(source, /<n-|<N[A-Z]/, `${name} 不应再渲染 naive 组件`)
  }
  // 按钮外观走设计层的 game-btn 变体，不再靠内联 style。
  assert.match(baseComponents.BaseButton, /base-button game-btn/)
  assert.match(baseComponents.BaseButton, /game-btn--primary/)
  assert.doesNotMatch(baseComponents.BaseButton, /:style="buttonStyle"/)
})

test('P0 页面接入玻璃基元', () => {
  // 登录页：去掉场景与吉祥物插画，只留玻璃卡片。
  assert.doesNotMatch(login, /GameIllustration/)
  assert.match(login, /border: 1px solid var\(--glass-border\)/)
  // 设置页：目录选中项是玻璃胶囊。
  assert.match(settings, /\.settings-category\[aria-pressed='true'\] \{[\s\S]{0,240}background: var\(--glass-fill-strong\)/)
  // 好友页：筛选卡选中态是玻璃胶囊。
  assert.match(friends, /\.focus-tab\[aria-pressed='true'\] \{[\s\S]{0,240}background: var\(--glass-fill-strong\) !important/)
  assert.match(friends, /\.friend-card \{[\s\S]{0,200}border: var\(--game-stroke-width\) solid var\(--game-stroke\)/)
  // 概览页头是 evolution 一比一组件，只允许在外层加外框。
  assert.match(dashboard, /:deep\(\.farm-header\)/)
})

test('P1 页面与盘面接入游戏化基元', () => {
  // 商城、图鉴、牧场与分析页统一用无插画的页头。
  assert.match(gameMall, /<FarmPageHeader title="游戏商城"/)
  assert.match(illustrated, /<FarmPageHeader title="图鉴"/)
  assert.match(ranch, /<FarmPageHeader title="我的牧场"/)
  assert.match(analytics, /<FarmPageHeader title="数据分析"/)
  // 盘面：场景底图用官方高清农场背景（池塘 / 树林），drawFieldBase 仅作加载失败兜底；
  // 外框与气泡走玻璃。
  assert.match(farmScene, /SCENE_BACKGROUND = '\/game-config\/scene_images\/farm-field-base\.png'/)
  assert.match(farmScene, /function drawFieldBase/)
  assert.match(farmScene, /watch\(\(\) => appStore\.currentTheme/)
  assert.match(farmScene, /border: 1px solid var\(--glass-border\)/)
  // 卡片视图的土地卡与牧场栏舍卡走玻璃材质。
  assert.match(farmLandCard, /\.plot \{[\s\S]{0,600}border: 1px solid var\(--glass-border\)/)
  assert.match(ranchAnimalCard, /\.pen \{[\s\S]{0,600}border: 1px solid var\(--glass-border\)/)
})

test('P2 页面外框跟随玻璃令牌，玩法插画不动', () => {
  // 活动目录：入口卡与详情外框走玻璃材质。
  assert.match(activityCenter, /\.activity-entry \{[\s\S]{0,400}border: 1px solid var\(--glass-border\)/)
  assert.match(activityDirectory, /\.activity-entry \{[\s\S]{0,400}border: 1px solid var\(--glass-border\)/)
  assert.match(activityCenter, /\.activity-content \{[\s\S]{0,400}background: var\(--surface-1\)/)
  // 活动页头固定浅色底 + 背景模糊，不跟着深色主题变。
  assert.match(activityHeader, /backdrop-filter: blur\(20px\) saturate\(135%\)/)
  // 节令页签与配置管理页头。
  assert.match(solarCalendar, /\.season-tabs button\.selected \{[\s\S]{0,240}background: var\(--glass-fill-strong\)/)
  assert.match(configManage, /<FarmPageHeader title="配置管理"/)
})

test('外壳、侧栏与通知都挂在主题令牌上', () => {
  assert.match(sidebar, /ThemeToggle/)
  assert.equal(existsSync(new URL('../src/components/ThemeSwitcher.vue', import.meta.url)), false, '旧的 ThemeSwitcher 应删除')
  // 通知换成 Lucian #435：表面色与文字色仍走令牌，不再用工具类。
  assert.match(toast, /background: var\(--surface-1\)/)
  assert.match(toast, /color: var\(--theme-text\)/)
  assert.match(toast, /class="toast-item__bar"/)
  assert.match(toast, /'is-open': expanded/)
})

test('旧农场配色与全屏背景已从 style.css 清掉', () => {
  const styleCss = read('src/style.css')
  assert.doesNotMatch(styleCss, /#edf3e5|#238452|#111418|#edf3e4/, '旧农场色值不该再出现在 style.css')
  assert.doesNotMatch(styleCss, /--ui-(?:bg|primary|ink|border|surface):/, '配色令牌统一由设计层提供')
  assert.doesNotMatch(styleCss, /farm-day|farm-scene/, '全屏农场背景与它的令牌已删除')
  // evolution 层仍然兜底隐藏全屏背景，防止有人把规则加回来。
  assert.match(design, /\.app-shell::before \{\s*display: none !important;/)
})

test('令牌没有落空：var(--x) 都有定义', () => {
  const used = new Set()
  const defined = new Set()
  for (const file of collectSourceFiles()) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/var\(\s*(--[a-z0-9-]+)/g))
      used.add(match[1])
    for (const match of source.matchAll(/(--[a-z0-9-]+)['"`]?\s*:/g))
      defined.add(match[1])
    for (const match of source.matchAll(/setProperty\(\s*['"`]?(--[a-z0-9-]+)/g))
      defined.add(match[1])
  }
  const undefinedTokens = [...used].filter(name => !defined.has(name)).sort()
  assert.deepEqual(undefinedTokens, ALLOWED_UNDEFINED_TOKENS, '新增的 var(--x) 必须有定义；动态写入的令牌请登记到白名单')
})

test('Naive UI 只留给重型控件，按钮与表单控件已清零', () => {
  const sources = collectSourceFiles().map(file => readFileSync(file, 'utf8'))
  const naiveFiles = sources.filter(source => /naive-ui/.test(source)).length
  assert.ok(naiveFiles <= 41, `引用 naive-ui 的文件数涨到 ${naiveFiles}（基线 41）`)
  const simple = sources.flatMap(source => [...source.matchAll(/<N(?:Button|Input|InputNumber|Switch|Select|Checkbox|CheckboxGroup|Radio|RadioGroup)(?=[\s/>])/g)].map(match => match[0]))
  assert.deepEqual(simple, [], '按钮与表单控件必须用基础组件（BaseButton / BaseInput / BaseSelect / BaseSwitch / BaseCheckbox / BaseRadio）')
})

test('调色板工具类已全部换成令牌（冻结文件除外）', () => {
  const offenders = []
  const whiteOffenders = []
  for (const file of collectSourceFiles()) {
    // 只看模板与脚本里的工具类用法；style.css 里的是给冻结文件兜底的兼容选择器。
    if (!/\.(?:vue|ts)$/.test(file.pathname))
      continue
    const rel = decodeURIComponent(file.href.slice(SRC_ROOT.href.length))
    if (FROZEN_FILES.has(rel))
      continue
    const source = readFileSync(file, 'utf8')
    // <style> 块里的选择器不是工具类用法。
    const template = source.replace(/<style[\s\S]*?<\/style>/g, '')
    const hits = [...new Set([...template.matchAll(PALETTE_UTIL_RE)].map(match => match[0]))]
    if (hits.length)
      offenders.push(`${rel}: ${hits.join(', ')}`)
    for (const match of template.matchAll(/(?:class|:class)="([^"]*\btext-white\b[^"]*)"/g)) {
      if (!/bg-\[(?:var\(--scrim\)|rgb\(var\(--scrim-rgb\))/.test(match[1]))
        whiteOffenders.push(`${rel}: ${match[1].slice(0, 80)}`)
    }
  }
  assert.deepEqual(offenders, [], '仍有调色板工具类没换成令牌')
  assert.deepEqual(whiteOffenders, [], 'text-white 只能用在遮罩底上')
})

test('页面 chrome 不再残留农场绿硬编码', () => {
  const files = { personal, pet, settings, sidebar, toast, design, game, glass }
  for (const [name, source] of Object.entries(files))
    assert.doesNotMatch(source, FARM_GREEN, `${name} 仍残留农场绿硬编码`)
})
