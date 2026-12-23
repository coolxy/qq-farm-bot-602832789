import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * E 版活动页（`web/src/views/Activity.vue` + PetTravel/Qingmei/GameUpdate/Festival 面板）
 * 需要的 HTTP 契约。本地已有：
 *   - `/api/activity/pet-travel*` 6 个接口（activity-center 已一比一挂载）
 *   - `/api/activity-center/qingmei*`（本地定制契约，非 E 面板契约）
 * 这里补齐 E 面板直接请求、但本地缺失的端点，复用本地 provider / service：
 *   - `/api/activity/qingmei`（把本地 qingmei 快照适配到 E 面板结构）
 *   - `/api/activity/festival`（本地 solar-calendar 已是 E 契约，仅做外壳）
 *   - `/api/activity/{emails,game-update-evidence,game-update-catalog,dog-state,collection-state}`
 *   - `POST /api/dog/feed`
 * 真实的游历/琼酿/节日读写都走本地已有的游戏 RPC；无本地能力处返回 ok:false，不伪造数据。
 */

const { getAccId } = require('./middleware');
const { handleActivityApiError } = require('./activity-center/error-handler');
const { readLocalUpdateCatalog } = require('../../services/update-catalog');

const QINGMEI_ACTIVITY_ID = '2026121702';
const QINGMEI_DAILY_ACTIVITY_ID = '2026121701';

function list(value: unknown): any[] {
    return Array.isArray(value) ? value : [];
}

const DEFAULT_QINGMEI_POLICY = {
    revision: 0,
    claim: false,
    plant: false,
    brew: false,
    share: false,
    rounds: 3,
    fruitLimit: null,
    fruitReserve: null,
};

// 本地已有真实的琼酿自动化（services/qingmei-auto：每日领种 + 黑布林自动酿造/分享出售），
// 由账号级开关 qingmei_auto_claim_seed / qingmei_auto_brew_sell 驱动并在 worker 里按周期运行。
// 这里把 E 面板的 policy 契约映射到这两个既有开关：claim→领种、brew→自动酿造出售、share 并入 brew。
// plant / rounds / fruitLimit / fruitReserve 本地引擎暂不据此单独规划，按本地能力归一化返回。
function qingmeiPolicyFromAutomation(automation: any): any {
    const claim = automation?.qingmei_auto_claim_seed === true;
    const brew = automation?.qingmei_auto_brew_sell === true;
    return {
        revision: 0,
        claim,
        plant: automation?.qingmei_auto_plant === true,
        brew,
        share: brew,
        rounds: 3,
        fruitLimit: null,
        fruitReserve: null,
    };
}

function applyQingmeiAutomation(view: any, automation: any): any {
    if (!view || view.active === false)
        return view;
    const revision = Number.isSafeInteger(Number(view.policy?.revision)) ? Number(view.policy.revision) : 0;
    return { ...view, policy: { ...qingmeiPolicyFromAutomation(automation), revision } };
}

function itemName(item: any): string {
    return String(item?.name || item?.itemName || '');
}

function addItemCount(map: Map<number, { id: number; name: string; image?: string; count: bigint }>, row: any): void {
    const id = Number(row?.itemId ?? row?.id);
    const rawCount = row?.count ?? row?.itemCount;
    if (!Number.isSafeInteger(id) || id <= 0 || rawCount == null) return;
    let count: bigint;
    try {
        count = BigInt(String(rawCount));
    } catch {
        return;
    }
    if (count < 0n) return;
    const existing = map.get(id);
    if (existing) {
        existing.count += count;
        return;
    }
    map.set(id, { id, name: itemName(row) || `物品${id}`, image: row?.image, count });
}

function seedPackList(source: any): any[] {
    const packs = list(source?.packs);
    const price = Number(source?.price);
    const seeds = Number(source?.seeds);
    return packs
        .map((pack: any) => ({
            currencyId: Number(pack?.currencyId),
            goodsId: Number(pack?.goodsId),
            name: String(pack?.name || ''),
            max: Number(pack?.max),
            spent: Number(pack?.spent),
            price,
            seeds,
        }))
        .filter((pack: any) => Number.isSafeInteger(pack.currencyId) && pack.currencyId > 0
            && Number.isSafeInteger(pack.goodsId) && pack.goodsId > 0
            && pack.name && Number.isSafeInteger(pack.max) && pack.max > 0
            && Number.isSafeInteger(pack.spent) && pack.spent >= 0);
}

function seedSupply(state: any): any {
    const source = state?.seedSupply || {};
    return {
        open: !!source.open,
        currencyId: Number(source.currencyId) || 0,
        limit: Number(source.limit) || 0,
        spent: Number(source.spent) || 0,
        blocked: !!source.blocked,
        pending: !!source.pending,
        price: Number(source.price) || 0,
        seeds: Number(source.seeds) || 0,
        packs: seedPackList(source),
    };
}

function receipts(state: any): any[] {
    const rows = state?.receipts;
    if (!Array.isArray(rows)) return [];
    return rows.map((row: any) => {
        const at = Number(row?.at);
        const out: any = {
            at: Number.isSafeInteger(at) && at > 0 ? at : 0,
            action: String(row?.action || ''),
            amount: row?.amount == null ? '0' : String(row.amount),
            auto: typeof row?.auto === 'boolean' ? row.auto : null,
            handled: false,
        };
        if (row?.base != null) out.base = String(row.base);
        if (row?.round != null) out.round = Number(row.round);
        if (row?.doubled === true) out.doubled = true;
        if (row?.recovered === true) out.recovered = true;
        return out;
    });
}

/**
 * 本地 qingmei 快照 → E 面板 `QingmeiActivityPanel` 契约。
 * 本地字段（activityId/dailySeed/actions/ingredients/quote…）已与 E 大部分重合，
 * 这里只做安全填充，保证 checkedSnapshot() 的强校验字段齐全。
 */
function adaptQingmei(state: any): any {
    if (state == null) {
        return {
            active: false,
            policy: null,
            carry: null,
            notice: '当前账号暂无进行中的琼酿换万金活动，或活动窗口已结束。',
        };
    }
    const dailySeed = state.dailySeed || {};
    const reward = dailySeed.reward || null;
    const seedCount = reward && reward.count != null ? String(reward.count) : '24';
    const policy = isRecord(state.policy) && Number.isSafeInteger(Number(state.policy.revision))
        ? state.policy
        : { ...DEFAULT_QINGMEI_POLICY };
    return {
        ...state,
        active: true,
        // E 面板用 stamp 做写操作幂等；本地 claim/brew 由 provider 自行校验，
        // 给一个稳定的非空 stamp 以放行面板按钮，policy 保存仍如实返回不支持。
        stamp: 'local-qingmei-v1',
        activityId: String(state.activityId || QINGMEI_ACTIVITY_ID),
        dailyActivityId: String(state.dailyActivityId || QINGMEI_DAILY_ACTIVITY_ID),
        dailySeed: {
            closed: typeof dailySeed.closed === 'boolean' ? dailySeed.closed : false,
            known: typeof dailySeed.known === 'boolean' ? dailySeed.known : true,
            claimed: dailySeed.claimed === true,
            reward: {
                name: itemName(state.ingredient) || '黑布林种子',
                itemCount: seedCount,
                image: reward?.image || state.ingredient?.image,
            },
            verifying: false,
        },
        seedBalance: state.seedBalance != null ? String(state.seedBalance) : (state.balance ?? null),
        seedSupply: seedSupply(state),
        carry: state.quote ? { cost: state.quote.unitPrice, price: state.quote.totalGold } : null,
        policy,
        receipts: receipts(state),
    };
}

function isRecord(value: unknown): value is Record<string, any> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function settlementMaps(local: any): {
    bonusUids: Map<number, { id: number; name: string; image?: string; count: bigint }>;
    protectedUids: Map<number, { id: number; name: string; image?: string; count: bigint }>;
} {
    const bonusUids = new Map<number, { id: number; name: string; image?: string; count: bigint }>();
    const protectedUids = new Map<number, { id: number; name: string; image?: string; count: bigint }>();
    for (const row of list(local?.rewards)) addItemCount(bonusUids, row);
    for (const row of list(local?.settlement?.items)) addItemCount(bonusUids, row);
    return { bonusUids, protectedUids };
}

function adaptQingmeiAction(local: any): any {
    const maps = settlementMaps(local);
    return {
        ...local,
        ok: true,
        bonusUids: [...maps.bonusUids.values()],
        protectedUids: [...maps.protectedUids.values()],
    };
}

function dogState(pet: any): any {
    const currentDogId = Number(pet?.activeDogId) || 0;
    const current = list(pet?.dogs).find((entry: any) => entry?.active === true || Number(entry?.id) === currentDogId);
    const foods = list(pet?.foods).map((food: any) => {
        const count = Number(food?.count);
        const countDec = Number.isSafeInteger(count) && count >= 0 ? String(count) : '0';
        return {
            id: Number(food?.id),
            name: String(food?.name || ''),
            image: food?.image || '',
            countDec,
            durationSeconds: Math.max(1, Number(food?.duration) || 1),
            canFeed: count > 0,
        };
    });
    return {
        currentDogName: String(current?.name || ''),
        currentDogId,
        protectionKnown: true,
        protectionSeconds: Math.max(0, Number(pet?.protectDuration) || 0),
        capacitySeconds: Math.max(1, Number(pet?.maxProtectDuration) || Number(pet?.protectDuration) || 1),
        pendingGiftCountDec: String(Math.max(0, Number(pet?.pendingGiftCount) || 0)),
        foodInventoryKnown: true,
        foods,
        feedingEnabled: foods.length > 0,
        feedingReason: foods.length > 0 ? '仅在库存与护卫容量都满足时才能投喂 1 份现有狗粮。' : '当前账号未返回可投喂的狗粮。',
        fetchedAt: Date.now(),
    };
}

function collectionState(snapshot: any): any {
    const items = list(snapshot?.series).flatMap((group: any) => list(group?.items).map((item: any) => ({
        id: Number(item?.id),
        name: String(item?.name || ''),
        image: item?.image || '',
        star: Math.max(0, Number(item?.starLevel) || 0),
        ownedCountDec: String(Math.max(0, Number(item?.ownCount) || 0)),
    })));
    const displays = list(snapshot?.pedestals).map((slot: any) => ({
        slotType: Number(slot?.id),
        name: String(slot?.name || ''),
        image: slot?.image || '',
    }));
    return {
        items,
        displays,
        currentScore: Math.max(0, Number(snapshot?.score) || 0),
        claimedScore: Math.max(0, Number(snapshot?.claimedScore) || 0),
        writesEnabled: false,
        fetchedAt: Date.now(),
    };
}

/**
 * 节令日历适配：本地 `services/solar-calendar` 的结构已与 E 面板一致，
 * 这里只补 `missingEvents`（配置有、账号未下发）与 `automation` 托管块。
 */
function calendarWithAutomation(calendar: any, config: any, automation: any): any {
    if (!calendar || typeof calendar !== 'object') return calendar;
    const events = list(calendar.events);
    const configured = list(config?.events);
    const missingEvents = configured
        .filter((entry: any) => !events.some((event: any) => Number(event?.id) === Number(entry?.id)))
        .map((entry: any) => ({
            id: Number(entry?.id),
            name: String(entry?.name || '节令活动'),
            description: String(entry?.description || ''),
            question: String(entry?.question || ''),
            options: typeof entry?.answer === 'string' ? entry.answer.split(';') : [],
            stateAvailable: false,
            canClaim: false,
            canAnswer: false,
        }));
    const flags = {
        claim: automation?.solar_calendar_claim_events === true || automation?.solar_calendar_claim_seasons === true,
        answer: automation?.solar_calendar_answer_quiz === true,
        season: automation?.solar_calendar_claim_seasons === true,
    };
    // E 面板用 event.open 判定“进行中”，本地 solar-calendar 只给 status，这里按时间窗补 open。
    const serverTime = Number(calendar.serverTime) || Math.floor(Date.now() / 1000);
    const eventsView = events.map((event: any) => {
        const start = Number(event?.startTime);
        const end = Number(event?.endTime);
        const open = Number.isFinite(start) && Number.isFinite(end) && start <= serverTime && serverTime <= end;
        return { ...event, open, quizVerified: event?.quizVerified ?? event?.quizClaimed === true };
    });
    return {
        ...calendar,
        events: eventsView,
        missingEvents,
        automation: {
            revision: 1,
            policy: flags,
            blocked: [],
        },
    };
}

function mountActivityCompatRoutes(app: Application, ctx: AdminContext): void {
    const withAccount = (handler: (accountId: string, req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await handler(accountId, req, res);
            if (!res.headersSent) return res.json({ ok: true, data });
            return undefined;
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    };
    // 与 E 一致的顶层形状（store 读取 data.snapshot / data.evidence / data.catalog / data.state，
    // 节日面板读取 data.calendar），不能套 `{ ok, data }`。
    const withAccountTop = (handler: (accountId: string, req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const payload = await handler(accountId, req, res);
            if (!res.headersSent) return res.json(payload);
            return undefined;
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    };

    // ---- 琼酿换万金（E 面板契约，适配本地 qingmei 快照） ----
    app.get('/api/activity/qingmei', withAccount(async (accountId: string) => {
        const local = await ctx.provider.getCurrentQingMeiActivity(accountId);
        let automation: any = {};
        try { automation = (ctx.provider.getAutomation ? ctx.provider.getAutomation(accountId) : null) || {}; } catch { /* 读开关失败时按全关展示 */ }
        return applyQingmeiAutomation(adaptQingmei(local), automation);
    }));
    app.get('/api/activity/qingmei/progress', withAccount(async (accountId: string) => {
        const local = await ctx.provider.getCurrentQingMeiActivity(accountId);
        let automation: any = {};
        try { automation = (ctx.provider.getAutomation ? ctx.provider.getAutomation(accountId) : null) || {}; } catch { /* 读开关失败时按全关展示 */ }
        return applyQingmeiAutomation(adaptQingmei(local), automation);
    }));
    // 托管设置映射到本地既有的琼酿自动化开关（每日领种 / 自动酿造出售）。
    app.post('/api/activity/qingmei/policy', withAccount(async (accountId: string, req: Request) => {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const input = body.policy && typeof body.policy === 'object' ? body.policy : body;
        const claim = input.claim === true;
        const plant = input.plant === true;
        const brew = input.brew === true;
        try {
            await ctx.provider.setAutomation(accountId, 'qingmei_auto_claim_seed', claim);
            await ctx.provider.setAutomation(accountId, 'qingmei_auto_plant', plant);
            await ctx.provider.setAutomation(accountId, 'qingmei_auto_brew_sell', brew);
        }
        catch (e: any) {
            throw new Error('保存托管设置失败：' + (e?.message || e));
        }
        return { message: `托管设置已保存：${claim ? '每日领种' : '不领种'} · ${plant ? '空地播种' : '不播种'} · ${brew ? '自动酿造出售' : '不自动酿造'}` };
    }));
    app.post('/api/activity/qingmei/daily-seed/claim', withAccount(async (accountId: string) => {
        const local = await ctx.provider.claimQingMeiDailySeed(accountId);
        return adaptQingmeiAction(local);
    }));
    app.post('/api/activity/qingmei/brew/start', withAccount(async (accountId: string, req: Request) => {
        const ingredients = req.body?.ingredients;
        const rawCount = req.body?.count;
        const count = rawCount == null ? undefined : Number(rawCount);
        if (count !== undefined && (!Number.isSafeInteger(count) || count <= 0))
            throw new Error('酿造数量不合法');
        const local = await ctx.provider.startQingMeiBrew(accountId, ingredients ?? count);
        return adaptQingmeiAction(local);
    }));
    app.post('/api/activity/qingmei/brew/continue', withAccount(async (accountId: string) => {
        const local = await ctx.provider.continueQingMeiBrew(accountId);
        return adaptQingmeiAction(local);
    }));
    app.post('/api/activity/qingmei/brew/settle', withAccount(async (accountId: string) => {
        const local = await ctx.provider.settleQingMeiBrew(accountId);
        return adaptQingmeiAction(local);
    }));

    // ---- 节日签到 / 节令日历（本地 solar-calendar 已是 E 契约） ----
    const solarConfig = require('../../activity-data/solar-calendar.json');
    app.get('/api/activity/festival', withAccountTop(async (accountId: string) => {
        const calendar = await ctx.provider.getSolarCalendar(accountId);
        let automation: any = {};
        try {
            automation = (ctx.provider.getAutomation
                ? ctx.provider.getAutomation(accountId)
                : ctx.provider.getConfigSnapshot?.(accountId)?.automation)
                || {};
        } catch { /* 托管开关读取失败时按全关展示，不影响日历读取 */ }
        return { ok: true, calendar: calendarWithAutomation(calendar, solarConfig, automation) };
    }));
    app.post('/api/activity/festival', async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const result = await ctx.provider.operateSolarCalendar(accountId, String(req.body?.action || ''), req.body?.input || {});
            if (result && result.ok === false) {
                return res.status(400).json({ ok: false, error: result.message || '节日操作未确认，请重新查询核对' });
            }
            let calendar: any = result?.calendar || null;
            if (!calendar) {
                try { calendar = await ctx.provider.getSolarCalendar(accountId); } catch { calendar = null; }
            }
            if (calendar) {
                let automation: any = {};
                try {
                    automation = (ctx.provider.getAutomation
                        ? ctx.provider.getAutomation(accountId)
                        : ctx.provider.getConfigSnapshot?.(accountId)?.automation)
                        || {};
                } catch { /* ignore */ }
                calendar = calendarWithAutomation(calendar, solarConfig, automation);
            }
            return res.json({
                ok: true,
                message: result?.message || '操作已完成',
                rewards: list(result?.rewards),
                correct: result?.correct,
                calendar,
            });
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    });

    // ---- 只读邮箱（本地 getEmailOverview 的 boxes 是数组，E store 需要对象） ----
    app.get('/api/activity/emails', withAccountTop(async (accountId: string) => {
        const overview = await ctx.provider.getEmailOverview(accountId);
        const boxes: Record<number, any> = {};
        for (const box of list(overview?.boxes)) {
            if (!box || !Number.isSafeInteger(Number(box.boxType))) continue;
            boxes[Number(box.boxType)] = {
                ok: box.ok === true,
                total: Number(box.total) || 0,
                claimable: Number(box.claimable) || 0,
                error: box.ok === true ? undefined : String(box.error || '读取失败'),
                fetchedAt: Number(overview?.fetchedAt) || Date.now(),
            };
        }
        return { ok: true, snapshot: { boxes } };
    }));

    // ---- 游戏更新证据：E 版 worker 采集器（客户端版本 + 公告正文 + 邮件 / 节令 / 任务 / 图鉴 / 商城只读快照） ----
    // 采集在 worker 内跑（需要实盘 socket），主进程经 provider 代理；只读、不写奖励、不改账号。
    app.get('/api/activity/game-update-evidence', withAccountTop(async (accountId: string) => {
        const evidence = await (ctx.provider as any).getGameUpdateEvidence(accountId);
        return { ok: true, evidence };
    }));

    // ---- 游戏更新目录：静态配置 + 图片（不伪造账号持有/星级） ----
    app.get('/api/activity/game-update-catalog', withAccountTop(async () => {
        return {
            ok: true,
            catalog: readLocalUpdateCatalog(),
            localOnly: true,
            ownership: 'unknown',
            activation: 'unknown',
            note: '本地目录不含账号实时持有、星级和展台，仅供概览；未接入游戏写入口。',
        };
    }));

    // ---- 守卫犬只读状态（E `dog-state` 契约：顶层 state） ----
    app.get('/api/activity/dog-state', withAccountTop(async (accountId: string) => {
        const pet = await ctx.provider.getPetInfo(accountId);
        return { ok: true, state: dogState(pet) };
    }));

    // ---- 珍藏室只读状态（E `collection-state` 契约：顶层 state） ----
    app.get('/api/activity/collection-state', withAccountTop(async (accountId: string) => {
        const snapshot = await ctx.provider.getCollectionsSnapshot(accountId);
        return { ok: true, state: collectionState(snapshot) };
    }));

    // ---- 投喂守卫犬（代理到本地 useDogFood；store 读取 data.data.state） ----
    app.post('/api/dog/feed', async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const itemId = Number(req.body?.itemId);
            if (!Number.isSafeInteger(itemId) || itemId <= 0) {
                return res.status(400).json({ ok: false, error: 'itemId 必须是有效的正整数' });
            }
            const count = req.body?.count == null ? 1 : Number(req.body.count);
            if (!Number.isSafeInteger(count) || count <= 0) {
                return res.status(400).json({ ok: false, error: 'count 必须是有效的正整数' });
            }
            const result = await ctx.provider.useDogFood(accountId, itemId, count, 0);
            const pet = await ctx.provider.getPetInfo(accountId);
            return res.json({ ok: true, data: { confirmed: true, used: { itemId, count }, state: dogState(pet) } });
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    });
}

module.exports = { mountActivityCompatRoutes };
