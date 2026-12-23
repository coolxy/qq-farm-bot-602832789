export {};

/**
 * 更新执行器：真正把更新跑起来的那一截。
 *
 * 原来的 `system-update.ts` 是两套东西捏在一起：
 *   - **对外界面**：`/api/system-update/status|check|apply|rollback|job`，
 *     面板上的「当前运行版本 / 待更新提交 / 作业日志 / 历史版本 / 回滚」全走它；
 *   - **执行能力**：拉代码、装依赖、构建、归档、重启，以及容器部署下的宿主机助手。
 *
 * evolution 的程序更新（`/api/program-update/*`）接管了**对外界面**：
 *   - 阶段机、信任源校验、版本查询都在 `program-update.ts`；
 *   - 点「安装」时仍然要有人真的干活 —— 那就是本文件的活。
 *
 * 所以本文件现在只保留**执行能力**，并且只通过一个入口对外：
 * `applyUpdate()`。原先的回滚、版本归档管理、旧检查通道一并退役：
 * 回滚面板与「历史版本」区块属于本地原有更新功能，已按要求整体移除。
 *
 * 关键约束：执行器必须**脱离父进程**运行 —— 它执行到一半要杀掉后端自己。
 * 同生共死的进程，更新永远只做一半。
 *
 * 所有跨进程状态都落盘在 `core/runtime/`：作业状态、日志、互斥锁。
 * 后端重启后接着读，面板刷新也能看到上一次更新的结果。
 */

const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const layout = require('./release-layout');
const webBuildInfo = require('./web-build-info');
const programUpdate = require('./program-update');

export interface PanelUpdateJobState {
    id: string;
    action: 'update' | 'rollback' | 'snapshot';
    pid?: number;
    status: 'running' | 'succeeded' | 'failed';
    phase: string;
    detail?: string;
    startedAt: number;
    updatedAt: number;
    finishedAt?: number;
    exitCode?: number | null;
    error?: string;
    fromCommit?: string;
    targetCommit?: string;
    releaseId?: string;
    recentLines: string[];
}

export interface UpdateExecutorStatus {
    mode: 'source' | 'docker' | 'packaged' | 'unknown';
    gitSupported: boolean;
    unsupportedReason: string;
    applySupported: boolean;
    applyUnsupportedReason: string;
    repoRoot: string;
    branch: string;
    detached: boolean;
    commit: string;
    shortCommit: string;
    commitSubject: string;
    startupCommit: string;
    needsApply: boolean;
    upstream: string;
    remote: string;
    remoteBranch: string;
    behindCount: number;
    aheadCount: number;
    dirtyFiles: string[];
    canCheck: boolean;
    canPull: boolean;
    canApply: boolean;
    jobBusy: boolean;
    job: PanelUpdateJobState | null;
    webBuildId: string;
    webVersion: string;

    /** 本地版本（读仓库根的 version.json，容器里同样存在）。 */
    localVersion: string;
    localBuild: number;
    /** 前端构建产物里记录的版本号（web/dist/version.json），版本号兜底用。 */
    webBuild: number;

    /**
     * 程序更新阶段机的当前阶段（idle / current / available / queued / applying / applied / failed …）。
     *
     * 这是从 evolution 移植来的**阶段化**视图：本地原有的是「作业状态」（running / succeeded / failed），
     * 两者粒度不同 —— 作业状态回答「后台任务跑完没有」，阶段回答「这次更新走到哪一步了」。
     * 两者并存：面板上半段用阶段讲人话，下半段用作业日志讲细节。
     */
    programUpdatePhase: string;
    /** 阶段对应的中文标签。 */
    programUpdatePhaseLabel: string;
    /** 官方发布通道读到的最新稳定版本号。 */
    publishedVersion: string | null;
    /** 官方发布页；仅「来源不可信、请按原部署方式更新」时给出。 */
    releasePage: string;
    /** 更新源是否在受信任白名单内。 */
    trustedOrigin: boolean;
    /** 更新源不可信时的原因（固定文案）。 */
    originReason: string;

    /**
     * 宿主机更新助手的状态（仅容器部署有值，其余部署为 null）。
     *
     * 这不是「旧的作业视角」，而是容器部署能不能一键更新的**唯一依据**：
     * 助手在 = 能更新；助手不在 = 面板只能说「按原部署方式更新」。
     */
    dockerAgent: DockerUpdateAgentStatus | null;
    /** 容器部署下宿主机手动重建的命令（源码部署为空串）。 */
    deployCommand: string;
    /** 容器部署下启用更新助手的命令（源码部署为空串）。 */
    agentEnableCommand: string;
}

export interface UpdateExecutorOptions {
    repoRoot?: string | null;
    runtimeDir?: string;
    /** 归档目录；不传时由 release-layout 按仓库根推导。 */
    releasesDir?: string;
    isPackaged?: boolean;
    spawnRunner?: typeof spawn;
    execGit?: (cwd: string, args: string[]) => Promise<string>;
    now?: () => number;
    /** 远端版本检查用的 fetch，测试时注入假实现。 */
    fetchImpl?: typeof fetch;
    /** 远端仓库坐标 owner/repo；默认从 package.json 的 repository 解析。 */
    remoteRepo?: string;
    /** 远端分支，默认 main。 */
    remoteBranch?: string;
    /**
     * 强制运行模式。
     *
     * 不传时按 `process.pkg` 与 `/.dockerenv` 自动判定。留这个口子主要是为了测试——
     * 容器模式的分支逻辑（文案、能否检查、部署命令）跟真实文件系统无关，不该非得
     * 跑进容器才能验证；顺手也给特殊部署留了覆盖手段。
     */
    mode?: UpdateExecutorStatus['mode'];
}

const JOB_FILENAME = 'update-job.json';
const JOB_LOG_FILENAME = 'update-job.log';
const LOCK_FILENAME = 'update.lock';
const MAX_RECENT_LINES = 40;

function createUpdateError(message: string, statusCode = 400, code = 'SYSTEM_UPDATE_ERROR'): Error {
    return Object.assign(new Error(message), { statusCode, code });
}

function defaultExecGit(cwd: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile('git', args, {
            cwd,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
            timeout: 30000,
            maxBuffer: 4 * 1024 * 1024,
            windowsHide: true,
        }, (err: any, stdout: string, stderr: string) => {
            if (!err) {
                resolve(String(stdout || ''));
                return;
            }
            const detail = String(stderr || stdout || err.message || 'Git 执行失败').trim();
            reject(Object.assign(new Error(detail), {
                code: err?.code || 'GIT_EXEC_FAILED',
                statusCode: 400,
            }));
        });
    });
}

function isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (err: any) {
        return err?.code === 'EPERM';
    }
}

/**
 * 把外部写入的时间戳归一化成毫秒。
 *
 * 宿主机更新助手是 sh 脚本：BusyBox 的 `date` 没有 `%N`，只能拿到 `date +%s`
 * 的秒级时间戳，而后端一律用 `Date.now()` 的毫秒。差 1000 倍会让「每几秒刷一次」
 * 的心跳被算成几十年没心跳（实测面板打出「已经 29896434 分钟没有心跳」），
 * 一键更新整条链路当场判死，还会把正在跑的作业误标成「任务已中断」。
 * 按量级判：小于 1e12 的一律当秒（毫秒时间戳 2001 年后就超过这个数）。
 */
function toEpochMs(value: unknown): number {
    const raw = Number(value);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
}

function readJobState(runtimeDir: string): PanelUpdateJobState | null {
    const raw = layout.readJsonSafe(path.join(runtimeDir, JOB_FILENAME), null);
    if (!raw || typeof raw !== 'object') return null;
    const status = raw.status === 'succeeded' || raw.status === 'failed' ? raw.status : 'running';
    return {
        id: String(raw.id || ''),
        action: raw.action === 'rollback' ? 'rollback' : raw.action === 'snapshot' ? 'snapshot' : 'update',
        pid: Number(raw.pid) || undefined,
        status,
        phase: String(raw.phase || ''),
        detail: typeof raw.detail === 'string' ? raw.detail : '',
        startedAt: toEpochMs(raw.startedAt),
        updatedAt: toEpochMs(raw.updatedAt),
        finishedAt: toEpochMs(raw.finishedAt) || undefined,
        exitCode: raw.exitCode === undefined ? undefined : raw.exitCode,
        error: typeof raw.error === 'string' ? raw.error : undefined,
        fromCommit: typeof raw.fromCommit === 'string' ? raw.fromCommit : undefined,
        targetCommit: typeof raw.targetCommit === 'string' ? raw.targetCommit : undefined,
        releaseId: typeof raw.releaseId === 'string' ? raw.releaseId : undefined,
        recentLines: Array.isArray(raw.recentLines)
            ? raw.recentLines.map((line: unknown) => String(line)).slice(-MAX_RECENT_LINES)
            : [],
    };
}

/**
 * 作业「还在跑」的判定。
 *
 * 源码部署看 pid：执行器和后端在同一个进程空间，`kill -9` 之后 pid 立刻失效。
 * 容器部署看心跳：执行器住在**另一个容器**里，它的 pid 在后端容器的命名空间里毫无意义
 * （助手通常是 1，而后端容器里 pid 1 永远活着，照 pid 判会永远「进行中」）。
 *
 * 只看状态位是不够的——执行器被杀死或机器重启时状态文件永远停在 running，面板会一直
 * 显示「更新中」并且拒绝新任务。所以这里必须叠一层活性检查，顺便把尸检结果落回状态
 * 文件，让用户看到一条明确的失败原因，而不是无限转圈。
 */
function readJobStateResolved(
    runtimeDir: string,
    liveness: { kind: 'pid' } | { kind: 'heartbeat', alive: boolean } = { kind: 'pid' },
): PanelUpdateJobState | null {
    const job = readJobState(runtimeDir);
    if (!job || job.status !== 'running') return job;
    if (liveness.kind === 'heartbeat' && liveness.alive) return job;
    if (liveness.kind === 'pid' && isProcessAlive(job.pid as number)) return job;
    const interred: PanelUpdateJobState = {
        ...job,
        status: 'failed',
        phase: '任务已中断',
        error: liveness.kind === 'heartbeat'
            ? '宿主机更新助手已停止（心跳中断），这次更新没有跑完。检查 updater 容器是否还在运行。'
            : '更新进程已退出，但没有来得及写入结果（可能被强制结束或机器重启）。',
        finishedAt: job.updatedAt || Date.now(),
    };
    try {
        layout.writeJsonAtomic(path.join(runtimeDir, JOB_FILENAME), interred);
    }
    catch {
        // 写不进去也不影响返回的判定结果。
    }
    return interred;
}

function isDeployLockAlive(runtimeDir: string): boolean {
    const raw = layout.readJsonSafe(path.join(runtimeDir, LOCK_FILENAME), null);
    if (!raw) return false;
    return isProcessAlive(Number(raw.pid));
}

function parsePorcelain(stdout: string): string[] {
    return String(stdout || '')
        .split('\n')
        .map((line) => line.trimEnd())
        .filter(Boolean)
        .map((line) => line.slice(3).trim())
        .filter(Boolean)
        .slice(0, 50);
}

const VERSION_FILENAME = 'version.json';
const DEFAULT_REMOTE_BRANCH = 'main';
/** 容器重建命令：前端直接展示成可复制文本，用户贴到宿主机项目目录下就能用。 */
const DOCKER_DEPLOY_COMMAND = 'git pull --ff-only && docker compose up -d --build';
/**
 * 启用宿主机更新助手的命令。
 *
 * updater 服务在 compose 里带 `profiles: ["update"]`，默认不启动 —— 它挂了 docker.sock，
 * 相当于宿主机的 root 权限，这种能力不该在用户没同意的时候默认打开。
 */
const DOCKER_AGENT_ENABLE_COMMAND = 'docker compose --profile update up -d';

/** 更新助手的心跳文件（写在数据卷里，容器重建后仍在）。 */
const AGENT_HEARTBEAT_FILENAME = 'update-agent.json';
/** 面板点「立即更新」时写下的请求，由助手领取。 */
const AGENT_REQUEST_FILENAME = 'update-request.json';
/**
 * 心跳多久算过期。
 *
 * 助手每 5 秒写一次；`docker compose up -d --build` 期间它照样在写（构建是后台起、
 * 前台循环刷心跳）。取 120 秒是为了容忍 NAS 上偶发的调度抖动与慢 IO —— 判死太急会
 * 把正在构建的作业标成失败，用户会以为更新挂了。
 */
const AGENT_STALE_MS = 120000;

/**
 * 宿主机更新助手的状态。
 *
 * 容器里没有 git、没有 docker CLI，也不该在容器里改代码。所以「一键更新」这件事
 * 交给一个**独立的轻量容器**：它挂着 docker.sock 与宿主机项目目录，面板点一下就把
 * 请求写进数据卷，由它去 `git pull` + `docker compose up -d --build`。
 * 这个结构是必需的——更新会把应用容器重建掉，同生共死的进程做不到「活着把自己换掉」。
 */
export interface DockerUpdateAgentStatus {
    /** 心跳新鲜：助手在跑，面板可以发起一键更新。 */
    available: boolean;
    startedAt: number | null;
    heartbeatAt: number | null;
    /** 助手自报的项目目录（容器内视角），只用于诊断展示。 */
    projectDir: string;
    /** 协议版本，留给以后加字段时判断兼容性。 */
    protocol: number;
    heartbeatFile: string;
    /** 不可用时的原因，直接当人话展示给用户。 */
    reason: string;
}


/**
 * 把各种写法的仓库地址收敛成 `owner/repo`。
 *
 * 支持 `owner/repo`、`https://github.com/owner/repo(.git)`、`git@github.com:owner/repo`、
 * `ssh://git@host/owner/repo`。解析不出来返回空串——调用方会用默认值兜底，而不是抛错。
 */
function normalizeRepoSlug(input: unknown): string {
    const raw = String(input || '').trim()
        .replace(/^git\+/, '')
        .replace(/\.git$/i, '')
        .replace(/\/+$/, '');
    if (!raw) return '';
    const matched = /(?:^|[/@:])([\w.-]+)\/([\w.-]+)$/.exec(raw);
    if (!matched) return '';
    return `${matched[1]}/${matched[2]}`;
}

/**
 * 远端仓库坐标：环境变量 > package.json 的 repository > 内置默认值。
 *
 * 容器里没有 `.git`，所以读不到 origin 地址；`package.json` 是被打进镜像的
 * （Dockerfile 的 prod-deps 阶段会 COPY 根 package.json），因此这条兜底在
 * 源码部署和容器部署下都成立。
 */
function resolveRemoteRepo(repoRoot: string, explicit?: string): string {
    const fromOptions = normalizeRepoSlug(explicit);
    if (fromOptions) return fromOptions;
    const fromEnv = normalizeRepoSlug(process.env.FARM_UPDATE_REPO);
    if (fromEnv) return fromEnv;
    for (const relative of ['package.json', path.join('core', 'package.json')]) {
        const data: any = layout.readJsonSafe(path.join(repoRoot, relative), null);
        const repository = data && typeof data === 'object' ? data.repository : null;
        const url = typeof repository === 'string'
            ? repository
            : (repository && typeof repository === 'object' ? repository.url : '');
        const slug = normalizeRepoSlug(url);
        if (slug) return slug;
    }
    return '';
}

/**
 * 本地版本：优先仓库根的 `version.json`，读不到时退到 `web/dist/version.json`。
 *
 * 两条通道各有各的失效场景：根 `version.json` 要求镜像里真的拷了它（Dockerfile 曾经
 * 漏拷，容器里「当前运行版本」就显示「未知」）；而前端构建产物是镜像里一定有的东西 ——
 * 它本来就要发给浏览器。版本号是这一页最不该缺席的一行，所以两条都试。
 */
function readLocalVersion(repoRoot: string): { version: string, build: number, source: 'root' | 'web' | '' } {
    const rootData: any = layout.readJsonSafe(path.join(repoRoot, VERSION_FILENAME), {}) || {};
    const rootVersion = String(rootData.version || '').trim();
    const rootBuild = Number(rootData.build) || 0;
    if (rootVersion) return { version: rootVersion, build: rootBuild, source: 'root' };
    const web = webBuildInfo.readWebBuildInfo(repoRoot);
    if (web && web.appVersion) {
        return { version: web.appVersion, build: web.appBuild || 0, source: 'web' };
    }
    return { version: '', build: 0, source: '' };
}

function createUpdateExecutorService(options: UpdateExecutorOptions = {}) {
    const now = options.now || Date.now;
    const execGit = options.execGit || defaultExecGit;
    const spawnRunner = options.spawnRunner || spawn;
    const isPackaged = options.isPackaged ?? !!(process as any).pkg;

    const appRoot = path.join(__dirname, '..', '..');
    const repoRoot = options.repoRoot
        ? path.resolve(options.repoRoot)
        : layout.resolveRepoRoot(appRoot);
    const runtimeDir = layout.resolveRuntimeDir(repoRoot, options.runtimeDir);
    const releasesDir = layout.resolveReleasesDir(repoRoot, options.releasesDir);
    const remoteRepo = resolveRemoteRepo(repoRoot, options.remoteRepo);
    const remoteBranch = String(options.remoteBranch || process.env.FARM_UPDATE_BRANCH || DEFAULT_REMOTE_BRANCH).trim()
        || DEFAULT_REMOTE_BRANCH;
    // Node 20 自带全局 fetch；允许注入是为了测试里不打真实网络。
    const fetchImpl: typeof fetch = options.fetchImpl || ((...args: Parameters<typeof fetch>) => fetch(...args));

    let startupCommit = '';
    let startupCommitReady = false;
    /** 最近一次探测到的运行形态。作业活性判定要用它决定「看 pid 还是看心跳」。 */
    let lastMode: UpdateExecutorStatus['mode'] | null = null;
    let opChain: Promise<any> = Promise.resolve();

    /**
     * 程序更新阶段机（从 evolution 移植）。
     *
     * 与本文件的「作业状态」是两回事：作业状态管后台任务跑没跑完，
     * 阶段机管这次更新走到哪一步、能不能开始。两个状态文件都在 `core/runtime/` 下，
     * 后端重启后都读得回来。
     */
    const programUpdater = programUpdate.createProgramUpdateService({
        repoRoot,
        runtimeDir,
        remoteRepo: remoteRepo || '',
        remoteBranch,
        execGit,
        fetchImpl,
        now,
        // 「这套部署能不能装」由执行器回答（容器里靠宿主机助手，源码部署靠 git）。
        canInstall: () => {
            if (detectMode() === 'docker')
                return readDockerAgent().available;
            return fs.existsSync(path.join(repoRoot, '.git'));
        },
    });

    /** 串行化「检查/拉取/发起更新」这类会互相踩的操作，避免并发点两次。 */
    function withOpMutex<T>(fn: () => Promise<T>): Promise<T> {
        const run = opChain.then(fn, fn);
        opChain = run.then(() => undefined, () => undefined);
        return run;
    }

    /**
     * 读宿主机更新助手的心跳。
     *
     * 助手容器每 5 秒往数据卷里写一次 `update-agent.json`。文件在、心跳新，就说明
     * 「宿主机那一侧有人能执行重建」；文件不在或心跳过期，就把原因原样交出去——
     * 面板要能说清「为什么不能一键更新、怎么才能启用」，而不是给一个灰按钮。
     */
    function readDockerAgent(): DockerUpdateAgentStatus {
        const heartbeatFile = path.join(runtimeDir, AGENT_HEARTBEAT_FILENAME);
        const empty: DockerUpdateAgentStatus = {
            available: false,
            startedAt: null,
            heartbeatAt: null,
            projectDir: '',
            protocol: 0,
            heartbeatFile,
            reason: '',
        };
        const raw: any = layout.readJsonSafe(heartbeatFile, null);
        if (!raw || typeof raw !== 'object') {
            return {
                ...empty,
                reason: `没有检测到宿主机更新助手。在宿主机项目目录执行 ${DOCKER_AGENT_ENABLE_COMMAND} 启用它，`
                    + '之后这一页就能一键更新；不启用也可以按下面的命令手动重建。',
            };
        }
        // 助手脚本写的是秒（BusyBox date 没有 %N），这里统一折算成毫秒再比。
        const heartbeatAt = toEpochMs(raw.heartbeatAt) || toEpochMs(raw.startedAt) || 0;
        const startedAt = toEpochMs(raw.startedAt) || heartbeatAt || null;
        const base: DockerUpdateAgentStatus = {
            ...empty,
            startedAt,
            heartbeatAt: heartbeatAt || null,
            projectDir: String(raw.projectDir || '').trim(),
            protocol: Number(raw.protocol) || 0,
        };
        if (!heartbeatAt) {
            return { ...base, reason: '更新助手的心跳文件不完整（缺少时间戳），请重启 updater 容器。' };
        }
        const age = now() - heartbeatAt;
        if (age > AGENT_STALE_MS) {
            const minutes = Math.max(1, Math.round(age / 60000));
            return {
                ...base,
                reason: `更新助手已经 ${minutes} 分钟没有心跳，可能已经停止。检查一下 updater 容器（docker compose ps），`
                    + `或用 ${DOCKER_AGENT_ENABLE_COMMAND} 重新拉起。`,
            };
        }
        return { ...base, available: true, reason: '' };
    }

    /**
     * 读作业状态，按运行形态选活性判据。
     *
     * 容器模式下助手运行在另一个容器里，pid 跨命名空间没有可比性，只能看心跳；
     * 源码模式下仍然看 pid。这里不依赖「上一次 detectEnv 的结果」——面板刷新时
     * 第一个请求可能就是 /job，那时候还没人探测过运行形态。
     *
     * 顺带把阶段机推到终态：作业成功 → applied，作业失败 → failed。
     * 这样「更新完成」只由后台作业的真实结果驱动，不靠前端猜。
     */
    function readJobNow(): PanelUpdateJobState | null {
        const mode = lastMode ?? detectMode();
        const liveness = mode === 'docker'
            ? { kind: 'heartbeat' as const, alive: readDockerAgent().available }
            : { kind: 'pid' as const };
        const job = readJobStateResolved(runtimeDir, liveness);
        syncProgramPhaseWithJob(job);
        return job;
    }

    /** 作业结束 → 阶段机终态。只在作业确实结束且阶段机还在活动阶段时才推进。 */
    function syncProgramPhaseWithJob(job: PanelUpdateJobState | null): void {
        if (!job || job.status === 'running')
            return;
        try {
            if (!programUpdate.ACTIVE_PHASES.has(programUpdater.readPhase()))
                return;
            if (job.status === 'succeeded')
                programUpdater.finish(true);
            else
                programUpdater.finish(false, 'apply_failed');
        }
        catch {
            // 阶段机写失败不影响作业结果读取。
        }
    }

    /** 运行形态：显式指定 > 打包 > 容器 > 源码。 */
    function detectMode(): UpdateExecutorStatus['mode'] {
        if (options.mode) return options.mode;
        if (isPackaged) return 'packaged';
        return fs.existsSync('/.dockerenv') ? 'docker' : 'source';
    }

    async function readStartupCommit(): Promise<string> {
        if (startupCommitReady) return startupCommit;
        startupCommitReady = true;
        // 容器里没有 git，`execFile('git')` 只会换来一次 ENOENT。启动提交号本来就是给
        // 源码部署判断「跑的是不是这份代码」用的，容器里不需要，直接跳过。
        if (detectMode() === 'docker' || detectMode() === 'packaged') return '';
        try {
            startupCommit = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).trim();
        }
        catch {
            startupCommit = '';
        }
        return startupCommit;
    }

    async function detectEnv() {
        const mode: UpdateExecutorStatus['mode'] = detectMode();
        lastMode = mode;
        // 真正拉起的是 core/runtime/runner/ 下的稳定副本，不是工作树里的 tools/farm-release.mjs：
        // 回滚会 git reset，工作树里的执行器可能正在被删掉（详见 release-layout 的说明）。
        // 只有源码部署需要这份副本；容器里没有 tools/，写进去只是往数据卷里扔垃圾。
        if (mode === 'source') layout.installStableRunner(repoRoot);
        const runnerPath = layout.locateRunner(repoRoot);
        const agent = mode === 'docker' ? readDockerAgent() : null;
        let unsupportedReason = '';
        let applyUnsupportedReason = '';

        if (mode === 'packaged') {
            unsupportedReason = '当前是打包运行（单文件可执行），不包含 git 仓库，无法在线更新。';
        }
        else if (mode === 'docker') {
            // 容器里没有 `.git`、没有 git 命令——这是镜像结构决定的，不是「部署坏了」。
            // 所以按容器语义说话：谁在宿主机上干活、面板能做什么，一句话讲清楚。
            // 更新助手在跑时，容器内确实可以一键更新（由它去重建容器）。
            unsupportedReason = agent && agent.available
                ? '当前运行在 Docker 容器内：容器里没有 git，更新由宿主机更新助手执行（面板上的「立即更新」）。'
                : '当前运行在 Docker 容器内：版本由镜像决定，容器内不提供 git 更新。'
                    + `请在宿主机项目目录执行 ${DOCKER_DEPLOY_COMMAND} 重建容器。`;
        }
        else if (!fs.existsSync(path.join(repoRoot, '.git'))) {
            unsupportedReason = `没有找到 git 仓库（${repoRoot}），无法在线更新。`;
        }

        let gitSupported = !unsupportedReason;
        if (gitSupported) {
            try {
                await execGit(repoRoot, ['rev-parse', '--is-inside-work-tree']);
            }
            catch {
                gitSupported = false;
                unsupportedReason = 'git 命令不可用或当前目录不是工作树。';
            }
        }

        if (mode === 'docker') {
            // 容器内重启进程只会把容器打死，代码改动也随容器重建消失；真正的重建只能发生在
            // 宿主机。助手在跑就把这条路由让给它，不在就跑不通——两种情况如实写进原因里。
            applyUnsupportedReason = agent && agent.available ? '' : (agent?.reason || '未启用宿主机更新助手');
        }
        else if (!fs.existsSync(runnerPath)) {
            applyUnsupportedReason = '缺少更新执行器（tools/farm-release.mjs），拉取代码后需要手动重启服务。';
        }

        return {
            mode,
            repoRoot,
            runtimeDir,
            releasesDir,
            gitSupported,
            unsupportedReason,
            // 「能不能从面板发起更新」不再等同于「有没有 git」：容器里挂上更新助手之后，
            // 点按钮同样能完成更新（由宿主机那侧重建镜像），只是执行者换了个人。
            applySupported: mode === 'docker'
                ? Boolean(agent && agent.available)
                : (gitSupported && !applyUnsupportedReason),
            applyUnsupportedReason,
            runnerPath,
        };
    }

    async function inspectRepoLocal() {
        const commit = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).trim();
        const branchRaw = (await execGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
        const detached = !branchRaw || branchRaw === 'HEAD';
        const shortCommit = (await execGit(repoRoot, ['rev-parse', '--short=7', 'HEAD'])).trim();
        let commitSubject = '';
        try {
            commitSubject = (await execGit(repoRoot, ['log', '-1', '--format=%s'])).trim();
        }
        catch {
            commitSubject = '';
        }

        let upstream = '';
        if (!detached) {
            try {
                upstream = (await execGit(repoRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).trim();
            }
            catch {
                upstream = '';
            }
        }
        const remote = upstream.includes('/') ? upstream.split('/')[0] : '';
        const remoteBranch = upstream.includes('/') ? upstream.slice(upstream.indexOf('/') + 1) : '';

        // 只看「已跟踪文件」的改动：未跟踪的备份 / 临时产物（*.bak、*.patch、data-iso 等）
        // 不该阻止源码部署更新 —— 否则工作区里放几个备份文件就永远提示「有未提交改动」。
        // git pull --ff-only 也只关心跟踪文件的冲突，未跟踪文件冲突时 git 会自行报错。
        const dirtyFiles = parsePorcelain(await execGit(repoRoot, ['status', '--porcelain=v1', '-uno']).catch(() => ''));

        let behindCount = 0;
        let aheadCount = 0;
        if (upstream) {
            try {
                const counts = (await execGit(repoRoot, ['rev-list', '--left-right', '--count', `${upstream}...HEAD`])).trim();
                const [behind, ahead] = counts.split(/\s+/).map((value) => Number(value) || 0);
                behindCount = behind || 0;
                aheadCount = ahead || 0;
            }
            catch {
                behindCount = 0;
                aheadCount = 0;
            }
        }

        return {
            commit,
            shortCommit,
            commitSubject,
            branch: detached ? '' : branchRaw,
            detached,
            upstream,
            remote,
            remoteBranch,
            dirtyFiles,
            behindCount,
            aheadCount,
        };
    }

    function assertUpdatable(repo: { detached: boolean; upstream: string; remote: string; remoteBranch: string }): void {
        if (repo.detached || !repo.upstream || !repo.remote || !repo.remoteBranch) {
            throw createUpdateError('当前分支没有跟踪远端分支，无法在线更新。', 400, 'NO_UPSTREAM');
        }
    }

    /** 程序更新阶段机的对外状态。出错时回落到 idle，不影响面板其它内容。 */
    async function readProgramUpdateState(): Promise<{
        programUpdatePhase: string;
        programUpdatePhaseLabel: string;
        publishedVersion: string | null;
        releasePage: string;
        trustedOrigin: boolean;
        originReason: string;
    }> {
        try {
            const state = await programUpdater.publicState();
            return {
                programUpdatePhase: state.phase,
                programUpdatePhaseLabel: state.phaseLabel,
                publishedVersion: state.latestVersion,
                releasePage: state.releasePage || '',
                trustedOrigin: state.trustedOrigin !== false,
                originReason: state.originReason || '',
            };
        }
        catch {
            return {
                programUpdatePhase: 'idle',
                programUpdatePhaseLabel: '尚未检查',
                publishedVersion: null,
                releasePage: '',
                // 读不到阶段状态时按「不可信」处理：宁可不给安装按钮，也不要在
                // 无法确认来源的情况下让用户点安装。
                trustedOrigin: false,
                originReason: '暂时无法确认更新源，请稍后重试。',
            };
        }
    }

    /**
     * 执行器的自身状态。
     *
     * 旧版这里返回的是一整套「面板作业视角」的大对象（待更新提交列表、版本归档、
     * 回滚目标、远端版本比对结果……）。那些都随本地原有更新功能一起退役了。
     * 现在只保留执行器自己要用、以及阶段卡片可能要引用的那几项。
     */
    async function getStatus(): Promise<UpdateExecutorStatus> {
        const envInfo = await detectEnv();
        const startup = await readStartupCommit();
        const job = readJobNow();
        const jobBusy = Boolean(job && job.status === 'running')
            // 发布互斥锁是源码部署的执行器写的；容器里没有这号东西，别看它。
            || (envInfo.mode !== 'docker' && isDeployLockAlive(runtimeDir));
        const webInfo = webBuildInfo.readWebBuildInfo(repoRoot);
        const local = readLocalVersion(repoRoot);
        const programState = await readProgramUpdateState();

        const base: UpdateExecutorStatus = {
            mode: envInfo.mode,
            gitSupported: envInfo.gitSupported,
            unsupportedReason: envInfo.unsupportedReason,
            applySupported: envInfo.applySupported,
            applyUnsupportedReason: envInfo.applyUnsupportedReason,
            repoRoot,
            branch: '',
            detached: false,
            commit: '',
            shortCommit: '',
            commitSubject: '',
            startupCommit: startup,
            needsApply: false,
            upstream: '',
            remote: '',
            remoteBranch: '',
            behindCount: 0,
            aheadCount: 0,
            dirtyFiles: [],
            // 「能不能检查」交给阶段机回答（它有 git 用 git，没 git 走发布通道）。
            canCheck: true,
            canPull: false,
            // 容器部署下「能不能更新」由助手在不在决定，其它模式在下面按 git 状态收紧。
            canApply: envInfo.mode === 'docker' ? (envInfo.applySupported && !jobBusy) : false,
            jobBusy,
            job,
            webBuildId: webInfo?.buildId || '',
            webVersion: webInfo?.appVersion || '',
            webBuild: webInfo?.appBuild || 0,
            localVersion: local.version,
            localBuild: local.build,
            programUpdatePhase: programState.programUpdatePhase,
            programUpdatePhaseLabel: programState.programUpdatePhaseLabel,
            publishedVersion: programState.publishedVersion,
            releasePage: programState.releasePage,
            trustedOrigin: programState.trustedOrigin,
            originReason: programState.originReason,
            // 助手状态与两条命令：容器部署的诊断信息。源码部署下全是空，
            // 因为那两条命令在源码语境里没有意义（源码部署直接 git pull）。
            dockerAgent: envInfo.mode === 'docker' ? readDockerAgent() : null,
            deployCommand: envInfo.mode === 'docker' ? DOCKER_DEPLOY_COMMAND : '',
            agentEnableCommand: envInfo.mode === 'docker' ? DOCKER_AGENT_ENABLE_COMMAND : '',
        };

        if (!envInfo.gitSupported) return base;

        let repo;
        try {
            repo = await inspectRepoLocal();
        }
        catch {
            return base;
        }

        return {
            ...base,
            ...repo,
            needsApply: Boolean(startup && repo.commit && startup !== repo.commit),
            canApply: envInfo.applySupported && !jobBusy && repo.dirtyFiles.length === 0,
        };
    }

    function jobFilePath(): string {
        return path.join(runtimeDir, JOB_FILENAME);
    }

    /** 拉起脱离父进程的执行器。父进程随时可能被它杀掉，所以必须 detached + unref。 */
    async function launchRunner(params: {
        args: string[];
        action: PanelUpdateJobState['action'];
        phase: string;
        recentLine: string;
        fromCommit?: string;
        targetCommit?: string;
        releaseId?: string;
    }): Promise<PanelUpdateJobState> {
        const envInfo = await detectEnv();
        fs.mkdirSync(runtimeDir, { recursive: true });
        const jobFile = jobFilePath();
        const logFile = path.join(runtimeDir, JOB_LOG_FILENAME);
        const startedAt = now();
        const initialJob: PanelUpdateJobState = {
            id: `${params.action}_${crypto.randomUUID().slice(0, 8)}`,
            action: params.action,
            status: 'running',
            phase: params.phase,
            detail: '',
            startedAt,
            updatedAt: startedAt,
            fromCommit: params.fromCommit,
            targetCommit: params.targetCommit,
            releaseId: params.releaseId,
            recentLines: [params.recentLine],
        };

        const outFd = fs.openSync(logFile, 'w');
        try {
            layout.writeJsonAtomic(jobFile, initialJob);
            const child = spawnRunner(process.execPath, [envInfo.runnerPath, ...params.args], {
                cwd: repoRoot,
                env: {
                    ...process.env,
                    NODE_ENV: process.env.NODE_ENV || 'production',
                    FARM_REPO_ROOT: repoRoot,
                    FARM_RUNTIME_DIR: runtimeDir,
                    FARM_RELEASES_DIR: releasesDir,
                    FARM_UPDATE_JOB_FILE: jobFile,
                },
                detached: true,
                stdio: ['ignore', outFd, outFd] as any,
                windowsHide: true,
            });
            await new Promise<void>((resolve, reject) => {
                child.once('error', reject);
                child.once('spawn', resolve);
            });
            initialJob.pid = child.pid;
            child.unref();
        }
        catch (err: any) {
            const failedJob: PanelUpdateJobState = {
                ...initialJob,
                status: 'failed',
                finishedAt: now(),
                error: err?.message || '无法启动更新进程',
            };
            layout.writeJsonAtomic(jobFile, failedJob);
            throw createUpdateError(`启动后台任务失败：${err?.message || err}`, 500, 'SPAWN_UPDATE_FAILED');
        }
        finally {
            fs.closeSync(outFd);
        }
        return initialJob;
    }

    function assertNotBusy(): void {
        const job = readJobNow();
        if (job && job.status === 'running') {
            throw createUpdateError('已有更新任务正在运行，请等待结束后再操作。', 409, 'UPDATE_BUSY');
        }
        if (lastMode !== 'docker' && isDeployLockAlive(runtimeDir)) {
            throw createUpdateError('已有发布任务正在运行，请稍后再试。', 409, 'UPDATE_BUSY');
        }
    }

    /**
     * 容器部署的一键更新：写请求，剩下的交给宿主机更新助手。
     *
     * 为什么不在容器里干活：要重建的正是这个容器自己，而且镜像只能由宿主机那侧的
     * docker daemon 构建。后端在这里的职责只有两件事——确认「有人能干活」，以及把
     * 「要干什么」写进两个容器都能看到的数据卷里。作业状态由助手往同一个目录写，
     * 所以容器被重建之后，新起来的后端照样能把这个作业的进度和日志读出来。
     */
    async function applyDockerUpdate() {
        const agent = readDockerAgent();
        if (!agent.available) {
            throw createUpdateError(agent.reason || '未检测到宿主机更新助手，无法一键更新。', 400, 'DOCKER_AGENT_UNAVAILABLE');
        }
        assertNotBusy();

        // 「远端有没有新版本」由阶段机的 check() 判定：容器部署走官方发布通道，
        // 那里已经读过远端版本号了，这里不重复打网络。助手拉完代码后自己会判断
        // 有没有变化，代码没变就不重建镜像。
        const local = readLocalVersion(repoRoot);
        const state = await programUpdater.safeState();
        const targetVersion = state.latestVersion || '';
        if (targetVersion && targetVersion === local.version) {
            throw createUpdateError(`远端已是最新（v${targetVersion}），不需要更新。`, 400, 'NOTHING_TO_APPLY');
        }
        /**
         * 没有可安装的新版本就别发起更新。
         *
         * 阶段不是 `available` 有两种可能：
         *   - 还没检查过（idle）：用户应该先点「检查新版本」；
         *   - 检查过但没有新版本（current）：没什么可装的。
         *
         * 两种都拒绝，但理由不同 —— 前者说「先检查」，后者说「已是最新」。
         *
         * 注意：`queued` 是**合法的** —— 路由层已经调过 `begin()`，阶段已推进到
         * 「准备更新」。把 queued 当成拒绝会让 Docker 部署永远装不了。
         */
        if (state.phase !== 'available' && state.phase !== 'queued') {
            if (state.phase === 'current') {
                throw createUpdateError(`远端已是最新（v${targetVersion || local.version}），不需要更新。`, 400, 'NOTHING_TO_APPLY');
            }
            throw createUpdateError('请先检查新版本，确认有可用更新后再安装。', 409, 'CHECK_UPDATE_FIRST');
        }

        const requestId = `docker_${crypto.randomUUID().slice(0, 8)}`;
        const startedAt = now();
        const request = {
            id: requestId,
            requestedAt: startedAt,
            fromVersion: local.version,
            fromBuild: local.build,
            targetVersion,
            targetBuild: 0,
        };
        fs.mkdirSync(runtimeDir, { recursive: true });
        layout.writeJsonAtomic(path.join(runtimeDir, AGENT_REQUEST_FILENAME), request);

        // 先摆一条 running 的作业：助手第一跳最多要等 3 秒，面板不该在这几秒里显示「什么都没发生」。
        // `origin: 'app'` 让助手知道这是「待领取」的占位，不是已经处理过的结果。
        const placeholder: PanelUpdateJobState = {
            id: requestId,
            action: 'update',
            status: 'running',
            phase: '已交给宿主机更新助手',
            detail: '',
            startedAt,
            updatedAt: startedAt,
            fromCommit: local.version ? `v${local.version}` : '',
            targetCommit: targetVersion ? `v${targetVersion}` : '',
            recentLines: ['[更新] 已请求宿主机更新助手：拉取代码并重建容器…'],
        };
        layout.writeJsonAtomic(jobFilePath(), { ...placeholder, origin: 'app', requestId } as any);
        return { job: placeholder, status: await getStatus() };
    }

    const applyUpdate = (applyOptions: { pullFirst?: boolean } = {}) => withOpMutex(async () => {
        await readStartupCommit();
        const envInfo = await detectEnv();
        if (envInfo.mode === 'docker') return applyDockerUpdate();
        if (!envInfo.gitSupported) {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持更新', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        if (!envInfo.applySupported) {
            throw createUpdateError(envInfo.applyUnsupportedReason || '当前运行方式不支持面板一键更新', 400, 'APPLY_UNSUPPORTED');
        }
        assertNotBusy();

        if (applyOptions.pullFirst !== false) {
            const before = await inspectRepoLocal();
            assertUpdatable(before);
            if (before.dirtyFiles.length) {
                throw createUpdateError(`工作区有 ${before.dirtyFiles.length} 个未提交改动，请先提交或还原后再更新。`, 409, 'DIRTY_WORKTREE');
            }
            await execGit(repoRoot, ['fetch', '--prune', before.remote]);
            const repo = await inspectRepoLocal();
            if (repo.behindCount > 0) {
                await execGit(repoRoot, ['pull', '--ff-only', repo.remote, repo.remoteBranch]);
            }
        }

        const repo = await inspectRepoLocal();
        const startup = await readStartupCommit();
        const needsRebuildOnly = Boolean(startup && repo.commit === startup && repo.behindCount === 0);
        if (needsRebuildOnly) {
            throw createUpdateError('代码已是最新且运行中的就是这份代码，不需要更新。', 400, 'NOTHING_TO_APPLY');
        }

        const job = await launchRunner({
            args: ['update'],
            action: 'update',
            phase: '正在后台启动更新流程',
            recentLine: '[更新] 已受理，正在拉起后台更新进程…',
            fromCommit: startup ? startup.slice(0, 7) : repo.shortCommit,
            targetCommit: repo.shortCommit,
        });
        // 阶段机推进到 queued：面板上半段据此显示「准备更新」，
        // 后端重启后阶段文件仍在，重启后不会退回「尚未检查」。
        try {
            programUpdater.setPhase('queued', { targetCommit: repo.commit });
        }
        catch {
            // 阶段机是附加视图，写不进去不该让已经开始的更新失败。
        }
        return { job, status: await getStatus() };
    });

    function readJobLog(tailLines = 80): string {
        try {
            const text = fs.readFileSync(path.join(runtimeDir, JOB_LOG_FILENAME), 'utf8');
            const lines = text.split('\n');
            return lines.slice(Math.max(0, lines.length - tailLines)).join('\n');
        }
        catch {
            return '';
        }
    }

    return {
        repoRoot,
        runtimeDir,
        remoteRepo,
        remoteBranch,
        detectEnv,
        getStatus,
        applyUpdate,
        /** 程序更新阶段机（从 evolution 移植）：检查、开始、阶段推进、对外状态。 */
        programUpdate: programUpdater,
        readJob: () => readJobNow(),
        readJobLog,
        /**
         * 这套部署能不能真的执行更新。
         *
         * 给阶段机当 `canInstall` 用：容器部署没有 git，但挂了宿主机更新助手之后
         * 照样能一键更新，判据不能只看「有没有 git」。
         */
        canInstall: () => {
            if (detectMode() === 'docker')
                return readDockerAgent().available;
            return fs.existsSync(path.join(repoRoot, '.git'));
        },
    };
}

module.exports = {
    createUpdateExecutorService,
};
