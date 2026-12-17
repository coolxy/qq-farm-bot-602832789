/**
 * 更新执行器（`update-executor.ts`）。
 *
 * 这条链路最容易「看起来对、其实不能用」：真的跑一次更新要拉代码、构建、重启，
 * 还得赌网络。所以把可验证的部分全部拆出来做单元测试：
 *   - 归档目录的命名/解析/快照/恢复/清理（release-layout，纯文件系统）
 *   - 执行器的各种拒绝路径（脏工作区、无上游、任务在跑、不支持的运行形态）
 *   - 容器部署下的宿主机更新助手（心跳、请求、占位作业）
 * 真正「按下按钮」的那一步由执行器 `tools/farm-release.mjs` 负责，这里只做静态护栏。
 *
 * 本地原有的作业视角功能（回滚、版本归档管理、旧检查通道）已随旧更新功能整体退役，
 * 相关用例一并移除；`release-store` / `release-compat` 两个只读层也已删除。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const layout = require('../dist/services/release-layout');
const { createUpdateExecutorService } = require('../dist/services/update-executor');

const REPO_ROOT = path.join(__dirname, '..', '..');

function read(relative) {
    return fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');
}

/** 造一个最小可用的假仓库：core/client.js + core/dist + web/dist + version.json。 */
function makeFakeRepo() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-release-'));
    const write = (relative, content) => {
        const target = path.join(root, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
    };
    write('core/client.js', '// entry\n');
    write('core/dist/config/config.js', "const DEFAULT_CLIENT_VERSION = '1.17.0.3_20261117';\nconst DEFAULT_WX_CLIENT_VERSION = '1.17.0.6_20261117';\n");
    write('core/dist/index.js', '// compiled\n');
    write('web/dist/index.html', '<html></html>\n');
    write('version.json', JSON.stringify({ version: '1.0.0', build: 1 }));
    // 一键更新要求仓库里存在执行器；没有它 applySupported 直接为 false，就测不到后面的拒绝路径。
    write('tools/farm-release.mjs', '// stub\n');
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    return root;
}

function cleanup(root) {
    fs.rmSync(root, { recursive: true, force: true });
}

test('release-layout：目录名可生成也可反向解析', () => {
    const stamp = layout.formatStamp(new Date(Date.UTC(2026, 10, 24, 12, 30, 45)));
    assert.equal(stamp, '20261124123045');

    const id = layout.buildReleaseId('backend', stamp, 'abc1234');
    assert.equal(id, 'backend-20261124123045-abc1234');

    const parsed = layout.parseReleaseId(id);
    assert.ok(parsed);
    assert.equal(parsed.kind, 'backend');
    assert.equal(parsed.shortCommit, 'abc1234');
    assert.equal(parsed.createdAt, Date.UTC(2026, 10, 24, 12, 30, 45));

    assert.equal(layout.parseReleaseId('not-a-release'), null);
    assert.equal(layout.parseReleaseId('backend-bogus'), null);
    assert.ok(layout.isValidReleaseId('web', 'web-20261124123045-abc1234'));
    assert.ok(!layout.isValidReleaseId('web', 'backend-20261124123045-abc1234'));
});

test('release-layout：快照与恢复是互逆的', () => {
    const root = makeFakeRepo();
    try {
        const snap = layout.snapshotRelease({
            repoRoot: root,
            kind: 'backend',
            commit: 'abcdef1234567890',
            shortCommit: 'abcdef1',
            commitSubject: '测试提交',
            version: '1.0.0',
            build: 1,
            stamp: '20261124123045',
        });
        assert.equal(snap.releaseId, 'backend-20261124123045-abcdef1');
        assert.ok(fs.existsSync(path.join(snap.dir, 'client.js')));
        assert.ok(fs.existsSync(path.join(snap.dir, 'dist', 'index.js')));
        assert.equal(snap.meta.commitSubject, '测试提交');
        assert.ok(snap.meta.artifactSizeBytes > 0);

        // 破坏现场再恢复，验证产物确实被覆盖回去了。
        fs.rmSync(path.join(root, 'core', 'dist'), { recursive: true, force: true });
        fs.writeFileSync(path.join(root, 'core', 'client.js'), '// 被改坏了\n', 'utf8');

        const restored = layout.restoreRelease({ repoRoot: root, releaseId: snap.releaseId });
        assert.equal(restored.kind, 'backend');
        assert.ok(fs.existsSync(path.join(root, 'core', 'dist', 'index.js')), 'dist 应该被恢复');
        assert.equal(fs.readFileSync(path.join(root, 'core', 'client.js'), 'utf8'), '// entry\n');
    }
    finally {
        cleanup(root);
    }
});

test('release-layout：恢复时整体替换产物并刷新时间戳', () => {
    const root = makeFakeRepo();
    try {
        const snap = layout.snapshotRelease({
            repoRoot: root,
            kind: 'web',
            commit: 'abcdef1234567890',
            shortCommit: 'abcdef1',
            commitSubject: '测试提交',
            version: '1.0.0',
            build: 1,
            stamp: '20261124123045',
        });

        // 上一版残留：替换必须是整体的，新版本没有的文件不能留下。
        fs.writeFileSync(path.join(root, 'web', 'dist', 'stale.js'), '// 旧文件\n', 'utf8');
        // Windows 上 `fs.cpSync` 会保留源文件时间（POSIX 上不会），把产物改成很旧的日期模拟。
        const indexHtml = path.join(root, 'web', 'dist', 'index.html');
        const old = new Date('2020-01-01T00:00:00Z');
        fs.utimesSync(indexHtml, old, old);

        layout.restoreRelease({ repoRoot: root, releaseId: snap.releaseId });

        assert.ok(!fs.existsSync(path.join(root, 'web', 'dist', 'stale.js')), '旧文件必须被整体替换掉');
        assert.ok(
            fs.statSync(indexHtml).mtimeMs > Date.parse('2021-01-01'),
            '恢复后时间戳要刷新，否则 start.sh 会判定产物过期并白构建一遍',
        );
    }
    finally {
        cleanup(root);
    }
});

test('release-layout：缺产物时拒绝归档，并给出缺了哪些', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-release-empty-'));
    try {
        assert.throws(
            () => layout.snapshotRelease({ repoRoot: root, kind: 'backend', commit: 'x', shortCommit: 'x' }),
            (err) => {
                assert.equal(err.code, 'RELEASE_ARTIFACTS_MISSING');
                assert.match(err.message, /core\/client\.js/);
                return true;
            },
        );
    }
    finally {
        cleanup(root);
    }
});

test('release-layout：激活状态记住 active / previous / history，且不会把同一个重复计入历史', () => {
    const root = makeFakeRepo();
    try {
        const runtimeDir = layout.resolveRuntimeDir(root);
        layout.activateRelease(runtimeDir, 'backend', 'backend-20261124123045-aaaaaaa');
        layout.activateRelease(runtimeDir, 'backend', 'backend-20261124124045-bbbbbbb');
        let state = layout.readActiveState(runtimeDir);
        assert.equal(state.backend.active, 'backend-20261124124045-bbbbbbb');
        assert.equal(state.backend.previous, 'backend-20261124123045-aaaaaaa');
        assert.deepEqual(state.backend.history, ['backend-20261124124045-bbbbbbb', 'backend-20261124123045-aaaaaaa']);

        // 重复激活同一个版本不应影响 previous。
        layout.activateRelease(runtimeDir, 'backend', 'backend-20261124124045-bbbbbbb');
        state = layout.readActiveState(runtimeDir);
        assert.equal(state.backend.previous, 'backend-20261124123045-aaaaaaa');
        assert.deepEqual(state.backend.history, ['backend-20261124124045-bbbbbbb', 'backend-20261124123045-aaaaaaa']);
    }
    finally {
        cleanup(root);
    }
});

test('release-layout：只保留最近 N 个版本，但绝不删当前运行的', () => {
    const root = makeFakeRepo();
    try {
        const runtimeDir = layout.resolveRuntimeDir(root);
        const releasesDir = layout.resolveReleasesDir(root);
        for (let i = 0; i < 4; i += 1) {
            layout.snapshotRelease({
                repoRoot: root,
                kind: 'backend',
                commit: `commit${i}`,
                shortCommit: `sha000${i}`,
                version: '1.0.0',
                build: i,
                stamp: `2026112412304${i}`,
            });
        }
        const activeId = 'backend-20261124123040-sha0000';
        layout.activateRelease(runtimeDir, 'backend', activeId);

        // keep=1 本应只留最新的那个，但 active 是最旧的，必须一起保住。
        const removed = layout.pruneReleases({
            releasesDir,
            keep: 1,
            active: layout.readActiveState(runtimeDir),
        });
        const remaining = layout.listReleaseDirs(releasesDir).map((item) => item.releaseId);
        assert.ok(remaining.includes(activeId), '当前运行版本不能被清理');
        assert.ok(remaining.includes('backend-20261124123043-sha0003'), '最新版本要保留');
        assert.equal(removed.length, 2);
    }
    finally {
        cleanup(root);
    }
});

/** 构造一个可控的 git 假实现：按命令返回预设输出。 */
function fakeGit(responses) {
    const calls = [];
    const execGit = async (cwd, args) => {
        const key = args.join(' ');
        calls.push(key);
        for (const [pattern, value] of responses) {
            if (key.includes(pattern)) {
                if (value instanceof Error) throw value;
                return value;
            }
        }
        return '';
    };
    return { execGit, calls };
}

function makeService(root, responses) {
    const { execGit, calls } = fakeGit(responses);
    const service = createUpdateExecutorService({
        repoRoot: root,
        runtimeDir: path.join(root, 'core', 'runtime'),
        releasesDir: path.join(root, 'releases'),
        isPackaged: false,
        execGit,
        spawnRunner: () => {
            throw new Error('测试里不应该真的拉起执行器');
        },
    });
    return { service, calls };
}

const BASE_GIT = [
    ['rev-parse --is-inside-work-tree', 'true\n'],
    ['rev-parse --abbrev-ref --symbolic-full-name', 'origin/master\n'],
    ['rev-parse --abbrev-ref HEAD', 'master\n'],
    ['rev-parse --short=7 HEAD', 'abc1234\n'],
    ['rev-parse HEAD', 'abcdef1234567890abcdef1234567890abcdef12\n'],
    ['log -1 --format=%s', '修复某处\n'],
    ['status --porcelain', ''],
    ['rev-list --left-right --count', '0\t0\n'],
];

test('system-update：非 git 目录直接给出「不支持」的原因，而不是抛错', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-release-nogit-'));
    try {
        const service = createUpdateExecutorService({
            repoRoot: root,
            runtimeDir: path.join(root, 'runtime'),
            releasesDir: path.join(root, 'releases'),
            isPackaged: false,
            execGit: async () => {
                throw new Error('should not run');
            },
        });
        const status = await service.getStatus();
        assert.equal(status.gitSupported, false);
        assert.match(status.unsupportedReason, /没有找到 git 仓库/);
        assert.equal(status.canApply, false);
    }
    finally {
        cleanup(root);
    }
});

test('system-update：工作区脏时拒绝一键更新，不拉起执行器', async () => {
    const root = makeFakeRepo();
    try {
        const { service } = makeService(root, [
            ...BASE_GIT.filter(([pattern]) => pattern !== 'status --porcelain'),
            ['status --porcelain', ' M core/src/index.ts\n'],
        ]);
        await assert.rejects(
            () => service.applyUpdate({ pullFirst: true }),
            (err) => {
                assert.equal(err.code, 'DIRTY_WORKTREE');
                assert.match(err.message, /未提交改动/);
                return true;
            },
        );
    }
    finally {
        cleanup(root);
    }
});

test('system-update：没有跟踪远端分支时拒绝更新', async () => {
    const root = makeFakeRepo();
    try {
        const { service } = makeService(root, [
            ...BASE_GIT.filter(([pattern]) => pattern !== 'rev-parse --abbrev-ref --symbolic-full-name'),
            ['rev-parse --abbrev-ref --symbolic-full-name', new Error('no upstream')],
        ]);
        await assert.rejects(
            () => service.applyUpdate({ pullFirst: true }),
            (err) => {
                assert.equal(err.code, 'NO_UPSTREAM');
                return true;
            },
        );
    }
    finally {
        cleanup(root);
    }
});

test('system-update：代码已是最新且运行的也是它时，拒绝空更新', async () => {
    const root = makeFakeRepo();
    try {
        const { service } = makeService(root, BASE_GIT);
        // 让 startupCommit 与 HEAD 相同（默认实现就是这么读的）。
        await service.getStatus();
        await assert.rejects(
            () => service.applyUpdate({ pullFirst: true }),
            (err) => {
                assert.equal(err.code, 'NOTHING_TO_APPLY');
                return true;
            },
        );
    }
    finally {
        cleanup(root);
    }
});

test('system-update：作业状态写着 running 但进程已死时，判定为失败并落盘', async () => {
    const root = makeFakeRepo();
    try {
        const runtimeDir = path.join(root, 'core', 'runtime');
        fs.mkdirSync(runtimeDir, { recursive: true });
        layout.writeJsonAtomic(path.join(runtimeDir, 'update-job.json'), {
            id: 'upd_dead',
            action: 'update',
            // 一个几乎不可能存在的 pid：判定逻辑必须看 pid 活性，而不是只看状态位。
            pid: 999999,
            status: 'running',
            phase: '构建前端',
            startedAt: Date.now() - 60000,
            updatedAt: Date.now() - 30000,
            recentLines: ['[阶段] 构建前端'],
        });
        const service = createUpdateExecutorService({
            repoRoot: root,
            runtimeDir,
            releasesDir: path.join(root, 'releases'),
            isPackaged: false,
            execGit: fakeGit(BASE_GIT).execGit,
        });
        const job = service.readJob();
        assert.equal(job.status, 'failed');
        assert.match(job.error, /更新进程已退出/);
        const persisted = JSON.parse(fs.readFileSync(path.join(runtimeDir, 'update-job.json'), 'utf8'));
        assert.equal(persisted.status, 'failed', '尸检结果要落盘，否则面板会一直转圈');
    }
    finally {
        cleanup(root);
    }
});

test('执行器与后端共用同一份目录布局实现，不允许各自复制一套命名规则', () => {
    const runner = read('tools/farm-release.mjs');
    assert.match(runner, /release-layout\.js/, '执行器必须 require release-layout.js，而不是自己拼目录名');
    assert.ok(
        !/backend-\\d\{14\}/.test(runner),
        '执行器里不该出现第二套 releaseId 正则',
    );
    // 执行器必须能脱离父进程运行：detached 由后端负责，这里守住关键调用形态。
    const service = read('core/src/services/update-executor.ts');
    assert.match(service, /detached: true/, '后端拉起执行器时必须 detached');
    assert.match(service, /child\.unref\(\)/, '必须 unref，否则后端退出会带走执行器');
});

test('启动脚本与忽略规则：运行时目录不能污染工作区', () => {
    const gitignore = read('.gitignore');
    assert.match(gitignore, /^releases\/$/m, 'releases/ 必须忽略，否则脏工作区检查永远过不了');
    assert.match(gitignore, /^core\/runtime\/$/m, 'core/runtime/ 必须忽略');
});

test('执行器有稳定副本：回滚到没有 tools/farm-release.mjs 的旧版本也删不掉它', () => {
    const root = makeFakeRepo();
    try {
        // 真实仓库里执行器依赖这份布局实现，副本要把它一起搬过去。
        const layoutSource = path.join(root, 'core', 'src', 'services', 'release-layout.js');
        fs.mkdirSync(path.dirname(layoutSource), { recursive: true });
        fs.writeFileSync(layoutSource, '// layout stub\n', 'utf8');

        const first = layout.installStableRunner(root);
        assert.equal(first.installed, true);
        assert.equal(first.updated, true, '首次安装必须写盘');
        assert.equal(first.runnerPath, path.join(root, 'core', 'runtime', 'runner', 'farm-release.mjs'));
        assert.ok(fs.existsSync(first.runnerPath), '副本要落在 core/runtime/runner 下');
        assert.ok(fs.existsSync(first.layoutPath), '布局实现要跟着搬，执行器才能完全脱离工作树');
        assert.equal(layout.locateRunner(root), first.runnerPath, '有副本时优先用副本');

        // 内容没变就不重写，避免每次拉起都把 mtime 刷掉。
        const second = layout.installStableRunner(root);
        assert.equal(second.installed, true);
        assert.equal(second.updated, false);

        // 模拟回滚：git reset 到还没有执行器的旧提交，tools/ 下的源码整目录消失。
        fs.rmSync(path.join(root, 'tools'), { recursive: true, force: true });
        const third = layout.installStableRunner(root);
        assert.equal(third.installed, false, '源码没了要如实报告，但不能抛错');
        assert.match(third.reason, /farm-release\.mjs/);
        assert.ok(fs.existsSync(first.runnerPath), '副本必须还在');
        assert.equal(layout.locateRunner(root), first.runnerPath);
    }
    finally {
        cleanup(root);
    }
});

test('执行器先自举到稳定目录再干活，避免回滚时把自己删掉', () => {
    const runner = read('tools/farm-release.mjs');
    assert.match(runner, /installStableRunner\(/, '干活之前必须先安装稳定副本');
    assert.match(runner, /STABLE_MARK/, '要有递归保护标记，否则会不断重启自己');

    const bootstrapAt = runner.indexOf('await ensureRunningFromStableCopy()');
    const jobAt = runner.indexOf('const currentJob = readJob()');
    assert.ok(bootstrapAt > 0, '必须真的调用自举');
    assert.ok(bootstrapAt < jobAt, '自举要早于读作业状态，否则父进程会先写脏作业状态再退出');
});

test('后端拉起的是稳定副本，不是工作树里的执行器', () => {
    const service = read('core/src/services/update-executor.ts');
    assert.match(service, /layout\.installStableRunner\(/, '拉起前刷新副本');
    assert.match(service, /layout\.locateRunner\(/, '拉起路径必须走 locateRunner');
});

test('重启成功的判据是接口能答话，而不是 pid 还活着', () => {
    const runner = read('tools/farm-release.mjs');
    assert.match(runner, /\/api\/game-version/, '必须探测这个接口：它不需要鉴权，还带运行版本号');
    assert.match(runner, /async function probeService/);
    assert.match(runner, /shellAlive/, 'Windows 上 pid 文件里是 MSYS pid，必须交给 shell 再判一次');
    assert.match(
        runner,
        /if \(shell && isAlive\(recorded\)/,
        'pid 文件里有活进程就走 stop.sh，不能要求它与调用方 pid 相等（会退化成只杀父进程）',
    );
});

test('路由挂载：程序更新接口挂在管理端鉴权之后', () => {
    const routes = read('core/src/controllers/admin/program-update-routes.ts');
    assert.match(routes, /app\.use\('\/api\/program-update', createAuthRequired\(ctx\)\)/, '必须先过鉴权');
    for (const endpoint of ['', '/check', '/install']) {
        assert.ok(routes.includes(`/api/program-update${endpoint}`), `缺少接口 ${endpoint}`);
    }
    const index = read('core/src/controllers/admin/index.ts');
    assert.match(index, /mountProgramUpdateRoutes\(app, ctx\)/, '路由要在 index.ts 里挂上');
    assert.match(index, /createUpdateExecutorSafely/, '服务初始化失败必须降级，不能拖垮管理端');
});

test('旧的作业视角接口已经退役', () => {
    // 本地原有的更新功能移除后，/api/system-update/* 整套路由与挂载都不能留。
    const index = read('core/src/controllers/admin/index.ts');
    assert.ok(!/mountSystemUpdateRoutes/.test(index), 'index.ts 不该再挂旧的更新路由');
    assert.ok(!/system-update-routes/.test(index), 'index.ts 不该再 require 旧路由文件');
    assert.throws(
        () => read('core/src/controllers/admin/system-update-routes.ts'),
        '旧路由文件应该已经删除',
    );
});

test('前端入口 HTML 必须每次回源，否则更新后浏览器还在跑旧 bundle', () => {
    const index = read('core/src/controllers/admin/index.ts');
    assert.match(index, /no-cache, no-store, must-revalidate/, 'index.html 要禁用缓存');
});

/* ────────────────────────────────────────────────────────────────────────────
 * Docker 容器部署：没有 .git、没有 git 命令、也没有更新执行器。
 * 这条路径以前会把源码部署的诊断原样搬过来（「没有找到 git 仓库（/app）」
 * 「缺少更新执行器」），NAS 用户看到这两句既不知道发生了什么，也不知道该做什么。
 * 现在的要求是：说清「版本由镜像决定」，给出宿主机重建命令，并且检查更新仍然可用。
 * ──────────────────────────────────────────────────────────────────────────── */

/** 造一个容器形态的服务：没有 .git、没有 tools/，只有会被镜像打进去的 version.json。 */
function makeDockerService(overrides = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-release-docker-'));
    const localVersion = overrides.localVersion || { version: '3.36.2', build: 255 };
    fs.writeFileSync(path.join(root, 'version.json'), JSON.stringify(localVersion), 'utf8');
    const calls = [];
    const service = createUpdateExecutorService({
        repoRoot: root,
        runtimeDir: path.join(root, 'runtime'),
        releasesDir: path.join(root, 'releases'),
        mode: 'docker',
        remoteRepo: '602832789/qq-farm-bot',
        execGit: async () => {
            throw new Error('容器里没有 git，任何 git 调用都是 bug');
        },
        spawnRunner: () => {
            throw new Error('容器里不该拉起更新执行器');
        },
        fetchImpl: async (url) => {
            calls.push(String(url));
            return new Response(JSON.stringify({ version: '3.36.2', build: 255 }), { status: 200 });
        },
        ...overrides,
    });
    return { service, root, calls };
}

test('Docker 部署：说明指向宿主机重建，不再报「没有 git 仓库 / 缺少执行器」', async () => {
    const { service, root } = makeDockerService();
    try {
        const status = await service.getStatus();
        assert.equal(status.mode, 'docker');
        assert.equal(status.gitSupported, false);
        assert.match(status.unsupportedReason, /Docker 容器/);
        assert.ok(!status.unsupportedReason.includes('没有找到 git 仓库'), '容器部署不该出现源码部署的诊断');
        assert.match(status.applyUnsupportedReason, /宿主机/);
        assert.ok(!status.applyUnsupportedReason.includes('缺少更新执行器'), '容器语境里谈执行器没有意义');
        assert.equal(status.applySupported, false);
        // 检查更新要仍然可用——只是换一条不依赖 git 的通道
        assert.equal(status.canCheck, true);
        assert.equal(status.deployCommand, 'git pull --ff-only && docker compose up -d --build');
        // 版本号从 version.json 读，容器里也看得见（以前这里会显示「未知」）
        assert.equal(status.localVersion, '3.36.2');
        assert.equal(status.localBuild, 255);
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：检查更新走阶段机的官方发布通道，能判定有新版本', async () => {
    // 容器里没有 git，版本判定由阶段机的「官方发布通道」负责：
    // 读 GitHub Releases 的最新稳定版，给出版本号与发布页。
    const { service, root, calls } = makeDockerService({
        fetchImpl: async (url) => {
            calls.push(String(url));
            return new Response(JSON.stringify({
                tag_name: 'v3.37.0',
                draft: false,
                prerelease: false,
            }), { status: 200 });
        },
    });
    try {
        const state = await service.programUpdate.check();
        assert.equal(state.phase, 'available', '容器部署没有提交号可比，但版本号更新就该是 available');
        assert.equal(state.latestVersion, '3.37.0');
        assert.ok(calls.some((url) => /api\.github\.com\/repos\/602832789\/qq-farm-bot\/releases\/latest/.test(url)));
        // 「有更新」这件事要能传到对外状态里（否则面板不给安装按钮）
        const view = await service.programUpdate.publicState();
        assert.equal(view.updateAvailable, true);
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：远端与本地同版本时不提示更新', async () => {
    const { service, root } = makeDockerService({
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.36.2',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        const state = await service.programUpdate.check();
        assert.equal(state.phase, 'current', '版本一致就不该提示更新');
        assert.equal(state.latestVersion, '3.36.2');
        const view = await service.programUpdate.publicState();
        assert.equal(view.updateAvailable, false, '同版本不能报「有更新」');
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：远端读不到时给出原因，不抛错', async () => {
    const { service, root } = makeDockerService({
        fetchImpl: async () => new Response('', { status: 404 }),
    });
    try {
        // 关键：检查失败要变成一条可读的原因，而不是让面板弹一个 400
        const state = await service.programUpdate.check();
        assert.equal(state.phase, 'manual');
        assert.ok(state.reason.length > 0, '要给出可读原因');
        assert.ok(!/404/.test(state.reason), '原始状态码不该透给用户');
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：版本比较按语义化版本号，3.10.0 不会被当成比 3.9.0 旧', async () => {
    // 阶段机用语义化版本比较：字符串比较会把 3.10.0 判成比 3.9.0 旧。
    const semverCase = makeDockerService({
        localVersion: { version: '3.9.0', build: 0 },
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.10.0',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        const state = await semverCase.service.programUpdate.check();
        assert.equal(state.phase, 'available');
        assert.equal(state.latestVersion, '3.10.0');
        const view = await semverCase.service.programUpdate.publicState();
        assert.equal(view.updateAvailable, true, '3.10.0 应该比 3.9.0 新');
    }
    finally {
        cleanup(semverCase.root);
    }
});

test('源码部署：没有 .git 时仍按源码语义报「没有找到 git 仓库」', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-release-source-'));
    try {
        fs.writeFileSync(path.join(root, 'version.json'), JSON.stringify({ version: '3.36.2', build: 255 }), 'utf8');
        const service = createUpdateExecutorService({
            repoRoot: root,
            runtimeDir: path.join(root, 'runtime'),
            releasesDir: path.join(root, 'releases'),
            mode: 'source',
            execGit: async () => {
                throw new Error('should not run');
            },
        });
        const status = await service.getStatus();
        assert.match(status.unsupportedReason, /没有找到 git 仓库/);
        assert.equal(status.deployCommand, '', '源码部署不该出现容器重建命令');
    }
    finally {
        cleanup(root);
    }
});

/* ────────────────────────────────────────────────────────────────────────────
 * Docker 部署的「当前版本」与「一键更新」。
 *
 * 两个真实缺陷：
 *   1. 面板「当前运行版本」显示「未知」。原因是镜像运行阶段漏拷 version.json，
 *      而 releases 归档在容器里本来就是空的 —— 两条来源同时断，只剩一个「未知」。
 *   2. 容器部署只能给一句「请去宿主机执行命令」。有更新助手（独立容器）时，
 *      面板点一下就该能更新；没有时要说清怎么启用，而不是给个灰按钮。
 * ──────────────────────────────────────────────────────────────────────────── */

/** 造一份更新助手心跳，模拟 updater 容器正在跑。 */
function writeAgentHeartbeat(runtimeDir, overrides = {}) {
    fs.mkdirSync(runtimeDir, { recursive: true });
    const now = Date.now();
    fs.writeFileSync(path.join(runtimeDir, 'update-agent.json'), JSON.stringify({
        protocol: 1,
        pid: 1,
        startedAt: now,
        heartbeatAt: now,
        projectDir: '/project',
        ...overrides,
    }), 'utf8');
}

test('Docker 部署：根 version.json 缺失时退到前端构建产物里的版本', async () => {
    // 复现线上现象：镜像运行阶段没有 /app/version.json（Dockerfile 曾经只在 web 构建
    // 阶段拷过），而容器里永远没有 releases 归档，面板于是显示「未知」。
    const { service, root } = makeDockerService();
    try {
        fs.rmSync(path.join(root, 'version.json'));
        fs.mkdirSync(path.join(root, 'web', 'dist'), { recursive: true });
        fs.writeFileSync(path.join(root, 'web', 'dist', 'version.json'), JSON.stringify({
            buildId: '3.36.3-256-1795523799367',
            appVersion: '3.36.3',
            appBuild: 256,
            builtAt: 1795523799367,
        }), 'utf8');

        const status = await service.getStatus();
        assert.equal(status.localVersion, '3.36.3', '前端产物里有版本号，就不该显示「未知」');
        assert.equal(status.localBuild, 256);
        assert.equal(status.webVersion, '3.36.3');
        assert.equal(status.webBuild, 256);
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：没有更新助手时不能一键更新，但给出启用命令', async () => {
    const { service, root } = makeDockerService();
    try {
        const status = await service.getStatus();
        assert.equal(status.applySupported, false, '助手不在，面板不能假装能更新');
        assert.equal(status.canApply, false);
        assert.equal(status.dockerAgent.available, false);
        assert.match(status.dockerAgent.reason, /docker compose --profile update up -d/, '要说清怎么启用');
        assert.equal(status.agentEnableCommand, 'docker compose --profile update up -d');
        assert.equal(status.applyUnsupportedReason, status.dockerAgent.reason, '禁用原因直接用人话');
        assert.equal(status.deployCommand, 'git pull --ff-only && docker compose up -d --build', '手动命令仍然保留');
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：助手心跳新鲜时面板可以一键更新', async () => {
    const { service, root } = makeDockerService();
    try {
        writeAgentHeartbeat(path.join(root, 'runtime'));
        const status = await service.getStatus();
        assert.equal(status.dockerAgent.available, true);
        assert.equal(status.dockerAgent.projectDir, '/project');
        assert.equal(status.applySupported, true);
        assert.equal(status.canApply, true);
        assert.equal(status.applyUnsupportedReason, '', '能更新就不该留禁用原因');
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：心跳过期等于助手已停止', async () => {
    const { service, root } = makeDockerService();
    try {
        // 5 分钟没心跳：判死阈值是 120 秒
        writeAgentHeartbeat(path.join(root, 'runtime'), { heartbeatAt: Date.now() - 300000 });
        const status = await service.getStatus();
        assert.equal(status.dockerAgent.available, false);
        assert.match(status.dockerAgent.reason, /没有心跳|已经 \d+ 分钟/);
        assert.equal(status.canApply, false);
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：点立即更新会写下请求与占位作业', async () => {
    const { service, root } = makeDockerService({
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.37.0',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        const runtime = path.join(root, 'runtime');
        writeAgentHeartbeat(runtime);
        // 先检查：阶段机要先知道「有可用更新」，否则 begin() 会以
        // check_update_first 拒绝发起更新。
        const checked = await service.programUpdate.check();
        assert.equal(checked.phase, 'available');

        const result = await service.applyUpdate();

        assert.equal(result.job.status, 'running', '面板要立刻看到一条 running 的作业');
        assert.equal(result.job.fromCommit, 'v3.36.2');
        assert.equal(result.job.targetCommit, 'v3.37.0');
        assert.equal(result.status.job.status, 'running');

        const request = JSON.parse(fs.readFileSync(path.join(runtime, 'update-request.json'), 'utf8'));
        assert.match(request.id, /^docker_[0-9a-f]{8}$/, '请求号要能对上作业');
        assert.equal(request.fromVersion, '3.36.2');
        assert.equal(request.targetVersion, '3.37.0');

        const job = JSON.parse(fs.readFileSync(path.join(runtime, 'update-job.json'), 'utf8'));
        assert.equal(job.origin, 'app', '助手靠 origin 区分「占位」与「自己写的结果」');
        assert.equal(job.requestId, request.id);
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：助手不在 / 远端没新版本 时都拒绝发起更新', async () => {
    const noAgent = makeDockerService({
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.38.0',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        await assert.rejects(
            () => noAgent.service.applyUpdate(),
            (err) => err.code === 'DOCKER_AGENT_UNAVAILABLE',
            '没有助手就不能发起更新',
        );
    }
    finally {
        cleanup(noAgent.root);
    }

    const sameVersion = makeDockerService({
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.36.2',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        writeAgentHeartbeat(path.join(sameVersion.root, 'runtime'));
        // 先检查：同版本时阶段是 current，不是 available。
        const checked = await sameVersion.service.programUpdate.check();
        assert.equal(checked.phase, 'current');
        await assert.rejects(
            () => sameVersion.service.applyUpdate(),
            (err) => err.code === 'NOTHING_TO_APPLY',
            '远端和本地一样就不该让 NAS 白重建一次镜像',
        );
        assert.ok(!fs.existsSync(path.join(sameVersion.root, 'runtime', 'update-request.json')), '拒绝时不该留下请求文件');
    }
    finally {
        cleanup(sameVersion.root);
    }
});

test('Docker 部署：作业挂在 running 但助手心跳没了，判定为中断而不是一直转圈', async () => {
    const { service, root } = makeDockerService();
    try {
        const runtime = path.join(root, 'runtime');
        fs.mkdirSync(runtime, { recursive: true });
        fs.writeFileSync(path.join(runtime, 'update-job.json'), JSON.stringify({
            id: 'docker_dead0001',
            requestId: 'docker_dead0001',
            origin: 'agent',
            action: 'update',
            // 助手在别的容器里，它的 pid 在后端命名空间里毫无意义（通常是 1，永远存在）
            pid: 1,
            status: 'running',
            phase: '正在重建镜像',
            startedAt: Date.now() - 60000,
            updatedAt: Date.now() - 60000,
            recentLines: [],
        }), 'utf8');

        const status = await service.getStatus();
        assert.equal(status.job.status, 'failed', '心跳没了就不能还显示进行中');
        assert.match(status.job.error, /更新助手已停止/);
        assert.equal(status.canApply, false, '中断的作业不该继续占着「可更新」状态');
        // 尸检结果要落盘，否则刷新页面又变回 running
        const persisted = JSON.parse(fs.readFileSync(path.join(runtime, 'update-job.json'), 'utf8'));
        assert.equal(persisted.status, 'failed');
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：助手写秒级心跳也要判成在线，不能算成几十年没心跳', async () => {
    const { service, root } = makeDockerService();
    try {
        const runtimeDir = path.join(root, 'runtime');
        fs.mkdirSync(runtimeDir, { recursive: true });
        // 宿主机脚本是 sh + BusyBox date，只能拿到 `date +%s` 的秒；后端按毫秒比。
        // 不做归一化的话 age 会等于「当前毫秒时间戳」本身，面板打出「已经 29896434 分钟没有心跳」。
        const seconds = Math.floor(Date.now() / 1000);
        fs.writeFileSync(path.join(runtimeDir, 'update-agent.json'), JSON.stringify({
            protocol: 1,
            pid: 1,
            startedAt: seconds - 60,
            heartbeatAt: seconds,
            projectDir: '/project',
        }), 'utf8');

        const status = await service.getStatus();
        assert.equal(status.dockerAgent.available, true, status.dockerAgent.reason);
        assert.equal(status.dockerAgent.reason, '');
        assert.equal(status.applySupported, true);
        // 折算成毫秒，面板 formatTime 才不会把心跳显示成 1970 年
        assert.ok(status.dockerAgent.heartbeatAt > 1e12, `heartbeatAt 应为毫秒：${status.dockerAgent.heartbeatAt}`);
        assert.ok(Date.now() - status.dockerAgent.heartbeatAt < 5000, '心跳经过折算后应贴近当前时间');
    }
    finally {
        cleanup(root);
    }
});

test('Docker 部署：作业时间戳是秒时不会被误判成「任务已中断」', async () => {
    const { service, root } = makeDockerService();
    try {
        const runtimeDir = path.join(root, 'runtime');
        fs.mkdirSync(runtimeDir, { recursive: true });
        const seconds = Math.floor(Date.now() / 1000);
        fs.writeFileSync(path.join(runtimeDir, 'update-agent.json'), JSON.stringify({
            protocol: 1,
            pid: 1,
            startedAt: seconds - 120,
            heartbeatAt: seconds,
            projectDir: '/project',
        }), 'utf8');
        fs.writeFileSync(path.join(runtimeDir, 'update-job.json'), JSON.stringify({
            id: 'docker_abc12345',
            action: 'update',
            status: 'running',
            phase: '拉取代码',
            startedAt: seconds - 5,
            updatedAt: seconds,
            recentLines: [],
        }), 'utf8');

        const status = await service.getStatus();
        assert.equal(status.job?.status, 'running', '心跳新鲜时不该把运行中的作业尸检掉');
        assert.ok(status.job.startedAt > 1e12, '作业时间同样要折算成毫秒');
        assert.ok(status.job.updatedAt > 1e12);
    }
    finally {
        cleanup(root);
    }
});

/* ────────────────────────────────────────────────────────────────────────────
 * 容器部署的「一键更新」闭环护栏。
 *
 * 这条链路曾经是**断**的，而且断得很隐蔽：
 *   容器部署没有 git → check() 走不到 git 那条路 → 落到 `manual` 阶段
 *   → begin() 抛 check_update_first → 「立即更新」按钮永远点不动
 *   → 宿主机更新助手整套机制形同虚设
 *
 * 现在容器部署用**版本号比较**判定有没有新版本，落到 `available` / `current`，
 * 「能不能装」单独由 canInstall（助手在不在）回答。
 * ──────────────────────────────────────────────────────────────────────────── */

test('容器部署：没有 git 也要能检查出「有新版本」，否则一键更新是死的', async () => {
    const { service, root } = makeDockerService({
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.99.0',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        const state = await service.programUpdate.check();
        assert.equal(state.phase, 'available', '容器部署没有提交号可比，但版本号更新就是有更新');
        assert.equal(state.latestVersion, '3.99.0');
        const view = await service.programUpdate.publicState();
        assert.equal(view.updateAvailable, true, '对外状态要能传出「有更新」');
    }
    finally {
        cleanup(root);
    }
});

test('容器部署：助手不在时阶段仍是 available，但 installable 为 false', async () => {
    // 「有没有新版本」和「能不能装」是两件事。
    // 助手没起来时如实说「有更新但这台部署装不了」，而不是把「有更新」也藏起来。
    const { service, root } = makeDockerService({
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.99.0',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        await service.programUpdate.check();
        const view = await service.programUpdate.publicState();
        assert.equal(view.updateAvailable, true);
        assert.equal(view.installable, false, '没有助手就装不了');
    }
    finally {
        cleanup(root);
    }
});

test('容器部署：助手在时 installable 为 true，且能真正发起更新', async () => {
    const { service, root } = makeDockerService({
        fetchImpl: async () => new Response(JSON.stringify({
            tag_name: 'v3.99.0',
            draft: false,
            prerelease: false,
        }), { status: 200 }),
    });
    try {
        writeAgentHeartbeat(path.join(root, 'runtime'));
        await service.programUpdate.check();
        const view = await service.programUpdate.publicState();
        assert.equal(view.installable, true, '助手在就应该能装');

        // begin() 不再被 check_update_first 卡住
        const begun = service.programUpdate.begin();
        assert.equal(begun.phase, 'queued');

        const result = await service.applyUpdate();
        assert.equal(result.job.status, 'running');
        const request = JSON.parse(fs.readFileSync(path.join(root, 'runtime', 'update-request.json'), 'utf8'));
        assert.equal(request.targetVersion, '3.99.0', '请求里要带上目标版本，助手照着它拉代码');
    }
    finally {
        cleanup(root);
    }
});

test('容器部署：还没检查过就发起更新要明确拒绝，而不是装了个空', async () => {
    const { service, root } = makeDockerService();
    try {
        writeAgentHeartbeat(path.join(root, 'runtime'));
        await assert.rejects(
            () => service.applyUpdate(),
            (err) => err.code === 'CHECK_UPDATE_FIRST',
            '没检查过就更新 = 不知道该装哪个版本',
        );
        assert.ok(!fs.existsSync(path.join(root, 'runtime', 'update-request.json')), '拒绝时不该留下请求文件');
    }
    finally {
        cleanup(root);
    }
});

test('旧的作业视角接口已经退役', () => {
    const index = read('core/src/controllers/admin/index.ts');
    assert.ok(!/mountSystemUpdateRoutes/.test(index), '旧的作业视角路由不该再挂载');
    assert.ok(!/system-update-routes/.test(index));
    assert.throws(
        () => read('core/src/controllers/admin/system-update-routes.ts'),
        '旧的路由文件应该已经删除',
    );

    // 只读层（历史版本归档 / 兼容读取）也一并退役
    assert.throws(() => read('core/src/services/release-store.ts'));
    assert.throws(() => read('core/src/services/release-compat.ts'));
});
