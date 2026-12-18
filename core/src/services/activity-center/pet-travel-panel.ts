/**
 * 宠物游历面板的**主进程**装配层（`/api/activity/pet-travel*` 六个接口）。
 *
 * 为什么单独一层：
 * - v3.67.2 把面板六个方法整个挂在 `services/activity-center` 上、由 `data-provider.ts`
 *   主进程直调，理由是「策略存档在主进程 store」。但**主进程没有游戏连接**：
 *   `loadProto()` 只在 worker 启动（`core/worker.ts`）与 `FARM_SOCKET_HOST=1` 的
 *   `host-server.ts` 里调用，默认 `FARM_RUNTIME_MODE=thread` 下主进程与 worker 是不同
 *   线程、不共享模块实例，`utils/proto.ts` 的 `types` 单例在主进程恒为空表，`sendMsgAsync`
 *   也绑在 worker 的 network 实例上 —— 于是 `travel.ts` 的 `rpc()` 第一行 `types[typeName]`
 *   恒为 undefined，面板 HTTP 200 却整页没有数据（`combined.log` 里的
 *   `协议类型缺失: TravelGetMapRequest` 与 `Cannot read properties of undefined (reading 'encode')`）。
 *
 * 本层的分工（**worker 出 dto → 主进程补策略与落盘**）：
 * - 游戏数据读写：全部经 `callWorkerApi` 回到 worker（那里 `types` 与 `sendMsgAsync` 都齐）。
 * - 策略存档读写：留在主进程 `models/store`（`getPetTravelPolicyState` /
 *   `setPetTravelPolicyState` / `applyConfigSnapshot`）。整体搬进 worker 会让两侧存档分叉
 *   （`revision` / `seq` / `spent` / `uids` 各走各的），重启后主进程那份覆盖回来，
 *   用户的托管设置与额度账本静默丢失。
 * - 本人 GID 与安静时段：主进程的 `utils/network` userState 恒为空、也拿不到 worker 的
 *   好友安静时段配置缓存，所以由 worker 的 `getPetTravelContext` 一次带回。
 *
 * 本文件**不得**出现 `types.` / `sendMsgAsync` / `utils/network` / `utils/proto`
 * —— `core/tests/main-process-service-purity.test.js` 会逐字段位置断言。
 */
export {};

const { createPetTravelService } = require('./pet-travel');
const { getServerTimeSec } = require('../../utils/utils');

/**
 * 面板用到的全部 worker 方法名。
 *
 * 静态护栏 `main-process-service-purity.test.js` 会断言其中每一个在 `core/worker.ts`
 * 里都有 `case '<name>':`，新增远程调用时漏写 dispatch 会当场红。
 */
const PET_TRAVEL_WORKER_METHODS: readonly string[] = [
    'getPetTravelContext',
    'getTravelActivity',
    'getTravelMemory',
    'getTravelPass',
    'getTravelDiaries',
    'getTravelCardHolders',
    'getBookProgress',
    'placeTravelItem',
    'sendTravelInvite',
    'buyTravelFood',
    'claimTravelInitialItem',
    'claimTravelLetter',
    'claimTravelSettle',
    'claimTravelPass',
    'claimBookProgressReward',
    'unlockTravelCard',
    'markTravelCardsRead',
    'claimTravelCardGift',
    'agreeTravelCardRequest',
    'declineTravelCardRequest',
    'requestTravelCard',
    'giftTravelCard',
];

interface PanelContext {
    gid: string;
    quiet: boolean;
    serverTime: number;
}

/**
 * 面板服务实例是进程级单例：策略存档本来就按 accountId 走主进程 store，
 * 折叠层内部没有任何跨账号的进程态（`friendNames` 之类的缓存都在 worker 侧）。
 */
function createPetTravelPanel(transport: (method: string, ...args: any[]) => Promise<any>) {
    const context: PanelContext = { gid: '', quiet: false, serverTime: 0 };

    /**
     * 拉一次 worker 上下文（本人 GID / 好友安静时段 / 服务器时间）。
     *
     * 离线时**不抛**：保留上一次上下文，让后面的远程调用自己失败并走服务层的
     * `notice` 降级 —— 策略存档仍然可读可改，不能因为账号离线就整页 500。
     */
    async function refreshContext(): Promise<void> {
        try {
            const reply: any = await transport('getPetTravelContext');
            context.gid = String(reply?.gid || '');
            context.quiet = reply?.quiet === true;
            context.serverTime = Number(reply?.serverTime) || 0;
        }
        catch {
            // 账号未运行 / 已离线 / 超时：沿用上一次上下文。
        }
    }

    /**
     * `pet-travel.ts` 里的 `travel.*` 全部换成 worker 往返。
     *
     * 签名逐个对齐服务层调用点（服务层给写操作的首参是 accountId 占位，
     * worker dispatch 的 `args` 不带它），所以这里显式列出而不是通用削参。
     */
    const travel = {
        getTravelActivity: () => transport('getTravelActivity'),
        getTravelPass: () => transport('getTravelPass'),
        getTravelDiaries: () => transport('getTravelDiaries'),
        getTravelMemory: () => transport('getTravelMemory'),
        getBookProgress: () => transport('getBookProgress'),
        getTravelCardHolders: (cardId: unknown) => transport('getTravelCardHolders', String(cardId ?? '')),

        sendTravelInvite: (_accountId: unknown, uid: unknown) => transport('sendTravelInvite', uid),
        placeTravelItem: (_accountId: unknown, input: any) => transport('placeTravelItem', input),
        buyTravelFood: (_accountId: unknown, goodsId: unknown, count: unknown) => transport('buyTravelFood', goodsId, count),

        claimTravelInitialItem: () => transport('claimTravelInitialItem'),
        claimTravelLetter: () => transport('claimTravelLetter'),
        claimTravelSettle: () => transport('claimTravelSettle'),
        claimTravelPass: () => transport('claimTravelPass'),
        claimBookProgressReward: (_accountId: unknown, target: unknown) => transport('claimBookProgressReward', target),

        unlockTravelCard: (_accountId: unknown, cardId: unknown) => transport('unlockTravelCard', cardId),
        markTravelCardsRead: (_accountId: unknown, ids: unknown) => transport('markTravelCardsRead', ids),
        claimTravelCardGift: (_accountId: unknown, message: unknown) => transport('claimTravelCardGift', message),
        agreeTravelCardRequest: (_accountId: unknown, message: unknown) => transport('agreeTravelCardRequest', message),
        declineTravelCardRequest: (_accountId: unknown, message: unknown) => transport('declineTravelCardRequest', message),
        requestTravelCard: (_accountId: unknown, uid: unknown, cardId: unknown) => transport('requestTravelCard', uid, cardId),
        giftTravelCard: (_accountId: unknown, uid: unknown, cardId: unknown) => transport('giftTravelCard', uid, cardId),
    };

    const service = createPetTravelService(travel, {
        now: () => (context.serverTime > 0 ? context.serverTime : getServerTimeSec()),
        quiet: () => context.quiet,
        owner: () => context.gid,
    });

    /** 需要游戏数据的读接口：先刷一次上下文（gid / 安静时段 / 服务器时间）。 */
    async function withContext<T>(task: () => Promise<T>): Promise<T> {
        await refreshContext();
        return task();
    }

    return {
        getPetTravel: (accountId: unknown) => withContext(() => service.getPetTravel(accountId)),
        getPetDiaries: (accountId: unknown, cursor?: unknown) => withContext(() => service.getPetDiaries(accountId, cursor)),
        getTravelFriends: (accountId: unknown) => withContext(() => service.getTravelFriends(accountId)),
        getTravelCards: (accountId: unknown, query?: unknown) => withContext(() => service.getTravelCards(accountId, query)),
        /** 纯存档读写：不碰 worker，账号离线也能改托管设置。 */
        setPetTravelPolicy: (accountId: unknown, request: any) => service.setPetTravelPolicy(accountId, request),
        runPetTravelAction: (accountId: unknown, request: any) => withContext(() => service.runPetTravelAction(accountId, request)),
    };
}

module.exports = { createPetTravelPanel, PET_TRAVEL_WORKER_METHODS };
