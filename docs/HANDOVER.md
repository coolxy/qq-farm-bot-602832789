# QQ Farm Bot · 新会话交接文档

> 生成时间：2026-12-24 23:45 GMT+8
> 用途：**新开一个会话时，把本文整个贴进去，即可无损接续工作**。本文不依赖任何历史会话上下文。
> 唯一权威来源是本机磁盘上的真实仓库，不是本文。本文写的是「怎么找、怎么改、怎么验、怎么发」。

---

## 0. 三十秒速览

| 项 | 值 |
|---|---|
| 仓库 | `C:\Users\60283\WorkBuddy\2026-11-02-04-05-57\qq-farm-bot` |
| 分支 / 当前版本 | `main` —— **跑 `node scripts/version.mjs` 看**（本文撰写于 v3.73.0 / #575，之后每次提交都会自动前进） |
| 远端 | `origin` = `git@github.com:602832789/qq-farm-bot.git`（私密仓库） |
| 线上 | NAS `http://192.168.31.183:3007` · 容器 `qq-farm-bot`（healthy） |
| 本地 | `http://127.0.0.1:3007`（当前在跑，PID 见 `app_dev.pid`） |
| 技术栈 | 后端 `core`：Node.js 20.19+ / CommonJS / Express / Socket.IO；前端 `web`：Vue 3 + Vite 7 + TS + Pinia + UnoCSS |
| 工具链 | Node **v22.23.4**、pnpm **10.30.2** |
| 规模 | 已跟踪文件 6285；core 测试 195 个文件 / 约 1831 项；web 测试 86 个文件 / 595 项 |

**查当前状态的两条命令**（比任何文档都快）：

```bash
git log --oneline -3 && node scripts/version.mjs && git status --short
```

**最容易踩的一条**：`vite build` 默认输出到 `dist` 会撞上本机 WorkBuddy 的 `node-safe-delete` 垫片超时（`genie-trash ETIMEDOUT`），**这不是代码问题**。加 `--outDir dist-verify` 即可，验证完删掉该目录。

---

## 1. 一分钟上手

```bash
cd /c/Users/60283/WorkBuddy/2026-11-02-04-05-57/qq-farm-bot

# 看现场
git log --oneline -5
git status --short
node scripts/version.mjs          # 当前版本与更新序号

# 跑测试（两条命令，别混）
cd web  && node --test tests/*.test.mjs     # 期望 595 / 0
cd ../core && pnpm test                     # 期望约 1831 / 0（含 build:ts）

# 类型检查 + 构建（注意 outDir）
cd ../web
node node_modules/vue-tsc/bin/vue-tsc.js -b
node node_modules/vite/bin/vite.js build --outDir dist-verify
```

需要重启本地服务：`bash start.sh --rebuild`（默认走 3007，日志在 `app_dev.log`）。

---

## 2. 目录地图（改东西前先看这里）

### 2.1 顶层

| 路径 | 作用 |
|---|---|
| `core/` | 后端主体：TS 源码 → `client.js`，Docker 入口 |
| `web/` | 前端 SPA，Vite 构建到 `web/dist` |
| `docs/` | **项目知识库**，交接重点（见 §2.4） |
| `scripts/` | `version.mjs`（版本钩子核心）、`nas-deploy.sh`、`docker-update-agent.sh` |
| `.githooks/` | `pre-commit`（自动 bump）、`commit-msg`（改写标题）、`post-commit`（自动 push） |
| `AGENTS.md` | **仓库级 AI 约定**，263 行，动手前必读 |
| `docker-compose.yml` | NAS 部署定义（含健康检查、更新助手 profile） |
| `version.json` | 版本与 380 条历史，`version.mjs` 的唯一数据源 |

### 2.2 后端 `core/src/`

| 目录 | 文件数 | 职责 |
|---|---|---|
| `services/` | 100 | 业务核心：农场、宠物、牧场、活动、好友、商店…… |
| `proto/` | 55 | 游戏 Protobuf 协议编解码 |
| `evolution-ranch/` | 38 | 牧场模块（从 upstream evolution 移植） |
| `utils/` | 34 | 通用工具 |
| `gameConfig/` | 23 | 官方配置表（`EventPlants.json`、种子图等） |
| `config/` | 15 | 运行时配置装载 |
| `activity-data/` | 15 | 限时活动数据 |
| `capture/` | 11 | 抓包 / 协议探查 |
| `runtime/` | 10 | 账号运行时、心跳、断线重连 |
| `host/` | 6 | 宿主与 TSDK/ACE 运行环境 |

后端测试在 `core/tests/`（195 个 `*.test.js`），入口 `pnpm test` = `build:ts && node --test tests/*.test.js`。

### 2.3 前端 `web/src/`

| 路径 | 说明 |
|---|---|
| `views/` | 19 个页面：Dashboard / Ranch* / Pet / Friends / GameMall / Activity* / Settings / Analytics / Illustrated / Login … |
| `components/` | 43 个组件（含 `ThemeToggle.vue`、`ThemePalette.vue`、`ui/NotchedTabBar.vue`） |
| `stores/` | Pinia，`app.ts` 是全局壳（主题、侧栏、账号态） |
| `utils/theme.ts` | **八套主题 + auto/manual + 首帧解析**，改主题必看 |
| `styles/` | 四层样式：`style.css` → `evolution-design.css` → `game-design.css` → `liquid-glass.css`，**导入顺序不能变** |
| `tests/` | 86 个 `*.test.mjs`，`node --test tests/*.test.mjs` |

### 2.4 `docs/` 里值得先读的

| 文件 | 什么时候读 |
|---|---|
| `frontend-design-system.md` | 动前端样式前**必读**：四层样式、令牌速查、Apple HIG 收口约定（不用渐变、不用发光、对比度 4.5:1） |
| `upstream-sync-runbook.md` | 要合上游时：`origin` 是定制仓、`upstream` 是源仓，核心准则「不得丢弃本地定制」 |
| `CHANGELOG.md` | 66 万行量级？不，6631 行 / 966 KB —— **别整读**，用 `grep -n` 定位版本号再看附近 |
| `tsdk-runtime.md` / `tsdk-update-runbook.md` | 动 TSDK/ACE/WASM 时 |
| `config-storage.md`、`network-concurrency.md` | 排查持久化与并发问题 |

---

## 3. 必须遵守的工程约定

这些是硬约束，违反了会造成真实故障或返工。

### 3.1 Git 与版本

1. **禁止 `git add -A`**。曾经误提交过 dist 备份。只用 `git add -u` 或精确路径。
2. 工作区有 **12 项未跟踪文件严禁入库**：
   ```
   .trial/  core/data-iso/  core/src/evolution-ranch.bak-*  core/src/evolution-ranch.old-*
   docs/previews/  evo.patch  evo-local.patch  li-delta.patch  li-mod.patch  li-new.patch
   web/dist.bak-20261223-135801/  web/dist.bak-build/
   ```
3. **版本号不用手改**。`pre-commit` 自动跑 `node scripts/version.mjs bump --auto-stage`，`commit-msg` 自动把标题改写成 `vX.Y.Z · 第 N 次更新 · 内容`，`post-commit` 自动 `git push`。你只要正常 `git commit -m "描述"`。
   ⚠ **但摘要取自 CHANGELOG，不取自你的 `-m`**。所以提交前必须先在「详细记录」顶部写好本次条目，否则摘要会被上一条复用、版本号白跳一圈。详见 §7 第 3 条。
4. 版本号规则：修复 → PATCH+1；新增 → MINOR+1；**任何位置出现数字 4 就继续跳到下一个不含 4 的数**（4→5、14→15、39→50）。
5. 提交前必须已在 `docs/CHANGELOG.md` 的「详细记录」顶部写好本次条目（格式 `### YYYY-MM-DD · 标题`，钩子会补版本号），否则 `version.test.mjs` 会红、摘要也会错。
6. 钩子已在 `core.hooksPath=.githooks` 生效，**日常提交不要用 `--no-verify`**；唯一例外是修「版本号已跳歪」的元数据（§7 第 3 条）。

### 3.2 验证门槛

改完代码，交付前至少跑：

```bash
cd web && node --test tests/*.test.mjs          # 595 / 0
node node_modules/vue-tsc/bin/vue-tsc.js -b     # exit 0
node node_modules/vite/bin/vite.js build --outDir dist-verify

cd ../core && pnpm test                          # ~1831 / 0
```

`core` 的测试会先 `build:ts`，改后端必须跑，否则线上是旧 JS。

### 3.3 前端样式

- 四层样式导入顺序写死在 `main.ts`，守卫测试会检查。
- **不用渐变做装饰**（玩法插画内部除外）、**不用多层 inset 高光**、**不加发光**、对比度地板 4.5:1。
- `--glass-edge` 的值是 `0 0 0 0 transparent`，**不要改成 `none`** —— `box-shadow: var(--glass-edge), var(--glass-shadow)` 里 `none, shadow` 是无效值，会让整条阴影失效。
- 改主题色要**同时**改 `web/src/utils/theme.ts` 和 `web/index.html` 的首屏内联脚本，否则首帧闪色（这条已经踩过一次，见 §7）。

### 3.4 后端与活动适配

- 活动协议**不许猜字段号**。走 `$qq-farm-activity-protocol-recovery` 或 `core` 的 CDN 调查工具（`npm run inspect:cdn -- --table ItemInfo --id <ID>`）。
- 活动入口按时间状态管理：卡片不隐藏但置灰，路由也要复用同一套有效期判断；活动结束必须自动关闭持久化开关并停掉定时任务。
- 活动植物占地：2x2 必须在 `core/src/gameConfig/EventPlants.json` 显式写 `size: 2`，否则会被当单格种植。
- 种植等级 ≥ 200 的作物**不参与本地等级限制**，复用 `isSeedLockedByLevel`，不要去改官方配置里的原始等级。
- 手工操作入口必须复用与自动化相同的后端动作和前置校验，不得为页面单独开口子；钻石等付费资源的拒绝逻辑不得放宽。

### 3.5 AI 与人力的边界

- AI 负责：类型检查、生产构建、纯逻辑单测（状态机、并发保护、限额判断、时区边界、协议编解码往返，用固定夹具，**不连真实服务端**）。
- **AI 不做**：启动浏览器做视觉验收、登录真实账号、用真实账号执行活动操作。这些交给用户人工确认，交付说明里要写清「哪些已自动验证、哪些待人工确认」。

---

## 4. 部署链路（本地 → GitHub → NAS）

### 4.1 链路全貌

```
本地提交 ──pre-commit 改版本号──▶ commit ──post-commit 自动──▶ GitHub(私密)
                                                                    │
                    NAS /root/qq-farm-bot ◀──git pull --ff-only──────┘
                             │
                    docker compose up -d --build
                             │
                     容器 qq-farm-bot:3007
```

### 4.2 NAS 关键信息

| 项 | 值 |
|---|---|
| 主机 | `192.168.31.183`，SSH 端口 **22** |
| 账号 / 密码 | `602832789` / `zz123NB.` |
| 仓库目录 | `/root/qq-farm-bot` |
| docker | 需 `sudo`；用 `echo 'zz123NB.' \| sudo -S docker ...` |
| 数据卷 | `qq-farm-data` → `/app/core/data`、`qq-farm-logs` → `/app/core/data/logs`（**永不删除**） |
| 更新助手 | 容器 `qq-farm-bot-updater`，心跳在 `runtime/update-agent.json` |
| NAS 侧 origin | `https://gh-proxy.org/https://github.com/602832789/qq-farm-bot.git`（**实测能拉到私密仓库**） |

SSH 从 Windows 用 paramiko 密码登录最省事（本机无 `sshpass`/`plink`）。sudo 提示 `Could not chdir to home directory` 是正常的，可忽略。

### 4.3 两条部署路径

**A. 手工（推荐，可控）**

```python
# 用 paramiko，分步执行，每步回传原始输出
pull:   cd /root/qq-farm-bot && git pull --ff-only
build:  cd /root/qq-farm-bot && docker compose up -d --build
verify: docker inspect qq-farm-bot --format '{{.State.Health.Status}}'
        curl -s http://127.0.0.1:3007/version.json
```

**B. NAS 自带脚本**（在 NAS 上跑）

```bash
bash scripts/nas-deploy.sh            # 更新
bash scripts/nas-deploy.sh rebuild    # 彻底重建
bash scripts/nas-deploy.sh report     # 只读诊断
```

### 4.4 部署完成判据（四条全中才算成功）

1. `docker inspect` → `running healthy`
2. `curl http://127.0.0.1:3007/version.json` → `appVersion` 等于刚提交的版本
3. 从本机 `curl http://192.168.31.183:3007/` → `HTTP 200`
4. 产物里能查到新代码的字符串：
   ```bash
   docker exec qq-farm-bot sh -c "cd /app/web/dist/assets && grep -c ui_theme_mode index-*.js"
   ```

> 容器日志里的 `账号 QQ 连接被拒绝 400 / 需要更新 Code` 是**账号态问题**（Code 过期），与代码改动无关，别误判成部署失败。

---

## 5. 已知坑位清单

| 坑 | 现象 | 处理 |
|---|---|---|
| `vite build` 撞 safe-delete | `genie-trash win32-x64.exe ETIMEDOUT` | 加 `--outDir dist-verify`，验证后删目录 |
| Bash 里调 `powershell` | 安全策略拒绝 | 用独立 PowerShell 工具，别从 bash 转 |
| 容器内查字符串的引号地狱 | `(empty)` 或 `unknown command` | 用 base64 传脚本：`echo <b64> \| base64 -d \| sh` |
| `pairedTheme()` 不对称 | 自动模式下 `dark-purple` 会漂移到 `dark-red` | 3 浅 5 深无法全对称；靠 `saveThemePair()` 记住实际配对缓解，别指望映射表 |
| `docs/CHANGELOG.md` 太大 | 整读会撑爆上下文 | 永远 `grep -n "v3\.72\."` 定位再读附近 |
| Codex/网关 `81001` 报错 | `prompt length exceeds 1044480` | 与本体项目无关，是 Codex 模型目录窗口虚高；见 §8 |
| 本地 3007 版本落后 | 本地显示 3.72.8 而仓库是 3.72.11 | 本地服务是旧进程，`bash start.sh --rebuild` 重启即可 |

---

## 6. 当前状态与待办

### 6.1 已完成（最近三轮）

| 版本 | 内容 |
|---|---|
| v3.72.9 (#571) | 程序更新修复（脏判定只统计已跟踪文件）+ 自动化开关反向同步 + 底部导航贴底 |
| v3.72.10 (#572) | 主题 auto/manual + 明暗配对记忆 + 系统配色监听 + 首帧防闪色 + `theme-mode.test.mjs` 18 项 |
| v3.72.11 (#573) | 首屏内联脚本补齐 auto 档位（真修复首帧闪色）+ 配对表交叉比对守卫 |
| v3.73.0 (#575) | 新增 `docs/HANDOVER.md`（本文） |

### 6.2 明确待办（按优先级）

1. **`pairedTheme` 对称性**（P2）：要不要补两套浅色主题凑成 5 对 5，或改成多对多映射。目前靠记忆实际配对绕过，不影响使用。
2. **本地服务版本落后**（P3）：本地 3007 跑的还是旧版本，需要 `bash start.sh --rebuild` 才与仓库一致。
3. **`docs/previews/` 去留**（P3）：里面是底部导航对比页、NAS 诊断脚本等临时产物，一直未入库。确认无价值后删，或归档到 `docs/` 正式目录。
4. **`.trial/`、`core/data-iso/`、`*.patch`**（P3）：同属临时产物，可清理但**不要提交**。
5. **视觉人工验收**（等你）：主题「跟随系统」的实际观感（系统切深色时是否还有闪色）需要你在手机/电脑上亲眼看一次，AI 不做视觉验收。

### 6.3 前端最近一轮主题相关改动落在哪

| 文件 | 改了什么 |
|---|---|
| `web/src/utils/theme.ts` | `THEME_MODE_KEY`、`ThemeMode`、`readSavedThemeMode/saveThemeMode`、`ThemePair`、`readSavedThemePair/saveThemePair`、`systemPrefersDark()`、`watchSystemTheme()`、`resolveInitialTheme()` |
| `web/src/stores/app.ts` | `themeMode`、`applySystemTheme()`、`setThemeMode()`、`onScopeDispose` 注销监听、`lastLight/lastDark` 用配对兜底 |
| `web/src/main.ts` | 挂载前 `applyThemeToDocument(resolveInitialTheme())` |
| `web/index.html` | 首屏脚本按 `ui_theme_mode` 解析 auto，内联 `pairs` 表兜底 |
| `web/src/components/ThemePalette.vue` | 顶部「自动 · 跟随系统」一组，按钮文案随状态变化 |
| `web/src/components/ThemeToggle.vue` | 透传 `mode` 与 `select-mode` |
| `web/tests/theme-mode.test.mjs` | 新增 18 项行为测试 |
| `web/tests/design-system.test.mjs` | 新增 1 项：配对表与 `theme.ts` 交叉比对 |

---

## 7. 踩过的真实教训

1. **「首帧防闪色」只做了一半**。`main.ts` 在挂载前跑了 `applyThemeToDocument`，看起来很对；但浏览器解析 `<script type="module">` 之前就已完成首帧渲染，`index.html` 里的内联脚本才是真正决定第一帧的地方。内联脚本只读 `ui_theme`，所以 auto 模式下必然先闪一帧。**改主题逻辑时必须同时改两处**，现在有守卫测试盯着。

2. **测试写错两处，反证代码没错**。写 `theme-mode.test.mjs` 时第一版把「往返对称」当成断言，跑出 3 个失败；核对后发现 2 个是我预期写错、1 个是 `pairedTheme` 真实缺陷。**测试失败先分辨是测试错还是代码错**，别直接改代码迁就测试。

3. **版本号空转（这条最坑，务必看）**。`version.mjs` 的 `collectSummary()` 在「详细记录」里找不到新条目时，会**回退取上一条已打标记录的标题**。于是连续小改会产生一串同名摘要 + 版本号白跳（实测连跳 #575→#576→#577→#578，摘要全是同一句）。

   正确姿势：

   - **先在 `docs/CHANGELOG.md` 的「详细记录」顶部写好本次条目**（`### YYYY-MM-DD · 标题`，然后写正文），再 `git commit`。钩子会补版本号，摘要也取得对。
   - **连续小改合并成一次提交**，别一个错别字一次提交。
   - 万一已经跳歪：改 `version.json` 的 `history[0].summary` + CHANGELOG 总览对应行，然后 **`git commit --no-verify`** 提交（用 `--no-verify` 才不会再触发递增）。这是唯一该用 `--no-verify` 的场景，日常提交不要用。

---

## 8. 与另一个项目的边界（别搞混）

本机还有一个 **Codex（OpenAI 桌面版）** 在跑，配置在 `~/.codex/`，走的是内网网关 `http://192.168.31.183:3065`。它和 QQ Farm Bot **没有任何代码关系**，只是同一台 NAS 上的另一个服务。

之前排查过的 `ModelArts.81001 prompt length exceeds 1044480` 属于 Codex 侧的问题（模型目录窗口虚高 × Codex 本地 tiktoken 计数比上游少 1.805 倍 × officeace 真实上限 1044480 × 网关对 400 不换源）。**不要在 QQ Farm Bot 里找这个报错的原因。**

网关面板：`http://192.168.31.183:3065`，API Key `sk-a2a-eca29d6a2ef3efaa1a203976b68b64da`，SSH 与 NAS 同一台机器。

---

## 9. 新会话开场白（直接复制）

```text
项目：QQ Farm Bot（C:\Users\60283\WorkBuddy\2026-11-02-04-05-57\qq-farm-bot）
先读：docs/HANDOVER.md（交接文档，含全部约定与坑位）
技术栈：core = Node20+Express+Socket.IO；web = Vue3+Vite7+TS+Pinia+UnoCSS
约定：禁 git add -A；版本号由 git 钩子自动 bump 不用手改；未跟踪的 .trial/ core/data-iso/
     docs/previews/ *.patch dist.bak-* 严禁入库；CHANGELOG 有 966KB 要 grep 不要整读。
验证：web 595/0 + vue-tsc + vite build --outDir dist-verify；core 约 1831/0（pnpm test）
部署：NAS 192.168.31.183:/root/qq-farm-bot，sudo docker compose up -d --build
完工判据：容器 healthy + /version.json 版本对上 + 局域网 HTTP 200 + 产物含新代码字符串

我要做的事：<在这里写需求>
```

---

## 10. 一句话给未来的自己

这个仓库有 6285 个已跟踪文件、近 2400 项测试、573 次更新记录，**不要凭印象改**。先 `git log --oneline -5` 看现场，`grep` 定位再读，改完跑四条验证，用真实输出说话。交接文档比记忆可靠，`git log` 比交接文档可靠。
