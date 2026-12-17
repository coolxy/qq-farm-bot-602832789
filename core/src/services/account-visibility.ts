export {};
/**
 * 账号列表接口（/api/accounts）的对外投影。
 *
 * 该接口被浏览器每 10 秒轮询一次，历史上直接把 store 里的账号对象整个
 * 返回，等于把 refreshtoken / accesstoken / loginBuffer 这些能直接换游戏
 * 登录 Code 的长效凭证明文送到浏览器（F12 网络面板可见）。这里改成只对外
 * 暴露一个布尔能力标记 wxPreflightSupported，判定由调用方注入，与
 * wx-keepalive 使用的 hasWxCredential 保持同一口径，浏览器既拿不到明文，
 * 又能直接显示「免扫码续期：支持 / 不支持」。
 *
 * 另外附带每个微信账号的「自动续期账本」快照（只有时间戳与次数，没有任何
 * 凭证内容），供账号卡片显示「上次自动续期 / 今日失败次数」。字段始终存在，
 * 前端据此区分「旧版服务（字段缺失）」与「新版服务但还没有记录（全 0）」。
 *
 * 注意：只作用于 HTTP 响应副本，provider.getAccounts() 及其他后端调用方
 * 仍然拿到完整账号对象，续期 / 补 Code / 启动换码逻辑不受影响。
 */

const PRIVATE_CREDENTIAL_KEYS = ['refreshtoken', 'accesstoken', 'loginBuffer'] as const;

type CanPreflight = (account: any) => boolean;
type StatsSnapshot = Record<string, any>;

/** 账本里没有该账号时给的全 0 形状，避免前端出现 undefined 分支。 */
function emptyPublicStats(): any {
    return { date: '', lastSuccessAt: 0, lastFailureAt: 0, successesToday: 0, failuresToday: 0 };
}

/**
 * evolution 概览页要用的「连接状态」投影。
 *
 * evolution 的账号对象自带四个字段，本地版此前没有，前端只能自己拼：
 *   - `connected`：这条连接现在是不是真的活着；
 *   - `recovery`：掉线后的自愈计划（状态 / 下次重试时刻 / 是掉线还是被踢）；
 *   - `autoLogin`：false = 不自动登录，重启服务也不会拉起；
 *   - `needsWxRescan`：微信凭据已被吊销，只能重新扫码。
 *
 * 这四个字段必须由后端给准：前端只有「上次轮询时的快照」，用它判断
 * 「需要重新扫码」会把一个刚恢复的账号又推去扫码。
 *
 * 数据来源都是本地版已有的事实，不新增任何状态机：
 *   - 连接活着 → 账号运行时状态是 `running`（子进程在且连上了）；
 *   - 自愈计划 → `relogin_waiting` 状态（已在等自动重登）+ `reloginAt`；
 *   - 需要重扫 → 微信账号且「不能免扫码恢复」（`wxCanRecover === false`）。
 */
function buildRecoveryView(runtime: any): any {
    const state = String(runtime?.state || '');
    if (state !== 'relogin_waiting')
        return undefined;
    const nextAt = Number(runtime?.reloginAt) || 0;
    return {
        state: 'waiting',
        nextAt: nextAt > 0 ? nextAt : null,
        // 本地版只有「掉线后等待重登」这一种自愈，没有 evolution 的「被踢接管」分类。
        kind: 'disconnect',
    };
}

function toPublicAccount(
    account: any,
    canPreflight: CanPreflight,
    statsSnapshot?: StatsSnapshot,
    canRecover?: CanPreflight,
    runtime?: any,
): any {
    const safe: any = { ...(account || {}) };
    for (const key of PRIVATE_CREDENTIAL_KEYS) delete safe[key];
    safe.wxPreflightSupported = typeof canPreflight === 'function' ? !!canPreflight(account) : false;
    // QQ 账号不走微信续期机制，不下发这个字段，避免面板误渲染。
    if (String(safe.platform || '') === 'wx') {
        // 「能不能滚 token」和「掉线后能不能免扫码自愈」不是同一件事：只有
        // loginBuffer 的账号滚不了 token（wxPreflightSupported=false），但换 Code
        // 完全没问题，掉线重登照样会成功并写进自动续期账本。两个标记分开下发，
        // 面板才不会把「有账本但滚不了 token」的账号整段隐藏。
        if (typeof canRecover === 'function') safe.wxCanRecover = !!canRecover(account);
        const recorded = statsSnapshot?.[String(safe.id ?? '')];
        safe.wxPreflightStats = recorded && typeof recorded === 'object'
            ? { ...emptyPublicStats(), ...recorded }
            : emptyPublicStats();
        // evolution 概览页的「需要重新扫码」判据：微信账号且不能免扫码恢复。
        // 只在「确实不能免扫码」时为 true —— 能自动续期的账号不该被推去扫码。
        safe.needsWxRescan = typeof canRecover === 'function' ? !canRecover(account) : false;
    }
    // 连接是否活着：账号运行时状态是 running 才算（子进程在且已连上）。
    safe.connected = String(runtime?.state || '') === 'running';
    // 自动登录：本地版账号默认自动登录，只有显式停用才不是。
    safe.autoLogin = safe.autoLogin !== false;
    const recovery = buildRecoveryView(runtime);
    if (recovery) safe.recovery = recovery;
    return safe;
}

function toPublicAccountsData(
    data: any,
    canPreflight: CanPreflight,
    statsSnapshot?: StatsSnapshot,
    canRecover?: CanPreflight,
    runtimeLookup?: (accountId: string) => any,
): any {
    const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
    return {
        ...(data || {}),
        accounts: accounts.map((account: any) => toPublicAccount(
            account,
            canPreflight,
            statsSnapshot,
            canRecover,
            typeof runtimeLookup === 'function' ? runtimeLookup(String(account?.id ?? '')) : undefined,
        )),
    };
}

module.exports = {
    PRIVATE_CREDENTIAL_KEYS,
    toPublicAccount,
    toPublicAccountsData,
};
