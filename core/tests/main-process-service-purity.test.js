/**
 * 主进程「直调服务」纯净度闸门。
 *
 * 背景（v3.67.2 真实事故）：`data-provider.ts` 里 `require('../services/activity-center')`
 * 主进程直调宠物游历面板，而主进程**从未 `loadProto()`**（只有 worker 启动与
 * `FARM_SOCKET_HOST=1` 的 host-server 调），`utils/proto.ts` 的 `types` 是模块级单例、
 * `sendMsgAsync` 绑在 worker 的 network 实例上 —— 于是面板 HTTP 200、内容整页为空，
 * 日志只有 `协议类型缺失: TravelGetMapRequest` 与 `Cannot read properties of undefined (reading 'encode')`。
 * 牧场托管策略同理：`require('../services/ranch')` 会把 `ranch/index.ts` 顶层拉进来，
 * 而 index 顶层就 require `./state` + `./actions`，那两个又顶层 require `utils/proto` + `utils/network`。
 *
 * 这条闸门拦的是**加载期依赖**，不是运行期分支：
 *   1. `data-provider.ts` 里每一个 `require('../...')` 都必须在下面登记（新增直调点必须当场表态）；
 *   2. 登记过的模块，沿着它**顶层** require/import 一路展开，依赖图里不允许出现
 *      `utils/network.ts` / `utils/proto.ts` / `services/friend/visit-strategy.ts`；
 *   3. 宠物游历两个装配文件连**函数体内的惰性 require** 都不许碰这三个模块；
 *   4. 面板用到的每个 worker 方法名必须在 `worker.ts` 有 `case '<name>':`、在
 *      `worker-manager.ts` 有超时登记（否则默认 10s 会把 85s/105s 的前端请求误判超时）；
 *   5. IPC 错误字段链逐字段位置断言（`message / code / errorMessage / name /
 *      outcomeUnknown / pendingOperationId`），防止「前端/UI/后端分支都齐、中间某环字段名
 *      对不上」这类全绿但静默失效的回潮。
 *
 * 为什么用依赖图而不是 `assert.match(src, /types\./)`：后者只能证明「这个文件里没有字面量
 * `types.`」，证明不了「加载它不会连带把 proto/network 拉进来」—— ranch 事故正是这种形状。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const DATA_PROVIDER = path.join(SRC, 'runtime', 'data-provider.ts');
const WORKER = path.join(SRC, 'core', 'worker.ts');
const WORKER_MANAGER = path.join(SRC, 'runtime', 'worker-manager.ts');

/** 主进程加载即污染的三个模块（`loadProto()` / 游戏连接 / 好友安静时段缓存都在这里）。 */
const FORBIDDEN_FILES = [
    path.join(SRC, 'utils', 'network.ts'),
    path.join(SRC, 'utils', 'proto.ts'),
    path.join(SRC, 'services', 'friend', 'visit-strategy.ts'),
];

/**
 * `data-provider.ts` 允许直连的模块清单。键是 require 里的原始 specifier，
 * 值写清「为什么它在主进程是安全的」，新增条目时必须补这句理由。
 */
const ALLOWED_SPECIFIERS = {
    '../services/account-resolver': '账号引用解析，纯内存匹配，不碰游戏连接',
    '../services/scheduler': '调度器注册表快照，纯本地调度状态',
    '../services/account-runtime-state': '账号运行态标记（running/offline），纯内存',
    '../services/activity-center/pet-travel-panel': '宠物游历主进程装配层：游戏数据回 worker，策略存档留本进程',
    '../services/ranch/automation-settings': '牧场托管策略存档读写，只依赖 models/store + ./policy',
    '../services/mystery-shop-history': '神秘商店历史，读落盘文件',
    '../services/panel-notification': '面板通知落盘读写',
    '../services/wx-keepalive': '掉线重登配置应用，只改系统设置',
    '../services/collections': '只调 reloadCollectionsConfigs()：fs 重读配置表；模块顶层不 require network/proto',
    '../services/wx-credential': '微信凭证续期，走 HTTP 换码，不碰游戏 WS',
    '../services/qq-credential': 'QQ 凭证重签，同上',
    '../config/gameConfig': 'loadConfigs() 重读配置表，纯 fs',
    '../services/ranch/policy': '牧场槽位策略的正/反投影纯函数，顶层只 import gameConfig 的 JSON 配置，不碰游戏连接层',
    '../services/activity-center/pet-travel-policy': '宠物游历托管策略的正/反投影纯函数，顶层只用 node:crypto，不碰游戏连接层',
};

/** 已废弃的直调写法：出现过即红（防止有人改回去）。 */
const RETIRED_SPECIFIERS = {
    '../services/activity-center': 'v3.67.2 的 P0 缺陷点：主进程直调宠物游历面板，整页静默空数据',
    '../services/ranch': 'index 顶层 require ./state + ./actions，那两个顶层 require utils/proto + utils/network',
};

const FORBIDDEN_LAZY_REQUIRE = /require\('[^']*?(?:utils\/network|utils\/proto|friend\/visit-strategy)'\)/;

/** 依赖图展开：只走模块作用域（零缩进）的 require/import —— 函数体内的惰性 require 不产生加载副作用。 */
function topLevelRequires(file) {
    const specs = [];
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        if (/^\s/.test(line)) continue;
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
        for (const m of line.matchAll(/require\('([^']+)'\)/g)) specs.push(m[1]);
        for (const m of line.matchAll(/^import\s[^;]*?from\s'([^']+)'/g)) specs.push(m[1]);
    }
    return specs;
}

function resolveSpecifier(fromFile, spec) {
    if (!spec.startsWith('.')) return null;
    const base = path.resolve(path.dirname(fromFile), spec);
    for (const candidate of [`${base}.ts`, path.join(base, 'index.ts'), `${base}.json`]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    return null;
}

/** 返回 { files, dirty }：dirty 是命中的禁止模块路径列表。 */
function scanDependencyGraph(entry) {
    const seen = new Set();
    const dirty = [];
    const stack = [entry];
    while (stack.length) {
        const file = stack.pop();
        if (seen.has(file)) continue;
        seen.add(file);
        if (FORBIDDEN_FILES.includes(file)) dirty.push(file);
        if (!file.endsWith('.ts')) continue;
        for (const spec of topLevelRequires(file)) {
            const next = resolveSpecifier(file, spec);
            if (next) stack.push(next);
        }
    }
    return { files: seen, dirty };
}

/**
 * 收集 data-provider 里的相对 require。
 *
 * 必须先剔掉注释行：`require('../services/ranch')` 正是「不能这么写」的说明文字本身，
 * 按字面量扫会把警告注释当成真调用。
 */
function collectDataProviderSpecifiers() {
    const lines = fs.readFileSync(DATA_PROVIDER, 'utf8').split(/\r?\n/);
    const code = lines
        .filter((line) => {
            const trimmed = line.trim();
            return !(trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*'));
        })
        .join('\n');
    const specs = new Set();
    for (const m of code.matchAll(/require\('(\.\.?\/[^']+)'\)/g)) specs.add(m[1]);
    return { src: code, specs };
}

test('data-provider 的每个直调 require 都在清单里登记，且已废弃的写法不再出现', () => {
    const { src, specs } = collectDataProviderSpecifiers();
    assert.ok(specs.size >= 10, `应解析出至少 10 个相对 require，实际 ${specs.size}`);

    const unregistered = [...specs].filter(spec => !(spec in ALLOWED_SPECIFIERS));
    assert.deepEqual(
        unregistered,
        [],
        'data-provider 新增了未登记的主进程直调点；确认它不会连带加载 utils/network 或 utils/proto 后，'
        + '把它加进 ALLOWED_SPECIFIERS 并写清理由',
    );

    for (const [spec, reason] of Object.entries(RETIRED_SPECIFIERS)) {
        assert.equal(
            src.includes(`require('${spec}')`),
            false,
            `data-provider 不该再 require('${spec}')：${reason}`,
        );
    }
});

test('登记过的直调模块，沿顶层依赖图展开也不会加载 network / proto / visit-strategy', () => {
    const problems = [];
    for (const spec of Object.keys(ALLOWED_SPECIFIERS)) {
        const entry = resolveSpecifier(DATA_PROVIDER, spec);
        assert.ok(entry, `清单里的 ${spec} 解析不到文件（路径写错了？）`);
        const { dirty } = scanDependencyGraph(entry);
        if (dirty.length) {
            problems.push(`${spec} -> ${dirty.map(f => path.relative(SRC, f)).join(' / ')}`);
        }
    }
    assert.deepEqual(problems, [], `这些主进程直调模块会连带加载游戏连接层：${problems.join('；')}`);
});

test('宠物游历两个装配文件连惰性 require 都不许碰 network / proto / visit-strategy', () => {
    for (const rel of [
        'services/activity-center/pet-travel-panel.ts',
        'services/activity-center/pet-travel.ts',
    ]) {
        const file = path.join(SRC, rel);
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        const offenders = lines
            .map((line, index) => ({ line, index }))
            .filter(({ line }) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
            .filter(({ line }) => FORBIDDEN_LAZY_REQUIRE.test(line))
            .map(({ index }) => `${rel}:${index + 1}`);
        assert.deepEqual(
            offenders,
            [],
            '主进程那份 types 表恒为空、userState 恒为空；'
            + '游戏数据与本人 GID / 安静时段必须经 worker 的 getPetTravelContext 带回',
        );
    }
});

test('面板用到的每个 worker 方法在 worker.ts 有 case、在 worker-manager 有超时登记', () => {
    const { PET_TRAVEL_WORKER_METHODS } = require('../dist/services/activity-center/pet-travel-panel');
    assert.ok(Array.isArray(PET_TRAVEL_WORKER_METHODS) && PET_TRAVEL_WORKER_METHODS.length >= 20);

    const workerSrc = fs.readFileSync(WORKER, 'utf8');
    const managerSrc = fs.readFileSync(WORKER_MANAGER, 'utf8');

    const missingCase = PET_TRAVEL_WORKER_METHODS.filter(name => !workerSrc.includes(`case '${name}':`));
    assert.deepEqual(missingCase, [], `worker.ts 缺少这些 case：${missingCase.join('、')}`);

    // 默认超时 10s，而前端 /pet-travel 的超时是 85s(GET) / 105s(POST)：
    // 不登记就会「前端还在等、后端已 reject」，用户看到的是转圈后报错。
    const missingTimeout = PET_TRAVEL_WORKER_METHODS.filter(
        name => !new RegExp(`\\b${name}:\\s*\\d`).test(managerSrc),
    );
    assert.deepEqual(missingTimeout, [], `worker-manager.ts 的 API_CALL_TIMEOUTS_MS 缺这些条目：${missingTimeout.join('、')}`);

    // 只读方法必须留在 READ_ONLY_PANEL_METHODS 里，否则要排自动化互斥队列，
    // 好友巡查等长任务会把队列占满，面板每次只读都要等几十秒。
    const readOnlyBlock = workerSrc.match(/READ_ONLY_PANEL_METHODS[\s\S]*?\]\);/);
    assert.ok(readOnlyBlock, '应能定位到 READ_ONLY_PANEL_METHODS');
    for (const name of ['getPetTravelContext', 'getBookProgress', 'getTravelActivity', 'getTravelMemory', 'getTravelPass', 'getTravelDiaries', 'getTravelCardHolders']) {
        assert.ok(
            readOnlyBlock[0].includes(`'${name}'`),
            `${name} 是只读接口，必须登记在 READ_ONLY_PANEL_METHODS 里`,
        );
    }
});

test('IPC 错误字段链逐字段保留（worker 抛出 → 主进程还原）', () => {
    const workerSrc = fs.readFileSync(WORKER, 'utf8');
    const managerSrc = fs.readFileSync(WORKER_MANAGER, 'utf8');

    // worker 侧 handleApiCall 的 catch：每个字段都要有确切位置，不能只判「有 catch」。
    const workerCatch = workerSrc.match(/\} catch \(e: any\) \{\s*error = \{[\s\S]*?\n {8}\};/);
    assert.ok(workerCatch, '应能定位到 handleApiCall 的错误构造块');
    for (const field of ['message', 'code', 'errorMessage', 'name', 'outcomeUnknown', 'pendingOperationId']) {
        assert.ok(
            new RegExp(`\\b${field}\\b`).test(workerCatch[0]),
            `worker 回包错误缺字段 ${field}：主进程还原不出来，前端对应分支静默失效`,
        );
    }

    // 主进程侧 errorFromWorkerPayload：同名字段必须逐个接住。
    const managerCatch = managerSrc.match(/function errorFromWorkerPayload[\s\S]*?\n {4}\}/);
    assert.ok(managerCatch, '应能定位到 errorFromWorkerPayload');
    for (const field of ['payload.message', 'payload.name', 'payload.code', 'errorMessage', 'outcomeUnknown', 'pendingOperationId']) {
        assert.ok(
            managerCatch[0].includes(field),
            `errorFromWorkerPayload 丢字段 ${field}：跨 IPC 后错误码/待核对号消失`,
        );
    }
});
