import { defineConfig, presetAttributify, presetIcons, presetUno, presetWebFonts } from 'unocss'

const FONT_WEIGHTS = { light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 }

export default defineConfig({
  // 动态拼接的图标类名（例如活动卡片按玩法返回 i-carbon-*）静态扫描不到，
  // 必须显式列入 safelist，否则构建后这些图标会渲染成空白方块。
  safelist: [
    'i-carbon-star',
    // 重点监控星标按钮用动态 :class 在「已重点 / 未重点」两种图标间切换，
    // 静态扫描扫不到，缺了会渲染成空白方块。
    'i-carbon-star-filled',
    // 好友页分组 Tab 的图标同样是动态 :class 绑定，逐个列全。
    'i-carbon-user-multiple',
    'i-carbon-favorite',
    'i-carbon-drink-01',
    'i-carbon-sprout',
    'i-carbon-rain',
    'i-carbon-cafe',
    'i-carbon-idea',
    'i-carbon-gift',
    'i-carbon-dog-walker',
    'i-fas-paw',
    // 牧场「我的牧场」页签 / 页面标题统一使用线条风格的马图标（Tabler 线条集）。
    'i-tabler-horse',
    'i-carbon-calendar',
    'i-carbon-arrow-right',
    'i-carbon-locked',
    'i-carbon-renew',
    // 概览页：今日统计 OP_META / 农场收益 / 资产库存的图标按数据键动态拼接。
    'i-carbon-crop-growth',
    'i-carbon-rain-drop',
    'i-carbon-cut',
    'i-carbon-pest',
    'i-carbon-clean',
    'i-carbon-chemistry',
    'i-carbon-tree',
    'i-carbon-trash-can',
    'i-carbon-run',
    'i-carbon-task-complete',
    'i-carbon-shopping-cart',
    'i-carbon-circle-dash',
    'i-carbon-growth',
    'i-carbon-ticket',
    'i-carbon-chart-line-smooth',
    'i-fas-coins', 'i-fas-robot', 'i-fas-horse', 'i-fas-egg', 'i-fas-box-open', 'i-fas-broom', 'i-fas-clipboard-check', 'i-fas-shopping-basket', 'i-fas-gift', 'i-fas-warehouse', 'i-fas-tractor', 'i-fas-store', 'i-fas-user-friends',
    'i-fas-gem',
    'i-fas-seedling',
    'i-fas-poop',
    // evolution 八套主题面板的图标由主题表动态给出，静态扫描不到。
    'i-carbon-sun',
    'i-carbon-moon',
    'i-carbon-favorite',
    'i-carbon-tree',
    'i-carbon-close-filled',
    'i-carbon-color-palette',
    'i-carbon-close',
    'i-fas-leaf',
    'i-fas-crown',
    // 活动 / 牧场页面用到的图标补充进 safelist（部分通过 :class 动态绑定，静态扫描可能漏，漏了会渲染成空白）。
    'i-fas-dog', 'i-fas-star',
    'i-carbon-add', 'i-carbon-arrow-down', 'i-carbon-arrow-left', 'i-carbon-arrow-up', 'i-carbon-arrow-up-right',
    'i-carbon-batch-job', 'i-carbon-book', 'i-carbon-box', 'i-carbon-catalog', 'i-carbon-checkmark',
    'i-carbon-checkmark-filled', 'i-carbon-checkmark-outline', 'i-carbon-chevron-down', 'i-carbon-chevron-right',
    'i-carbon-chevron-up', 'i-carbon-compass', 'i-carbon-cube', 'i-carbon-document', 'i-carbon-document-protected',
    'i-carbon-edit', 'i-carbon-email', 'i-carbon-events', 'i-carbon-face-satisfied', 'i-carbon-group',
    'i-carbon-image', 'i-carbon-information', 'i-carbon-launch', 'i-carbon-location', 'i-carbon-location-filled',
    'i-carbon-map', 'i-carbon-roadmap', 'i-carbon-search', 'i-carbon-security', 'i-carbon-settings',
    'i-carbon-settings-adjust', 'i-carbon-share', 'i-carbon-shopping-bag', 'i-carbon-store', 'i-carbon-subtract',
    'i-carbon-time', 'i-carbon-trophy', 'i-carbon-user', 'i-carbon-wallet', 'i-carbon-warning-alt',
  ],
  theme: {
    fontFamily: {
      sans: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      serif: 'Georgia, "Times New Roman", serif',
      mono: '"Cascadia Mono", "SFMono-Regular", Consolas, monospace',
      display: '"Microsoft YaHei", "PingFang SC", ui-sans-serif, system-ui, sans-serif',
    },
  },
  // 字重类走 style.css 的 --fw-* 令牌，深色主题统一减 40。
  rules: [
    [/^font-(light|normal|medium|semibold|bold|extrabold|black)$/, ([, name]) => ({
      'font-weight': `var(--fw-${FONT_WEIGHTS[name as keyof typeof FONT_WEIGHTS]})`,
    })],
  ],
  shortcuts: {
    'cartoon-card': 'rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] transition-colors',
    'soil-bg': 'bg-gradient-to-b from-[#8b6914] to-[#6b4f0e]',
    'farm-card': 'cartoon-card p-4 shadow-sm',
    'farm-panel': 'cartoon-card p-5 shadow-sm',
    'farm-input': 'rounded-md border px-3 py-2 outline-none transition-colors focus:border-[var(--theme-primary)] focus:ring-2 focus:ring-[var(--theme-primary)]/20',
  },
  content: {
    pipeline: {
      include: [
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        'src/**/*.{js,ts}',
      ],
    },
  },
  presets: [
    presetUno(),
    // Attribute utilities use un-* so Vue expressions are not parsed as icon names.
    presetAttributify({ prefixedOnly: true }),
    presetIcons({
      scale: 1.2,
      warn: true,
      // 行内图标与文字视觉中心对齐；在 flex 容器里该属性不生效，不影响已有布局。
      extraProperties: { 'vertical-align': '-0.125em' },
      collections: {
        'carbon': () => import('@iconify-json/carbon/icons.json').then(i => i.default),
        'fas': () => import('@iconify-json/fa-solid/icons.json').then(i => i.default),
        'tabler': () => import('@iconify-json/tabler/icons.json').then(i => i.default),
        'svg-spinners': () => import('@iconify-json/svg-spinners/icons.json').then(i => i.default),
      },
    }),
    presetWebFonts({
      fonts: {
        sans: 'DM Sans',
        serif: 'DM Serif Display',
        mono: 'DM Mono',
      },
    }),
  ],
})
