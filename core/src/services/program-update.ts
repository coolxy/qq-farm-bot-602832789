export {};

/**
 * 程序更新的「可信来源 + 发布通道 + 阶段状态机」。
 *
 * 这是从 evolution（`Xb-Fishing/qq-farm-evolution` v2.3.93）`core/src/services/program-update.js`
 * 移植过来的能力，但**没有**照搬它的实现——evolution 那套是围绕它自己的「自进化」体系
 * 写的（`evolution-publish` / `evolution-knowledge` / `evolution-apply-process` / tmux 窗格），
 * 本仓库没有那套基础设施，照搬会直接跑不起来。本模块只拿它真正有价值的三件事：
 *
 *   1. **信任来源校验**：更新源必须在本仓库白名单里，且 URL 要按 git 的 `insteadOf` 规则
 *      折算过。不校验来源就等于允许任意远端往本机写代码。
 *   2. **GitHub Release 通道**：除了「比版本号」，还能读官方发布的稳定版号与发布页，
 *      容器/打包部署没有 git 时也能回答「官方最新是哪个版本」。
 *   3. **阶段状态机 + 失败原因白名单**：更新是有生命周期的多阶段动作，接口必须能把
 *      「现在到哪一步了」讲清楚；失败原因只允许走固定白名单，绝不把原始异常、
 *      路径、地址透给前端。
 *
 * 保留本地已有的能力：Docker 更新助手、构建产物归档、回滚、作业心跳。这些是本仓库
 * 独有的部署形态适配，比 evolution 的实现更贴合本地，**不替换**。
 *
 * 状态机阶段（与 evolution 的 phase 命名保持一致，前端两套文案才能对齐）：
 *
 *   idle → current | available | manual
 *   available → queued → fetching → dependencies → validating → overlay
 *             → preparing → applying → applied
 *   任意活动阶段 → failed | interrupted
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { format: formatUrl } = require('node:url');

/** 允许作为更新源的仓库白名单。 */
const TRUSTED_SOURCES = [
    '602832789/qq-farm-bot',
];

/** 正在进行的阶段集合。落在这些阶段里的状态不能被当成「空闲」。 */
const ACTIVE_PHASES = new Set([
    'queued',
    'fetching',
    'dependencies',
    'validating',
    'overlay',
    'preparing',
    'applying',
]);

/** 允许透给前端的失败原因 → 人话提示。没在表里的一律回落到 'unknown'。 */
const UPDATE_FAILURES = new Map<string, string>([
    ['check_update_first', '请先点击「检查新版本」确认有可用更新，再安装。'],
    ['update_busy', '已有一次更新正在进行，请等待本次更新完成。'],
    ['untrusted_update_source', '程序来源不在受信任名单内，已停止自动更新；请核对当前部署的来源仓库。'],
    ['no_git_update_source', '当前部署没有可读取的 Git 来源，请按原安装方式更新。'],
    ['remote_unreadable', '暂时无法读取上游版本信息，请检查当前部署的 Git 访问后，再手动检查新版本。'],
    ['release_not_stable', '官方还没有发布稳定版本，暂时无法通过发布通道更新。'],
    ['program_version_invalid', '上游版本号格式无法识别，已停止更新。'],
    ['running_version_changed', '运行中的代码与检查时不一致，请重新检查更新后重试。'],
    ['upstream_changed_check_again', '上游在更新过程中发生了变化，请重新检查更新后重试。'],
    ['dependency_identity_changed', '依赖安装结果与预期不一致，已停止更新。'],
    ['manual_update_only', '当前部署方式不支持在面板里一键更新，请按原安装方式更新，或在宿主机执行更新助手命令。'],
    ['apply_failed', '更新未完成，已保留当前运行状态与详细记录。'],
    ['unknown', '无法确认本次操作结果，请保留当前服务，先刷新状态并查看本机日志，不要重复安装。'],
]);

/** 阶段 → 中文标签。前端两套卡片共用这张表，避免文案分叉。 */
const PHASE_LABELS: Record<string, string> = {
    idle: '尚未检查',
    manual: '已查询官方发布版本',
    current: '已是最新版本',
    available: '发现新版本',
    queued: '准备更新',
    fetching: '下载更新',
    dependencies: '准备依赖',
    validating: '检查更新',
    overlay: '准备更新',
    preparing: '准备更新',
    applying: '正在应用，页面可能短暂重连',
    applied: '更新完成',
    failed: '更新未完成',
    interrupted: '准备已中断',
    unavailable: '当前部署方式不可更新',
};

export interface ProgramUpdateState {
    /** 阶段机当前阶段。 */
    phase: string;
    /** 本次运行标识，空串表示没有正在进行的更新。 */
    runId: string;
    /** 当前运行代码的提交号。 */
    currentCommit: string;
    /** 目标提交号。 */
    targetCommit: string;
    /** 目标版本号（不带 v 前缀）。 */
    latestVersion: string | null;
    /** 状态更新时间戳（毫秒）。 */
    updatedAt: number;
    /** 失败/提示原因；固定文案，不含路径与原始异常。 */
    reason: string;
    /** 更新完成后原游戏连接是否被核验保留。 */
    connectionPreserved: boolean;
    /** 官方发布页；仅 manual 阶段给出。 */
    releasePage: string;
}

export interface PublicProgramUpdateState {
    phase: string;
    phaseLabel: string;
    currentVersion: string | null;
    latestVersion: string | null;
    updateAvailable: boolean;
    message: string;
    updatedAt: number;
    releasePage: string;
    /** 允许更新（管理端已鉴权，这里恒为 true，保留字段方便前端统一处理）。 */
    canUpdate: boolean;
    /**
     * 这套部署方式能不能在面板里点「安装」。
     *
     * 容器 / 打包部署没有 git，一键更新要走宿主机更新助手（那是另一条路，
     * 由 `VersionUpdatePanel` 的 Docker 区块负责）。这种部署下阶段卡片只做
     * 「版本查询」——给出可安装按钮点了也装不了，属于给用户一个死按钮。
     */
    installable: boolean;
    /**
     * 更新源是否在受信任白名单内。
     *
     * 面板据此决定要不要给「安装」按钮：来源不可信时给按钮等于骗用户。
     */
    trustedOrigin: boolean;
    /** 更新源不可信时的原因（固定文案，不含路径与原始异常）。 */
    originReason: string;
}

export interface ProgramUpdateOptions {
    repoRoot: string;
    runtimeDir: string;
    /** 远端仓库坐标 owner/repo。 */
    remoteRepo: string;
    /** 远端分支，默认 main。 */
    remoteBranch?: string;
    /** git 执行器，测试时注入假实现。 */
    execGit?: (cwd: string, args: string[]) => Promise<string>;
    /** fetch 实现，测试时注入假实现。 */
    fetchImpl?: typeof fetch;
    /** 当前时间，测试时注入。 */
    now?: () => number;
    /**
     * 这套部署能不能真的执行更新。
     *
     * 判据是「有没有 git」是不够的：容器部署没有 git，但挂了宿主机更新助手之后
     * 照样能一键更新（由助手在宿主机重建容器）。所以这里给执行器一个口子，
     * 由它回答「在我这套部署里能不能把更新做完」。
     *
     * 不传时按「有 git 就能更新」处理。
     */
    canInstall?: () => boolean;
}

const STATE_FILENAME = 'program-update.json';

function createProgramUpdateError(message: string, reason: string): Error {
    return Object.assign(new Error(message), { reason, statusCode: 409 });
}

function readJsonSafe(file: string, fallback: any = null): any {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    catch {
        return fallback;
    }
}

/** 原子写：先写临时文件再改名，避免面板读到半截 JSON。 */
function writeJsonAtomic(file: string, value: any): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    fs.renameSync(temporary, file);
}

function defaultExecGit(cwd: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile('git', args, {
            cwd,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
            timeout: 30000,
            maxBuffer: 4 * 1024 * 1024,
            windowsHide: true,
        }, (err: any, stdout: string) => {
            if (!err) {
                resolve(String(stdout || ''));
                return;
            }
            reject(Object.assign(new Error(String(err?.message || 'git 执行失败')), {
                reason: 'remote_unreadable',
                statusCode: 400,
            }));
        });
    });
}

/**
 * 版本号格式：语义化版本，允许带预发布/构建后缀。
 *
 * 刻意不接受 `v` 前缀 —— 上游 `version.json` 里的 `version` 字段不带 v，
 * 带 v 的写法会让「当前版本 vs 目标版本」的比较失去意义。
 */
const VERSION_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Z.-]+)?(?:\+[0-9A-Z.-]+)?$/i;

export function parseProgramVersion(value: unknown): string {
    const text = String(value ?? '').trim();
    if (!text || text.length > 80 || !VERSION_PATTERN.test(text)) {
        throw createProgramUpdateError('版本号格式无法识别', 'program_version_invalid');
    }
    return text;
}

/**
 * 把各种写法的仓库地址收敛成 `owner/repo`。
 *
 * 与 `system-update.ts` 里的同名函数保持一致，但**不复用**：那边是纯展示用途，
 * 这边要参与安全判定，判定路径不能依赖展示层的实现细节。
 */
export function normalizeRepoSlug(input: unknown): string {
    const raw = String(input || '').trim()
        .replace(/^git\+/, '')
        .replace(/\.git$/i, '')
        .replace(/\/+$/, '');
    if (!raw)
        return '';
    const matched = /(?:^|[/@:])([\w.-]+)\/([\w.-]+)$/.exec(raw);
    if (!matched)
        return '';
    return `${matched[1]}/${matched[2]}`;
}

/**
 * 校验更新源是否可信。
 *
 * 比对的是**生效后的拉取地址**（`git remote get-url origin` 已经应用了
 * `url.<base>.insteadOf` 规则），并且同时接受 https / ssh 两种语法 ——
 * 只认 https 会把用 SSH 部署的用户直接判成「不可信」，这是误伤。
 *
 * @throws {Error} 带 `reason` 属性：untrusted_update_source / no_git_update_source
 */
export async function assertTrustedOrigin(
    repoRoot: string,
    trustedSources: string[] = TRUSTED_SOURCES,
    execGit: (cwd: string, args: string[]) => Promise<string> = defaultExecGit,
): Promise<string> {
    let origin = '';
    try {
        origin = (await execGit(repoRoot, ['remote', 'get-url', 'origin'])).trim();
    }
    catch {
        throw createProgramUpdateError('当前部署没有可读取的 Git 来源', 'no_git_update_source');
    }
    if (!origin)
        throw createProgramUpdateError('当前部署没有可读取的 Git 来源', 'no_git_update_source');

    // 允许 https（含 :443）、ssh（含 :22）、scp 风格（git@host:owner/repo）。
    const matched = /^(?:https:\/\/github\.com(?::443)?\/|ssh:\/\/git@github\.com(?::22)?\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(origin);
    const slug = matched ? normalizeRepoSlug(matched[1]).toLowerCase() : '';
    const allowed = trustedSources.map(item => normalizeRepoSlug(item).toLowerCase());
    if (!slug || !allowed.includes(slug)) {
        throw createProgramUpdateError('程序来源不在受信任名单内', 'untrusted_update_source');
    }
    return slug;
}

/** 比较两个语义化版本：a 比 b 新返回 true。 */
export function isVersionNewer(remote: string, local: string): boolean {
    const parse = (value: string): number[] => String(value || '')
        .replace(/^v/i, '')
        .split('-')[0]
        .split('.')
        .map(part => Number(part) || 0);
    const a = parse(remote);
    const b = parse(local);
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        const x = a[i] || 0;
        const y = b[i] || 0;
        if (x !== y)
            return x > y;
    }
    return false;
}

function createProgramUpdateService(options: ProgramUpdateOptions) {
    const now = options.now || Date.now;
    const execGit = options.execGit || defaultExecGit;
    const fetchImpl: typeof fetch = options.fetchImpl || ((...args: Parameters<typeof fetch>) => fetch(...args));
    const remoteBranch = String(options.remoteBranch || 'main').trim() || 'main';
    // 白名单就是白名单：不允许把「当前配置的远端」自动加进来。
    // 那等于「谁部署谁就受信任」，信任校验形同虚设。
    // 部署方要换源，得改代码里的 TRUSTED_SOURCES 并重新发版 —— 这是刻意的摩擦。
    const trustedSources = [...TRUSTED_SOURCES];
    const stateFile = path.join(options.runtimeDir, STATE_FILENAME);

    function readState(): ProgramUpdateState {
        const raw = readJsonSafe(stateFile, null);
        if (!raw || typeof raw !== 'object') {
            return {
                phase: 'idle',
                runId: '',
                currentCommit: '',
                targetCommit: '',
                latestVersion: null,
                updatedAt: 0,
                reason: '',
                connectionPreserved: false,
                releasePage: '',
            };
        }
        return {
            phase: String(raw.phase || 'idle'),
            runId: String(raw.runId || ''),
            currentCommit: String(raw.currentCommit || ''),
            targetCommit: String(raw.targetCommit || ''),
            latestVersion: typeof raw.latestVersion === 'string' ? raw.latestVersion : null,
            updatedAt: Number(raw.updatedAt) || 0,
            reason: String(raw.reason || ''),
            connectionPreserved: raw.connectionPreserved === true,
            releasePage: String(raw.releasePage || ''),
        };
    }

    function writeState(state: ProgramUpdateState): ProgramUpdateState {
        const next = { ...state, updatedAt: now() };
        writeJsonAtomic(stateFile, next);
        return next;
    }

    async function currentCommit(): Promise<string> {
        try {
            return (await execGit(options.repoRoot, ['rev-parse', 'HEAD'])).trim();
        }
        catch {
            return '';
        }
    }

    /**
     * 官方发布通道：读 GitHub Releases 的最新稳定版。
     *
     * 只接受正式版（排除 draft / prerelease），这是「一键更新」的底线 ——
     * 把预发布版推给用户等于让用户当测试员。
     */
    async function fetchPublishedRelease(): Promise<{ version: string, releasePage: string }> {
        const repo = normalizeRepoSlug(options.remoteRepo);
        if (!repo)
            throw createProgramUpdateError('未配置远端仓库坐标', 'remote_unreadable');
        const endpoint = formatUrl({
            protocol: 'https:',
            hostname: 'api.github.com',
            pathname: `/repos/${repo}/releases/latest`,
        });
        let response: any;
        try {
            response = await fetchImpl(endpoint, {
                redirect: 'error',
                signal: AbortSignal.timeout(10000),
                headers: { Accept: 'application/vnd.github+json' },
            });
        }
        catch {
            throw createProgramUpdateError('暂时无法读取上游版本信息', 'remote_unreadable');
        }
        if (!response?.ok)
            throw createProgramUpdateError('暂时无法读取上游版本信息', 'remote_unreadable');
        let release: any;
        try {
            release = await response.json();
        }
        catch {
            throw createProgramUpdateError('暂时无法读取上游版本信息', 'remote_unreadable');
        }
        if (release?.draft || release?.prerelease || !/^v?\d/.test(String(release?.tag_name || ''))) {
            throw createProgramUpdateError('官方还没有发布稳定版本', 'release_not_stable');
        }
        const version = parseProgramVersion(String(release.tag_name).replace(/^v/i, ''));
        return {
            version,
            releasePage: formatUrl({
                protocol: 'https:',
                hostname: 'github.com',
                pathname: `/${repo}/releases/latest`,
            }),
        };
    }

    /**
     * 读取远端 `main` 的提交号。
     *
     * 走 `git ls-remote` 而不是 `git fetch`：检查更新不应该改动本地仓库状态，
     * 否则一次「看看有没有新版本」就会在磁盘上留下 FETCH_HEAD。
     */
    async function fetchRemoteHead(): Promise<string> {
        let stdout = '';
        try {
            stdout = await execGit(options.repoRoot, ['ls-remote', 'origin', `refs/heads/${remoteBranch}`]);
        }
        catch {
            throw createProgramUpdateError('暂时无法读取上游版本信息', 'remote_unreadable');
        }
        const commit = String(stdout || '').trim().split(/\s+/)[0];
        if (!/^[a-f0-9]{40}$/.test(commit))
            throw createProgramUpdateError('暂时无法读取上游版本信息', 'remote_unreadable');
        return commit;
    }

    /**
     * 读取远端目标提交里的版本号。
     *
     * 用 `git show <rev>:<path>` 读文件内容，**不执行**任何工作树里的脚本或路径。
     *
     * 但 `git show` 要求那个 commit 对象已经在本地 —— 而我们是通过 `git ls-remote`
     * 拿到远端 head 的，那个对象通常**还没**被 fetch 下来。所以这里必须有第二条路：
     * 直接读远端 raw 文件。两条路都拿不到才算失败。
     */
    async function fetchTargetVersion(commit: string): Promise<string> {
        if (!/^[a-f0-9]{40}$/.test(commit))
            throw createProgramUpdateError('版本号格式无法识别', 'program_version_invalid');

        const parseVersion = (raw: string): string => {
            let parsed: any = null;
            try {
                parsed = JSON.parse(raw);
            }
            catch {
                throw createProgramUpdateError('上游版本号格式无法识别', 'program_version_invalid');
            }
            return parseProgramVersion(parsed?.version);
        };

        // 第一条路：本地已经有这个对象（之前 pull 过 / 刚 fetch 过）。
        // 注意只捕获 git 读取错误；版本号格式错误必须原样抛出去，不能被当成「读不到」。
        let raw = '';
        try {
            raw = await execGit(options.repoRoot, ['show', `${commit}:version.json`]);
        }
        catch {
            try {
                raw = await execGit(options.repoRoot, ['show', `${commit}:core/package.json`]);
            }
            catch {
                raw = '';
            }
        }
        if (raw.trim())
            return parseVersion(raw);

        // 第二条路：直接读远端分支上的文件，不动本地仓库状态。
        const repo = normalizeRepoSlug(options.remoteRepo);
        if (!repo)
            throw createProgramUpdateError('上游版本号格式无法识别', 'program_version_invalid');
        const remoteRaw = await fetchTextFile(`https://raw.githubusercontent.com/${repo}/${remoteBranch}/version.json`)
            || await fetchTextFile(`https://raw.githubusercontent.com/${repo}/${remoteBranch}/core/package.json`);
        if (!remoteRaw)
            throw createProgramUpdateError('上游版本号格式无法识别', 'program_version_invalid');
        return parseVersion(remoteRaw);
    }

    /** 读一个文本文件；读不到返回空串（不抛，调用方决定怎么回落）。 */
    async function fetchTextFile(url: string): Promise<string> {
        try {
            const response = await fetchImpl(url, {
                redirect: 'error',
                signal: AbortSignal.timeout(10000),
                headers: { Accept: 'text/plain' },
            });
            if (!response?.ok)
                return '';
            return String(await response.text() || '');
        }
        catch {
            return '';
        }
    }

    /** 读取本地已安装版本。 */
    function installedVersion(): string | null {
        const candidates = ['version.json', path.join('core', 'package.json')];
        for (const relative of candidates) {
            const raw = readJsonSafe(path.join(options.repoRoot, relative), null);
            if (raw && typeof raw === 'object' && raw.version) {
                try {
                    return parseProgramVersion(raw.version);
                }
                catch {
                    // 读到这个文件但格式不对就换下一个候选，不在这里直接失败。
                }
            }
        }
        return null;
    }

    /**
     * 对外的状态：阶段、版本、是否可更新。
     *
     * `currentCommit` 一律取**真实运行中的代码**，而不是状态文件里缓存的那个 ——
     * 状态文件可能停留在上一次更新前，用它展示会让人以为「有新版本」而其实早就在跑了。
     *
     * 没有 git（容器 / 打包部署）时不能拿 commit 比对，但阶段信息依然有效：
     * 远端版本由 `system-update` 的 version.json 通道喂进来。所以这里只在
     * 「既没有 commit、又没有任何阶段信息」时才判不可更新。
     */
    async function safeState(): Promise<ProgramUpdateState> {
        const state = readState();
        const running = await currentCommit();
        if (!running) {
            if (!state.phase || state.phase === 'idle') {
                return {
                    ...state,
                    phase: 'unavailable',
                    currentCommit: '',
                    targetCommit: '',
                    reason: '当前部署没有可读取的 Git 版本，请按现有部署方式更新。',
                };
            }
            return { ...state, currentCommit: '' };
        }
        /**
         * 状态文件描述的不是当前运行的代码 → 它的结论一律作废。
         *
         * 触发场景很常见：服务重启后代码换了（`git pull` 或发布新版本），
         * 但状态文件还停在上一次检查的快照上。这时面板会显示
         * 「当前 3.65.1 / 最新 3.65.0」—— 最新版本比当前版本还旧，
         * 用户看了会以为系统判断错了。
         *
         * 所以判据不是「阶段是什么」，而是「记录的提交号还对不对得上」。
         * 对不上就回到 idle，让用户重新检查一次。
         */
        const stale = Boolean(state.currentCommit) && state.currentCommit !== running;
        if (stale) {
            return {
                ...state,
                phase: 'idle',
                currentCommit: running,
                targetCommit: '',
                updatedAt: 0,
                latestVersion: null,
                reason: '程序版本已变化，请重新检查上游新版本。',
            };
        }
        return { ...state, currentCommit: running };
    }

    /**
     * 采纳**已经查到的**远端版本，写进阶段状态。
     *
     * 存在的理由：容器 / 打包部署没有 git，检查更新走的是「读远端 version.json」那条通道
     * （`system-update` 的 `checkRemoteVersion`）。那条通道已经拿到远端版本号了，
     * 程序更新这边就不该再去打一次 GitHub Release API —— 同一件事做两遍，
     * 一是浪费一次网络往返，二是两次结果可能对不上（version.json 是分支头，
     * Release 是稳定版，本来就可能不同）。
     *
     * 所以这里提供「喂进来」的入口：谁查到了就喂给谁，阶段机只负责呈现。
     */
    function adoptRemoteVersion(version: string | null, options: { releasePage?: string, reason?: string } = {}): ProgramUpdateState {
        const state = readState();
        if (!version) {
            return writeState({
                ...state,
                phase: state.phase === 'idle' ? 'manual' : state.phase,
                reason: options.reason || state.reason,
                releasePage: options.releasePage || state.releasePage,
            });
        }
        let normalized = '';
        try {
            normalized = parseProgramVersion(version);
        }
        catch {
            // 版本号认不出来就不采纳，保持原状态。
            return state;
        }
        const current = installedVersion();
        const phase = current && current === normalized ? 'current' : 'available';
        return writeState({
            ...state,
            phase,
            runId: '',
            targetCommit: state.targetCommit || '',
            latestVersion: normalized,
            reason: options.reason || '',
            connectionPreserved: false,
            releasePage: options.releasePage || state.releasePage,
        });
    }

    /**
     * 检查新版本。
     *
     * 两条通道：
     *   - 有 git 且来源可信：比对本地 HEAD 与远端 main，读目标提交里的版本号；
     *   - 来源不可信 / 没有 git：退回官方发布通道，至少能回答「官方最新是哪个版本」，
     *     并给出发布页让用户按原部署方式更新。
     *
     * **关键**：没有 git 的部署（容器 / 打包）不能停在 `manual`。
     *
     * `manual` 的语义是「只能看看版本，按原部署方式更新」—— 那是给「来源不可信」用的。
     * 但容器部署有一条**能真正装**的路：宿主机更新助手（它去 git pull + 重建镜像）。
     * 停在 `manual` 的话 `begin()` 会抛 `check_update_first`，一键更新按钮永远是死的，
     * 整套助手机制形同虚设。
     *
     * 所以这里区分两种「没有 git」：
     *   - 来源**不可信**（git 在、但 origin 不在白名单）：仍是 `manual` —— 不能装。
     *   - **根本没有 git**（容器 / 打包）：用版本号比较出 `available` / `current`，
     *     装不装得成由 `canInstall`（执行器回答：助手在不在）决定。
     */
    /** 「这套部署能不能在面板里一键装」——问执行器（容器看更新助手，源码看 git）。 */
    function canInstallNow(): boolean {
        try {
            return options.canInstall ? Boolean(options.canInstall()) : false;
        }
        catch {
            return false;
        }
    }

    async function check(): Promise<ProgramUpdateState> {
        let trusted = false;
        let untrustedReason = '';
        try {
            await assertTrustedOrigin(options.repoRoot, trustedSources, execGit);
            trusted = true;
        }
        catch (error: any) {
            if (!['untrusted_update_source', 'no_git_update_source'].includes(error?.reason)) {
                throw error;
            }
            untrustedReason = error?.reason;
        }

        if (!trusted) {
            // 来源不可信时退回官方发布通道。但这条通道也可能读不到（断网、仓库没发过 Release），
            // 那就不能把异常原样抛给用户 —— 落成 manual 阶段 + 固定文案，让用户知道
            // 「自动更新这条路走不通，按原部署方式更新」。
            //
            // 但「没有 git 来源」（容器 / 打包部署）不一样：那条路本来就不靠 git 装，
            // 而是靠宿主机更新助手。所以这里要按「能不能装」分流，不能一律 manual。
            const noGit = untrustedReason === 'no_git_update_source';
            try {
                const published = await fetchPublishedRelease();
                const current = await currentCommit();
                const localVersion = installedVersion();
                /**
                 * 版本号比较：容器部署没有提交号可比，只能比版本号。
                 *
                 * 语义化比较（`isVersionNewer`）而不是字符串比较 —— 字符串比较会把
                 * 3.10.0 判成比 3.9.0 旧。
                 */
                const versionKnown = Boolean(localVersion && published.version);
                const newer = versionKnown ? isVersionNewer(published.version, localVersion) : false;
                const same = versionKnown && published.version === localVersion;
                /**
                 * 阶段判定（只回答「有没有新版本」，不回答「能不能装」）：
                 *   - 没有 git 来源（容器 / 打包）：用版本号比较出 `available` / `current`；
                 *   - 来源不可信（git 在、origin 不在白名单）：仍是 `manual` —— 不能装。
                 *
                 * 「能不能一键装」由 `installable` 单独表达（`canInstall` 回答）。
                 * 两件事混在一起会导致：助手还没起来时 check() 落到 manual，
                 * 面板上「有更新」这个事实都看不到。
                 */
                let phase = 'manual';
                if (noGit) {
                    if (newer)
                        phase = 'available';
                    else if (same)
                        phase = 'current';
                    // 容器/打包部署读不到远端版本号（出网受限），但挂了宿主机更新助手：
                    // 无法在线核验是否有新版本，助手却能 git pull 后再判定。给「可安装」的
                    // available，否则这类部署会永久卡在 manual，一键更新形同虚设。
                    else if (canInstallNow())
                        phase = 'available';
                }
                else if (same) {
                    // 来源不可信但版本一致：告知「已是最新」，比说「只能手动」准确。
                    phase = 'current';
                }
                const state = writeState({
                    ...readState(),
                    phase,
                    runId: '',
                    currentCommit: current,
                    targetCommit: '',
                    latestVersion: published.version,
                    reason: phase === 'manual' ? describeFailure(untrustedReason) : '',
                    connectionPreserved: false,
                    releasePage: published.releasePage,
                });
                return state;
            }
            catch (error: any) {
                // 读不到官方发布版本（断网 / 仓库没发 Release）。容器/打包部署若挂了宿主机
                // 更新助手，仍应允许「安装」——由助手 git pull 后再判定有无更新。
                const fallbackAvailable = noGit && canInstallNow();
                const state = writeState({
                    ...readState(),
                    phase: fallbackAvailable ? 'available' : 'manual',
                    runId: '',
                    currentCommit: await currentCommit(),
                    targetCommit: '',
                    latestVersion: null,
                    reason: fallbackAvailable ? '' : describeFailure(untrustedReason || error?.reason),
                    connectionPreserved: false,
                    releasePage: '',
                });
                return state;
            }
        }

        const state = await safeState();
        if (ACTIVE_PHASES.has(state.phase))
            return state;

        const targetCommit = await fetchRemoteHead();
        const latestVersion = await fetchTargetVersion(targetCommit);
        const running = await currentCommit();
        const next = writeState({
            ...state,
            phase: targetCommit === running ? 'current' : 'available',
            currentCommit: running,
            targetCommit,
            latestVersion,
            reason: '',
            releasePage: '',
        });
        return next;
    }

    /**
     * 标记一次更新开始。
     *
     * 这里**不**直接执行更新 —— 本仓库的更新执行由 `system-update.ts` 的
     * 后台作业（`tools/farm-release.mjs`）负责，它会拉代码、构建、归档、重启，
     * 并把进度写进作业状态文件。本方法只负责：
     *   - 校验「是不是先检查过、有没有真的可更新」；
     *   - 抢占互斥锁（同一时刻只允许一次更新）；
     *   - 把阶段机推进到 queued 并写盘，这样面板刷新也能看到「正在更新」。
     *
     * 这样两套实现共用一个真相源：阶段机在 program-update，作业进度在 system-update。
     */
    function begin(): ProgramUpdateState {
        const state = readState();
        if (ACTIVE_PHASES.has(state.phase)) {
            throw createProgramUpdateError('已有一次更新正在进行', 'update_busy');
        }
        if (state.phase !== 'available') {
            throw createProgramUpdateError('请先检查新版本', 'check_update_first');
        }
        /**
         * 「这套部署能不能在面板里装」。
         *
         * 判据不能只看 `currentCommit`（本地运行的提交号）：
         *   - 源码部署有 git → 有提交号 → 能装（执行器负责拉代码、构建、重启）；
         *   - 容器 / 打包部署没有提交号 → 但挂了宿主机更新助手照样能装。
         *
         * 所以先问执行器（`canInstall`），问不到再回退到「有提交号」。
         */
        const installable = options.canInstall
            ? Boolean(options.canInstall())
            : Boolean(state.currentCommit);
        if (!installable) {
            throw createProgramUpdateError('当前部署方式不支持一键更新', 'manual_update_only');
        }
        const runId = `program-${now()}-${crypto.randomUUID()}`;
        return writeState({
            ...state,
            phase: 'queued',
            runId,
            updatedAt: now(),
            reason: '',
        });
    }

    /** 更新流程推进到某个阶段。由执行器侧调用。 */
    function setPhase(phase: string, fields: Partial<ProgramUpdateState> = {}): ProgramUpdateState {
        const state = readState();
        return writeState({ ...state, ...fields, phase });
    }

    /** 更新结束：成功或失败都调用，把阶段落到终态。 */
    function finish(ok: boolean, reason = ''): ProgramUpdateState {
        const state = readState();
        const reasonKey = ok ? '' : (UPDATE_FAILURES.has(reason) ? reason : 'unknown');
        return writeState({
            ...state,
            phase: ok ? 'applied' : 'failed',
            reason: ok ? '' : UPDATE_FAILURES.get(reasonKey) || '',
            connectionPreserved: ok,
        });
    }

    /** 把失败原因翻译成固定文案。未在白名单里的一律回落到 unknown。 */
    function describeFailure(reason: unknown): string {
        const key = String(reason || 'unknown');
        return UPDATE_FAILURES.get(key) || UPDATE_FAILURES.get('unknown') || '';
    }

    /**
     * 判定更新源是否可信。
     *
     * 不可信时**不阻断**已有的更新流程 —— 那条流程由用户自己的 git remote 决定，
     * 而这里校验的是「程序更新通道」该信任谁。但结果要如实告诉面板：
     * 来源不在白名单里时，面板不能显示「点一下就能更新」。
     */
    async function probeTrustedOrigin(): Promise<{ trusted: boolean, reason: string }> {
        try {
            await assertTrustedOrigin(options.repoRoot, trustedSources, execGit);
            return { trusted: true, reason: '' };
        }
        catch (error: any) {
            return { trusted: false, reason: describeFailure(error?.reason) };
        }
    }

    /** 对外状态：给前端卡片用。 */
    async function publicState(): Promise<PublicProgramUpdateState> {
        const state = await safeState();
        const currentVersion = installedVersion();
        let latestVersion: string | null = null;
        try {
            if (state.latestVersion)
                latestVersion = parseProgramVersion(state.latestVersion);
        }
        catch {
            latestVersion = null;
        }
        const messages: Record<string, string> = {
            manual: currentVersion && latestVersion && currentVersion === latestVersion
                ? '本机版本与官方发布版一致。'
                : '本部署可查看官方发布版本，请按原安装方式更新。',
            current: '已是最新版本',
            available: '发现新版本，可以更新。',
            applied: '更新完成',
            failed: '更新未完成，请查看运行日志后重试。',
            interrupted: '更新已中断，请重新检查。',
            unavailable: '当前部署方式不支持后台更新，请按原部署方式更新。',
            idle: '尚未检查新版本。',
        };
        /**
         * 「有可安装的新版本」怎么判。
         *
         * 两种部署形态给的是不同证据：
         *   - 源码部署（有 git）：远端 main 的提交号和本地不一样，就是有更新；
         *   - 容器 / 打包（无 git）：没有提交号可比，只能比版本号。
         *
         * 只认提交号会让容器部署的卡片永远显示「没有可用更新」——那里根本没有 git。
         * 两个证据都认，任意一个成立就算有更新。
         *
         * 注意：**不能**要求「版本号必须存在」才认提交号这一路 —— 源码部署有时
         * 拿不到远端版本号（远端文件格式异常），但提交号已经明确不同了，
         * 那就是有更新。此时用「版本号相同」来否决更新是错的。
         */
        const hasNewCommit = Boolean(
            state.targetCommit && state.currentCommit && state.targetCommit !== state.currentCommit,
        );
        const hasNewVersion = Boolean(
            currentVersion && latestVersion && isVersionNewer(latestVersion, currentVersion),
        );
        const sameVersion = Boolean(
            currentVersion && latestVersion && latestVersion === currentVersion,
        );
        /**
         * 没有提交号就没有 git 部署，没法在面板里一键安装。
         *
         * 判据是 `currentCommit`（本地运行的提交号），**不是** `targetCommit` ——
         * 后者是「远端目标提交」，还没检查过时它当然是空的，但那时这套部署
         * 完全可能是有 git 的（只是还没查）。拿它当判据会让源码部署在
         * 「尚未检查」阶段显示成「不能一键更新」，是误判。
         *
         * 容器部署另说：它没有提交号，但挂了宿主机更新助手之后照样能一键更新，
         * 由执行器通过 `canInstall` 回答。
         */
        const installable = options.canInstall
            ? Boolean(options.canInstall())
            : Boolean(state.currentCommit);
        /**
         * 更新源可信性。
         *
         * 判定失败（读不到 origin）也算「不可信」：来源不明时不该给安装按钮。
         * 但 reason 要写成「没有 git 来源」而不是「不在白名单」——两件事的处置不同。
         */
        const origin = await probeTrustedOrigin();
        /**
         * `updateAvailable` 的最终判据。
         *
         * 容器部署（无 git）：提交号那路天然为空，只能靠版本号。
         * 源码部署（有 git）：提交号不同即可 —— 此时远端版本号可能读不出来，
         * 不能因此否认「有更新」。
         */
        // 容器/打包部署：没有提交号、又读不到远端版本号，但只要宿主机更新助手可用，
        // 就允许「安装」——由助手 git pull 后再判定是否真的需要重建。
        const agentCanVerify = installable && !state.currentCommit && !state.targetCommit;
        const updateAvailable = state.phase === 'available'
            && (hasNewCommit || (hasNewVersion && !sameVersion) || agentCanVerify);
        return {
            phase: currentVersion ? state.phase : 'unavailable',
            phaseLabel: PHASE_LABELS[state.phase] || PHASE_LABELS.idle,
            currentVersion,
            latestVersion,
            updateAvailable,
            message: (state.phase === 'available' && !latestVersion)
                ? '已启用宿主机更新助手：点击安装将拉取最新代码，有变化时自动重建，无变化则提示已最新。'
                : (messages[state.phase] || ''),
            updatedAt: state.updatedAt || 0,
            releasePage: state.releasePage || '',
            canUpdate: true,
            installable,
            trustedOrigin: origin.trusted,
            originReason: origin.reason,
        };
    }

    return {
        check,
        begin,
        setPhase,
        finish,
        safeState,
        publicState,
        describeFailure,
        fetchPublishedRelease,
        assertTrustedOrigin,
        installedVersion,
        /** 采纳外部已经查到的远端版本（避免重复打网络）。 */
        adoptRemoteVersion,
        /** 同步读当前阶段（不给 Promise，给需要同步判断的调用方用）。 */
        readPhase: () => readState().phase,
        stateFile,
    };
}

module.exports = {
    createProgramUpdateService,
    parseProgramVersion,
    normalizeRepoSlug,
    assertTrustedOrigin,
    isVersionNewer,
    TRUSTED_SOURCES,
    UPDATE_FAILURES,
    PHASE_LABELS,
    ACTIVE_PHASES,
};
