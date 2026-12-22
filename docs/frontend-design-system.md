# 前端设计系统与迁移说明

> 面向 `web/`。本文是设计系统的落地图：三层样式、令牌、基础组件、页面模板、插画管线、
> 兼容层、Naive UI 依赖清点，以及同步上游时的注意事项。

## 1. 三层样式

| 文件 | 职责 | 禁止 |
| --- | --- | --- |
| `src/style.css` | 与配色无关的全局基础：字重、动效、滚动条、通用工具类、Naive 兜底 | 不得定义任何配色令牌 |
| `src/styles/evolution-design.css` | 八套主题的令牌（`--theme-*`、`--surface-*`）与旧名别名（`--ui-*`、`--glass-*`） | 不写页面专属样式 |
| `src/styles/game-design.css` | 游戏化层：圆角、描边、按压、材质、场景色、按钮变体、页签描边 | 必须在 evolution 之后导入 |

导入顺序写在 `src/main.ts`：`style.css` → `evolution-design.css` → `game-design.css`，顺序不能变。

## 2. 令牌速查

| 用途 | 令牌 |
| --- | --- |
| 主题色 | `--theme-primary` `--theme-secondary` `--theme-gradient` `--theme-on-primary` |
| 表面 | `--surface-1` `--surface-2` `--surface-3` `--surface-border` `--surface-border-strong` `--input-bg` |
| 文本 | `--theme-text` `--muted-text` |
| 形状 | `--ui-radius-card`（22px）`--ui-radius-control`（14px）`--ui-radius-inner`（12px） |
| 描边与按压 | `--game-stroke` `--game-stroke-width` `--game-stroke-soft` `--game-press-shadow` `--game-press-shadow-sm` `--game-press-offset` |
| 材质 | `--mat-paper` `--mat-plaque` |
| 场景色 | `--scene-sky` `--scene-cloud` `--scene-sun` `--scene-hill` `--scene-grass` `--scene-soil` `--scene-wood` |
| 密度 | `--page-pad-x` `--page-pad-y` `--stack-gap` `--card-pad` |
| 字体与动效 | `--font-display` `--motion-press` `--motion-pop` `--ease-pop` |

八套主题的定义在 `src/utils/theme.ts`，首屏由 `index.html` 内联脚本先上色。

## 3. 基础组件（`src/components/ui/`）

`BaseButton`（`game-btn` 变体）、`BaseInput`、`BaseSelect`、`BaseSwitch`、`BaseTextarea`、
`BaseCheckbox`、`BaseCheckboxGroup`、`BaseRadio`、`BaseRadioGroup`、`EmptyState`、
`FarmPageHeader`（`art` 插画参数）、`GameIllustration`、`SegmentedTabs`、`BrandMark`、
`HourInput`、`OverflowTooltip`。

从 Lucian UX/UI 移植的交互件也在同一目录，均带 `<!-- Lucian UX/UI Prompt #ID · MIT License -->` 首行注释，
不依赖第三方库、只用 `--ux-*`/令牌上色，键盘与 `prefers-reduced-motion` 由组件自身负责：

| 组件 | Lucian 来源 | 用在哪 |
| --- | --- | --- |
| `PageTabs` | #039 滑动药丸页签 | 分析、好友、图鉴、商城、牧场、宠物页 |
| `SceneSwitch` | #416 场景切换滑块 | 侧栏与手机顶栏的农场/牧场切换 |
| `BaseSwitch` / `BaseCheckbox` / `BaseRadio` / `BaseSelect` | #433 / #031 | 全站开关、复选、单选、下拉 |
| `HoldToConfirm` | #003 按住灌满 | 分析页清空黑名单 |
| `SlideToConfirm` | #462 拖到头确认 | 设置页重置系统配置 |
| `CopyButton` | #008 复制变对勾 | 设置页复制 QQ 目录 |
| `DatePicker` | #431 自绘日历 | 奶茶营业记录日期 |
| `RangeSlider` | #017 带数值气泡滑块 | 奶茶确认弹窗数量框 |
| `QuantityStepper` | #018 里程表步进器 | 商城/稀有店/图鉴/青梅/牧场/宠物日记数量 |
| `NotchedTabBar` | #041 缺口底部导航 | 手机端底部导航 |
| `ProgressActionButton` | #004 进度按钮 | 程序更新安装 |
| `SortSegmented` | #317 排序分段 | 分析页种植策略排序 |
| `AsyncActionButton` | #438 异步完成按钮 | 设置页保存运行环境 |
| `ListSkeleton` | #439 骨架屏 | 好友/图鉴/宠物加载态 |
| `DangerConfirmDialog` | #269 输入名称确认 | 设置页删除账号 |
| `EmptyFilterHints` | #092 放宽筛选提示 | 好友空分组 |
| `RetryState` | #090 失败重试 | 好友土地读取失败 |
| `RollingDigits` | #426 三段滚动数字 | 概览/牧场「下次检查」倒计时 |

规则：

- 基础组件不依赖 naive-ui，颜色只用令牌。
- 统一支持 `size`、变体、`loading`、`disabled`、图标位。
- 键盘可达与焦点环由组件负责，页面不要各写一遍。

补充能力：

- `BaseButton`：`variant` 含 `warning`，`circle` 做圆形图标按钮。
- `BaseInput`：`#prefix` / `#suffix` 插槽、`show-count`（配 `maxlength`）、`precision`（数字小数位）。
- `BaseCheckbox`：单独使用是布尔模型；放进 `BaseCheckboxGroup` 时按 `value` 增删组成员。
- `BaseRadio`：必须放在 `BaseRadioGroup` 里，由组持有模型。

## 4. 五个页面模板

| 模板 | 适用 | 固定结构 |
| --- | --- | --- |
| 仪表盘 | Dashboard、RanchOverview | 牌匾页头 + 指标卡 + 主区两栏 |
| 列表 | Friends、Analytics、流水、图鉴 | 牌匾页头 + 工具栏 + 列表/表格 + 分页 |
| 详情/操作台 | Ranch 操作台、Pet、旅行 | 牌匾页头 + 药丸页签 + 主区 + 侧栏操作 |
| 设置 | Settings 九分区 | 目录 + 分区卡片，舒适密度 |
| 看板 | 农场土地、牧场 | 场景区 + 悬浮工具 + 详情浮层 |

新增页面必须从这五个里挑一个；偏离模板时在页面里写注释说明原因。

## 5. 插画管线

- `src/assets/illustrations/*.svg`：只用 CSS 变量与 `currentColor`；禁止 `id`（内联多份会撞名），禁止写死颜色。
- `GameIllustration` 负责内联渲染，`size` 可选，不传时由外层样式决定尺寸。
- 官方游戏素材（`public/game-config`、作物阶段图）保持原色，不做 recolor。
- 守卫测试会检查插画数量与上述规范。

## 6. 兼容层

- `--ui-*` 与 `--glass-*` 是旧组件仍在用的别名，由 `evolution-design.css` 统一映射到新令牌。
  新代码请直接用 `--theme-*` 与 `--surface-*`。
- 此前没有定义的七个旧名已补别名：`--ui-accent`、`--ui-divider`、`--ui-ink-soft`、`--ui-on-primary`、
  `--ui-font-mono`、`--ui-success`、`--ui-success-soft`。
- 守卫测试会扫描全部 `var(--x)`，出现没有定义的名字就失败；动态写入的令牌登记在测试的白名单里。

## 7. Naive UI 依赖清点（补齐二之后的基线）

按钮与表单控件已全部换成基础组件：`NButton` 换 `BaseButton`，`NInput` / `NInputNumber` 换 `BaseInput`，
`NSelect` 换 `BaseSelect`，`NSwitch` 换 `BaseSwitch`，`NCheckbox` / `NCheckboxGroup` 换
`BaseCheckbox` / `BaseCheckboxGroup`，`NRadio` / `NRadioGroup` 换 `BaseRadio` / `BaseRadioGroup`。

| 模块 | 文件数 | 说明 |
| --- | --- | --- |
| modal | 16 | 保留 |
| card | 15 | 保留（外框已由设计层接管） |
| tabs | 12 | 保留（`PageTabs` 已接管外观） |
| dropdown / popover | 4 / 3 | 保留 |
| notification / pagination / config-provider | 2 / 2 / 2 | 保留 |
| 其余（themes、spin、time-picker、message、locales、global-style、dialog、popconfirm、tooltip、button-group） | 各 1 | 保留 |

守卫测试：引用 naive-ui 的文件数不超过 41；按钮与表单控件的标签必须为 0。

## 8. 同步上游时

1. 先跑 `node --test tests/design-system.test.mjs`。
2. 上游新组件先套模板与基础组件再合并，不要把上游的硬编码色带进来。
3. 与 evolution 逐字锁定的文件不动：`components/ranch/RanchPanel.vue`、`stores/ranch-console.ts`、
   `components/ranch/RanchAutomationSettings.vue`、`components/overview/*`。
4. 土地气泡与土地详情弹窗必须成对改。
5. 农场场景底图开关：`components/FarmScene.vue` 的 `USE_OFFICIAL_FIELD_BASE`。

## 9. 人工验收清单

- 视口：360、768、1440。
- 主题：晴空蓝、深海蓝、樱花粉（其余五套抽查）。
- 检查项：描边与按压手感、插画随主题换色、官方素材保持原色、页签与页头统一、空/错/载三态、
  移动端底栏与抽屉、键盘可达与对比度。
