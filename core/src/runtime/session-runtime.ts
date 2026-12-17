import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export {};

/**
 * 连接常驻版本（evolution「连接详情 · 连接常驻」的本地等价实现）。
 *
 * evolution 的 `sessionRuntime` 报三段版本号：管理版本 / 连接版本 / 业务版本。
 * 它那边是**三进程架构** —— 管理进程、连接宿主进程、游戏业务进程各自独立，
 * 各自跑在不同 commit 上，所以要分别报出来：宿主还是旧代码时，业务能连上但
 * 行为不对，光看管理版本看不出来。
 *
 * 本地版是**单进程 + 自研连接宿主**（`core/src/host/`），没有三段独立代码。
 * 但这三段信息在本地说得通，做法是：
 *
 * | 段 | evolution | 本地等价 |
 * |---|---|---|
 * | 管理版本 | 管理进程所在 commit | 后端服务所在 commit（`git rev-parse HEAD`） |
 * | 连接版本 | 连接宿主进程所在 commit | 连接宿主启动时读到的 commit |
 * | 业务版本 | 游戏业务进程所在 commit | 游戏协议客户端版本号（`CONFIG.clientVersion`） |
 *
 * 语义上仍然有用：
 * - 管理版本 ≠ 连接版本 → 后端更新了但连接还挂在旧宿主上（需要重启账号）；
 * - 业务版本 → 游戏协议版本，能看出是不是官方最新协议。
 *
 * 取不到就留空 —— 空串比编一个假版本好：面板会显示「待确认」。
 */

export interface SessionRuntimeInfo {
    /** 管理端（后端服务）所在 commit。 */
    managementCommit: string;
    /** 连接宿主所在 commit。 */
    hostCommit: string;
    /** 业务侧版本：游戏协议客户端版本号。 */
    businessCommit: string;
    /** 业务侧是否已就绪（连接建立且协议版本可读）。 */
    businessReady: boolean;
}

/** commit 缓存：git 调用不便宜，而面板会频繁刷新。 */
let cachedManagementCommit = '';
let cachedAt = 0;
const COMMIT_TTL_MS = 30 * 1000;

/**
 * 宿主启动时读到的 commit —— 进程生命周期内不变。
 *
 * 它由**宿主进程**登记（`initHostCommit`），但面板要读的是**主进程**视角，
 * 所以主进程不能只靠自己这份内存：主进程重启后（热更新）会接管上一任主进程
 * 留下的宿主，那条宿主跑的是旧代码。此时主进程内存里的 hostCommit 是空的，
 * 而连接其实还挂在旧宿主上 —— 这正是要报出来的差异。
 *
 * 因此宿主把自己的 commit 写进注册表（`host-registry.json`），
 * 主进程按账号从注册表里读。读不到就留空 —— 空串比编一个假版本好。
 */
let hostCommit = '';
/** 账号 → 宿主 commit。 */
const hostCommits = new Map<string, string>();

/**
 * 读取当前仓库的 HEAD commit；读不到返回空串。
 *
 * 用同步版本：状态同步（`syncStatus`）是同步函数，不能 await。
 * git 调用有 30 秒缓存兜底，不会在每次心跳里都去问 git。
 */
function readManagementCommit(repoRoot: string): string {
    try {
        const stdout = execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd: repoRoot,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
            timeout: 5000,
            maxBuffer: 1024 * 1024,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        return String(stdout || '').trim();
    }
    catch {
        return '';
    }
}

/** 定位仓库根（含 .git 的那一层）。找不到就用当前工作目录。 */
function resolveRepoRoot(start: string): string {
    let dir = path.resolve(start);
    for (let i = 0; i < 8; i += 1) {
        if (fs.existsSync(path.join(dir, '.git')))
            return dir;
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return path.resolve(start);
}

/**
 * 记录连接宿主所在 commit。
 *
 * 由连接宿主启动时调用一次。宿主是独立进程，它跑的代码可能比后端旧
 * （后端更新了但账号没重启），这个差异要能报出来。
 */
export function recordHostCommit(commit?: string): void {
    const value = String(commit || '').trim();
    if (value)
        hostCommit = value;
}

/** 供宿主启动时自行读取并登记。 */
export function initHostCommit(startDir?: string): string {
    const commit = readManagementCommit(resolveRepoRoot(startDir || __dirname));
    recordHostCommit(commit);
    return commit;
}

/**
 * 记录某账号的宿主 commit（主进程视角）。
 *
 * 主进程 fork 宿主时无法立刻知道它跑的是哪个 commit（要等子进程读 git），
 * 所以由宿主通过 `host_ready` 消息回传，主进程在这里登记。
 */
export function recordAccountHostCommit(accountId: string, commit: string): void {
    const id = String(accountId || '').trim();
    const value = String(commit || '').trim();
    if (!id || !value)
        return;
    hostCommits.set(id, value);
}

/**
 * 读某账号的宿主 commit；没有登记就回退到本进程记录的那一份。
 *
 * 优先读**注册表**（`host-registry.json`）：宿主是独立进程，它跑的是哪个 commit
 * 只有它自己知道，但它启动时就把这个值写进了注册表。主进程重启（热更新）后
 * 接管上一任留下的宿主时，主进程内存里没有这条 commit，注册表里还有。
 */
export function getAccountHostCommit(accountId: string): string {
    const id = String(accountId || '').trim();
    if (id) {
        try {
            const commit = require('../host/registry').readHostCommit(id);
            if (commit)
                return commit;
        }
        catch {
            // 注册表不可用时回退到内存登记
        }
        if (hostCommits.has(id))
            return hostCommits.get(id) || '';
    }
    return hostCommit;
}

/**
 * 读当前账号的连接常驻信息。
 *
 * @param businessCommit 游戏协议客户端版本号（由调用方从 CONFIG 取，避免这里反向依赖配置模块）
 */
export function readSessionRuntime(
    businessCommit: string,
    connected: boolean,
    accountId?: string,
    repoRoot?: string,
): SessionRuntimeInfo {
    const now = Date.now();
    if (!cachedManagementCommit || now - cachedAt > COMMIT_TTL_MS) {
        cachedManagementCommit = readManagementCommit(resolveRepoRoot(repoRoot || __dirname));
        cachedAt = now;
    }
    const business = String(businessCommit || '').trim();
    return {
        managementCommit: cachedManagementCommit,
        hostCommit: getAccountHostCommit(String(accountId || '')),
        businessCommit: business,
        businessReady: Boolean(connected && business),
    };
}

module.exports = {
    readSessionRuntime,
    recordHostCommit,
    recordAccountHostCommit,
    getAccountHostCommit,
    initHostCommit,
};
