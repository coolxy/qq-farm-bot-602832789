export {};
/**
 * 好友在场感知（移植自 evolution `core/src/services/friend-activity.js` 的在线判定部分）。
 *
 * 目的：给出「好友上线」这个零成本信号 —— 不新增任何请求，只搭车既有回包：
 *   - 进门回包 `EnterReply.host_at_home`（field 6）：好友此刻是否在自己农场里；
 *   - 进门回包 `EnterReply.basic.last_online`（field 17）：离线时的最后上线时刻。
 *
 * 与 evolution 的差异（本地版是裁剪后的等价实现，不是逐字移植）：
 *   - evolution 还有一个 23KB 的完整子系统（活跃证据表、隐时钟、社交道具、
 *     批量在场感知、证据订阅回调）。本地版只保留「在线判定 + 上线事件」这一条
 *     链路，因为本地没有重点监控的在线感知消费方，也没有隐时钟调度的需求。
 *   - evolution 的 `presence_online`（批量在场感知）来源在本地没有对应回包
 *     字段（本地的好友列表回包不下发 last_online 批量快照），因此不移植。
 *
 * 在线判定必须与「活跃判定」分层：活跃表会被各种非在线源（地块变化、互动记录）
 * 按 now 覆盖，若共用一张表，3 秒前的在场信号会被后来的活跃证据顶掉。
 * 这里在线层只收已证实在线源，永不被非在线源覆盖。
 */

const { toNum } = require('../../utils/utils');

/** 在线证据保留时长：超过这个窗口的信号不再算「刚上线」。 */
const ONLINE_SIGNAL_FRESH_MS = 30 * 1000;

/** 已证实在线源（本地版只有 at_home 一种）。 */
const ONLINE_SOURCES = new Set(['at_home']);

/** 同一毫秒多源并发时保留更可靠的在线源。 */
const ONLINE_SOURCE_PRIORITY: Record<string, number> = { at_home: 3 };

/** gid → { at, source }：已证实在线信号。 */
const onlineEvidence = new Map<string, { at: number, source: string }>();

/** gid → 好友昵称（搭车名单回包与进门回包建立，只读内存）。 */
const friendNames = new Map<string, string>();

/** 名册上限：超出后淘汰最旧。 */
const MAX_TRACKED_GIDS = 200;

/** GID 占位识别：入参 name 常常已经是 `GID:123` 占位且 truthy。 */
const GID_PLACEHOLDER_RE = /^GID:\d+$/;

function noteFriendName(gid: number, name: unknown): void {
    const id = toNum(gid);
    const value = String(name || '').trim().slice(0, 60);
    if (!id || !value)
        return;
    // 后到覆盖：改名即时生效；更新时重排保持 LRU 淘汰语义
    if (friendNames.has(String(id)))
        friendNames.delete(String(id));
    else if (friendNames.size >= MAX_TRACKED_GIDS)
        friendNames.delete(friendNames.keys().next().value as string);
    friendNames.set(String(id), value);
}

function getCachedFriendName(gid: number): string {
    return friendNames.get(String(toNum(gid))) || '';
}

/** 展示名解析：真名优先；占位/空回退运行时昵称，仍无则 GID。 */
export function resolveFriendDisplayName(gid: number, name?: unknown): string {
    const raw = String(name || '').trim();
    if (raw && !GID_PLACEHOLDER_RE.test(raw))
        return raw;
    const id = toNum(gid);
    return getCachedFriendName(id) || raw || `GID:${id}`;
}

/**
 * 记录一条已证实在线信号。
 *
 * 只认 ONLINE_SOURCES 里的源；同一 gid 的新信号必须比旧信号新，
 * 避免迟到的旧回包把「已上线」倒回「未上线」。
 */
function noteOnlineEvidence(gid: number, at: number, source: string): boolean {
    const id = toNum(gid);
    if (!id || !ONLINE_SOURCES.has(source))
        return false;
    const key = String(id);
    const previous = onlineEvidence.get(key);
    const stamp = Number(at) || Date.now();
    if (previous) {
        const previousPriority = ONLINE_SOURCE_PRIORITY[previous.source] || 0;
        const priority = ONLINE_SOURCE_PRIORITY[source] || 0;
        // 旧信号更新：不覆盖。旧信号更弱但更新：也不覆盖（在线层只增不减）。
        if (stamp <= previous.at && priority <= previousPriority)
            return false;
        if (stamp < previous.at)
            return false;
    }
    onlineEvidence.set(key, { at: stamp, source });
    return true;
}

/**
 * 记录进门回包里的在场信息。
 *
 * 返回值里的 `onlineEdge` 表示「这一次回包是一个刚发生过的上线边沿」——
 * 好友从不在场变成在场的那一刻。它只在该好友之前没有在场信号、
 * 或旧信号已经过期时为 true，避免每次进门都刷一条「好友上线」。
 */
export function noteEnterPresence(gid: number, enterReply: any, now: number = Date.now()): {
    atHome: boolean
    onlineEdge: boolean
    lastOnlineMs: number
} {
    const id = toNum(gid);
    if (!id)
        return { atHome: false, onlineEdge: false, lastOnlineMs: 0 };
    // 回包里的 basic.gid 必须是自己要的这个人，否则这份在场信息不属于他。
    const owner = toNum(enterReply?.basic?.gid);
    if (owner && owner !== id)
        return { atHome: false, onlineEdge: false, lastOnlineMs: 0 };

    // protobuf 缺省 false 不等于明确 false：只有回包真的带了这个字段才算解码过。
    const atHomeDecoded = Object.prototype.hasOwnProperty.call(enterReply || {}, 'host_at_home');
    const atHome = atHomeDecoded && enterReply.host_at_home === true;

    let onlineEdge = false;
    if (atHome) {
        const previous = onlineEvidence.get(String(id));
        const previousFresh = previous && (now - previous.at) <= ONLINE_SIGNAL_FRESH_MS;
        onlineEdge = !previousFresh;
        noteOnlineEvidence(id, now, 'at_home');
    }

    let lastOnlineMs = 0;
    try {
        // 进门回包自带好友昵称：喂运行时名册（零新增请求）
        noteFriendName(id, enterReply?.basic?.name);
        const stamp = Number(enterReply?.basic?.last_online) || 0;
        if (stamp > 1_000_000_000)
            lastOnlineMs = stamp * 1000;
    }
    catch {
        /* 证据记录失败不影响进门主流程 */
    }

    return { atHome, onlineEdge, lastOnlineMs };
}

/** 某个好友是否刚上线过（窗口内）。 */
export function isFriendOnlineRecently(gid: number, now: number = Date.now()): boolean {
    const id = toNum(gid);
    if (!id)
        return false;
    const entry = onlineEvidence.get(String(id));
    if (!entry)
        return false;
    return (now - entry.at) <= ONLINE_SIGNAL_FRESH_MS;
}

/** 测试用：清空全部记录。 */
export function resetForTest(): void {
    onlineEvidence.clear();
    friendNames.clear();
}

module.exports = {
    ONLINE_SIGNAL_FRESH_MS,
    noteEnterPresence,
    isFriendOnlineRecently,
    resolveFriendDisplayName,
    noteFriendName,
    getCachedFriendName,
    resetForTest,
};
