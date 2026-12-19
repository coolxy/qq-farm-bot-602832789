export {};

/**
 * 好友名册只读事件层：把真实回包中的大农场摘要搭车送给牧场巡查，
 * 不额外发起任何请求。状态仅活在当前 worker 会话内。
 */
const { toNum } = require('../../utils/utils');

let rosterSnapshot: any = null;
const ranchListeners = new Set<(snapshot: any) => void>();
const removalListeners = new Set<(gid: number) => void>();

function numericId(value: any): number {
    if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
    return Number(toNum(value)) || 0;
}

function replyFriends(reply: any): any[] {
    if (Array.isArray(reply)) return reply;
    if (Array.isArray(reply?.game_friends)) return reply.game_friends;
    if (Array.isArray(reply?.gameFriends)) return reply.gameFriends;
    return [];
}

function recordRosterReply(reply: any): any {
    const friends = replyFriends(reply);
    const gids = new Set<number>();
    const names: Record<string, string> = {};
    const ranchSummaries: Record<string, any> = {};
    const ranchExcluded: number[] = [];
    for (const friend of friends) {
        const gid = numericId(friend?.gid);
        if (!Number.isSafeInteger(gid) || gid <= 0) continue;
        gids.add(gid);
        const name = String(friend?.remark || friend?.name || '').trim().slice(0, 60);
        if (name) {
            names[String(gid)] = name;
            try { require('./friend-activity').noteFriendName(gid, name); } catch { /* cache is advisory */ }
        }
        if (numericId(friend?.level) === 1 && (friend?.name === '小小农夫' || friend?.remark === '小小农夫')) {
            ranchExcluded.push(gid);
        }
        try {
            const summary = require('../../evolution-ranch/ranch-patrol').ranchSummary(friend?.big_farm_status);
            if (summary) ranchSummaries[String(gid)] = summary;
        } catch { /* partial protobuf data cannot invalidate the roster */ }
    }
    rosterSnapshot = {
        gids: [...gids].sort((a, b) => a - b),
        names,
        at: Date.now(),
        ...(Object.keys(ranchSummaries).length ? { ranchSummaries } : {}),
        ...(ranchExcluded.length ? { ranchExcluded } : {}),
    };
    for (const listener of ranchListeners) {
        try { listener(rosterSnapshot); } catch { /* ranch hints are advisory */ }
    }
    return rosterSnapshot;
}

function getRosterSnapshot(): any {
    return rosterSnapshot;
}

function onRanchRosterSnapshot(listener: (snapshot: any) => void): () => void {
    ranchListeners.add(listener);
    return () => ranchListeners.delete(listener);
}

function setRanchRosterListener(listener: (snapshot: any) => void): () => void {
    ranchListeners.clear();
    return onRanchRosterSnapshot(listener);
}

function onFriendRemoved(listener: (gid: number) => void): () => void {
    removalListeners.add(listener);
    return () => removalListeners.delete(listener);
}

function forgetRemovedFriend(rawGid: any): void {
    const gid = numericId(rawGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) return;
    if (rosterSnapshot) {
        const next = { ...rosterSnapshot, gids: rosterSnapshot.gids.filter((id: number) => id !== gid) };
        for (const key of ['names', 'ranchSummaries']) {
            if (!next[key]) continue;
            next[key] = { ...next[key] };
            delete next[key][String(gid)];
        }
        if (next.ranchExcluded) next.ranchExcluded = next.ranchExcluded.filter((id: number) => id !== gid);
        rosterSnapshot = next;
    }
    for (const listener of removalListeners) {
        try { listener(gid); } catch { /* best-effort cache invalidation */ }
    }
}

function resetForTest(): void {
    rosterSnapshot = null;
    ranchListeners.clear();
    removalListeners.clear();
}

module.exports = {
    recordRosterReply,
    getRosterSnapshot,
    onRanchRosterSnapshot,
    setRanchRosterListener,
    onFriendRemoved,
    forgetRemovedFriend,
    resetForTest,
};
