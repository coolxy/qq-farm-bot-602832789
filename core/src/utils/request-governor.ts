export {};

/**
 * Gateway 流量整形（流量保险丝 + 前台豁免）。
 *
 * 历史问题（2026-11 之前）：
 * 这里原本是一道「60s 内最多 80 个请求」的硬预算，对所有非白名单请求一视同仁。
 * 但一个开着全自动的账号，60s 内光是 ACE AntiData（12 次）、心跳（3 次）、
 * 农场/好友定时任务、活动自动化加起来就能把预算吃满。预算一满，用户在面板上
 * 点「我的农场」发起的 AllLands 也会被直接拒绝，前端只看到一句失败，
 * 表现为「页面打不开 / 点了没反应」。
 *
 * 现在的设计（对齐上游 docs/network-concurrency.md 的分层并发模型）：
 *
 * 1. 前台（foreground）与保命流量（critical：心跳 / Login / ACE）**永不因配额被拒**。
 *    用户在等结果，任何情况下都要让它进队列，慢一点可以，直接失败不行。
 * 2. 只有自动任务（farm / friend / background）受这道保险丝约束。正常情况下上限
 *    足够高（默认 180/60s），只在异常时才收紧，作用是防止某个任务自旋把连接打爆。
 * 3. 上限随网关健康度自适应，而不是写死一个数字：
 *    - healthy  —— 没有漏心跳、最老在途 < 2s：180/60s；
 *    - cautious —— 最老在途 ≥ 2s 或入站开始变慢：90/60s；
 *    - stall    —— 心跳漏拍 / 最老在途 ≥ 5s / 有在途但长时间无入站：24/60s，
 *                  此时自动任务基本停摆，把连接完整留给心跳和 ACE 自己恢复。
 * 4. 前台活跃信号：最近 2.5s 内有前台请求时，定时任务入口会主动短顺延
 *    （见 core/worker.ts），避免用户点击时正好被自动任务占着业务槽位。
 *
 * 真正限制并发的是 utils/request-priority.ts：业务总在途 3、非前台业务 1、
 * 心跳与 ACE 各留 1 个专属槽位、background 只在彻底空闲时发。这道保险丝
 * 只兜住「速率」这一个维度，且只对会自动重试的流量生效。
 */

/** 滑动窗口长度。 */
const WINDOW_MS = 60 * 1000;

/** 自动任务在健康状态下 60s 内的请求上限（保险丝，正常跑不到）。 */
const AUTO_LIMIT_HEALTHY = Math.max(1, Number(process.env.FARM_AUTO_LIMIT_60S) || 180);
/** 网关开始变慢时的自动任务上限。 */
const AUTO_LIMIT_CAUTIOUS = Math.max(1, Number(process.env.FARM_AUTO_CAUTIOUS_LIMIT_60S) || 90);
/** 网关卡住（心跳漏拍 / 长时间无回包）时的自动任务上限。 */
const AUTO_LIMIT_STALL = Math.max(0, Number(process.env.FARM_AUTO_STALL_LIMIT_60S) || 24);
/** 单个自动接口的上限，防止某个接口自旋把额度吃光。 */
const AUTO_METHOD_LIMIT = Math.max(1, Number(process.env.FARM_AUTO_METHOD_LIMIT_60S) || 60);
/** 网关卡住时单接口上限。 */
const AUTO_METHOD_LIMIT_STALL = Math.max(1, Number(process.env.FARM_AUTO_METHOD_LIMIT_STALL_60S) || 8);
/** 前台活跃判定窗口：这段时间内有过前台请求，就认为用户正在操作。 */
const FOREGROUND_ACTIVE_MS = Math.max(0, Number(process.env.FARM_FOREGROUND_ACTIVE_MS) || 2500);

/** 兼容旧导出的命名。 */
const TOTAL_LIMIT = AUTO_LIMIT_HEALTHY;
const PER_METHOD_LIMIT = AUTO_METHOD_LIMIT;

/**
 * 不受保险丝约束的接口：
 * - Heartbeat / Login：连接保活与登录，拦了就直接掉线；
 * - AntiData：ACE 风控上报，官方客户端固定节奏，漏报会被判定异常客户端。
 */
const WHITELIST = new Set<string>([
    'gamepb.userpb.UserService.Heartbeat',
    'gamepb.gatepb.GateService.Login',
    'gamepb.acepb.AceService.AntiData',
]);

/** Heartbeat / Login / Harvest / Steal 这类必发请求的兜底放行正则。 */
const ESSENTIAL_RE = /(?:Heartbeat|Login|Harvest|Steal)$/;
/** 好友相关接口：画像里单独计数，供概览页「好友请求」配额展示。 */
const FRIEND_METHOD_RE = /^gamepb\.(?:friendpb\.FriendService|visitpb\.VisitService)\./;

/** 施肥 HOT / 抢收竞速涉及的接口：单接口上限可放宽。 */
const WATCHMODE_METHODS = new Set<string>([
    'gamepb.visitpb.VisitService.Enter',
    'gamepb.plantpb.PlantService.AllLands',
]);
/** 施肥 HOT 窗口内放宽倍数。 */
const WATCHMODE_BOOST = Math.max(1, Number(process.env.FARM_WATCHMODE_BOOST) || 3);

/** 施肥 HOT 到期时刻；0 = 无窗口。 */
let watchModeUntil = 0;
/** 最近一次前台请求时间，用于「用户正在操作」判定。 */
let lastForegroundAt = 0;

type FlowMode = 'healthy' | 'cautious' | 'stall';
type EventKind = 'auto' | 'foreground' | 'critical';

interface FlowHealth {
    /** 连续心跳失败次数。 */
    heartbeatMisses?: number;
    /** 当前最老在途请求的年龄（毫秒）。 */
    oldestPendingAgeMs?: number;
    /** 距离上一次收到入站数据的时长（毫秒）。 */
    inboundSilenceMs?: number;
    /** 当前在途请求数。 */
    pending?: number;
}

interface WindowEvent {
    at: number;
    key: string;
    kind: EventKind;
    ok: boolean;
    /** 名单读通道：farm / ranch；undefined 表示不是名单读取。 */
    rosterLane?: 'farm' | 'ranch';
}

const windowEvents: WindowEvent[] = [];
/** 在途的名单读（已放行但还没回包）：并发读取要互相看见对方的预留。 */
const pendingRosterReads = new Set<{ key: string, rosterLane: 'farm' | 'ranch' }>();
/** 好友名单规模（真实好友数）；用于按名单规模放宽总预算。 */
let rosterSize = 0;
/** 每 100 位好友额外放行的请求额度。 */
const ROSTER_BONUS_PER_100 = 20;
/** 总预算上限。 */
const MAX_REQUEST_BUDGET = 10000;
let droppedTotal = 0;
let lastDropAt = 0;
let lastDropKey = '';
let lastHealthMode: FlowMode = 'healthy';

/**
 * 异常降速（移植自 evolution request-governor 的 slowdown）：
 * 15 分钟窗口内 ≥12 次协议失败 → 普通巡查放缓 5-10 分钟。
 * 不整号熔断；自己收获、到点抢收、施肥 HOT 和心跳继续按各自护栏运行。
 * 心跳 / 登录 / ACE / 收获 / 偷菜这类保命请求的失败不计入（它们有自己的恢复逻辑）。
 */
const BREAKER_ERR_LIMIT = Math.max(1, Number(process.env.FARM_BREAKER_ERR_LIMIT) || 12);
const BREAKER_WINDOW_MS = 15 * 60 * 1000;
const SLOWDOWN_MIN_MS = 5 * 60 * 1000;
const SLOWDOWN_MAX_MS = 10 * 60 * 1000;
const SLOWDOWN_RECOMMENDED_DELAY_MS = 90 * 1000;
const SLOWDOWN_EXEMPT_RE = /(?:Heartbeat|Login|AntiData|Harvest|Steal)$/;
const errEvents: { at: number, key: string }[] = [];
let slowdownUntil = 0;
let slowdownCount = 0;
let slowdownFailures: { method: string, count: number }[] = [];

function methodKey(serviceName: string, methodName: string): string {
    return `${String(serviceName || '')}.${String(methodName || '')}`;
}

function prune(now: number): void {
    while (windowEvents.length > 0 && now - windowEvents[0].at > WINDOW_MS) windowEvents.shift();
    while (errEvents.length > 0 && now - errEvents[0].at > BREAKER_WINDOW_MS) errEvents.shift();
}

function kindOfRequestClass(requestClass: any): EventKind {
    const cls = String(requestClass || 'foreground');
    if (cls === 'foreground') return 'foreground';
    if (cls === 'critical') return 'critical';
    return 'auto';
}

function countKind(kind: EventKind): number {
    let count = 0;
    for (const event of windowEvents) {
        if (event.kind === kind) count += 1;
    }
    return count;
}

function countByKey(key: string): number {
    let count = 0;
    for (const event of windowEvents) {
        if (event.key === key) count += 1;
    }
    return count;
}

/**
 * 网关健康度分档。
 *
 * 入站静默只有在「有在途请求」时才有意义：空闲时本来就没有入站数据，
 * 不能因此判定网关卡住，否则账号一空闲自动任务就会被误停。
 */
function classifyHealth(health: FlowHealth | null | undefined): FlowMode {
    const misses = Math.max(0, Number(health && health.heartbeatMisses) || 0);
    const oldest = Math.max(0, Number(health && health.oldestPendingAgeMs) || 0);
    const silence = Math.max(0, Number(health && health.inboundSilenceMs) || 0);
    const pending = Math.max(0, Number(health && health.pending) || 0);

    // 单拍心跳失败很常见，网络侧已有 3 秒补发（成功即归零）。一次 miss 就把整个账号
    // 砍到 stall（自动任务限额 180 → 24）会让队列更堵，反而把下一次心跳也拖丢，
    // 形成「一次抖动 → 降级 → 更堵」的正反馈；容器/弱网下这条链会把牧场场景切换卡到超时。
    // 因此两拍仍失败才进 stall，单拍只降到 cautious。
    if (misses >= 2 || oldest >= 5000 || (pending > 0 && silence >= 20000)) return 'stall';
    if (misses === 1 || oldest >= 2000 || (pending > 0 && silence >= 8000)) return 'cautious';
    return 'healthy';
}

function limitForMode(mode: FlowMode): number {
    if (mode === 'stall') return AUTO_LIMIT_STALL;
    if (mode === 'cautious') return AUTO_LIMIT_CAUTIOUS;
    return AUTO_LIMIT_HEALTHY;
}

function methodLimitForMode(mode: FlowMode, key: string, now: number): number {
    const boosted = WATCHMODE_METHODS.has(key) && watchModeActive(now);
    const base = mode === 'stall' ? AUTO_METHOD_LIMIT_STALL : AUTO_METHOD_LIMIT;
    return boosted ? base * WATCHMODE_BOOST : base;
}

/** 进入/退出施肥 HOT 窗口（确认出现施肥趋势后调用）。 */
function setWatchMode(active: boolean, untilMs: number = 0): void {
    watchModeUntil = active ? Math.max(watchModeUntil, Number(untilMs) || 0) : 0;
}

function watchModeActive(now: number = Date.now()): boolean {
    return now < watchModeUntil;
}

/**
 * 设置好友名单规模。
 *
 * 好友多的时候巡查请求本来就多，固定额度会把正常巡查拦掉 —— 所以总预算按
 * 名单规模浮���：`每 100 位好友 +20`，封顶 10000。
 */
function setRosterSize(count: number): boolean {
    if (!Number.isSafeInteger(count) || count < 0) return false;
    rosterSize = count;
    return true;
}

function getRosterSize(): number {
    return rosterSize;
}

/** 按好友名单规模算出的总预算。 */
function totalBudgetForRoster(base: number, size: number = rosterSize): number {
    return Math.min(MAX_REQUEST_BUDGET, base + Math.floor(size * ROSTER_BONUS_PER_100 / 100));
}

/**
 * 名单读通道的分额。
 *
 * 农场名单和牧场名单各占单接口额度的一半 —— 两边都要读，挤在一道门限下
 * 会互相饿死（一边读名单把另一边的额度吃光）。
 */
function rosterLimit(lane: 'farm' | 'ranch'): number {
    return Math.max(1, lane === 'farm' ? Math.ceil(AUTO_METHOD_LIMIT / 2) : Math.floor(AUTO_METHOD_LIMIT / 2));
}

/**
 * 判断一个请求属于哪条名单读通道。
 *
 * 好友名单接口按 `global_scene_id` 区分：2 是牧场，其余是农场。
 * 解不出来时按农场算（保守：农场额度更大）。
 */
function getRosterReadLane(serviceName: string, methodName: string, body?: any): 'farm' | 'ranch' | undefined {
    if (serviceName !== 'gamepb.friendpb.FriendService') return undefined;
    const rosterMethods = new Set(['GetGameFriends', 'GetAll', 'SyncAll']);
    if (!rosterMethods.has(methodName)) return undefined;
    try {
        const { types } = require('./proto');
        const typeName = methodName === 'GetGameFriends'
            ? 'GetGameFriendsRequest'
            : (methodName === 'GetAll' ? 'GetAllFriendsRequest' : 'SyncAllFriendsRequest');
        const type = types?.[typeName];
        if (!type) return 'farm';
        const request = type.decode(body || new Uint8Array());
        return Number(request.global_scene_id) === 2 ? 'ranch' : 'farm';
    }
    catch {
        return 'farm';
    }
}

/** 最近是否有用户在面板上操作（前台请求）。 */
function noteForegroundActivity(now: number = Date.now()): void {
    lastForegroundAt = now;
}

function isForegroundActive(now: number = Date.now(), windowMs: number = FOREGROUND_ACTIVE_MS): boolean {
    if (lastForegroundAt <= 0) return false;
    return now - lastForegroundAt <= Math.max(0, Number(windowMs) || 0);
}

interface CheckOptions {
    /** 请求班次，见 utils/request-priority.ts。缺省按前台处理。 */
    requestClass?: string;
    /** 网关当前负载快照，用于自适应限速。 */
    health?: FlowHealth | null;
    /**
     * 名单读通道：farm / ranch。
     *
     * 名单读要额外占一条通道分额（见 `rosterLimit`），并且在回包前一直占着
     * 「在途」名额 —— 否则并发读取各自看到「还没发出去」，一起冲过门限。
     */
    rosterLane?: 'farm' | 'ranch';
}

interface CheckResult {
    allowed: boolean;
    reason: string;
    key: string;
    /** 被拦截时建议的等待时间（窗口内最早事件过期所需时间）。 */
    retryAfterMs: number;
    /** 本次判定使用的健康度档位。 */
    mode: FlowMode;
    /** 名单读在途预留的释放函数；非名单读为 undefined。 */
    release?: () => void;
}

/**
 * 发送前过闸。
 *
 * 只有自动任务（farm / friend / background）会返回 allowed=false；
 * 前台与保命流量永远放行，调用方不需要为「用户操作被限额」写兜底。
 */
function checkRequest(
    serviceName: string,
    methodName: string,
    now: number = Date.now(),
    options: CheckOptions = {},
): CheckResult {
    prune(now);
    const key = methodKey(serviceName, methodName);
    const kind = kindOfRequestClass(options.requestClass);

    // 前台：无条件放行，只登记活跃时间。
    if (kind === 'foreground') {
        noteForegroundActivity(now);
        return { allowed: true, reason: 'foreground', key, retryAfterMs: 0, mode: lastHealthMode };
    }

    // 保命流量：心跳 / 登录 / ACE，以及收菜偷菜这类核心链路。
    if (kind === 'critical' || WHITELIST.has(key) || ESSENTIAL_RE.test(key)) {
        return { allowed: true, reason: 'critical', key, retryAfterMs: 0, mode: lastHealthMode };
    }

    // 成熟抢收、收菜偷菜这类链路本身就在 critical/essential 白名单里，
    // 不再需要额外的紧急窗口。

    const mode = classifyHealth(options.health);
    lastHealthMode = mode;
    const totalLimit = limitForMode(mode);
    const autoCount = countKind('auto');

    let reason = '';
    if (autoCount >= totalLimit) reason = 'budget_total';
    else if (countByKey(key) >= methodLimitForMode(mode, key, now)) reason = 'budget_method';

    // 名单读单独占一条通道分额：农场与牧场各分一半单接口额度，
    // 两边都要读，挤在一道门限下会互相饿死。
    if (!reason && options.rosterLane) {
        const lane = options.rosterLane;
        const laneCount = countByLane(lane) + pendingRosterCount(lane);
        if (laneCount >= rosterLimit(lane)) reason = 'budget_method';
    }

    if (!reason) {
        // 放行名单读：立刻占住这条通道的在途名额，回包时释放。
        let release: (() => void) | undefined;
        if (options.rosterLane) {
            const ticket = { key, rosterLane: options.rosterLane };
            pendingRosterReads.add(ticket);
            release = () => { pendingRosterReads.delete(ticket); };
        }
        return { allowed: true, reason: 'ok', key, retryAfterMs: 0, mode, release };
    }

    droppedTotal += 1;
    lastDropAt = now;
    lastDropKey = key;
    const oldest = windowEvents[0];
    return {
        allowed: false,
        reason,
        key,
        retryAfterMs: oldest ? Math.max(0, WINDOW_MS - (now - oldest.at)) : 1000,
        mode,
    };
}

/** 某条名单读通道已发出的次数。 */
function countByLane(lane: 'farm' | 'ranch'): number {
    let count = 0;
    for (const event of windowEvents) {
        if (event.rosterLane === lane) count += 1;
    }
    return count;
}

/** 某条名单读通道在途（已放行未回包）的次数。 */
function pendingRosterCount(lane: 'farm' | 'ranch'): number {
    let count = 0;
    for (const ticket of pendingRosterReads) {
        if (ticket.rosterLane === lane) count += 1;
    }
    return count;
}

/** 请求真正发出后登记。排队中被拒的不算。 */
function recordSent(
    serviceName: string,
    methodName: string,
    requestClass: any = 'foreground',
    now: number = Date.now(),
    rosterLane?: 'farm' | 'ranch',
): void {
    prune(now);
    const kind = kindOfRequestClass(requestClass);
    windowEvents.push({ at: now, key: methodKey(serviceName, methodName), kind, ok: true, rosterLane });
    if (kind === 'foreground') noteForegroundActivity(now);
}

/**
 * 登记一次名单读（回包后记账）。
 *
 * 与 `recordSent` 的区别：名单读要占住「在途」名额，直到回包才释放 ——
 * 否则并发读取会各自看到「还没发出去」，一起冲过单接口门限。
 * 在途名额由 `checkRequest` 的 `release` 持有，回包时调用它释放。
 */
function recordRosterRead(
    serviceName: string,
    methodName: string,
    lane: 'farm' | 'ranch',
    requestClass: any = 'foreground',
    now: number = Date.now(),
): void {
    prune(now);
    const kind = kindOfRequestClass(requestClass);
    windowEvents.push({ at: now, key: methodKey(serviceName, methodName), kind, ok: true, rosterLane: lane });
    if (kind === 'foreground') noteForegroundActivity(now);
}

/** 释放一条在途名单读的预留。 */
function releaseRosterRead(lane: 'farm' | 'ranch', key: string): void {
    for (const ticket of pendingRosterReads) {
        if (ticket.rosterLane === lane && ticket.key === key) {
            pendingRosterReads.delete(ticket);
            return;
        }
    }
}

/** 回包后补记结果：用于画像与异常降速判定，不影响预算判定。 */
function recordOutcome(serviceName: string, methodName: string, ok: boolean, now: number = Date.now()): { slowed?: boolean } {
    if (ok) return {};
    const key = methodKey(serviceName, methodName);
    for (let i = windowEvents.length - 1; i >= 0; i -= 1) {
        const event = windowEvents[i];
        if (event.key === key && event.ok) {
            event.ok = false;
            break;
        }
    }
    // 保命请求的失败由连接层自己恢复，不计入异常阈值。
    if (SLOWDOWN_EXEMPT_RE.test(key) || WHITELIST.has(key)) return {};
    prune(now);
    errEvents.push({ at: now, key });
    if (errEvents.length < BREAKER_ERR_LIMIT || now < slowdownUntil) return {};
    const slowdownMs = SLOWDOWN_MIN_MS + Math.floor(Math.random() * (SLOWDOWN_MAX_MS - SLOWDOWN_MIN_MS));
    const counts = new Map<string, number>();
    for (const item of errEvents) counts.set(item.key, (counts.get(item.key) || 0) + 1);
    slowdownFailures = [...counts.entries()]
        .map(([method, count]) => ({ method, count }))
        .sort((left, right) => right.count - left.count);
    slowdownUntil = now + slowdownMs;
    slowdownCount += 1;
    errEvents.length = 0;
    return { slowed: true };
}

function slowdownActive(now: number = Date.now()): boolean {
    return now < slowdownUntil;
}

/** 降速期间普通巡查的最小间隔（毫秒）；未降速返回 0。 */
function ordinarySlowdownFloorMs(kind: 'farm' | 'help' | 'steal' = 'farm'): number {
    if (!slowdownActive()) return 0;
    const base = Math.max(30_000, SLOWDOWN_RECOMMENDED_DELAY_MS);
    if (kind === 'steal') return 0;
    if (kind === 'help') return base + Math.floor(Math.random() * base * 0.5);
    return Math.floor(base * 0.75) + Math.floor(Math.random() * base * 0.5);
}

function getBreakerState(now: number = Date.now()): {
    active: boolean, until: number, count: number, mode: 'slowdown', hardBlocked: boolean,
    recommendedDelayMs: number, remainSec: number, failures: { method: string, count: number }[],
} {
    return {
        active: slowdownActive(now),
        until: slowdownUntil,
        count: slowdownCount,
        mode: 'slowdown',
        hardBlocked: false,
        recommendedDelayMs: SLOWDOWN_RECOMMENDED_DELAY_MS,
        remainSec: Math.max(0, Math.ceil((slowdownUntil - now) / 1000)),
        failures: slowdownFailures.map(item => ({ ...item })),
    };
}

/** 手动取消异常降速；返回取消前是否处于降速中。 */
function clearBreaker(): boolean {
    const wasActive = slowdownActive();
    slowdownUntil = 0;
    errEvents.length = 0;
    return wasActive;
}

/**
 * 自动任务的额度占用情况，供活动自动化决定首轮是否顺延。
 * 只统计自动任务——前台请求不消耗额度，也不应该影响这个比例。
 */
function getBudgetPressure(now: number = Date.now(), health: FlowHealth | null = null) {
    prune(now);
    const mode = classifyHealth(health);
    const limit = limitForMode(mode);
    const used = countKind('auto');
    const oldest = windowEvents.find(event => event.kind === 'auto');
    return {
        used,
        limit,
        ratio: limit > 0 ? used / limit : 0,
        full: used >= limit,
        mode,
        /** 额度打满时，最早一条滑出窗口所需时间；未满为 0。 */
        retryAfterMs: used >= limit && oldest ? Math.max(0, WINDOW_MS - (now - oldest.at)) : 0,
    };
}

function getGovernorStats(now: number = Date.now(), health: FlowHealth | null = null) {
    prune(now);
    const mode = classifyHealth(health);
    const autoSent = countKind('auto');
    return {
        windowMs: WINDOW_MS,
        // 兼容旧字段：sentInWindow / totalLimit 现在都只描述自动任务。
        totalLimit: limitForMode(mode),
        perMethodLimit: mode === 'stall' ? AUTO_METHOD_LIMIT_STALL : AUTO_METHOD_LIMIT,
        sentInWindow: autoSent,
        autoSentInWindow: autoSent,
        foregroundSentInWindow: countKind('foreground'),
        criticalSentInWindow: countKind('critical'),
        mode,
        foregroundActive: isForegroundActive(now),
        watchModeActive: watchModeActive(now),
        droppedTotal,
        lastDropAt,
        lastDropKey,
        topMethods: getRequestProfile(now).top.slice(0, 8),
    };
}

/** 画像：窗口内按接口统计请求量与失败量，用来定位是谁在吃额度。 */
function getRequestProfile(now: number = Date.now()) {
    prune(now);
    const byMethod = new Map<string, { count: number; errCount: number; kind: EventKind }>();
    for (const event of windowEvents) {
        const item = byMethod.get(event.key) || { count: 0, errCount: 0, kind: event.kind };
        item.count += 1;
        if (!event.ok) item.errCount += 1;
        item.kind = event.kind;
        byMethod.set(event.key, item);
    }
    const top = [...byMethod.entries()]
        .map(([method, stat]) => ({ method, ...stat }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 12);
    const autoCount = countKind('auto');
    const friendCount = windowEvents.filter(event => FRIEND_METHOD_RE.test(event.key)).length;
    const mode = classifyHealth(null);
    /**
     * 总量与好友限额在热点窗口内 ×1.5。
     *
     * 施肥 HOT 期间目标好友需要高频往返，常规额度会被盯梢 + 常规巡查挤满，
     * 导致 Enter 被拦、盯哨失明。1.5 是「总量与好友限额」的倍数，
     * 进门及读地走的是另一个倍数（`WATCHMODE_BOOST`，默认 3）。
     */
    const watchActive = watchModeActive(now);
    const baseTotalLimit = totalBudgetForRoster(limitForMode(mode));
    const effectiveTotalLimit = watchActive ? Math.floor(baseTotalLimit * 1.5) : baseTotalLimit;
    const effectiveFriendLimit = watchActive ? Math.floor(AUTO_METHOD_LIMIT * 1.5) : AUTO_METHOD_LIMIT;
    return {
        windowMs: WINDOW_MS,
        windowCount: windowEvents.length,
        autoCount,
        foregroundCount: countKind('foreground'),
        criticalCount: countKind('critical'),
        totalLimit: effectiveTotalLimit,
        perMethodLimit: AUTO_METHOD_LIMIT,
        droppedTotal,
        top,
        // ---- 以下字段供 evolution 版概览页「连接详情」使用 ----
        policySupported: true,
        enabled: true,
        policy: {
            total60s: AUTO_LIMIT_HEALTHY,
            method60s: AUTO_METHOD_LIMIT,
            friend60s: AUTO_METHOD_LIMIT,
        },
        /** 好友名单规模（真实好友数）：按规模给总预算浮额度。 */
        rosterSize,
        effectiveTotalLimit,
        friendLimit: AUTO_METHOD_LIMIT,
        effectiveFriendLimit,
        friendCount,
        /**
         * 农牧场名单读的分道统计。
         *
         * `count` = 窗口内已发出的读次数；`pending` = 在途（已放行未回包）；
         * `limit` = 该通道的分额；`retryAt` = 通道打满后最早可再试的时刻。
         */
        rosterReads: {
            farm: readQuota('farm', now),
            ranch: readQuota('ranch', now),
        },
        watchModeActive: watchActive,
        watchModeBoost: WATCHMODE_BOOST,
        slowdownActive: slowdownActive(now),
        slowdownUntil,
        slowdownCount,
        // 兼容旧画像字段：本版不存在整号硬熔断。
        breakerActive: false,
        breakerUntil: 0,
        breakerCount: slowdownCount,
    };
}

/** 名单读通道的分道统计。 */
function readQuota(lane: 'farm' | 'ranch', now: number): { count: number, pending: number, limit: number, retryAt: number } {
    const sent = windowEvents.filter(event => event.rosterLane === lane);
    const pending = [...pendingRosterReads].filter(ticket => ticket.rosterLane === lane).length;
    const limit = rosterLimit(lane);
    const index = sent.length + pending - limit;
    const retryAt = index < 0
        ? 0
        : (sent[index] ? sent[index].at + WINDOW_MS + 1 : now + 3000);
    return { count: sent.length, pending, limit, retryAt };
}

/** 仅供测试重置。 */
function resetGovernor(): void {
    windowEvents.length = 0;
    pendingRosterReads.clear();
    rosterSize = 0;
    droppedTotal = 0;
    lastDropAt = 0;
    lastDropKey = '';
    watchModeUntil = 0;
    lastForegroundAt = 0;
    lastHealthMode = 'healthy';
    errEvents.length = 0;
    slowdownUntil = 0;
    slowdownCount = 0;
    slowdownFailures = [];
}

module.exports = {
    WINDOW_MS,
    TOTAL_LIMIT,
    PER_METHOD_LIMIT,
    AUTO_LIMIT_HEALTHY,
    AUTO_LIMIT_CAUTIOUS,
    AUTO_LIMIT_STALL,
    AUTO_METHOD_LIMIT,
    FOREGROUND_ACTIVE_MS,
    WHITELIST,
    BREAKER_ERR_LIMIT,
    BREAKER_WINDOW_MS,
    SLOWDOWN_RECOMMENDED_DELAY_MS,
    checkRequest,
    recordSent,
    recordOutcome,
    recordRosterRead,
    releaseRosterRead,
    getBudgetPressure,
    getRequestProfile,
    getGovernorStats,
    classifyHealth,
    noteForegroundActivity,
    isForegroundActive,
    setWatchMode,
    watchModeActive,
    setRosterSize,
    getRosterSize,
    getRosterReadLane,
    totalBudgetForRoster,
    rosterLimit,
    getBreakerState,
    clearBreaker,
    slowdownActive,
    ordinarySlowdownFloorMs,
    resetGovernor,
};
