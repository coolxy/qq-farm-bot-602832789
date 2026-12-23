import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { getAccId } = require('./middleware');
const store = require('../../models/store');
const { readCount, readId, readNonNegativeInt } = require('../../utils/input-guards');

const ERROR_MESSAGES: Record<string, string> = {
    INVALID_GOODS_ID: '商品信息无效，请刷新商城后重试',
    INVALID_PURCHASE_COUNT: '购买数量必须是有效的正整数',
    GOODS_NOT_FOUND: '商品已不在当前商城中，请刷新后重试',
    GOODS_UNAVAILABLE: '商品当前不可购买',
    PURCHASE_LIMIT_EXCEEDED: '购买数量超过剩余限购数量',
    INSUFFICIENT_BALANCE: '货币余额不足，无法完成购买',
    INVALID_MYSTERY_NPC_ID: '神秘商人信息无效，请刷新后重试',
    MYSTERY_OFFER_STALE: '神秘商人货品已变化，请刷新后重试',
    MYSTERY_PURCHASE_NOT_CONFIRMED: '购买结果未确认，请刷新后查看',
    INVALID_RARE_SHOP_SLOT: '货架位无效，请刷新稀有商店后重试',
    INVALID_RARE_SHOP_COUNT: '购买数量必须是有效的正整数',
    RARE_SHOP_SLOT_STALE: '稀有种子已变化，请刷新后重试',
    RARE_SHOP_SLOT_UNAVAILABLE: '该稀有种子信息不完整，请刷新后重试',
    RARE_SHOP_PRICE_CHANGED: '价格已变化，请刷新后重新确认',
    RARE_SHOP_BALANCE_UNAVAILABLE: '货币余额未确认，请刷新后重试',
    RARE_SHOP_LIMIT_EXCEEDED: '超过该稀有种子剩余可买数量',
    RARE_SHOP_SOLD_OUT: '该稀有种子已售罄',
    RARE_SHOP_RESULT_UNCONFIRMED: '购买结果与货架不符，请打开背包确认',
    RARE_SHOP_AD_TOKEN_MISSING: '广告凭据为空，请稍后重试',
    RARE_SHOP_AD_REPORT_FAILED: '广告观看未确认，货架尚未刷新',
};

function friendlyError(error: any): { code: string; message: string } {
    const raw = String(error?.message || error || '操作失败');
    const code = String(error?.code || raw.match(/\bcode=(\d+)\b/)?.[1] || 'COMMERCE_OPERATION_FAILED');
    if (ERROR_MESSAGES[code]) return { code, message: ERROR_MESSAGES[code] };
    const protocolMessage = String(error?.errorMessage || '').trim()
        || raw.match(/\bcode=\d+\b(.*)$/)?.[1]?.trim();
    if (protocolMessage) return { code, message: protocolMessage };
    if (raw.includes('账号未运行') || raw.includes('账号已离线') || raw.includes('连接未打开') || raw.includes('账号尚未登录')) {
        return { code: 'ACCOUNT_OFFLINE', message: '当前账号尚未运行，请启动账号后重试' };
    }
    if (raw.includes('请求超时') || raw === 'API Timeout') {
        return { code: 'COMMERCE_TIMEOUT', message: '游戏服务响应超时，请稍后重试' };
    }
    // 网关日志中文化后抛的是「请求等待队列已满」/「请求已中断」。
    // 少了这两类，购买请求会被当成普通失败，把网关内部长串原文直接吐给前端，无法分流重试。
    if (raw.includes('请求等待队列已满')) {
        return { code: 'COMMERCE_BUSY', message: '游戏服务繁忙，请稍后重试' };
    }
    if (raw.includes('发送失败') || raw.includes('请求已中断') || raw.includes('请求被中断')) {
        return { code: 'COMMERCE_REQUEST_INTERRUPTED', message: '购买请求未能完成，请稍后重试' };
    }
    return { code, message: raw || '操作失败，请刷新后重试' };
}

/**
 * 请求已发出但回包未能确认（超时 / 连接中断 / 网关未知）。调用方必须按「结果未知」
 * 处理，不能当明确失败去重试。牧场 `operation-state` 靠这个标记保留待核对记录。
 */
function isOutcomeUnknown(error: any): boolean {
    return error?.outcomeUnknown === true;
}

function mountCommerceRoutes(app: Application, ctx: AdminContext): void {
    // `code` 与 `errorCode` 同时下发：`errorCode` 是本文件原有的字段名（老页面在读），
    // `code` 是牧场 / 活动侧前端统一读取的字段名（`stores/ranch-console.ts` 的
    // 「报价已变化→重新确认」「结果未知→刷新核对」全靠它分流）。只给 errorCode 会让
    // 这些分支永不命中——牧场操作台会退化成「所有错误都只是普通失败」。
    const failureBody = (error: any) => {
        const result = friendlyError(error);
        return {
            ok: false,
            code: result.code,
            error: result.message,
            errorMessage: result.message,
            errorCode: result.code,
            ...(isOutcomeUnknown(error) ? { outcomeUnknown: true } : {}),
            ...(typeof error?.pendingOperationId === 'string' && error.pendingOperationId ? { pendingOperationId: error.pendingOperationId } : {}),
        };
    };
    const withAccount = (handler: (accountId: string, req: Request) => Promise<any>) => {
        return async (req: Request, res: Response) => {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, code: 'MISSING_ACCOUNT', error: 'Missing x-account-id' });
            try {
                const data = await handler(accountId, req);
                return res.json({ ok: true, data });
            } catch (error: any) {
                return res.json(failureBody(error));
            }
        };
    };

    // 老版形状路由专用：直接以 handler 返回值作为响应体（{ok, activity} / 平铺字段），
    // 不套 {ok, data} 外壳——老版 MilkTeaActivityPanel 读的是顶层形状。
    const withAccountRaw = (handler: (accountId: string, req: Request) => Promise<any>) => {
        return async (req: Request, res: Response) => {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, code: 'MISSING_ACCOUNT', error: 'Missing x-account-id' });
            try {
                return res.json(await handler(accountId, req));
            } catch (error: any) {
                return res.json(failureBody(error));
            }
        };
    };
    const validQuoteId = (value: unknown) => typeof value === 'string'
        && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
    // E HEAD 的 READ_CALLS 视图集合（decor/exhibit 由 shine 承载）。
    const RANCH_VIEWS = new Set(['animals', 'overview', 'shop', 'market', 'tasks', 'mallGift', 'album', 'shine', 'lab', 'exhibit']);
    const RANCH_SHOPS = new Set(['5', '6']);
    // 移植自 E HEAD admin-ranch-routes：把牧场状态里的绝对到期时间折算成“下一次变化”时钟，
    // 供前端 CheckCountdowns / 面板显示。仅为读层派生，不改动快照本身。
    const SAFE_INT = (n: any) => Number.isSafeInteger(n) && n > 0;
    const raisedShine = (animal: any) => Boolean(animal) && !animal.shineConflict && (animal.shineCubId || animal.mutation?.mutation_type === 2);
    function nextFeedChange(data: any, view: string): number {
        const now = data?.serverTime;
        const rows = data?.facilities;
        if (!SAFE_INT(now) || !Array.isArray(rows) || !Array.isArray(data.animals) || !data.animals.length
            || (view === 'shine' && (!data.shine?.unlocked || !data.animals.some(raisedShine)))) return 0;
        if (!rows.some((row: any) => row?.active === true && row.moduleType === 8 && Number.isSafeInteger(row.feed?.count) && row.feed.count > 0)) return 0;
        let next = Infinity;
        for (const row of rows) {
            const room = row?.ranch;
            if (row?.active !== true || ![6, 7].includes(row.moduleType) || !Number.isSafeInteger(room?.count) || room.count < 1) continue;
            const grass = room.grass;
            if (typeof grass?.amount !== 'string' || !/^[1-9]\d*$/.test(grass.amount)) continue;
            const raw = grass.emptyAtMs;
            const at = typeof raw === 'string' && /^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : raw;
            if (Number.isSafeInteger(at) && at > now && at - now <= 7 * 86400000) next = Math.min(next, at);
        }
        return Number.isFinite(next) ? next : 0;
    }
    function nextShineChange(data: any): number {
        const now = data?.serverTime;
        if (!data?.shine?.unlocked || !SAFE_INT(now) || !Array.isArray(data.animals)) return 0;
        const reset = data.shine.remaining?.resetAt;
        let next = Number.isSafeInteger(reset) && reset > now && reset - now <= 7 * 86400000 ? reset : Infinity;
        for (const entry of data.shine.display?.entries || []) {
            const at = entry?.production?.nextAt;
            if (entry?.slot > 0 && Number.isSafeInteger(at) && at > now && at - now <= 14460000) next = Math.min(next, at);
        }
        for (const animal of data.animals) {
            if (!raisedShine(animal) || animal.canHarvest || animal.canProduce || animal.grassBlocked) continue;
            for (const deadline of [animal.infantReadyAtMs, animal.growReadyAtMs, animal.deliveringUntilMs, animal.produceReadyAtMs, animal.matureReadyAtMs]) {
                const at = Number(deadline);
                if (Number.isSafeInteger(at) && at > now && at - now <= 7 * 86400000) next = Math.min(next, at);
            }
        }
        return Number.isFinite(next) ? next : 0;
    }
    function withRanchClocks(result: any, view: string) {
        if (result?.ok !== true || !result.data || result.data.sceneRecoveryRequired) return result;
        const data = result.data;
        if (!['overview', 'animals', 'shine', 'tasks'].includes(view)) return result;
        const feedAt = nextFeedChange(data, view);
        const shineAt = view === 'shine' ? nextShineChange(data) : 0;
        if (!feedAt && !shineAt) return result;
        const clock = (deadline: number) => ({ at: deadline, remainingMs: Math.max(0, deadline - Number(data.serverTime) || 0) });
        const patched = { ...data };
        if (feedAt) patched.feedChange = clock(feedAt);
        if (view === 'shine' && shineAt) patched.shine = { ...data.shine, nextChange: clock(shineAt) };
        return { ...result, data: patched };
    }
    // evolution ranch-service 的返回值已经带 { ok, data } / { ok:false, code, error }，
    // 不能再经过 withAccount 包第二层 data（前端读 data.data 会取到外壳）。
    const withRanchResult = (handler: (accountId: string, req: Request, res: Response) => Promise<any>) => {
        return async (req: Request, res: Response) => {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, code: 'MISSING_ACCOUNT', error: 'Missing x-account-id' });
            try {
                const result = await handler(accountId, req, res);
                if (res.destroyed) return;
                if (result?.ok === true) return res.json(result);
                return res.status(result?.code === 'RANCH_READ_FAILED' ? 502 : 409)
                    .json(result || { ok: false, error: '牧场响应无效' });
            } catch (error: any) {
                const status = error?.code === 'INVALID_ARGUMENT' || error?.code === 'MISSING_ACCOUNT' ? 400 : 409;
                return res.status(status).json(failureBody(error));
            }
        };
    };

    app.get('/api/ranch/automation-options', (_req: Request, res: Response) => res.json({ ok: true, data: require('../../config/ranch-automation').RANCH_ANIMAL_OPTIONS }));
    // 邮箱概览（只读）：活动页「邮箱概览」读取两盒未领邮件，不做领取。
    app.get('/api/email/overview', withAccount((accountId: string) => ctx.provider.getEmailOverview(accountId)));
    // 牧场托管策略：必须排在 `/api/ranch/:action` 之前，否则 POST 会被动作路由吃掉。
    app.get('/api/ranch/automation', withRanchResult((accountId: string) => ctx.provider.getRanchAutomation(accountId)));
    app.post('/api/ranch/automation', withRanchResult((accountId: string, req: Request) => (
        ctx.provider.setRanchAutomation(accountId, req.body)
    )));
    app.post('/api/ranch/illustrated/clear-new', withAccount((accountId: string) => ctx.provider.clearRanchIllustratedNew(accountId)));
    app.get('/api/ranch/friends', withRanchResult((accountId: string) => ctx.provider.getRanchFriends(accountId)));
    app.get('/api/ranch/friend', withRanchResult((accountId: string, req: Request) => {
        const gid = String(req.query?.gid || '');
        if (!/^[1-9]\d{0,18}$/.test(gid) || BigInt(gid) > (1n << 63n) - 1n) {
            throw Object.assign(new Error('好友账号无效'), { code: 'INVALID_ARGUMENT' });
        }
        return ctx.provider.getRanchFriend(accountId, gid, req.query?.lookup === '1');
    }));
    app.post('/api/ranch/friend-panel/open', withRanchResult((accountId: string) => ctx.provider.reportRanchFriendPanel(accountId)));
    app.get('/api/ranch/clean-operation', withRanchResult((accountId: string, req: Request) => {
        const id = String(req.query?.operationId || '');
        if (!validQuoteId(id)) throw Object.assign(new Error('操作记录无效'), { code: 'INVALID_ARGUMENT' });
        return ctx.provider.getRanchCleanOperation(accountId, id);
    }));
    app.get('/api/ranch/operation', withRanchResult((accountId: string, req: Request) => {
        const id = String(req.query?.operationId || '');
        if (!validQuoteId(id)) throw Object.assign(new Error('操作记录无效'), { code: 'INVALID_ARGUMENT' });
        return ctx.provider.getRanchOperation(accountId, id);
    }));
    app.get('/api/ranch/state', withRanchResult((accountId: string, req: Request) => {
        const view = String(req.query.view || 'animals');
        const rawShop = req.query.shopId === undefined || req.query.shopId === '' ? undefined : String(req.query.shopId);
        if (!RANCH_VIEWS.has(view) || (rawShop !== undefined && !RANCH_SHOPS.has(rawShop))) {
            throw Object.assign(new Error('牧场页面或商店参数无效'), { code: 'INVALID_ARGUMENT' });
        }
        return ctx.provider.getRanchState(
            accountId,
            view,
            rawShop === undefined ? undefined : readId(rawShop, 'shopId'),
            req.query.manualOpen === '1',
        ).then((result: any) => withRanchClocks(result, view));
    }));
    app.post('/api/ranch/prepare', withRanchResult((accountId: string, req: Request) => ctx.provider.prepareRanchAction(
        accountId, String(req.body?.action || ''), req.body?.input || {},
    )));
    app.post('/api/ranch/operate', withRanchResult(async (accountId: string, req: Request, res: Response) => {
        const quoteId = String(req.body?.quoteId || '');
        if (!validQuoteId(quoteId)) throw Object.assign(new Error('确认记录无效'), { code: 'INVALID_ARGUMENT' });
        let finished = false;
        const cancel = () => {
            if (finished || res.writableEnded) return;
            finished = true;
            void Promise.resolve(ctx.provider.cancelRanchAction(accountId, quoteId)).catch(() => {});
        };
        req.on?.('aborted', cancel);
        res.on?.('close', cancel);
        try {
            return await ctx.provider.operateRanch(accountId, quoteId);
        }
        finally {
            finished = true;
            req.off?.('aborted', cancel);
            res.off?.('close', cancel);
        }
    }));
    app.post('/api/ranch/cancel', withRanchResult((accountId: string, req: Request) => {
        const quoteId = String(req.body?.quoteId || '');
        if (!validQuoteId(quoteId)) throw Object.assign(new Error('确认记录无效'), { code: 'INVALID_ARGUMENT' });
        return ctx.provider.cancelRanchAction(accountId, quoteId);
    }));
    app.post('/api/ranch/acknowledge', withRanchResult((accountId: string, req: Request) => {
        const id = String(req.body?.operationId || '');
        if (!validQuoteId(id)) throw Object.assign(new Error('操作记录无效'), { code: 'INVALID_ARGUMENT' });
        return ctx.provider.acknowledgeRanch(accountId, id);
    }));
    app.post('/api/ranch/reconcile-feed', withRanchResult((accountId: string, req: Request) => {
        const id = String(req.body?.operationId || '');
        if (!validQuoteId(id)) throw Object.assign(new Error('牧草单据无效'), { code: 'INVALID_ARGUMENT' });
        return ctx.provider.reconcileFeedRanch(accountId, id);
    }));
    // 旧牧场子页面（个人 / 图鉴 / 好友 / 商城 / 策略）仍消费 3007 原生视图；
    // evolution 操作台统一走上面的 /state 等接口。
    app.get('/api/ranch', withAccount((accountId: string, req: Request) => ctx.provider.getLegacyRanchState(
        accountId,
        String(req.query.view || 'animals'),
        req.query.shopId === undefined || req.query.shopId === '' ? undefined : readId(req.query.shopId, 'shopId'),
        req.query.hostGid === undefined || req.query.hostGid === '' ? undefined : String(req.query.hostGid),
    )));
    app.post('/api/ranch/:action/quote', withAccount((accountId: string, req: Request) => (
        ctx.provider.prepareLegacyRanchAction(accountId, String(req.params.action), req.body)
    )));
    app.post('/api/ranch/:action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateLegacyRanch(accountId, String(req.params.action), req.body)
    )));

    // 牧场拜访黑名单：非好友（服务端拒绝拜访）等不再巡查与展示。
    app.get('/api/ranch-friend-blacklist', withAccount(async (accountId: string) => ({ gids: store.getRanchFriendBlacklist(accountId) })));
    app.post('/api/ranch-friend-blacklist/toggle', withAccount(async (accountId: string, req: Request) => {
        const { gid: rawGid, blacklisted } = req.body || {};
        const gid = Number(rawGid);
        if (!Number.isSafeInteger(gid) || gid <= 0) throw Object.assign(new Error('缺少有效的 gid'), { code: 'MISSING_GID' });
        if (blacklisted !== undefined && typeof blacklisted !== 'boolean') {
            throw Object.assign(new Error('无效的黑名单状态'), { code: 'INVALID_ARGUMENT' });
        }
        const current = store.getRanchFriendBlacklist(accountId);
        const alreadyBlacklisted = current.includes(gid);
        const wanted = blacklisted ?? !alreadyBlacklisted;
        if (wanted === alreadyBlacklisted) return { gids: current, blacklisted: wanted };
        const next = store.setRanchFriendBlacklist(accountId, wanted ? [...current, gid] : current.filter((item: number) => item !== gid));
        if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') ctx.provider.broadcastConfig(accountId);
        return { gids: next, blacklisted: wanted };
    }));

    app.get('/api/solar-calendar', withAccount((accountId: string) => ctx.provider.getSolarCalendar(accountId)));
    app.post('/api/solar-calendar/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateSolarCalendar(accountId, req.params.action, req.body)));
    app.post('/api/illustrated/claim', withAccount((accountId: string, req: Request) => ctx.provider.claimIllustratedRewards(accountId, req.body?.type)));
    app.post('/api/illustrated/clear-new', withAccount((accountId: string, req: Request) => ctx.provider.clearIllustratedNew(accountId, req.body?.fruitIds)));

    app.get('/api/activities/muge', withAccount((accountId: string) => ctx.provider.getMugeActivity(accountId)));
    app.post('/api/activities/muge/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateMugeActivity(accountId, req.params.action, req.body)));
    app.get('/api/activities/milk-tea', withAccount((accountId: string, req: Request) => ctx.provider.getMilkTeaActivity(accountId, req.query.page || 'shop', req.query)));
    app.post('/api/activities/milk-tea/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateMilkTeaActivity(accountId, req.params.action, req.body)));

    // 老版奶茶热销页面（MilkTeaActivityPanel）专用：TeaState 形状快照 + 操作 + 显式查询。
    // 响应体保持老版形状（{ok, activity} / 平铺字段），走 withAccountRaw 不套外壳。
    app.get('/api/activity/milk-tea', withAccountRaw(async (accountId: string) => (
        { ok: true, activity: await ctx.provider.getMilkTeaLegacy(accountId) }
    )));
    app.post('/api/activity/milk-tea/operate', withAccountRaw(async (accountId: string, req: Request) => {
        const action = String(req.body?.action || '').trim();
        const params = req.body?.params && typeof req.body.params === 'object' ? req.body.params : {};
        const result = await ctx.provider.operateMilkTeaLegacy(accountId, action, params);
        return { ok: true, ...(result || {}) };
    }));
    app.post('/api/activity/milk-tea/records', withAccountRaw(async (accountId: string, req: Request) => {
        const kind = String(req.body?.kind || '').trim();
        const params = req.body?.params && typeof req.body.params === 'object' ? req.body.params : {};
        const records = await ctx.provider.milkTeaRecordsLegacy(accountId, kind, params);
        // 老版形状：字段平铺在响应体上（friends/robots/rank/sales…）。
        return { ok: true, ...(records && typeof records === 'object' ? records : {}) };
    }));

    app.get('/api/activities/share-reward/:activityId', withAccount((accountId: string, req: Request) => (
        ctx.provider.getShareRewardActivity(accountId, req.params.activityId)
    )));
    app.post('/api/activities/share-reward/:activityId/:action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateShareRewardActivity(accountId, req.params.activityId, req.params.action, req.body)
    )));

    app.get('/api/activities/autumn/:key', withAccount((accountId: string, req: Request) => (
        ctx.provider.getAutumnActivity(accountId, req.params.key)
    )));
    app.post('/api/activities/autumn/:key/:action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateAutumnActivity(accountId, req.params.key, req.params.action, req.body)
    )));

    app.get('/api/props-shop', withAccount((accountId: string) => ctx.provider.getPropsShop(accountId)));
    // 场景装扮 / 宠物商店（本地补丁，数据来自 worker 实包）
    app.get('/api/decor-state', withAccount((accountId: string) => ctx.provider.getDecorState(accountId)));
    app.get('/api/pet-shop', withAccount((accountId: string) => ctx.provider.getPetShop(accountId)));
    // 宠物装扮（只含装扮/时装，不含犬只/食物；看护页与旅行页各用 pet-shop）
    app.get('/api/pet-decor', withAccount((accountId: string) => ctx.provider.getPetDecor(accountId)));
    // 装备/购买（写操作，worker 侧带写前复核）。数值参数在路由层当场收敛：
    // 上游原实现用 Number() || 0 兜底，NaN / 小数 / 负数会原样落到 worker 的写前复核里。
    app.post('/api/decor-equip', withAccount((accountId: string, req: Request) => (
        ctx.provider.equipSkin(accountId, readId(req.body?.skinId, 'skinId'), readId(req.body?.slotType, 'slotType'))
    )));
    app.post('/api/shop-buy', withAccount((accountId: string, req: Request) => (
        ctx.provider.buyShopGoods(
            accountId,
            readId(req.body?.shopId, 'shopId'),
            readId(req.body?.goodsId, 'goodsId'),
            readNonNegativeInt(req.body?.price, 'price'),
            readCount(req.body?.count, 'count', 999),
        )
    )));
    app.post('/api/props-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseProps(accountId, req.body?.goodsId, req.body?.count, req.body?.expectedOffer)
    )));

    app.get('/api/game-mall', withAccount((accountId: string, req: Request) => (
        ctx.provider.getMallCatalog(accountId, req.query.slotType, req.query.subSlotType)
    )));

    app.post('/api/game-mall/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseMallProduct(accountId, req.body?.goodsId, req.body?.count, req.body?.slotType, req.body?.expectedPrice)
    )));

    app.get('/api/rare-shop', withAccount((accountId: string) => ctx.provider.getRareShop(accountId)));
    app.post('/api/rare-shop/refresh', withAccount((accountId: string) => ctx.provider.refreshRareShop(accountId)));
    app.post('/api/rare-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseRareShop(accountId, req.body?.index, req.body?.count, req.body?.expected)
    )));

    app.get('/api/mystery-shop', withAccount((accountId: string) => (
        ctx.provider.getMysteryShop(accountId)
    )));

    // 老版 /api/shop/mystery/history：按账号读取本地交易记录（手动 + 自动购买）。
    app.get('/api/mystery-shop/history', withAccount(async (accountId: string) => (
        ctx.provider.getMysteryShopHistory(accountId)
    )));

    app.post('/api/mystery-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseMysteryOffer(accountId, req.body?.npcId)
    )));
}

module.exports = { mountCommerceRoutes };
