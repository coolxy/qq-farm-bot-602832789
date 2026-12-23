/**
 * 程序更新（阶段视角）。
 *
 * 这条链路有几处「看起来能跑、实际会把用户带沟里」的地方，所以逐条钉死：
 *
 *   - **信任源校验**：更新源必须在本仓库白名单里，且要按 git 的 `insteadOf` 规则折算过
 *     生效地址。https / ssh / scp 三种写法都要认，只认 https 会误伤 SSH 部署的用户。
 *     白名单**不允许**被「当前远端」自动追加 —— 那等于谁部署谁受信任。
 *   - **发布通道**：只接受正式版。draft / prerelease 必须拒 —— 把预发布版推给用户
 *     等于让用户当测试员。
 *   - **阶段状态机**：idle → current/available → queued → applied/failed，
 *     活动阶段不允许并发再发起一次更新。
 *   - **失败原因白名单**：捕获到的异常只当查表键，原始消息/路径/地址绝不透出。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    createProgramUpdateService,
    parseProgramVersion,
    normalizeRepoSlug,
    assertTrustedOrigin,
    isVersionNewer,
    TRUSTED_SOURCES,
    UPDATE_FAILURES,
    PHASE_LABELS,
    ACTIVE_PHASES,
} = require('../dist/services/program-update');

/** 造一个临时运行目录（阶段状态文件落在这里）。 */
function makeRuntimeDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'farm-program-update-'));
}

/** 造一个临时仓库根，放 version.json。 */
function makeRepoRoot(version = '1.0.0') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-program-repo-'));
    fs.writeFileSync(
        path.join(root, 'version.json'),
        JSON.stringify({ version, build: 1 }),
        'utf8',
    );
    return root;
}

/** 假 git 执行器：按「命令首参」路由。 */
function makeGit(routes) {
    return async (_cwd, args) => {
        const key = args.join(' ');
        for (const [pattern, handler] of Object.entries(routes)) {
            if (key.includes(pattern)) {
                if (typeof handler === 'function')
                    return handler(args);
                return handler;
            }
        }
        throw new Error(`unexpected git call: ${key}`);
    };
}

// ── 版本号解析 ────────────────────────────────────────────────────────────

test('parseProgramVersion 接受合法语义化版本', () => {
    assert.equal(parseProgramVersion('1.2.3'), '1.2.3');
    assert.equal(parseProgramVersion('0.0.1'), '0.0.1');
    assert.equal(parseProgramVersion('3.63.1'), '3.63.1');
    assert.equal(parseProgramVersion('1.0.0-beta.1'), '1.0.0-beta.1');
    assert.equal(parseProgramVersion('1.0.0+build.5'), '1.0.0+build.5');
});

test('parseProgramVersion 拒绝非法版本号，并带 program_version_invalid 原因', () => {
    for (const bad of ['', '  ', 'v1.2.3', '1.2', '1.2.3.4', 'abc', '1.2.x', '../etc/passwd']) {
        assert.throws(
            () => parseProgramVersion(bad),
            (err) => err.reason === 'program_version_invalid',
            `应该拒绝：${JSON.stringify(bad)}`,
        );
    }
});

// ── 仓库坐标归一 ──────────────────────────────────────────────────────────

test('normalizeRepoSlug 把各种写法收敛成 owner/repo', () => {
    assert.equal(normalizeRepoSlug('https://github.com/602832789/qq-farm-bot'), '602832789/qq-farm-bot');
    assert.equal(normalizeRepoSlug('https://github.com/602832789/qq-farm-bot.git'), '602832789/qq-farm-bot');
    assert.equal(normalizeRepoSlug('git@github.com:602832789/qq-farm-bot.git'), '602832789/qq-farm-bot');
    assert.equal(normalizeRepoSlug('ssh://git@github.com/602832789/qq-farm-bot'), '602832789/qq-farm-bot');
    assert.equal(normalizeRepoSlug('602832789/qq-farm-bot'), '602832789/qq-farm-bot');
    assert.equal(normalizeRepoSlug(''), '');
    assert.equal(normalizeRepoSlug('not-a-repo'), '');
});

// ── 信任源校验 ────────────────────────────────────────────────────────────

test('assertTrustedOrigin 接受 https / ssh / scp 三种写法', async () => {
    const accepted = [
        'https://github.com/602832789/qq-farm-bot',
        'https://github.com/602832789/qq-farm-bot.git',
        'https://github.com:443/602832789/qq-farm-bot',
        'ssh://git@github.com/602832789/qq-farm-bot',
        'ssh://git@github.com:22/602832789/qq-farm-bot',
        'git@github.com:602832789/qq-farm-bot.git',
    ];
    for (const origin of accepted) {
        const git = makeGit({ 'remote get-url origin': origin });
        const slug = await assertTrustedOrigin('/repo', TRUSTED_SOURCES, git);
        assert.equal(slug, '602832789/qq-farm-bot', `应该接受：${origin}`);
    }
});

test('assertTrustedOrigin 拒绝非白名单来源', async () => {
    const git = makeGit({ 'remote get-url origin': 'https://github.com/attacker/evil-farm.git' });
    await assert.rejects(
        () => assertTrustedOrigin('/repo', TRUSTED_SOURCES, git),
        (err) => err.reason === 'untrusted_update_source',
    );
});

test('assertTrustedOrigin 拒绝非 github 主机（防止 owner/repo 撞名）', async () => {
    const git = makeGit({ 'remote get-url origin': 'https://gitlab.com/602832789/qq-farm-bot.git' });
    await assert.rejects(
        () => assertTrustedOrigin('/repo', TRUSTED_SOURCES, git),
        (err) => err.reason === 'untrusted_update_source',
    );
});

test('assertTrustedOrigin 读不到 origin 时给出 no_git_update_source', async () => {
    const git = async () => {
        throw new Error('not a git repository');
    };
    await assert.rejects(
        () => assertTrustedOrigin('/repo', TRUSTED_SOURCES, git),
        (err) => err.reason === 'no_git_update_source',
    );
});

test('assertTrustedOrigin 对空 origin 给出 no_git_update_source', async () => {
    const git = makeGit({ 'remote get-url origin': '' });
    await assert.rejects(
        () => assertTrustedOrigin('/repo', TRUSTED_SOURCES, git),
        (err) => err.reason === 'no_git_update_source',
    );
});

// ── 版本比较 ──────────────────────────────────────────────────────────────

test('isVersionNewer 按语义化版本比较', () => {
    assert.equal(isVersionNewer('3.63.1', '3.63.0'), true);
    assert.equal(isVersionNewer('3.63.1', '3.63.1'), false);
    assert.equal(isVersionNewer('3.63.0', '3.63.1'), false);
    assert.equal(isVersionNewer('4.0.0', '3.99.99'), true);
    assert.equal(isVersionNewer('3.64.0', '3.63.9'), true);
});

// ── 阶段状态机 ────────────────────────────────────────────────────────────

test('阶段状态机：idle → available → queued → applied', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const localCommit = 'a'.repeat(40);
    const remoteCommit = 'b'.repeat(40);

    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        remoteBranch: 'main',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': localCommit,
            'ls-remote origin': `${remoteCommit}\trefs/heads/main`,
            'show ': JSON.stringify({ version: '1.1.0' }),
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    assert.equal(service.readPhase(), 'idle');

    const checked = await service.check();
    assert.equal(checked.phase, 'available');
    assert.equal(checked.latestVersion, '1.1.0');
    assert.equal(checked.targetCommit, remoteCommit);
    assert.equal(checked.currentCommit, localCommit);

    const begun = service.begin();
    assert.equal(begun.phase, 'queued');
    assert.ok(begun.runId.startsWith('program-'));

    const done = service.finish(true);
    assert.equal(done.phase, 'applied');
    assert.equal(done.reason, '');
    assert.equal(done.connectionPreserved, true);
});

test('阶段状态机：目标提交等于本地提交时是 current', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const commit = 'c'.repeat(40);

    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': commit,
            'ls-remote origin': `${commit}\trefs/heads/main`,
            'show ': JSON.stringify({ version: '1.0.0' }),
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    const checked = await service.check();
    assert.equal(checked.phase, 'current');
});

test('begin() 在没检查过更新时拒绝', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    assert.throws(
        () => service.begin(),
        (err) => err.reason === 'check_update_first',
    );
});

test('begin() 在已有更新进行中时拒绝（互斥）', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const localCommit = 'a'.repeat(40);
    const remoteCommit = 'b'.repeat(40);

    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': localCommit,
            'ls-remote origin': `${remoteCommit}\trefs/heads/main`,
            'show ': JSON.stringify({ version: '1.1.0' }),
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    await service.check();
    service.begin();
    assert.throws(
        () => service.begin(),
        (err) => err.reason === 'update_busy',
    );
});

test('失败原因只走白名单，未知原因回落到 unknown', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    const failed = service.finish(false, 'apply_failed');
    assert.equal(failed.phase, 'failed');
    assert.equal(failed.reason, UPDATE_FAILURES.get('apply_failed'));

    // 未在白名单里的原因，绝不把原始异常文本透出去。
    const leaked = service.finish(false, 'ENOENT: /etc/passwd secret-token');
    assert.equal(leaked.reason, UPDATE_FAILURES.get('unknown'));
    assert.ok(!leaked.reason.includes('/etc/passwd'));
    assert.ok(!leaked.reason.includes('secret-token'));

    assert.equal(service.describeFailure('remote_unreadable'), UPDATE_FAILURES.get('remote_unreadable'));
    assert.equal(service.describeFailure('some-random-key'), UPDATE_FAILURES.get('unknown'));
    assert.equal(service.describeFailure(undefined), UPDATE_FAILURES.get('unknown'));
});

test('阶段状态机：活动阶段不允许重复发起更新', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    for (const phase of ['queued', 'fetching', 'dependencies', 'validating', 'overlay', 'preparing', 'applying']) {
        assert.ok(ACTIVE_PHASES.has(phase), `${phase} 应该算活动阶段`);
        service.setPhase(phase);
        assert.equal(service.readPhase(), phase);
        assert.throws(
            () => service.begin(),
            (err) => err.reason === 'update_busy',
            `${phase} 阶段不该允许再发起一次更新`,
        );
    }
});

test('每个阶段都有中文标签', () => {
    for (const phase of Object.keys(PHASE_LABELS)) {
        assert.ok(PHASE_LABELS[phase].length > 0, `${phase} 缺标签`);
    }
    for (const phase of ['idle', 'current', 'available', 'manual', 'queued', 'applying', 'applied', 'failed']) {
        assert.ok(PHASE_LABELS[phase], `${phase} 应该有标签`);
    }
});

// ── 发布通道 ──────────────────────────────────────────────────────────────

test('发布通道接受正式版，返回版本号与发布页', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({ tag_name: 'v3.64.0', draft: false, prerelease: false }),
        }),
    });

    const release = await service.fetchPublishedRelease();
    assert.equal(release.version, '3.64.0');
    assert.equal(release.releasePage, 'https://github.com/602832789/qq-farm-bot/releases/latest');
});

test('发布通道拒绝 draft 与 prerelease', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');

    for (const payload of [
        { tag_name: 'v3.64.0', draft: true, prerelease: false },
        { tag_name: 'v3.64.0', draft: false, prerelease: true },
        { tag_name: 'nightly', draft: false, prerelease: false },
    ]) {
        const service = createProgramUpdateService({
            repoRoot,
            runtimeDir,
            remoteRepo: '602832789/qq-farm-bot',
            execGit: makeGit({}),
            fetchImpl: async () => ({ ok: true, json: async () => payload }),
        });
        await assert.rejects(
            () => service.fetchPublishedRelease(),
            (err) => err.reason === 'release_not_stable',
            `应该拒绝：${JSON.stringify(payload)}`,
        );
    }
});

test('发布通道读不到时给出 remote_unreadable', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');

    const notOk = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    });
    await assert.rejects(
        () => notOk.fetchPublishedRelease(),
        (err) => err.reason === 'remote_unreadable',
    );

    const throwing = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => {
            throw new Error('network down');
        },
    });
    await assert.rejects(
        () => throwing.fetchPublishedRelease(),
        (err) => err.reason === 'remote_unreadable',
    );
});

test('来源不可信时 check() 落到 manual 阶段，且不抛异常', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({ 'remote get-url origin': 'https://github.com/someone-else/fork.git' }),
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({ tag_name: 'v9.9.9', draft: false, prerelease: false }),
        }),
    });

    const state = await service.check();
    assert.equal(state.phase, 'manual');
    assert.equal(state.latestVersion, '9.9.9');
    assert.ok(state.releasePage.includes('releases/latest'));
    // 来源不可信必须写明原因，不能静悄悄。
    assert.equal(state.reason, UPDATE_FAILURES.get('untrusted_update_source'));
});

test('来源不可信且发布通道也读不到时，check() 仍不抛异常', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({ 'remote get-url origin': 'https://github.com/someone-else/fork.git' }),
        fetchImpl: async () => {
            throw new Error('network down');
        },
    });

    const state = await service.check();
    assert.equal(state.phase, 'manual');
    assert.equal(state.latestVersion, null);
    assert.equal(state.reason, UPDATE_FAILURES.get('untrusted_update_source'));
});

test('容器部署读不到远端版本但更新助手可用：仍判可安装（由助手拉取后再判定）', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        // 容器里没有 git：所有 git 命令都失败
        execGit: async () => { throw new Error('no git in container'); },
        // 容器出网到 GitHub 被墙：发布通道也读不到
        fetchImpl: async () => { throw new Error('network down'); },
        // 宿主机更新助手心跳新鲜：这套部署能一键装
        canInstall: () => true,
    });

    const state = await service.check();
    // 不能卡死在 manual —— 那样一键更新按钮永远是死的。
    assert.equal(state.phase, 'available');
    assert.equal(state.latestVersion, null);

    const pub = await service.publicState();
    assert.equal(pub.installable, true);
    assert.equal(pub.updateAvailable, true, '助手可用时即便读不到版本号也要给安装入口');
});

// ── 对外状态 ──────────────────────────────────────────────────────────────

test('publicState 在有可用更新时给出 updateAvailable', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const localCommit = 'a'.repeat(40);
    const remoteCommit = 'b'.repeat(40);

    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': localCommit,
            'ls-remote origin': `${remoteCommit}\trefs/heads/main`,
            'show ': JSON.stringify({ version: '1.1.0' }),
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    await service.check();
    const view = await service.publicState();
    assert.equal(view.phase, 'available');
    assert.equal(view.currentVersion, '1.0.0');
    assert.equal(view.latestVersion, '1.1.0');
    assert.equal(view.updateAvailable, true);
    assert.equal(view.canUpdate, true);
    assert.ok(view.phaseLabel.length > 0);
});

test('publicState 在没有 git 部署时给出 unavailable 而不是崩溃', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: async () => {
            throw new Error('not a git repository');
        },
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    const view = await service.publicState();
    assert.equal(view.phase, 'unavailable');
    assert.equal(view.updateAvailable, false);
});

test('白名单不会被当前远端自动追加', () => {
    // 白名单必须就是写死的那一份：允许「谁部署谁受信任」等于没有信任校验。
    assert.deepEqual(TRUSTED_SOURCES, ['602832789/qq-farm-bot']);
});

// ── 复用外部已查到的远端版本 ──────────────────────────────────────────────

test('adoptRemoteVersion 采纳外部查到的版本，不再打网络', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => {
            throw new Error('adoptRemoteVersion 不该打网络');
        },
    });

    const adopted = service.adoptRemoteVersion('1.2.0');
    assert.equal(adopted.phase, 'available');
    assert.equal(adopted.latestVersion, '1.2.0');

    const view = await service.publicState();
    assert.equal(view.latestVersion, '1.2.0');
    assert.equal(view.updateAvailable, true);
});

test('adoptRemoteVersion 版本相同时是 current', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => {
            throw new Error('adoptRemoteVersion 不该打网络');
        },
    });

    const adopted = service.adoptRemoteVersion('1.0.0');
    assert.equal(adopted.phase, 'current');
    assert.equal(adopted.latestVersion, '1.0.0');
});

test('adoptRemoteVersion 认不出版本号时保持原状态，不乱改', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({}),
        fetchImpl: async () => {
            throw new Error('不该打网络');
        },
    });

    const before = service.readPhase();
    const after = service.adoptRemoteVersion('not-a-version');
    assert.equal(after.phase, before);
    assert.equal(after.latestVersion, null);
});

// ── installable：这套部署能不能在面板里点安装 ─────────────────────────────

test('代码变了之后旧状态文件的结论作废，回到 idle', async () => {
    // 场景：服务重启后代码换了（发布新版本），但状态文件还停在上一次检查的快照上。
    // 这时面板会显示「当前 3.65.1 / 最新 3.65.0」—— 最新比当前还旧，用户会以为系统判断错了。
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const oldCommit = 'a'.repeat(40);
    const newCommit = 'b'.repeat(40);

    let head = oldCommit;
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': () => head,
            'ls-remote origin': `${oldCommit}\trefs/heads/main`,
            'show ': JSON.stringify({ version: '1.0.0' }),
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    await service.check();
    assert.equal((await service.publicState()).phase, 'current');

    // 代码换了：模拟发布新版本后重启。
    head = newCommit;
    const view = await service.publicState();
    assert.equal(view.phase, 'idle', '代码变了就该回到 idle 让用户重新检查');
    assert.equal(view.latestVersion, null, '旧的 latestVersion 必须作废');
    assert.equal(view.updateAvailable, false);
});

test('代码没变时状态保持不变', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const commit = 'a'.repeat(40);

    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': commit,
            'ls-remote origin': `${commit}\trefs/heads/main`,
            'show ': JSON.stringify({ version: '1.0.0' }),
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    await service.check();
    const view = await service.publicState();
    assert.equal(view.phase, 'current');
    assert.equal(view.latestVersion, '1.0.0');
});

test('源码部署（有提交号）可以一键安装', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const localCommit = 'a'.repeat(40);
    const remoteCommit = 'b'.repeat(40);

    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': localCommit,
            'ls-remote origin': `${remoteCommit}\trefs/heads/main`,
            'show ': JSON.stringify({ version: '1.1.0' }),
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    await service.check();
    const view = await service.publicState();
    assert.equal(view.installable, true);
});

test('尚未检查时源码部署也算可一键安装（不能拿 targetCommit 当判据）', async () => {
    // targetCommit 是「远端目标提交」，还没检查过时它当然是空的 ——
    // 但那时这套部署完全可能是有 git 的。拿它当判据会把源码部署误判成「不能装」。
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const localCommit = 'a'.repeat(40);

    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: makeGit({
            'remote get-url origin': 'https://github.com/602832789/qq-farm-bot.git',
            'rev-parse HEAD': localCommit,
        }),
        fetchImpl: async () => {
            throw new Error('不应该走网络');
        },
    });

    const view = await service.publicState();
    assert.equal(view.phase, 'idle');
    assert.equal(view.installable, true);
});

test('没有 git 的部署不可一键安装，只能走原部署方式', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: async () => {
            throw new Error('not a git repository');
        },
        fetchImpl: async () => {
            throw new Error('不该打网络');
        },
    });

    service.adoptRemoteVersion('1.2.0');
    const view = await service.publicState();
    assert.equal(view.installable, false);
    // 版本还是得显示出来：查询能力不能因为装不了就一起没了。
    assert.equal(view.latestVersion, '1.2.0');
});

test('没有 git 的部署点安装会得到 manual_update_only，而不是「请先检查」', async () => {
    const runtimeDir = makeRuntimeDir();
    const repoRoot = makeRepoRoot('1.0.0');
    const service = createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: '602832789/qq-farm-bot',
        execGit: async () => {
            throw new Error('not a git repository');
        },
        fetchImpl: async () => {
            throw new Error('不该打网络');
        },
    });

    service.adoptRemoteVersion('1.2.0');
    assert.throws(
        () => service.begin(),
        (err) => err.reason === 'manual_update_only',
    );
});
