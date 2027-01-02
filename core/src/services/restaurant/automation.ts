export {};

import type { ShelfSlot, ShelfDish, ShelfPlan, ShelfStrategy } from './auto-shelf';

const { planShelfKind } = require('./auto-shelf');
const { activeStudyTaskTargets } = require('./study-targets');
const { countStoves: countRestaurantStoves, computeHireRoleTargets, planStaffRoleRebalance } = require('./staff-roles');
const { getAutomation } = require('../../models/store');
const { toNum, log, getServerTimeSec, getSystemClockMinutes, getSystemDateKey } = require('../../utils/utils');
const {
    RESTAURANT_OWN_SWITCH_KEYS,
    RESTAURANT_FRIEND_SWITCH_KEYS,
    RESTAURANT_SWITCH_KEYS,
    restaurantPatrolBounds,
    restaurantQuietMinutesRemaining,
} = require('../../config/restaurant-automation');
const { rpc, inScene, rpcActivity, withFriendRestaurant } = require('./transport');
const { execute, executeActivity, normalizeRestaurantRewards } = require('./actions');
const service = require('./service');
const cfg = require('../../config/restaurantConfig');
const tasks = require('./tasks');
const mall = require('./mall');
const { currentAutomaticSpending } = require('../automatic-spending');

let nextOwnCheckAt = 0;
let nextFriendCheckAt = 0;
let lastRunAt = 0;
let busyUntil = 0;
let lastBusyLogAt = 0;
let lastOwnActionAt = 0;
let lastStudyActionAt = 0;
let friendInteractCursorGid = 0;
let studyCursorGid = 0;
const blockedResearch = new Map<number, number>();
const blockedSpeedResearch = new Map<number, number>();
const studyBlocked = new Map<number, number>();
const studyTuitionBlocked = new Map<number, number>();
const studyEmptyAtLevel = new Map<number, { level: number; expiresAt: number }>();
const friendInteractBlocked = new Map<number, number>();
const friendMoochBlocked = new Map<number, number>();
const flowerFriendBlocked = new Map<number, number>();
const flowerBlockedDate = new Map<number, string>();
const FLOWER_ITEM_IDS = [6021, 6022, 6023];
const researchTrials = new Map<number, { guess: number[]; tried: Array<Set<number>>; requiredCount: number; triedCounts: Set<number> }>();
const featureBlockedUntil = new Map<string, number>();
let takeoutBuyDate = '';
let takeoutBuyCounts: Record<string, number> = {};
const takeoutBuyBlockedUntil = new Map<string, number>();
const TAKEOUT_ITEM_IDS = [80043, 80042, 80041];
const TAKEOUT_CURRENCY_VOUCHER = 1036;
const TAKEOUT_CURRENCY_DIAMOND = 1004;
const TAKEOUT_MALL_SLOTS = { gift: 8, limited: 9 } as const;

const MAX_STUDY_PROBE_PER_CYCLE = 3;
const MAX_FRIEND_INTERACT_PER_CYCLE = 3;
const PATROL_SLICE_MS = 5000;
const MAX_IN_LOCK_DELAY_MS = 1200;

const SWITCH_KEYS = [...RESTAURANT_SWITCH_KEYS];

function sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isBusyError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1020002') || text.includes('网络繁忙');
}

function isLockedError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054347') || text.includes('员工功能未解锁')
        || text.includes('1054428') || text.includes('装修功能未解锁');
}

function isNotOpenError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1000026') || text.includes('功能未开启');
}

function isNonMutualFriendError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054102') || text.includes('非双向好友') || text.includes('已拉黑');
}

function isStudyAlreadyDispatchedError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054105') || text.includes('已在其他好友餐厅偷师');
}

function isStudyHostUnavailableError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054106') || text.includes('1054108')
        || text.includes('接待位已满') || text.includes('连续两次');
}

function isStudyTuitionPendingError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054111') || /待缴学费|未结清学费|先缴纳学费/.test(text);
}

function isResearchInProgressError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054218') || text.includes('当前已有菜品正在研发');
}

function isInvalidTrialCountError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054209') || text.includes('试配食材种类数错误');
}

function isInsufficientFoodCoinError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1000019') || text.includes('美食金币不足');
}

function isMoochClosedError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054605') || text.includes('当前阶段不开放蹭饭');
}

function isMoochEmptyError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054606') || text.includes('已经被蹭光了');
}

function isFeatureBlocked(key: string): boolean {
    return (featureBlockedUntil.get(key) || 0) > Date.now();
}

function blockFeature(key: string, message: string, minutes: number = 30): void {
    const durationMin = Math.max(1, minutes);
    const now = Date.now();
    const prev = featureBlockedUntil.get(key) || 0;
    featureBlockedUntil.set(key, now + durationMin * 60_000);
    if (prev <= now) {
        log('餐厅', `${message}（${durationMin} 分钟后重试）`, { module: 'restaurant', event: 'restaurant_locked', result: 'warn' });
    }
}

/** 读取餐厅美食金币预算配置：仅「启用预算」时生效，每日上限为 0 表示不限。 */
function restaurantCoinBudget(): { enabled: boolean; dailyLimit: number; reserve: number } {
    const auto: any = getAutomation();
    return {
        enabled: auto?.restaurant_coin_budget_enabled === true,
        dailyLimit: Math.max(0, Math.trunc(toNum(auto?.restaurant_coin_daily_limit))),
        reserve: Math.max(0, Math.trunc(toNum(auto?.restaurant_coin_reserve))),
    };
}

/** 只取明确以美食金币（1034）计价的开销，避免把其他货币误算进预算。 */
function foodCoinCost(text: string | null | undefined): number {
    const row = cfg.parseRestaurantCosts(text).find((entry: any) => entry.id === 1034);
    return row ? Math.max(0, toNum(row.count)) : 0;
}

function isSpendingBlockedError(error: any): boolean {
    return error?.code === 'AUTO_SPENDING_BLOCKED';
}

/**
 * 美食金币消费统一走自动消费记账：先落占用再提交，超出当日上限或消费后低于保留额时直接跳过。
 * 仅调用方已核对过报价（cost>0）且余额可读（balance>=0）时启用，否则按原逻辑直接下单。
 */
async function spendFoodCoin<T>(target: string, cost: number, balance: number, run: () => Promise<T>): Promise<T> {
    const budget = restaurantCoinBudget();
    if (!budget.enabled || !(cost > 0) || balance < 0) return run();
    return currentAutomaticSpending().spend({
        scope: 'restaurant',
        target,
        costs: { 1034: cost },
        balances: { 1034: balance },
        limits: budget.dailyLimit > 0 ? { 1034: budget.dailyLimit } : undefined,
        reserves: { 1034: budget.reserve },
    }, run);
}

function spendingBlockedMessage(error: any, fallback: string): string {
    return String(error?.message || fallback);
}

/** 报价需回包确认的消费（研发加速）：按 1 枚占位先占用，成功后用回包实价回填。 */
async function spendFoodCoinByReceipt<T>(target: string, run: () => Promise<T>, actual: (result: T) => number): Promise<T> {
    const budget = restaurantCoinBudget();
    if (!budget.enabled) return run();
    if (!canSpendUnpriced()) throw Object.assign(new Error('今日自动消费预算不足'), { code: 'AUTO_SPENDING_BLOCKED' });
    const balance = await getItemBalance(1034).catch(() => -1);
    if (balance < 0) return run();
    return currentAutomaticSpending().spend({
        scope: 'restaurant',
        target,
        costs: { 1034: 1 },
        balances: { 1034: balance },
        limits: budget.dailyLimit > 0 ? { 1034: budget.dailyLimit } : undefined,
        reserves: { 1034: budget.reserve },
    }, run, result => ({ 1034: Math.max(0, Math.trunc(actual(result))) }));
}

const spendingNoticeAt = new Map<string, number>();
/** 预算拦截只做日志去重，不冻结餐厅功能，避免误伤领工资等免费动作。 */
function noteSpendingBlock(label: string, error: any): void {
    const message = spendingBlockedMessage(error, '今日预算不足');
    const key = `${label}:${message}`;
    const now = Date.now();
    if ((spendingNoticeAt.get(key) || 0) > now) return;
    spendingNoticeAt.set(key, now + 30 * 60_000);
    log('餐厅', `${label}已按美食金币预算跳过：${message}`, { module: 'restaurant', event: 'restaurant_budget', result: 'skip' });
}

/** 报价需回包才能确认的消费（研发加速）只能按当日已用额度做前置门槛。 */
function canSpendUnpriced(): boolean {
    const budget = restaurantCoinBudget();
    if (!budget.enabled || budget.dailyLimit <= 0) return true;
    return Number(currentAutomaticSpending().usage('restaurant', '1034')) < budget.dailyLimit;
}

function noteBusy(label: string): void {
    const now = Date.now();
    busyUntil = Math.max(busyUntil, now + 30_000);
    if (now - lastBusyLogAt >= 30_000) {
        lastBusyLogAt = now;
        log('餐厅', `${label}触发服务器繁忙（1020002），已暂停餐厅巡查 30 秒`, { module: 'restaurant', event: 'restaurant_busy', result: 'warn' });
    }
}

function quietUntil(auto: any, now: number): number {
    if (!auto?.restaurant_quiet_enabled) return 0;
    const serverSeconds = getServerTimeSec();
    const remaining = restaurantQuietMinutesRemaining(auto, getSystemClockMinutes(serverSeconds * 1000));
    return remaining > 0 ? now + remaining * 60_000 - (serverSeconds % 60) * 1000 : 0;
}

function isOwnQuietNonSpending(auto: any, now = Date.now()): boolean {
    return auto?.restaurant_quiet_continue_own === true && quietUntil(auto, now) > now;
}

function getCheckIntervalMs(auto: any, friends = false): number {
    const [min, max] = restaurantPatrolBounds(auto || {}, friends);
    const low = Math.max(20, Math.min(3600, Math.round(min)));
    const high = Math.max(low, Math.min(3600, Math.round(max)));
    const intervalSec = low + Math.floor(Math.random() * (high - low + 1));
    return intervalSec * 1000;
}

function getActionDelayMs(auto: any): number {
    const sec = Number(auto?.restaurant_action_delay_seconds);
    return Number.isFinite(sec) && sec > 0 ? Math.min(60, Math.floor(sec)) * 1000 : 0;
}

function getStudyDelayMs(auto: any): number {
    const sec = Number(auto?.restaurant_study_delay_seconds);
    return Number.isFinite(sec) && sec > 0 ? Math.min(300, Math.floor(sec)) * 1000 : 0;
}

async function waitOwnDelay(delayMs: number): Promise<void> {
    if (delayMs <= 0) return;
    const wait = lastOwnActionAt + delayMs - Date.now();
    // 绝不在全局场景排他锁内长时间 sleep，避免阻塞农牧场与前台接口
    if (wait > 0) await sleep(Math.min(wait, MAX_IN_LOCK_DELAY_MS));
    lastOwnActionAt = Date.now();
}

function studyDelayRemainingMs(delayMs: number, now = Date.now()): number {
    if (delayMs <= 0 || lastStudyActionAt <= 0) return 0;
    return Math.max(0, lastStudyActionAt + delayMs - now);
}

function enabled(key: string): boolean {
    const auto: any = getAutomation();
    return auto?.[key] === true;
}

function getPatrolPlan(auto: any, now: number) {
    const quietEnd = quietUntil(auto, now);
    const ownWork = RESTAURANT_OWN_SWITCH_KEYS.some((key: string) => auto?.[key] === true);
    const friendWork = RESTAURANT_FRIEND_SWITCH_KEYS.some((key: string) => auto?.[key] === true);
    const ownAt = ownWork ? Math.max(nextOwnCheckAt, auto?.restaurant_quiet_continue_own ? 0 : quietEnd) : Infinity;
    const friendAt = friendWork ? Math.max(nextFriendCheckAt, quietEnd) : Infinity;
    return { ownWork, friendWork, ownAt, friendAt, quietEnd };
}

function getRoutineState(): { doneToday: boolean; nextCheckAt: number } {
    const now = Date.now();
    const auto: any = getAutomation();
    const { ownAt, friendAt } = getPatrolPlan(auto, now);
    const deadline = Math.min(ownAt, friendAt);
    const nextCheckAt = Number.isFinite(deadline) ? Math.max(deadline, busyUntil) : Infinity;
    return { doneToday: !Number.isFinite(nextCheckAt), nextCheckAt };
}

function resetSchedule(): void {
    nextOwnCheckAt = 0;
    nextFriendCheckAt = 0;
    busyUntil = 0;
    lastBusyLogAt = 0;
    lastOwnActionAt = 0;
    lastStudyActionAt = 0;
    friendInteractCursorGid = 0;
    studyCursorGid = 0;
    blockedResearch.clear();
    blockedSpeedResearch.clear();
    studyBlocked.clear();
    studyTuitionBlocked.clear();
    studyEmptyAtLevel.clear();
    friendInteractBlocked.clear();
    friendMoochBlocked.clear();
    flowerFriendBlocked.clear();
    flowerBlockedDate.clear();
    researchTrials.clear();
    featureBlockedUntil.clear();
    takeoutBuyDate = '';
    takeoutBuyCounts = {};
    takeoutBuyBlockedUntil.clear();
    if (typeof mall.resetShareGiftState === 'function') mall.resetShareGiftState();
}

function getPatrolStatus(deferredUntil: number = 0): {
    enabled: boolean;
    nextCheckAt: number;
    lastRunAt: number;
    ownRemainSec: number | null;
    friendRemainSec: number | null;
    ownQuiet: boolean;
    friendQuiet: boolean;
} {
    const now = Date.now();
    const auto: any = getAutomation();
    const plan = getPatrolPlan(auto, now);
    const quiet = plan.quietEnd > now;
    const earliest = Math.max(deferredUntil, busyUntil);
    const remain = (planned: number) => {
        if (!Number.isFinite(planned)) return null;
        return Math.max(0, Math.ceil((Math.max(planned, earliest) - now) / 1000));
    };
    const state = getRoutineState();
    return {
        enabled: !state.doneToday,
        nextCheckAt: state.doneToday ? 0 : Math.max(state.nextCheckAt, deferredUntil),
        lastRunAt,
        ownRemainSec: remain(plan.ownAt),
        friendRemainSec: remain(plan.friendAt),
        ownQuiet: quiet && !auto?.restaurant_quiet_continue_own,
        friendQuiet: quiet,
    };
}

function nextRunAt(): number {
    const state = getRoutineState();
    if (state.doneToday) return Number.POSITIVE_INFINITY;
    return state.nextCheckAt || 0;
}

function noteError(label: string, error: any): void {
    if (isBusyError(error)) {
        noteBusy(label);
        return;
    }
    log('餐厅', `${label}失败：${error?.message || error}`, { module: 'restaurant', event: label, result: 'error' });
}

function orderWork(restaurant: any) {
    const now = Date.now();
    const open = restaurant?.open_orders || [];
    const orders = open
        .filter((row: any) => toNum(row.order_id) === 0 && toNum(row.place_id) > 0 && toNum(row.client_order_id) > 0)
        .map((row: any) => ({ place_id: toNum(row.place_id), client_order_id: toNum(row.client_order_id) }));
    const checkouts = open
        .filter((row: any) => {
            const id = toNum(row.order_id);
            const checkoutAt = toNum(row.checkout_at_ms);
            return id > 0 && checkoutAt > 0 && checkoutAt <= now + 1000;
        })
        .map((row: any) => toNum(row.order_id));
    return { orders, checkouts };
}

async function autoOrders(restaurant: any, delayMs = 0): Promise<number> {
    const work = orderWork(restaurant);
    const openCount = Array.isArray(restaurant?.open_orders) ? restaurant.open_orders.length : 0;
    if (!work.orders.length && !work.checkouts.length) {
        // 有在桌订单却没有可上菜/可结账项时输出一次诊断，便于定位字段过滤或数据形态问题。
        if (openCount > 0) {
            log('餐厅', `在桌订单 ${openCount} 笔，暂无可上菜/可结账项`, {
                module: 'restaurant', event: 'restaurant_orders_scan', result: 'skip', openOrders: openCount,
            });
        }
        return 0;
    }
    await waitOwnDelay(delayMs);
    await execute('processOrders', { orders: work.orders, checkoutOrderIds: work.checkouts, timestamp: Date.now() });
    return work.orders.length + work.checkouts.length;
}

async function autoRestock(restaurant: any, thresholdPercent: number, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('restock')) return 0;
    const slots = [...(restaurant?.dish_slots?.main_slot || []), ...(restaurant?.dish_slots?.side_slot || [])];
    const budgetOn = restaurantCoinBudget().enabled;
    const balance = budgetOn ? await getItemBalance(1034).catch(() => -1) : -1;
    let count = 0;
    for (const slot of slots) {
        if (busyUntil > Date.now()) break;
        if (!slot || slot.unlocked === false || toNum(slot.dish_id) <= 0 || toNum(slot.slot_id) <= 0) continue;
        const capacity = toNum(slot.capacity);
        const remaining = toNum(slot.remaining);
        if (capacity <= 0 || remaining > Math.ceil(capacity * thresholdPercent / 100)) continue;
        const need = Math.max(1, capacity - remaining);
        const cost = budgetOn ? foodCoinCost(cfg.getRestaurantDish(toNum(slot.dish_id))?.buy_price) * need : 0;
        try {
            await waitOwnDelay(delayMs);
            await spendFoodCoin(`restock:${toNum(slot.slot_id)}:${toNum(slot.dish_id)}`, cost, balance,
                () => execute('restockDish', { slotId: toNum(slot.slot_id), dishId: toNum(slot.dish_id), count: need }));
            count++;
        } catch (error) {
            if (isSpendingBlockedError(error)) { noteSpendingBlock('补货', error); break; }
            if (isNotOpenError(error)) {
                blockFeature('restock', '餐厅补货功能暂未开启，暂停自动补货', 10);
                break;
            }
            if (isInsufficientFoodCoinError(error)) {
                blockFeature('restock', '美食金币不足，暂缓自动补货', 10);
                break;
            }
            noteError('补货', error);
        }
    }
    return count;
}

function dishKindOf(dish: any): 1 | 2 | 0 {
    const type = String(dish?.dish_type || '').trim();
    if (type === '主餐' || type === '主菜' || type === 'main') return 1;
    if (type === '配餐' || type === 'side') return 2;
    return 0;
}

function dishCoinAmount(text: string | null | undefined): number {
    const rows = cfg.parseRestaurantCosts(text);
    const coin = rows.find((row: any) => row.id === 1034);
    return coin ? coin.count : (rows[0]?.count || 0);
}

interface ShelfContext {
    mainSlots: ShelfSlot[];
    sideSlots: ShelfSlot[];
    allSlots: ShelfSlot[];
    candidates: ShelfDish[];
    dishById: Map<number, ShelfDish>;
}

/**
 * 组装自动上架 / 自动回收共用的槽位快照、候选菜品与静态属性表。
 * 返回 null 表示本轮无需处理（无解锁槽位 / 菜品进度读取失败 / 无可用候选菜）。
 */
async function buildShelfContext(restaurant: any): Promise<ShelfContext | null> {
    const slotsRaw = restaurant?.dish_slots || {};
    const mapSlot = (row: any, kind: 1 | 2): ShelfSlot => ({
        slotId: toNum(row?.slot_id),
        dishId: toNum(row?.dish_id),
        remaining: toNum(row?.remaining),
        capacity: toNum(row?.capacity),
        unlocked: !!row?.unlocked && toNum(row?.capacity) > 0,
        kind,
    });
    const mainSlots: ShelfSlot[] = (Array.isArray(slotsRaw.main_slot) ? slotsRaw.main_slot : []).map((r: any) => mapSlot(r, 1));
    const sideSlots: ShelfSlot[] = (Array.isArray(slotsRaw.side_slot) ? slotsRaw.side_slot : []).map((r: any) => mapSlot(r, 2));
    const allSlots = [...mainSlots, ...sideSlots];
    if (!allSlots.some(s => s.unlocked)) return null;

    const level = toNum(restaurant?.profile?.level);
    const decorLevel = toNum(restaurant?.score?.decor_level);

    // 已掌握状态：主餐需 recipe_state===2（已研发完成）；配餐只要不是 3（等级不足）即可上架。
    const statusById = new Map<number, number>();
    try {
        const overview = await service.getRecipeRaw();
        for (const row of service.recipeList(overview)) {
            const id = toNum(row?.dish_id);
            if (id > 0) statusById.set(id, toNum(row?.recipe_state));
        }
    } catch { return null; }

    // 组装菜品静态表（含售价/成本/经验/等级），并筛出本轮可上架的候选菜。
    const dishById = new Map<number, ShelfDish>();
    const candidates: ShelfDish[] = [];
    for (const dish of (cfg.dishes || [])) {
        const id = toNum(dish?.dish_id);
        const kind = dishKindOf(dish);
        if (!id || !kind) continue;
        const price = dishCoinAmount(dish.sell_price);
        const cost = dishCoinAmount(dish.buy_price);
        const recyclePrice = dishCoinAmount(dish.recycle_price);
        const info: ShelfDish = {
            id, kind,
            level: cfg.parseRestaurantCondition(dish.cond).restaurantLevel,
            exp: toNum(dish.exp),
            price,
            profit: price - cost,
            available: false,
            recyclePrice,
        };
        dishById.set(id, info);
        const status = statusById.has(id) ? statusById.get(id)! : 0;
        const mastered = kind === 2 ? status !== 3 : status === 2;
        if (mastered && conditionMet(dish.cond, level, decorLevel)) {
            info.available = true;
            candidates.push(info);
        }
    }
    if (!candidates.length) return null;
    return { mainSlots, sideSlots, allSlots, candidates, dishById };
}

/**
 * 回收某个待换菜槽位的剩余库存：按回收价（与进货价一致，等于原价退款）退回后再上架新菜。
 * 返回 false 表示本轮放弃这个槽位（接口未开放 / 繁忙 / 报错），不继续提交换菜。
 */
async function recycleSlotStock(plan: ShelfPlan, remaining: number, delayMs: number): Promise<boolean> {
    const fromName = cfg.getRestaurantDish(plan.fromDishId)?.name || String(plan.fromDishId);
    try {
        await waitOwnDelay(delayMs);
        const reply: any = await execute('recycleDish', { slotId: plan.slotId, dishId: plan.fromDishId, count: remaining });
        const refund = normalizeRestaurantRewards(reply?.refund);
        if (refund.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 回收菜品', refund.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
        const refundText = refund.map((item: any) => `${item.name} ×${item.count}`).join('、');
        log('餐厅', `自动回收：槽${plan.slotId} ${fromName} ×${remaining}${refundText ? ` → ${refundText}` : ''}`, {
            module: 'restaurant', event: 'restaurant_auto_recycle', result: 'ok', slotId: plan.slotId, dishId: plan.fromDishId, count: remaining,
        });
        return true;
    } catch (error) {
        if (isBusyError(error)) { noteBusy('回收菜品'); return false; }
        noteError('回收菜品', error);
        return false;
    }
}

/**
 * 自动上架 / 换菜（放置策略：按等级 / 经验 / 收益 / 指定菜品择优）。
 * 服务端规则：ReplaceDish 对每一类（主餐/配餐）**只允许替换售价最低的那个槽**。
 * 因此本函数每类只规划「至多一条」replaceDish：
 *  - 空槽：直接上架按策略最优的菜；
 *  - 已占用槽：默认可售完（remaining<=0）后才换，避免浪费未售库存；
 *  - 自动回收：先把剩余库存按进货价退回，再换菜，等于无损换代（recycle_price 与 buy_price 一致）；
 *  - 允许带库存换菜：不回收直接换，旧库存会被丢弃；
 *  - preferred 策略：优先放置指定菜品，否则回退 scoring 策略；
 *  - level/exp/profit 策略：必须严格更优才换，避免无意义来回换。
 * 真正的纯计算在 auto-shelf.ts 的 planShelfKind，本函数负责取数、组装与执行。返回成功上架数。
 */
async function autoShelf(restaurant: any, auto: any, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('shelf')) return 0;
    const context = await buildShelfContext(restaurant);
    if (!context) return 0;
    const { mainSlots, sideSlots, allSlots, candidates, dishById } = context;

    const occupied = new Set<number>(allSlots.filter(s => s.dishId > 0).map(s => s.dishId));
    const strategy = String(auto?.restaurant_dish_strategy || 'level') as ShelfStrategy;
    const fallbackStrategy = String(auto?.restaurant_fallback_strategy || 'level');
    const allowStockLoss = auto?.restaurant_allow_stock_loss === true;
    const autoRecycle = auto?.restaurant_auto_recycle === true;
    const mainPreferred = toNum(auto?.restaurant_main_dish);
    const sidePreferred = toNum(auto?.restaurant_side_dish);
    const slotMode = String(auto?.restaurant_shelf_slot_mode || 'all');

    const plans: ShelfPlan[] = [];
    for (const kind of [1, 2] as const) {
        const kindSlots = kind === 1 ? mainSlots : sideSlots;
        const plan = planShelfKind(kindSlots, candidates, occupied, {
            strategy,
            fallbackStrategy: fallbackStrategy as any,
            preferredId: kind === 1 ? mainPreferred : sidePreferred,
            // 自动回收会先退掉剩余库存，因此可以安全地做「带库存换菜」
            allowStockLoss: allowStockLoss || autoRecycle,
            slotMode,
        }, dishById);
        if (plan) { plans.push(plan); occupied.add(plan.toDishId); }
    }
    if (!plans.length) return 0;

    let count = 0;
    for (const plan of plans) {
        if (busyUntil > Date.now()) break;
        const remaining = toNum(allSlots.find(s => s.kind === plan.kind && s.slotId === plan.slotId)?.remaining);
        if (remaining > 0) {
            // 槽内还有未售库存：只有「自动回收」或「允许带库存换菜」才动，否则留到卖完再说
            if (!autoRecycle && !allowStockLoss) continue;
            // 回收价为 0 的免费起始菜服务端会拒绝回收（1000020），直接替换不会损失任何可退收益
            const canRecycle = (dishById.get(plan.fromDishId)?.recyclePrice || 0) > 0;
            if (autoRecycle && canRecycle && !(await recycleSlotStock(plan, remaining, delayMs))) continue;
        }
        const toName = cfg.getRestaurantDish(plan.toDishId)?.name || String(plan.toDishId);
        try {
            await waitOwnDelay(delayMs);
            await execute('replaceDish', { slotId: plan.slotId, dishId: plan.toDishId });
            count++;
            log('餐厅', `自动上架：槽${plan.slotId} ${plan.fromDishId ? '换为' : '上架'} ${toName}（${plan.reason}）`, {
                module: 'restaurant', event: 'restaurant_auto_shelf', result: 'ok', slotId: plan.slotId, dishId: plan.toDishId,
            });
        } catch (error) {
            if (isNotOpenError(error)) { blockFeature('shelf', '餐厅上架功能暂未开启，暂停自动上架', 10); break; }
            if (isBusyError(error)) { noteBusy('上架'); break; }
            noteError('上架', error);
        }
    }
    return count;
}

function parseResearchCandidates(dish: any): number[] {
    return String(dish?.candidate_ingredients || '')
        .split(/[;，,|]/)
        .map(part => Number(String(part).trim()))
        .filter(id => Number.isInteger(id) && id > 0);
}

function revealedResearchIds(row: any): number[] {
    const ids = row?.trial_progress?.ingredient_ids;
    return (Array.isArray(ids) ? ids : []).map((id: any) => toNum(id)).filter((id: number) => id > 0);
}

/**
 * 自动研发：服务端要求先通过 TrialRecipe 试配成功才允许 ResearchRecipe（直接研发会报 1054208）。
 * 按 trial_progress 已揭示食材或候选食材试配，按槽位 match 结果迭代，达到 can_reveal 时自动揭示配方再试配。
 */
/**
 * 研发顺序策略：高等级优先（默认）或低等级优先（先清低级菜），同级按菜品编号升序。
 */
function orderRecipesForResearch(recipes: any[], order: string): any[] {
    const levelOfRecipe = (row: any): number => {
        const dish = cfg.getRestaurantDish(toNum(row?.dish_id));
        return dish ? cfg.parseRestaurantCondition(dish.cond).restaurantLevel : 0;
    };
    return [...(Array.isArray(recipes) ? recipes : [])].sort((a, b) => {
        const la = levelOfRecipe(a);
        const lb = levelOfRecipe(b);
        if (la !== lb) return order === 'level_asc' ? la - lb : lb - la;
        return toNum(a?.dish_id) - toNum(b?.dish_id);
    });
}

async function autoResearch(restaurant: any, delayMs = 0): Promise<string> {
    if (isFeatureBlocked('research')) return '';
    const overview = await service.getRecipeRaw();
    const recipes = service.recipeList(overview);
    const now = Date.now();
    // 已有菜品正在研发中时直接跳过，避免重复试菜与触发 1054218
    if (recipes.some((row: any) => toNum(row?.recipe_state) === 4 || toNum(row?.research_progress?.end_at_ms) > now)) {
        return '';
    }
    const balance = await service.getRestaurantItemBalance(1034);
    const level = toNum(restaurant?.profile?.level);
    const decorLevel = toNum(restaurant?.score?.decor_level);

    // 研发顺序策略：高等级优先（默认）或低等级优先（先清低级菜），同级按菜品编号升序。
    const orderedRecipes = orderRecipesForResearch(recipes, String(getAutomation()?.restaurant_research_order || 'level_desc'));

    for (const row of orderedRecipes) {
        if (toNum(row.recipe_state) !== 1) continue;
        const dishId = toNum(row.dish_id);
        if ((blockedResearch.get(dishId) || 0) > now) continue;
        const dish = cfg.getRestaurantDish(dishId);
        if (!dish) continue;
        if (!conditionMet(dish.cond, level, decorLevel)) continue;
        const costs = cfg.parseRestaurantCosts(dish.research_cost);
        const cost = costs.find((entry: any) => entry.id === 1034)?.count || 0;
        if (cost > balance) continue;

        const candidates = parseResearchCandidates(dish);
        if (!candidates.length) continue;
        const maxCount = Math.min(4, candidates.length);
        const revealedInit = revealedResearchIds(row);
        const initialCount = revealedInit.length >= 1 && revealedInit.length <= maxCount
            ? revealedInit.length
            : Math.min(Math.max(1, toNum(dish.ingredient_count) || 2), maxCount);
        const trialProgress = row.trial_progress || {};
        let canReveal = !!trialProgress.can_reveal;
        let state = researchTrials.get(dishId);
        if (!state || state.requiredCount < 1 || state.requiredCount > maxCount || state.guess.length !== state.requiredCount) {
            const k = initialCount;
            state = {
                guess: revealedInit.length >= k ? revealedInit.slice(0, k) : candidates.slice(0, k),
                tried: Array.from({ length: k }, () => new Set<number>()),
                requiredCount: k,
                triedCounts: new Set<number>(),
            };
            researchTrials.set(dishId, state);
        }

        let k = state.requiredCount;
        let { guess } = state;
        let matched = false;
        let fatal = false;
        for (let attempt = 0; attempt < 8 && !matched && !fatal; attempt++) {
            let reply: any;
            try {
                await waitOwnDelay(delayMs);
                reply = await execute('trialRecipe', { dishId, ingredientIds: guess });
            } catch (error) {
                if (isBusyError(error)) { noteBusy('试配'); return ''; }
                if (isLockedError(error)) { blockedResearch.set(dishId, now + 30 * 60_000); return ''; }
                if (isInvalidTrialCountError(error)) {
                    // 服务端报 1054209（试配食材种类数错误）时自动在 1..maxCount 范围内探测实际所需食材数
                    state.triedCounts.add(k);
                    const probeOrder = [2, 3, 4, 1].filter(n => n <= maxCount && !state!.triedCounts.has(n));
                    const nextCount = probeOrder[0];
                    if (nextCount) {
                        k = nextCount;
                        state.requiredCount = nextCount;
                        guess = candidates.slice(0, nextCount);
                        state.guess = guess;
                        state.tried = Array.from({ length: nextCount }, () => new Set<number>());
                        continue;
                    }
                    blockedResearch.set(dishId, now + 30 * 60_000);
                    noteError('试配', error);
                    fatal = true;
                    break;
                }
                blockedResearch.set(dishId, now + 10 * 60_000);
                noteError('试配', error);
                fatal = true;
                break;
            }
            if (reply?.matched) { matched = true; break; }
            if (reply?.trial_progress?.can_reveal) canReveal = true;
            if (canReveal) {
                let revealed: number[] = [];
                try {
                    const rev = await execute('revealRecipe', { dishId });
                    revealed = (Array.isArray(rev?.ingredient_ids) ? rev.ingredient_ids : []).map((id: any) => toNum(id)).filter((id: number) => id > 0);
                } catch (error) {
                    if (isBusyError(error)) { noteBusy('揭示配方'); return ''; }
                    try {
                        const fresh = await service.getRecipeRaw();
                        const freshRow = service.recipeList(fresh).find((item: any) => toNum(item.dish_id) === dishId);
                        revealed = revealedResearchIds(freshRow);
                    } catch {}
                }
                if (revealed.length >= 1 && revealed.length <= maxCount) {
                    k = revealed.length;
                    state.requiredCount = k;
                    guess = revealed.slice(0, k);
                    state.guess = guess;
                    state.tried = Array.from({ length: k }, () => new Set<number>());
                    canReveal = false;
                    continue;
                }
                blockedResearch.set(dishId, now + 15 * 60_000);
                fatal = true;
                break;
            }
            const slots = Array.isArray(reply?.slots) ? reply.slots : [];
            const used = new Set<number>();
            const nextGuess: number[] = new Array(k).fill(0);
            for (let i = 0; i < k; i++) {
                const cur = guess[i];
                if (slots[i]?.match) { nextGuess[i] = cur; used.add(cur); state.tried[i].add(cur); }
            }
            for (let i = 0; i < k; i++) {
                if (nextGuess[i]) continue;
                state.tried[i].add(guess[i]);
                const next = candidates.find(c => !used.has(c) && !state.tried[i].has(c));
                nextGuess[i] = next || guess[i];
                used.add(nextGuess[i]);
            }
            if (nextGuess.every((value, index) => value === guess[index])) {
                state.tried = Array.from({ length: k }, () => new Set<number>());
                blockedResearch.set(dishId, now + 60_000);
                fatal = true;
                break;
            }
            guess = nextGuess;
            state.guess = guess;
            await sleep(250);
        }
        if (!matched) continue;
        try {
            await waitOwnDelay(delayMs);
            const reply: any = await spendFoodCoin(`research:${dishId}`, cost, balance,
                () => execute('researchRecipe', { dishId }));
            const stateCode = toNum(reply?.recipe?.recipe_state);
            researchTrials.delete(dishId);
            log('餐厅', `开始研发 ${dish.name}${stateCode && stateCode !== 4 ? `（状态 ${stateCode}）` : ''}`, { module: 'restaurant', event: 'restaurant_research', result: 'ok' });
            return dish.name;
        } catch (error) {
            if (isSpendingBlockedError(error)) { noteSpendingBlock('研发', error); return ''; }
            if (isBusyError(error)) { noteBusy('研发'); return ''; }
            if (isResearchInProgressError(error)) {
                blockFeature('research', '当前已有菜品正在研发，暂缓自动研发', 5);
                return '';
            }
            blockedResearch.set(dishId, now + 10 * 60_000);
            noteError('研发', error);
        }
    }
    return '';
}

function isMainDish(dishId: number): boolean {
    const type = String(cfg.getRestaurantDish(dishId)?.dish_type || '').trim();
    return type === '主餐' || type === '主菜' || type === 'main';
}

function compareStudyCandidate(a: any, b: any, fastStudy = false): number {
    const gapA = toNum(a?.proficiency_cap) - toNum(a?.total_proficiency);
    const gapB = toNum(b?.proficiency_cap) - toNum(b?.total_proficiency);
    if (!fastStudy) return gapB - gapA;
    // 极速偷师优先主餐，再按剩余熟练度缺口最小、学艺耗时最短排序，加快核心主菜毕业。
    const mainRank = Number(isMainDish(toNum(b?.dish_id))) - Number(isMainDish(toNum(a?.dish_id)));
    return mainRank
        || (gapA - gapB)
        || (toNum(a?.preview?.plan_study_sec) - toNum(b?.preview?.plan_study_sec));
}

function computeStudyEmptyCooldownMs(friendCount: number): number {
    const total = Math.max(1, Math.trunc(Number(friendCount) || 1));
    const fullSweepMs = Math.ceil(total / MAX_STUDY_PROBE_PER_CYCLE) * 15_000;
    return Math.max(30 * 60_000, Math.min(120 * 60_000, Math.ceil(fullSweepMs * 1.5)));
}

/**
 * 按好友菜系与餐厅等级剪枝：若该菜系在对方当前等级下可解锁的所有菜谱咱们均已满熟练度，
 * 无需进入对方餐厅查候选（对方升级后自动重新放行）。
 */
function hasUnmasteredDishForCuisineLevel(cuisineId: number, friendLevel: number, myProficiencyByDish: Map<number, number>): boolean {
    if (cuisineId <= 0 || friendLevel <= 0 || !myProficiencyByDish || myProficiencyByDish.size === 0) return true;
    const allDishes: any[] = Array.isArray(cfg.dishes) ? cfg.dishes : [];
    const matching = allDishes.filter((d: any) => {
        if (toNum(d?.cuisine_id) !== cuisineId) return false;
        const cap = toNum(d?.proficiency_cap);
        if (cap <= 0) return false;
        const reqLevel = cfg.parseRestaurantCondition(d?.cond).restaurantLevel || 0;
        return reqLevel <= friendLevel;
    });
    if (!matching.length) return true;
    return matching.some((d: any) => (myProficiencyByDish.get(toNum(d.dish_id)) || 0) < toNum(d.proficiency_cap));
}

async function settleStudyTuition(record: any, isRecallFirst = false): Promise<{ settled: boolean; label: string }> {
    const dispatchId = toNum(record?.dispatch_id);
    if (!dispatchId) return { settled: false, label: '' };
    const now = Date.now();
    if ((studyTuitionBlocked.get(dispatchId) || 0) > now) return { settled: false, label: '' };

    const tuitionId = toNum(record?.tuition?.id);
    const tuitionCount = toNum(record?.tuition?.count);

    // 严禁自动消耗钻石（1004）结清偷师学费
    if (tuitionId === 1004 && tuitionCount > 0) {
        studyTuitionBlocked.set(dispatchId, now + 6 * 60 * 60_000);
        log('餐厅', `偷师待缴学费需消耗钻石 ×${tuitionCount}，已拦截自动扣钻，请前往「餐厅 → 好友与偷师」手动确认`, {
            module: 'restaurant',
            event: 'restaurant_study',
            result: 'warn',
        });
        return { settled: false, label: '' };
    }

    if (isRecallFirst) {
        try {
            await execute('recallStudy', { dispatchId });
            if (tuitionCount <= 0) return { settled: true, label: '完成偷师' };
        } catch (error) {
            if (isBusyError(error)) { noteBusy('召回偷师'); return { settled: false, label: '' }; }
            if (!isStudyTuitionPendingError(error)) {
                studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
                noteError('召回偷师', error);
                return { settled: false, label: '' };
            }
        }
    }

    if (tuitionId === 1034 && tuitionCount > 0) {
        const balance = await service.getRestaurantItemBalance(1034);
        if (balance < tuitionCount) {
            studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
            log('餐厅', `美食金币不足（需 ${tuitionCount}，当前 ${balance}），暂缓自动结清偷师学费（30 分钟后重试）`, {
                module: 'restaurant',
                event: 'restaurant_study',
                result: 'warn',
            });
            return { settled: false, label: '' };
        }
    }

    try {
        await execute('payStudyTuition', { dispatchId, tuitionItemId: tuitionId });
        studyTuitionBlocked.delete(dispatchId);
        return { settled: true, label: '完成偷师' };
    } catch (error: any) {
        if (isBusyError(error)) { noteBusy('结清偷师学费'); return { settled: false, label: '' }; }
        if (error?.code === 'STUDY_TUITION_DIAMOND_BLOCKED') {
            studyTuitionBlocked.set(dispatchId, now + 6 * 60 * 60_000);
            log('餐厅', '偷师待缴学费需消耗钻石，已拦截自动扣钻，请手动确认支付', {
                module: 'restaurant',
                event: 'restaurant_study',
                result: 'warn',
            });
            return { settled: false, label: '' };
        }
        if (isInsufficientFoodCoinError(error)) {
            studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
            log('餐厅', '美食金币不足，暂缓自动结清偷师学费（30 分钟后重试）', {
                module: 'restaurant',
                event: 'restaurant_study',
                result: 'warn',
            });
            return { settled: false, label: '' };
        }
        if (!isRecallFirst) {
            // 若服务端要求先 recall 再结算，做一次降级尝试
            try {
                await execute('recallStudy', { dispatchId });
                studyTuitionBlocked.delete(dispatchId);
                return { settled: true, label: '完成偷师' };
            } catch (recallErr) {
                if (isStudyTuitionPendingError(recallErr)) {
                    studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
                    log('餐厅', '偷师存在待缴学费阻塞（1054111），已暂停自动重试 30 分钟', {
                        module: 'restaurant',
                        event: 'restaurant_study',
                        result: 'warn',
                    });
                    return { settled: false, label: '' };
                }
            }
        }
        studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
        noteError('结清偷师学费', error);
        return { settled: false, label: '' };
    }
}

// 餐厅任务指定的偷师对象是机器人餐厅：即使它出现在普通好友列表里，进入与派遣都必须带 host_type=1。
const HOST_TYPE_BOT_RESTAURANT = 1;

async function getStudyTaskTargets(): Promise<Array<{ gid: string; recipeId: number; recipeName: string }>> {
    try {
        const reply = await tasks.getTaskInfoRaw();
        const info = reply?.task_info;
        if (!info) return [];
        return activeStudyTaskTargets(tasks.taskList(info), cfg.dishes || []);
    }
    catch {
        return [];
    }
}

async function autoStudy(studyDelayMs = 0, sliceDeadline = Date.now() + PATROL_SLICE_MS, fastStudy = false): Promise<{ label: string; resumeAt?: number }> {
    const effectiveDelayMs = fastStudy ? 0 : studyDelayMs;
    const dispatchReply = await execute('getStudyDispatches');
    const records = Array.isArray(dispatchReply?.records) ? dispatchReply.records : [];
    const activeRecord = records.find((row: any) => toNum(row.state) === 1);
    if (activeRecord) {
        if (fastStudy) {
            // 极速偷师：若当前进行中的偷师已达到满熟练度且允许召回，立刻召回并按预算保护结算，提前腾出下一轮学艺槽
            const nowSec = getServerTimeSec();
            const recallReadyAt = toNum(activeRecord.recall_ready_at);
            const pending = toNum(activeRecord.pending_proficiency);
            const dishCfg = cfg.getRestaurantDish(toNum(activeRecord.dish_id));
            const cap = toNum(dishCfg?.proficiency_cap);
            if (cap > 0 && pending > 0 && (recallReadyAt <= 0 || nowSec >= recallReadyAt)) {
                const recipeOverview = await service.getRecipeRaw().catch(() => null);
                const progress = service.recipeList(recipeOverview).find((p: any) => toNum(p?.dish_id) === toNum(activeRecord.dish_id));
                const currentProf = toNum(progress?.proficiency);
                if (currentProf + pending >= cap) {
                    const res = await settleStudyTuition(activeRecord, true);
                    if (res.settled) {
                        log('餐厅', `极速偷师：${dishCfg?.name || activeRecord.dish_id} 熟练度已满（${currentProf}+${pending}/${cap}），自动提前结业`, {
                            module: 'restaurant',
                            event: 'restaurant_study',
                            result: 'ok',
                        });
                        return { label: '极速结业' };
                    }
                }
            }
        }
        return { label: '' };
    }
    const done = records.find((row: any) => toNum(row.state) === 2);
    if (done) {
        const dispatchId = toNum(done.dispatch_id);
        if ((studyTuitionBlocked.get(dispatchId) || 0) > Date.now()) return { label: '' };
        const waitMs = studyDelayRemainingMs(effectiveDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) return { label: '', resumeAt: Date.now() + waitMs };
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        const res = await settleStudyTuition(done, false);
        return { label: res.settled ? res.label : '' };
    }
    if (isFeatureBlocked('study_tuition')) return { label: '' };
    const now = Date.now();
    // 服务端不允许连续两次在同一好友处偷师（1054108），按最近一次派驻记录提前跳过上次店主
    const lastStudyHostGid = toNum(
        [...records]
            .sort((a: any, b: any) => (toNum(b?.end_at_ms) || toNum(b?.start_at_ms) || toNum(b?.dispatch_id))
                - (toNum(a?.end_at_ms) || toNum(a?.start_at_ms) || toNum(a?.dispatch_id)))[0]?.host_gid,
    );
    // 任务定向偷师：优先按任务指定餐厅（机器人餐厅 host_type=1）与指定菜品派遣。
    const studyTaskTargets = await getStudyTaskTargets();
    for (const target of studyTaskTargets) {
        const hostGid = toNum(target.gid);
        if (!hostGid) continue;
        if (busyUntil > Date.now()) return { label: '' };
        // 服务端禁止连续两次在同一店主处偷师（1054108），恰好是上次店主时先跳过，交给下一轮/普通轮换
        if (lastStudyHostGid > 0 && hostGid === lastStudyHostGid) continue;
        if ((studyBlocked.get(hostGid) || 0) > now) continue;
        if (Date.now() >= sliceDeadline) {
            return { label: '', resumeAt: Math.max(Date.now() + 10_000, lastStudyActionAt + effectiveDelayMs) };
        }
        const waitMs = studyDelayRemainingMs(effectiveDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) return { label: '', resumeAt: Date.now() + waitMs };
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        try {
            const dispatched = await withFriendRestaurant(hostGid, HOST_TYPE_BOT_RESTAURANT, async () => {
                const reply = await rpc('getStudyCandidates', { host_gid: hostGid, host_type: HOST_TYPE_BOT_RESTAURANT });
                const candidates = (Array.isArray(reply?.candidates) ? reply.candidates : [])
                    .filter((row: any) => toNum(row.dish_id) > 0 && toNum(row.total_proficiency) < toNum(row.proficiency_cap));
                const exact = candidates.find((row: any) => toNum(row.dish_id) === target.recipeId);
                const candidate = exact || candidates.slice().sort((a: any, b: any) => compareStudyCandidate(a, b, fastStudy))[0];
                if (!candidate) return null;
                await rpc('dispatchStudy', { host_gid: hostGid, dish_id: toNum(candidate.dish_id), host_type: HOST_TYPE_BOT_RESTAURANT }, true);
                return candidate;
            });
            if (!dispatched) {
                studyBlocked.set(hostGid, Date.now() + 10 * 60_000);
                continue;
            }
            studyCursorGid = hostGid;
            const dish = cfg.getRestaurantDish(toNum(dispatched.dish_id));
            const exactHit = toNum(dispatched.dish_id) === target.recipeId;
            log('餐厅', `定向偷师 ${dish?.name || dispatched.dish_id}（任务指定餐厅 ${hostGid}${exactHit ? '' : '，指定菜暂不可学已改学同店最优'}）`, {
                module: 'restaurant',
                event: 'restaurant_study',
                result: 'ok',
            });
            return { label: `${dish?.name || dispatched.dish_id}（定向）` };
        }
        catch (error) {
            if (isBusyError(error)) {
                noteBusy('偷师');
                return { label: '' };
            }
            if (isStudyAlreadyDispatchedError(error)) return { label: '' };
            if (isStudyTuitionPendingError(error)) {
                blockFeature('study_tuition', '存在待缴学费的偷师记录（1054111），暂缓自动派遣偷师', 30);
                return { label: '' };
            }
            if (isStudyHostUnavailableError(error)) {
                studyBlocked.set(hostGid, Date.now() + 30 * 60_000);
                continue;
            }
            if (isNonMutualFriendError(error)) {
                studyBlocked.set(hostGid, Date.now() + 6 * 60 * 60_000);
                continue;
            }
            studyBlocked.set(hostGid, Date.now() + 10 * 60_000);
            noteError('定向偷师', error);
        }
    }
    const friends = await service.getFriendsPlain();
    if (!friends.length) return { label: '' };

    // 读取自身菜谱熟练度，用于按好友菜系与餐厅等级剪枝，跳过已全学满的好友
    const myProficiencyByDish = new Map<number, number>();
    const myRecipeOverview = await service.getRecipeRaw().catch(() => null);
    for (const row of service.recipeList(myRecipeOverview)) {
        const did = toNum(row?.dish_id);
        if (did > 0) myProficiencyByDish.set(did, toNum(row?.proficiency));
    }

    let startIndex = 0;
    if (studyCursorGid > 0) {
        const idx = friends.findIndex((item: any) => toNum(item?.gid) === studyCursorGid);
        if (idx >= 0) startIndex = (idx + 1) % friends.length;
    }
    const emptyCooldownMs = computeStudyEmptyCooldownMs(friends.length);
    let probed = 0;
    for (let step = 0; step < friends.length; step++) {
        if (busyUntil > Date.now()) break;
        const friend = friends[(startIndex + step) % friends.length];
        if (!friend?.restaurant?.study?.can_study) continue;
        const hostGid = toNum(friend.gid);
        if (!hostGid || (lastStudyHostGid > 0 && hostGid === lastStudyHostGid) || (studyBlocked.get(hostGid) || 0) > now) continue;
        const friendBrief = friend?.restaurant?.restaurant || {};
        const friendLevel = toNum(friendBrief.level);
        const friendCuisineId = toNum(friendBrief.cuisine_id);
        const emptyMark = studyEmptyAtLevel.get(hostGid);
        if (emptyMark && emptyMark.expiresAt > now && (friendLevel <= 0 || friendLevel <= emptyMark.level)) continue;
        if (!hasUnmasteredDishForCuisineLevel(friendCuisineId, friendLevel, myProficiencyByDish)) continue;

        if (probed >= MAX_STUDY_PROBE_PER_CYCLE || Date.now() >= sliceDeadline) {
            return { label: '', resumeAt: Math.max(Date.now() + 10_000, lastStudyActionAt + effectiveDelayMs) };
        }
        const waitMs = studyDelayRemainingMs(effectiveDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) {
            return { label: '', resumeAt: Date.now() + waitMs };
        }
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        probed++;
        studyCursorGid = hostGid;
        try {
            const dispatched = await withFriendRestaurant(hostGid, 0, async () => {
                const reply = await rpc('getStudyCandidates', { host_gid: hostGid, host_type: 0 });
                const candidates = (Array.isArray(reply?.candidates) ? reply.candidates : [])
                    .filter((row: any) => toNum(row.dish_id) > 0 && toNum(row.total_proficiency) < toNum(row.proficiency_cap))
                    .sort((a: any, b: any) => compareStudyCandidate(a, b, fastStudy));
                const candidate = candidates[0];
                if (!candidate) return null;
                await rpc('dispatchStudy', { host_gid: hostGid, dish_id: toNum(candidate.dish_id), host_type: 0 }, true);
                return candidate;
            });
            if (!dispatched) {
                studyEmptyAtLevel.set(hostGid, { level: friendLevel, expiresAt: Date.now() + emptyCooldownMs });
                continue;
            }
            studyEmptyAtLevel.delete(hostGid);
            const dish = cfg.getRestaurantDish(toNum(dispatched.dish_id));
            log('餐厅', `${fastStudy ? '极速偷师' : '开始偷师'} ${dish?.name || dispatched.dish_id}（${friend.name || hostGid}）`, { module: 'restaurant', event: 'restaurant_study', result: 'ok' });
            return { label: dish?.name || String(dispatched.dish_id) };
        } catch (error) {
            if (isBusyError(error)) {
                noteBusy('偷师');
                return { label: '' };
            }
            if (isStudyAlreadyDispatchedError(error)) {
                // 账号级已派驻中，换其他好友同样会被拒，本轮直接结束
                return { label: '' };
            }
            if (isStudyTuitionPendingError(error)) {
                blockFeature('study_tuition', '存在待缴学费的偷师记录（1054111），暂缓自动派遣偷师', 30);
                return { label: '' };
            }
            if (isStudyHostUnavailableError(error)) {
                studyBlocked.set(hostGid, Date.now() + 30 * 60_000);
                continue;
            }
            if (isNonMutualFriendError(error)) {
                studyBlocked.set(hostGid, Date.now() + 6 * 60 * 60_000);
                continue;
            }
            studyBlocked.set(hostGid, Date.now() + 10 * 60_000);
            noteError('偷师', error);
        }
    }
    return { label: '' };
}

function isFlowerLimitError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return /上限|已满|最多|今日|亲密度|次数不足|1000018/.test(text);
}

async function autoSendFlower(auto: any, studyDelayMs = 0, sliceDeadline = Date.now() + PATROL_SLICE_MS): Promise<{ count: number; resumeAt?: number }> {
    if (isFeatureBlocked('flower')) return { count: 0 };
    const rawTargets = Array.isArray(auto?.restaurant_flower_friend_gids) ? auto.restaurant_flower_friend_gids : [];
    const targets = rawTargets.map(toNum).filter((gid: number) => gid > 0);
    if (!targets.length) return { count: 0 };

    const today = getSystemDateKey();
    const now = Date.now();
    const pendingTargets = targets.filter((gid: number) =>
        flowerBlockedDate.get(gid) !== today && (flowerFriendBlocked.get(gid) || 0) <= now,
    );
    if (!pendingTargets.length) return { count: 0 };

    const usable = await service.getUsableItems();
    const flowers = FLOWER_ITEM_IDS
        .map(id => usable.find((item: any) => toNum(item?.itemId) === id && toNum(item?.count) > 0))
        .filter(Boolean)
        .map((item: any) => ({ ...item, count: toNum(item.count) }));
    if (!flowers.length) {
        blockFeature('flower', '餐厅仓库暂无可用鲜花道具（大麦/满堂红/彩蝶迎宾），暂停自动送花', 30);
        return { count: 0 };
    }

    let sent = 0;
    let visited = 0;
    let resumeAt: number | undefined;
    for (const hostGid of pendingTargets) {
        if (busyUntil > Date.now()) break;
        const flower = flowers.find((item: any) => item.count > 0);
        if (!flower) break;
        if (visited >= MAX_FRIEND_INTERACT_PER_CYCLE || Date.now() >= sliceDeadline) {
            resumeAt = Math.max(Date.now() + 10_000, lastStudyActionAt + studyDelayMs);
            break;
        }
        const waitMs = studyDelayRemainingMs(studyDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) {
            resumeAt = Date.now() + waitMs;
            break;
        }
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        visited++;
        try {
            await withFriendRestaurant(hostGid, 0, async () => {
                await execute('useItem', {
                    itemId: flower.itemId,
                    uid: flower.uid,
                    count: 1,
                    hostGid,
                    useConfigId: flower.useId || 0,
                });
            });
            flower.count -= 1;
            sent++;
            flowerFriendBlocked.set(hostGid, Date.now() + 10 * 60_000);
            const friendLabel = require('../friend/profile-cache').getFriendDisplayName(hostGid) || `好友 ${hostGid}`;
            log('餐厅', `自动送花：向「${friendLabel}」摆放 ${flower.name} ×1`, {
                module: 'restaurant',
                event: 'restaurant_send_flower',
                result: 'ok',
                hostGid,
                itemId: flower.itemId,
            });
        } catch (error) {
            if (isBusyError(error)) { noteBusy('自动送花'); break; }
            if (isFlowerLimitError(error)) {
                flowerBlockedDate.set(hostGid, today);
                const friendLabel = require('../friend/profile-cache').getFriendDisplayName(hostGid) || `好友 ${hostGid}`;
                log('餐厅', `自动送花：好友「${friendLabel}」今日亲密度或摆放已达上限，当日跳过避免浪费鲜花`, {
                    module: 'restaurant',
                    event: 'restaurant_send_flower',
                    result: 'skip',
                    hostGid,
                });
                continue;
            }
            if (isNonMutualFriendError(error)) {
                flowerFriendBlocked.set(hostGid, Date.now() + 6 * 60 * 60_000);
                continue;
            }
            if (isNotOpenError(error) || isLockedError(error)) {
                blockFeature('flower', '好友餐厅送花暂不可用，暂停自动送花', 30);
                break;
            }
            flowerFriendBlocked.set(hostGid, Date.now() + 30 * 60_000);
            noteError('自动送花', error);
        }
        if (studyDelayMs > MAX_IN_LOCK_DELAY_MS) {
            resumeAt = lastStudyActionAt + studyDelayMs;
            break;
        }
    }
    return { count: sent, resumeAt };
}

async function autoCleanTrash(restaurant: any, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('clean_trash')) return 0;
    const trashes = Array.isArray(restaurant?.social?.trashes) ? restaurant.social.trashes : [];
    const trashIds = trashes.map((row: any) => toNum(row?.trash_id)).filter((id: number) => id > 0);
    if (!trashIds.length) return 0;
    await waitOwnDelay(delayMs);
    try {
        // 自家餐厅 GetRestaurant 返回的 social.can_clean_trash 为好友视角字段，可能恒为 false，直接按 trashes 清理
        const reply = await execute('cleanTrash', { hostGid: 0, trashIds });
        const cleaned = reply && reply.cleaned_count !== undefined ? toNum(reply.cleaned_count) : trashIds.length;
        if (cleaned > 0) {
            log('餐厅', `自动打扫自家餐厅垃圾 ×${cleaned}`, { module: 'restaurant', event: 'restaurant_clean_trash', result: 'ok' });
            return cleaned;
        }
        // 服务端返回实际清理 0 时短冷却 10 分钟，避免无效垃圾 ID 每轮反复空扫
        featureBlockedUntil.set('clean_trash', Date.now() + 10 * 60_000);
        return 0;
    } catch (error) {
        if (isBusyError(error)) { noteBusy('打扫餐厅垃圾'); return 0; }
        if (isNotOpenError(error)) {
            blockFeature('clean_trash', '餐厅打扫垃圾暂未开启，暂停自动打扫', 10);
            return 0;
        }
        throw error;
    }
}

async function autoCleanSocial(restaurant: any, delayMs = 0): Promise<number> {
    const items = Array.isArray(restaurant?.social?.social_items) ? restaurant.social.social_items : [];
    const ids = items.map((row: any) => toNum(row?.instance_id)).filter((id: number) => id > 0);
    if (!ids.length) return 0;
    await waitOwnDelay(delayMs);
    const reply = await execute('cleanSocialItems', { instanceIds: ids });
    const cleaned = toNum(reply?.cleaned_count) || ids.length;
    log('餐厅', `自动清理餐厅社交物品 ×${cleaned}`, { module: 'restaurant', event: 'restaurant_clean_social', result: 'ok' });
    return cleaned;
}

/**
 * 按好友总人数动态计算餐厅好友互动冷却时长：
 * 每批处理 3 位好友、接力间隔约 15 秒，确保完整扫完一遍大好友列表前，列表前排好友不会提前解冻导致重复扫同一批人。
 */
function computeFriendInteractCooldownMs(friendCount: number, touched: boolean): number {
    const total = Math.max(1, Math.trunc(Number(friendCount) || 1));
    const fullSweepMs = Math.ceil(total / MAX_FRIEND_INTERACT_PER_CYCLE) * 15_000;
    if (touched) {
        return Math.max(20 * 60_000, Math.min(90 * 60_000, Math.ceil(fullSweepMs * 1.5)));
    }
    return Math.max(45 * 60_000, Math.min(120 * 60_000, Math.ceil(fullSweepMs * 2)));
}

async function autoFriendInteract(studyDelayMs = 0, sliceDeadline = Date.now() + PATROL_SLICE_MS): Promise<{ label: string; resumeAt?: number }> {
    if (isFeatureBlocked('friends')) return { label: '' };
    const friends = await service.getFriendsPlain();
    if (!friends.length) return { label: '' };
    const now = Date.now();
    const touchedCooldownMs = computeFriendInteractCooldownMs(friends.length, true);
    const emptyCooldownMs = computeFriendInteractCooldownMs(friends.length, false);
    const moochCooldownMs = Math.max(30 * 60_000, touchedCooldownMs);
    let startIndex = 0;
    if (friendInteractCursorGid > 0) {
        const cursorIndex = friends.findIndex((item: any) => toNum(item?.gid) === friendInteractCursorGid);
        if (cursorIndex >= 0) startIndex = (cursorIndex + 1) % friends.length;
    }
    let mooch = 0;
    let clean = 0;
    let visited = 0;
    let resumeAt: number | undefined;
    const touchedNames: string[] = [];
    for (let step = 0; step < friends.length; step++) {
        if (busyUntil > Date.now()) break;
        const friend = friends[(startIndex + step) % friends.length];
        const social = friend?.restaurant?.social;
        const gid = toNum(friend?.gid);
        if (!social || !gid) continue;
        if ((friendInteractBlocked.get(gid) || 0) > now) continue;
        const doMooch = !!social.can_mooch && !isFeatureBlocked('mooch') && (friendMoochBlocked.get(gid) || 0) <= now;
        const doClean = !!social.can_clean_trash;
        if (!doMooch && !doClean) continue;
        if (visited >= MAX_FRIEND_INTERACT_PER_CYCLE || Date.now() >= sliceDeadline) {
            // 达到本切片好友上限或时间片上限，立刻释放全局场景锁，让路给农牧场与前台
            resumeAt = Math.max(Date.now() + 10_000, lastStudyActionAt + studyDelayMs);
            break;
        }
        const waitMs = studyDelayRemainingMs(studyDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) {
            // 大延迟绝不在锁内 sleep，记录唤醒时刻后立刻退出释放锁
            resumeAt = Date.now() + waitMs;
            break;
        }
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        visited++;
        friendInteractCursorGid = gid;
        try {
            await withFriendRestaurant(gid, 0, async () => {
                let touched = false;
                if (doMooch) {
                    try {
                        await rpc('moochDish', { host_gid: gid }, true);
                        mooch++;
                        touched = true;
                        friendMoochBlocked.set(gid, Date.now() + moochCooldownMs);
                        await sleep(200);
                    } catch (moochErr) {
                        if (isMoochClosedError(moochErr)) {
                            blockFeature('mooch', '当前阶段暂不开放好友蹭饭，暂停自动蹭饭', 30);
                        } else if (isMoochEmptyError(moochErr)) {
                            friendMoochBlocked.set(gid, Date.now() + moochCooldownMs);
                        } else {
                            throw moochErr;
                        }
                    }
                }
                if (doClean) {
                    const view = await rpc('getRestaurantVisitorView', { host_gid: gid, host_type: 0 });
                    const trashes = view?.restaurant?.social?.trashes || [];
                    const trashIds = trashes.map((t: any) => toNum(t?.trash_id)).filter(Boolean);
                    if (trashIds.length > 0) {
                        const cleanReply = await rpc('cleanTrash', { host_gid: gid, trash_ids: trashIds }, true);
                        const cleanedCount = cleanReply && cleanReply.cleaned_count !== undefined
                            ? toNum(cleanReply.cleaned_count)
                            : trashIds.length;
                        if (cleanedCount > 0) {
                            clean++;
                            touched = true;
                            await sleep(200);
                        }
                    }
                    // 无论是否清到垃圾都记录按人数动态缩放的冷却，实际清 0 时采用更长冷却杜绝反复空扫
                    friendInteractBlocked.set(gid, Date.now() + (touched ? touchedCooldownMs : emptyCooldownMs));
                } else if (touched) {
                    friendInteractBlocked.set(gid, Date.now() + touchedCooldownMs);
                }
                if (touched) {
                    const label = String(friend?.remark || friend?.name || '').trim()
                        || require('../friend/profile-cache').getFriendDisplayName(gid)
                        || String(gid);
                    if (label) touchedNames.push(label);
                }
            });
        } catch (error) {
            if (isBusyError(error)) { noteBusy('好友餐厅互动'); break; }
            if (isNonMutualFriendError(error)) {
                friendInteractBlocked.set(gid, Date.now() + 6 * 60 * 60_000);
                continue;
            }
            if (isNotOpenError(error) || isLockedError(error)) {
                blockFeature('friends', '餐厅好友互动暂不可用，暂停好友餐厅互动');
                break;
            }
            friendInteractBlocked.set(gid, Date.now() + emptyCooldownMs);
            noteError('好友餐厅互动', error);
        }
        // 若配置的延迟超过锁内短停阈值，每完成 1 位好友立刻退出释放场景锁
        if (studyDelayMs > MAX_IN_LOCK_DELAY_MS) {
            resumeAt = lastStudyActionAt + studyDelayMs;
            break;
        }
    }
    if (!mooch && !clean) return { label: '', resumeAt };
    const parts: string[] = [];
    if (mooch) parts.push(`蹭饭 ${mooch}`);
    if (clean) parts.push(`帮清垃圾 ${clean}`);
    const text = parts.join('、');
    const nameHint = touchedNames.length ? `（${touchedNames.slice(0, 3).join('、')}）` : '';
    log('餐厅', `好友餐厅互动：${text}${nameHint}`, { module: 'restaurant', event: 'restaurant_friend_interact', result: 'ok' });
    return { label: text, resumeAt };
}

/**
 * 自动加速研发：仅对已在研发中且尚未完成的菜品生效，每次巡查最多使用 1 个加速道具；
 * 不主动发起新研发，道具不足或不可用时冷却 30 分钟。
 */
async function autoSpeedResearch(delayMs = 0): Promise<string> {
    if (isFeatureBlocked('speed_research')) return '';
    const overview = await service.getRecipeRaw();
    const rows = service.recipeList(overview);
    const now = Date.now();
    for (const row of rows) {
        if (toNum(row?.recipe_state) !== 4) continue;
        const dishId = toNum(row?.dish_id);
        if (!dishId || (blockedSpeedResearch.get(dishId) || 0) > now) continue;
        const endAt = toNum(row?.research_progress?.end_at_ms);
        if (!(endAt > now)) continue;
        try {
            await waitOwnDelay(delayMs);
            const reply = await spendFoodCoinByReceipt(`speed-research:${dishId}`,
                () => execute('speedUpResearch', { dishId, count: 1 }),
                (result: any) => toNum((Array.isArray(result?.costs) ? result.costs : []).find((c: any) => toNum(c?.id) === 1034)?.count));
            const name = cfg.getRestaurantDish(dishId)?.name || String(dishId);
            const costs = (Array.isArray(reply?.costs) ? reply.costs : [])
                .filter((c: any) => toNum(c?.count) > 0)
                .map((c: any) => `${cfg.getRestaurantItemName(toNum(c.id))}×${toNum(c.count)}`)
                .join('、');
            log('餐厅', `自动加速研发：${name}${costs ? `（消耗 ${costs}）` : ''}`, { module: 'restaurant', event: 'restaurant_speed_research', result: 'ok' });
            return name;
        } catch (error: any) {
            if (isBusyError(error)) { noteBusy('研发加速'); return ''; }
            blockedSpeedResearch.set(dishId, now + 30 * 60_000);
            const text = String(error?.message || error || '');
            if (text.includes('不足') || text.includes('未解锁') || text.includes('未开启') || text.includes('上限')) {
                blockFeature('speed_research', '研发加速道具不足或暂不可用，暂停自动加速研发', 30);
            } else {
                noteError('研发加速', error);
            }
            return '';
        }
    }
    return '';
}

/**
 * 自动应答员工信任检查：仅回应对方已发起、接收方尚未选择的检查，
 * 按服务端下发的 outcomes 收益表为接收方选择最优选项，并自动标记已读历史结果；不主动发起、不耗道具。
 */
async function autoTrustCheck(delayMs = 0): Promise<number> {
    if (isFeatureBlocked('trust_check') || isFeatureBlocked('staff')) return 0;
    let overview: any;
    try {
        overview = await execute('getEmployOverview');
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return 0; }
        throw error;
    }
    const active = Array.isArray(overview?.employee_state?.active) ? overview.employee_state.active : [];
    const nowSec = Math.floor(Date.now() / 1000);
    let handled = 0;
    for (const emp of active) {
        const employmentId = toNum(emp?.employment_id);
        if (!employmentId) continue;
        const checks = Array.isArray(emp?.trust_checks) ? emp.trust_checks : [];
        for (const check of checks) {
            const checkId = toNum(check?.check_id);
            if (!checkId) continue;
            if (check?.has_unread_result) {
                try { await execute('trustCheckMarkViewed', { employmentId, checkId }); } catch (error) { if (isBusyError(error)) throw error; }
            }
            const senderOption = toNum(check?.sender_option);
            const receiverOption = toNum(check?.receiver_option);
            if (!senderOption || receiverOption > 0) continue;
            const deadlineAt = toNum(check?.deadline_at);
            if (deadlineAt > 0 && deadlineAt <= nowSec) continue;
            const outcomes = Array.isArray(check?.outcomes) ? check.outcomes : [];
            let bestOption = 0;
            let bestScore = -Infinity;
            for (const outcome of outcomes) {
                if (toNum(outcome?.sender_option) !== senderOption) continue;
                const option = toNum(outcome?.receiver_option);
                if (option <= 0) continue;
                const result = outcome?.result || {};
                const win = toNum(result.receiver_win);
                const lose = toNum(result.receiver_lose);
                const score = (win - lose) * 1_000_000 + win;
                if (score > bestScore) { bestScore = score; bestOption = option; }
            }
            if (!bestOption) continue;
            try {
                await waitOwnDelay(delayMs);
                await execute('trustCheckDecide', { employmentId, checkId, option: bestOption });
                handled++;
                log('餐厅', `信任检查自动应答：选择选项 ${bestOption}`, { module: 'restaurant', event: 'restaurant_trust_check', result: 'ok' });
            } catch (error: any) {
                if (isBusyError(error)) throw error;
                noteError('信任检查应答', error);
            }
        }
    }
    return handled;
}

async function autoStaffClaim(delayMs = 0): Promise<number> {
    if (isFeatureBlocked('staff')) return 0;
    let reply: any;
    try {
        reply = await execute('getEmployOverview');
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return 0; }
        throw error;
    }
    let total = 0;
    // 兼职工资（ClaimWage）可能落在 active（在职中）或 history（已结束的雇佣）里。
    // `active + history` 两处都扫，status===2 且 employment_id>0。
    // 旧实现只扫 active，导致「已结束兼职的两份待领工资」永远领不到。
    const active = reply?.employee_state?.active || [];
    const history = reply?.employee_state?.history || [];
    const seen = new Set<number>();
    const wageIds: number[] = [];
    for (const row of [...active, ...history]) {
        const id = toNum(row?.employment_id);
        if (toNum(row?.status) === 2 && id > 0 && !seen.has(id)) {
            seen.add(id);
            wageIds.push(id);
        }
    }
    if (wageIds.length) {
        await waitOwnDelay(delayMs);
        await execute('claimWage', { employmentIds: wageIds });
        total += wageIds.length;
    }
    // 另外还有「雇佣结算奖励」（与工资是不同到账项，走 ClaimEmploymentReward）：
    // GetEmploymentRecords.records 中 claimed_at===0 且 claimable_rewards 非空者。
    // 旧实现完全没有自动领取这部分，面板「待领雇佣结算奖励」会一直堆积。
    let recordsReply: any = null;
    try {
        recordsReply = await execute('getEmploymentRecords');
    } catch (error) {
        if (isBusyError(error)) throw error;
        recordsReply = null;
    }
    const rewardIds: number[] = [];
    for (const rec of (recordsReply?.records || [])) {
        const id = toNum(rec?.employment_id);
        const claimedAt = toNum(rec?.claimed_at);
        const claimable = Array.isArray(rec?.claimable_rewards) ? rec.claimable_rewards : [];
        if (id > 0 && claimedAt === 0 && claimable.length > 0 && !rewardIds.includes(id))
            rewardIds.push(id);
    }
    if (rewardIds.length) {
        await waitOwnDelay(delayMs);
        await execute('claimEmploymentReward', { employmentIds: rewardIds });
        total += rewardIds.length;
    }
    return total;
}

// 岗位编号与服务端 / 前端面板一致：1 = 厨师，2 = 服务员，3 = 安保。
const STAFF_JOB_NAMES: Record<number, string> = { 1: '厨师', 2: '服务员', 3: '安保' };

/**
 * 服务端 StaffQuota.max === 0 表示该岗位（如服务员/厨师）无单岗硬上限，仅受总人数 max_staffs 限制；
 * 只有 max > 0（如安保 max=1）才受单岗配额限制。
 */
function getOpenJobs(overview: any, targets?: { 1: number; 2: number; 3: number } | null): number[] {
    const employer = overview?.employer_state || {};
    const staffs = Array.isArray(employer.staffs) ? employer.staffs : [];
    const maxStaffs = toNum(employer.max_staffs);
    if (maxStaffs > 0 && staffs.length >= maxStaffs) return [];
    const quotas = Array.isArray(employer.quotas) ? employer.quotas : [];
    const open: number[] = [];
    for (const job of [1, 2, 3]) {
        const quota = quotas.find((row: any) => toNum(row?.job) === job);
        const current = staffs.filter((row: any) => toNum(row?.job) === job).length;
        const max = quota ? toNum(quota.max) : 0;
        if (!quota || max === 0 || current < max) {
            // 按灶台数配比：厨师不超过灶台数、安保 1 人、服务员补足剩余名额
            if (targets && current >= targets[job as 1 | 2 | 3]) continue;
            open.push(job);
        }
    }
    return open;
}

function collectActiveBuffsByType(overview: any): Map<number, { grade: number; effectValue: number }> {
    const active = new Map<number, { grade: number; effectValue: number }>();
    const record = (buff: any) => {
        const type = toNum(buff?.type);
        if (type <= 0) return;
        const grade = Math.max(0, toNum(buff?.grade));
        const effectValue = Math.max(0, toNum(buff?.effect_value));
        const prev = active.get(type);
        if (!prev || grade > prev.grade || (grade === prev.grade && effectValue > prev.effectValue)) {
            active.set(type, { grade, effectValue });
        }
    };
    for (const b of Array.isArray(overview?.active_buffs) ? overview.active_buffs : []) record(b);
    for (const s of Array.isArray(overview?.employer_state?.staffs) ? overview.employer_state.staffs : []) {
        const job = toNum(s?.job);
        for (const b of Array.isArray(s?.buffs) ? s.buffs : []) {
            const scopeRole = toNum(b?.scope_role);
            const scopeKind = toNum(b?.scope_kind);
            if (scopeKind === 1 || scopeRole === 0 || scopeRole === job) record(b);
        }
    }
    return active;
}

function scoreCandidateForJob(
    candidate: any,
    job: number,
    activeBuffs?: Map<number, { grade: number; effectValue: number }>,
): { score: number; matchedSpecialty: boolean; bestGrade: number } {
    const workingJob = toNum(candidate?.working_job);
    const buffs = Array.isArray(candidate?.buffs) ? candidate.buffs : [];
    let matchedSpecialty = workingJob > 0 && workingJob === job;
    let bestGrade = 0;
    let newTypeBonus = 0;
    let gradeGainBonus = 0;
    let roleBuffBonus = 0;
    let fallbackBuffBonus = 0;

    for (const buff of buffs) {
        const type = toNum(buff?.type);
        const grade = Math.max(1, toNum(buff?.grade) || 1);
        const effect = Math.max(0, toNum(buff?.effect_value));
        const scopeRole = toNum(buff?.scope_role);
        const scopeKind = toNum(buff?.scope_kind);
        const isUniversal = scopeKind === 1 || scopeRole === 0;
        const isExactRole = !isUniversal && scopeRole === job;
        if (!isUniversal && !isExactRole) continue;

        if (grade > bestGrade) bestGrade = grade;
        if (isExactRole) matchedSpecialty = true;

        // 同类型增益在游戏内取最高值不叠加：优先能补新特长类型或提升现有最高品阶的候选人
        const existing = activeBuffs && type > 0 ? activeBuffs.get(type) : undefined;
        if (!existing) {
            newTypeBonus += 30_000;
            gradeGainBonus += grade * 12_000 + effect;
            if (isExactRole) roleBuffBonus += 25_000 + grade * 1000;
        } else if (grade > existing.grade) {
            gradeGainBonus += (grade - existing.grade) * 12_000 + effect;
            if (isExactRole) roleBuffBonus += 15_000 + (grade - existing.grade) * 800;
        } else if (grade === existing.grade && effect > existing.effectValue) {
            gradeGainBonus += 3000 + (effect - existing.effectValue);
        } else {
            // 已有同类型同阶/更高阶增益时仅保留微弱兜底分，避免压过能带来新增长的好友
            fallbackBuffBonus += grade * 150 + (isExactRole ? 500 : 0);
        }
    }

    const source = toNum(candidate?.target?.source) || 1;
    let score = 0;
    if (workingJob > 0) {
        score += workingJob === job ? 100_000 : -20_000;
    }
    if (matchedSpecialty) score += 20_000;
    score += newTypeBonus + gradeGainBonus + roleBuffBonus + fallbackBuffBonus;
    if (source === 2) score += 1000;
    return { score, matchedSpecialty, bestGrade };
}

function staffGradeOf(row: any): number {
    const buffs = Array.isArray(row?.buffs) ? row.buffs : [];
    let grade = 0;
    for (const buff of buffs) grade = Math.max(grade, toNum(buff?.grade));
    return grade;
}

function recordStaffBuffs(active: Map<number, { grade: number; effectValue: number }>, staff: any): void {
    const job = toNum(staff?.job);
    for (const buff of Array.isArray(staff?.buffs) ? staff.buffs : []) {
        const type = toNum(buff?.type);
        if (type <= 0) continue;
        const scopeRole = toNum(buff?.scope_role);
        const scopeKind = toNum(buff?.scope_kind);
        if (!(scopeKind === 1 || scopeRole === 0 || scopeRole === job)) continue;
        const grade = Math.max(0, toNum(buff?.grade));
        const effectValue = Math.max(0, toNum(buff?.effect_value));
        const prev = active.get(type);
        if (!prev || grade > prev.grade || (grade === prev.grade && effectValue > prev.effectValue)) {
            active.set(type, { grade, effectValue });
        }
    }
}

const HIRE_SHIFT_SEC: Record<string, number> = { '6': 21600, '12': 43200, '24': 86400 };
const HIRE_MAX_PER_ROUND = 6;

/**
 * 按班次时长策略挑选可负担的雇佣档位：
 * - auto：按候选人最高特长品阶匹配班次（3 级以上 24h、2 级 12h、其余 6h），不可负担时退回最便宜档；
 * - 指定 6/12/24：优先精确匹配该时长档，付不起时退回整体最便宜的可负担档。
 */
function pickHireTierForShift(candidate: any, balance: number, shiftMode: string, bestGrade: number): any {
    const costs = (Array.isArray(candidate?.hire_costs) ? candidate.hire_costs : [])
        .filter((row: any) => toNum(row?.tier_id) > 0 && toNum(row?.wage) >= 0)
        .sort((a: any, b: any) => toNum(a.hire_sec) - toNum(b.hire_sec) || toNum(a.wage) - toNum(b.wage));
    if (!costs.length) return null;
    const affordableIn = (pool: any[]): any => pool.find((row: any) =>
        toNum(row.wage) === 0 || balance < 0 || toNum(row.wage) <= balance) || null;
    const wantSec = shiftMode === 'auto'
        ? (bestGrade >= 3 ? 86400 : bestGrade >= 2 ? 43200 : 21600)
        : (HIRE_SHIFT_SEC[shiftMode] || 21600);
    const exact = affordableIn(costs.filter((row: any) => toNum(row.hire_sec) === wantSec));
    if (exact) return exact;
    return affordableIn(costs);
}

async function autoHire(delayMs = 0, restaurant: any = null): Promise<number> {
    if (isFeatureBlocked('staff')) return 0;
    let overview: any;
    try {
        overview = await execute('getEmployOverview');
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return 0; }
        throw error;
    }
    const auto: any = getAutomation();
    const roleTargets = restaurant ? computeHireRoleTargets(overview, restaurant) : null;
    const shiftMode = String(auto?.restaurant_hire_shift_hours || 'auto');
    const allowNoBuff = auto?.restaurant_hire_allow_no_buff === true;
    const replaceGrade = Number(auto?.restaurant_hire_replace_below_grade) || 0;

    // 模拟在岗名单：每雇佣一人就同步追加，让岗位配比与增益池实时更新，单轮最多补满 6 个空位。
    const staffs = Array.isArray(overview?.employer_state?.staffs)
        ? overview.employer_state.staffs.map((row: any) => ({ ...row }))
        : [];
    const simOverview = () => ({ ...overview, employer_state: { ...(overview?.employer_state || {}), staffs } });
    const openJobsNow = () => getOpenJobs(simOverview(), roleTargets);

    let balance = await service.getRestaurantItemBalance(1034).catch(() => -1);
    const activeBuffs = collectActiveBuffsByType(overview);

    let reply: any;
    try {
        reply = await execute('getStaffCandidates', {});
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return 0; }
        throw error;
    }

    const hiredFriendGids = new Set<number>(staffs.map((row: any) => toNum(row?.profile?.gid)).filter((gid: number) => gid > 0));
    const hiredCfgIds = new Set<number>(staffs.map((row: any) => toNum(row?.cfg_id)).filter((id: number) => id > 0));
    const candidates = Array.isArray(reply?.candidates) ? reply.candidates : [];

    interface HirePlan {
        candidate: any;
        job: number;
        tier: any;
        score: number;
        bestGrade: number;
        matchedSpecialty: boolean;
        source: number;
        targetId: number;
        cfgId: number;
    }

    const buildPlans = (): HirePlan[] => {
        const jobs = openJobsNow();
        const plans: HirePlan[] = [];
        for (const row of candidates) {
            if (toNum(row?.state) !== 1) continue;
            const source = toNum(row?.target?.source) || (toNum(row?.target?.gid) > 0 ? 2 : 1);
            const targetId = source === 2 ? toNum(row?.target?.gid) : 0;
            const cfgId = toNum(row?.cfg_id);
            if (source === 2) {
                if (!targetId || hiredFriendGids.has(targetId)) continue;
            } else if (source === 1) {
                if (!cfgId || hiredCfgIds.has(cfgId)) continue;
            } else {
                continue;
            }
            const workingJob = toNum(row?.working_job);
            const candidateJobs = source === 1 && workingJob > 0
                ? jobs.filter(job => job === workingJob)
                : jobs;
            for (const job of candidateJobs) {
                const evalRes = scoreCandidateForJob(row, job, activeBuffs);
                if (!allowNoBuff && evalRes.bestGrade === 0 && !evalRes.matchedSpecialty) continue;
                const tier = pickHireTierForShift(row, balance, shiftMode, evalRes.bestGrade);
                if (!tier) continue;
                plans.push({
                    candidate: row, job, tier,
                    score: evalRes.score, bestGrade: evalRes.bestGrade, matchedSpecialty: evalRes.matchedSpecialty,
                    source, targetId, cfgId,
                });
            }
        }
        plans.sort((a, b) => b.score - a.score || toNum(a.tier.wage) - toNum(b.tier.wage));
        return plans;
    };

    let hired = 0;
    while (hired < HIRE_MAX_PER_ROUND) {
        if (!openJobsNow().length) break;
        const plans = buildPlans();
        const best = plans[0];
        if (!best) break;
        const target = {
            source: best.source,
            target_id: best.targetId,
            tier_id: toNum(best.tier.tier_id),
            job: best.job,
            ark_token: '',
            cfg_id: best.cfgId,
        };
        await waitOwnDelay(delayMs);
        try {
            await spendFoodCoin(
                'hire:' + best.source + ':' + (best.targetId || best.cfgId) + ':' + best.job,
                Math.max(0, toNum(best.tier.wage)), balance,
                () => execute('hireStaff', { targets: [target] }),
            );
        } catch (error) {
            if (isSpendingBlockedError(error)) { noteSpendingBlock('雇佣', error); break; }
            throw error;
        }
        hired++;
        balance = balance < 0 ? balance : balance - Math.max(0, toNum(best.tier.wage));
        const name = String(best.candidate?.target?.name || (best.source === 2 ? ('好友 ' + best.targetId) : ('员工 #' + best.cfgId)));
        const shiftLabel = toNum(best.tier.hire_sec) > 0 ? ('、班次 ' + Math.round(toNum(best.tier.hire_sec) / 3600) + ' 小时') : '';
        log('餐厅', '自动雇佣 ' + name + ' 担任' + (STAFF_JOB_NAMES[best.job] || ('岗位' + best.job)) + '（品阶 ' + (best.bestGrade || 0) + shiftLabel + '）', {
            module: 'restaurant',
            event: 'restaurant_staff',
            result: 'ok',
        });
        if (best.source === 2) hiredFriendGids.add(best.targetId); else hiredCfgIds.add(best.cfgId);
        const hiredRow = {
            job: best.job,
            cfg_id: best.cfgId,
            employment_id: -hired,
            profile: { gid: best.source === 2 ? best.targetId : 0, name },
            buffs: Array.isArray(best.candidate?.buffs) ? best.candidate.buffs : [],
        };
        staffs.push(hiredRow);
        recordStaffBuffs(activeBuffs, hiredRow);
    }

    // 满员替换：开启阈值且本轮没有空位可补时，把品阶低于阈值的在岗员工替换为评分更高的候选人。
    if (replaceGrade > 0 && hired === 0 && !openJobsNow().length) {
        const weak = staffs
            .filter(row => toNum(row?.employment_id) > 0 && staffGradeOf(row) < replaceGrade)
            .sort((a, b) => staffGradeOf(a) - staffGradeOf(b));
        for (const victim of weak) {
            const job = toNum(victim?.job) as 1 | 2 | 3;
            if (job !== 1 && job !== 2 && job !== 3) continue;
            // 临时把目标员工移出在岗名单，重算该岗位空位与配比约束
            const index = staffs.indexOf(victim);
            staffs.splice(index, 1);
            if (!getOpenJobs(simOverview(), roleTargets).includes(job)) {
                staffs.splice(index, 0, victim);
                continue;
            }
            const plans = buildPlans().filter(plan => plan.job === job);
            const best = plans[0];
            if (!best || best.bestGrade <= staffGradeOf(victim)) {
                staffs.splice(index, 0, victim);
                continue;
            }
            let penaltyOk = true;
            try {
                const preview: any = await execute('previewDismissStaff', { employmentId: toNum(victim.employment_id) });
                if (toNum(preview?.penalty_bp) > 0) penaltyOk = false;
            } catch (error) {
                if (isBusyError(error)) { staffs.splice(index, 0, victim); noteBusy('替换员工'); break; }
                penaltyOk = false;
            }
            if (!penaltyOk) {
                staffs.splice(index, 0, victim);
                continue;
            }
            const target = {
                source: best.source,
                target_id: best.targetId,
                tier_id: toNum(best.tier.tier_id),
                job: best.job,
                ark_token: '',
                cfg_id: best.cfgId,
            };
            try {
                await waitOwnDelay(delayMs);
                await execute('dismissStaff', { employmentId: toNum(victim.employment_id) });
                await spendFoodCoin(
                    'hire:' + best.source + ':' + (best.targetId || best.cfgId) + ':' + best.job,
                    Math.max(0, toNum(best.tier.wage)), balance,
                    () => execute('hireStaff', { targets: [target] }),
                );
            } catch (error) {
                if (isSpendingBlockedError(error)) {
                    staffs.splice(index, 0, victim);
                    noteSpendingBlock('替换员工', error);
                    break;
                }
                staffs.splice(index, 0, victim);
                noteError('替换员工', error);
                break;
            }
            hired++;
            balance = balance < 0 ? balance : balance - Math.max(0, toNum(best.tier.wage));
            const name = String(best.candidate?.target?.name || (best.source === 2 ? ('好友 ' + best.targetId) : ('员工 #' + best.cfgId)));
            const oldName = String(victim?.profile?.name || ('员工 ' + toNum(victim.employment_id)));
            log('餐厅', '自动替换员工：' + oldName + '（品阶 ' + staffGradeOf(victim) + '）→ ' + name + '（品阶 ' + best.bestGrade + '）担任' + (STAFF_JOB_NAMES[best.job] || ('岗位' + best.job)), {
                module: 'restaurant',
                event: 'restaurant_staff',
                result: 'ok',
            });
            if (best.source === 2) hiredFriendGids.add(best.targetId); else hiredCfgIds.add(best.cfgId);
            staffs.push({
                job: best.job,
                cfg_id: best.cfgId,
                employment_id: -hired,
                profile: { gid: best.source === 2 ? best.targetId : 0, name },
                buffs: Array.isArray(best.candidate?.buffs) ? best.candidate.buffs : [],
            });
            break;
        }
    }

    return hired;
}

/**
 * 自动调整在岗员工岗位：按当前布局灶台数把厨师/安保/服务员调到目标配比（优先保留岗位特长对口者）。
 * 仅在换岗计划非空时提交 ChangeStaffJob；计划基于同一份员工概览快照，任一单失败即中止本轮。
 */
async function autoRebalanceStaff(delayMs = 0, restaurant: any = null): Promise<number> {
    if (isFeatureBlocked('staff') || !restaurant) return 0;
    let overview: any;
    try {
        overview = await execute('getEmployOverview');
    }
    catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动换岗'); return 0; }
        throw error;
    }
    const plans = planStaffRoleRebalance(overview, restaurant);
    if (!plans.length) return 0;
    let changed = 0;
    for (const plan of plans) {
        if (busyUntil > Date.now()) break;
        try {
            await waitOwnDelay(delayMs);
            await execute('changeStaffJob', { employmentId: plan.employmentId, job: plan.to });
            changed++;
            log('餐厅', `自动换岗：${plan.name} ${STAFF_JOB_NAMES[plan.from] || plan.from}→${STAFF_JOB_NAMES[plan.to] || plan.to}`, {
                module: 'restaurant',
                event: 'restaurant_staff',
                result: 'ok',
            });
        }
        catch (error) {
            if (isBusyError(error)) { noteBusy('员工换岗'); break; }
            if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动换岗'); break; }
            noteError('员工换岗', error);
            break;
        }
    }
    return changed;
}

function clampTakeoutBuyCount(value: unknown): number {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(20, n)) : 1;
}

/**
 * 自动购买餐厅外卖道具：
 * - 按用户货币开关分别放行「厨神券买小份 80041」与「钻石优先买大份无人机 80043 → 中份 80042 → 小份 80041」；
 * - 每个通道受每日限额（restaurant_auto_buy_takeout_count，1–20）约束；
 * - 余额不足/限购/已下架安静跳过，异常冷却 30 分钟。
 */
async function autoBuyTakeout(auto: any, delayMs = 0): Promise<string> {
    if (isFeatureBlocked('buy_takeout')) return '';
    const allowDiamond = auto?.restaurant_auto_buy_takeout_diamond === true;
    const allowVoucher = auto?.restaurant_auto_buy_takeout_voucher !== false;
    if (!allowDiamond && !allowVoucher) return '';

    const today = getSystemDateKey();
    if (takeoutBuyDate !== today) {
        takeoutBuyDate = today;
        takeoutBuyCounts = {};
    }
    const limitPerChannel = clampTakeoutBuyCount(auto?.restaurant_auto_buy_takeout_count);
    const targets: Array<{ key: string; label: string; slot: number; currency: number; itemIds: number[] }> = [];
    if (allowDiamond) {
        targets.push(
            { key: 'gift_diamond', label: '礼包商店钻石外卖', slot: TAKEOUT_MALL_SLOTS.gift, currency: TAKEOUT_CURRENCY_DIAMOND, itemIds: [80043, 80042, 80041] },
            { key: 'limited_diamond', label: '限时商店钻石外卖', slot: TAKEOUT_MALL_SLOTS.limited, currency: TAKEOUT_CURRENCY_DIAMOND, itemIds: [80043, 80042, 80041] },
        );
    }
    if (allowVoucher) {
        targets.push(
            { key: 'gift_voucher', label: '礼包商店厨神券外卖', slot: TAKEOUT_MALL_SLOTS.gift, currency: TAKEOUT_CURRENCY_VOUCHER, itemIds: [80041] },
        );
    }

    const slotGoods = new Map<number, any[]>();
    const bought: string[] = [];
    for (const target of targets) {
        if (busyUntil > Date.now()) break;
        const now = Date.now();
        if ((takeoutBuyBlockedUntil.get(target.key) || 0) > now) continue;
        if (limitPerChannel - (takeoutBuyCounts[target.key] || 0) <= 0) continue;

        let goods = slotGoods.get(target.slot);
        if (!goods) {
            try {
                const reply = await mall.getMallList(target.slot, false);
                goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
                slotGoods.set(target.slot, goods);
            } catch (error: any) {
                takeoutBuyBlockedUntil.set(target.key, now + 30 * 60_000);
                log('餐厅', `${target.label}读取商城失败：${error?.message || error}`, { module: 'restaurant', event: 'restaurant_buy_takeout', result: 'warn' });
                continue;
            }
        }
        const rankOf = (g: any) => {
            const rewards = Array.isArray(g?.reward_items) ? g.reward_items : [];
            const hit = rewards.find((r: any) => target.itemIds.includes(toNum(r?.id)));
            return hit ? target.itemIds.indexOf(toNum(hit.id)) : 99;
        };
        const candidates = goods.filter((g: any) => {
            if (!g || !toNum(g?.goods_id) || g.is_free || g.ad_only) return false;
            if (g.share?.share_only && toNum(g.share?.share_status) !== 2) return false;
            if (g.is_available === false) return false;
            if (toNum(g?.price?.id) !== target.currency || toNum(g?.price?.count) <= 0) return false;
            const limit = g?.purchase_limit;
            const limitCount = toNum(limit?.limit_count);
            if (limitCount > 0 && toNum(limit?.bought_count) >= limitCount) return false;
            const rewards = Array.isArray(g?.reward_items) ? g.reward_items : [];
            return rewards.some((r: any) => target.itemIds.includes(toNum(r?.id)));
        }).sort((a: any, b: any) => rankOf(a) - rankOf(b));
        if (!candidates.length) continue;

        let balance = await service.getRestaurantItemBalance(target.currency);
        let boughtHere = 0;
        for (const g of candidates) {
            const remainingQuota = limitPerChannel - (takeoutBuyCounts[target.key] || 0);
            if (remainingQuota <= 0) break;
            const priceCount = toNum(g?.price?.count);
            if (priceCount <= 0 || balance < priceCount) continue;
            const limit = g?.purchase_limit;
            const limitCount = toNum(limit?.limit_count);
            const limitLeft = limitCount > 0 ? limitCount - toNum(limit?.bought_count) : remainingQuota;
            const times = Math.min(remainingQuota, Math.max(0, limitLeft));
            for (let i = 0; i < times; i++) {
                try {
                    await waitOwnDelay(delayMs);
                    await execute('buyMallGoods', { goodsId: toNum(g.goods_id), count: 1 });
                    balance -= priceCount;
                    takeoutBuyCounts[target.key] = (takeoutBuyCounts[target.key] || 0) + 1;
                    boughtHere++;
                    const reward = (Array.isArray(g.reward_items) ? g.reward_items : []).find((r: any) => target.itemIds.includes(toNum(r?.id)));
                    bought.push(`${g.name || `商品 #${toNum(g.goods_id)}`}${reward && toNum(reward.count) > 1 ? `×${toNum(reward.count)}` : ''}`);
                } catch (error: any) {
                    if (isBusyError(error)) { noteBusy('购买外卖'); break; }
                    const text = String(error?.message || error || '');
                    if (/不足|限购|上限|下架|不可购买|已售/.test(text)) break;
                    takeoutBuyBlockedUntil.set(target.key, Date.now() + 30 * 60_000);
                    noteError('购买外卖', error);
                    break;
                }
                await sleep(300);
            }
            if (boughtHere > 0) break;
        }
    }
    if (!bought.length) return '';
    log('餐厅', `自动购买外卖：${bought.join('、')}`, { module: 'restaurant', event: 'restaurant_buy_takeout', result: 'ok' });
    return `购买外卖${bought.length}`;
}

/** 按大份无人机(80043) → 中份(80042) → 小份(80041) 优先使用，每次巡查每种最多使用 1 个，避免一次吞空库存。 */
async function autoUseTakeout(delayMs = 0): Promise<number> {
    const items = await service.getUsableItems();
    const takeouts = items
        .filter((usable: any) => usable.effect === '餐厅外卖' && toNum(usable.count) > 0)
        .sort((a: any, b: any) => {
            const ra = TAKEOUT_ITEM_IDS.indexOf(toNum(a.itemId));
            const rb = TAKEOUT_ITEM_IDS.indexOf(toNum(b.itemId));
            return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
        });
    let used = 0;
    for (const usable of takeouts.slice(0, 3)) {
        if (busyUntil > Date.now()) break;
        try {
            await waitOwnDelay(delayMs);
            await execute('useItem', { itemId: toNum(usable.itemId), uid: usable.uid, count: 1, useConfigId: usable.useId });
            used++;
            await sleep(250);
        } catch (error) {
            if (isBusyError(error)) { noteBusy('使用外卖道具'); break; }
            noteError('使用外卖道具', error);
            break;
        }
    }
    return used;
}

async function getItemBalance(itemId: number): Promise<number> {
    return service.getRestaurantItemBalance(itemId);
}

function conditionMet(cond: string | undefined, level: number, decorLevel: number): boolean {
    const parsed = cfg.parseRestaurantCondition(cond);
    return (!parsed.restaurantLevel || level >= parsed.restaurantLevel)
        && (!parsed.decorLevel || decorLevel >= parsed.decorLevel);
}

async function autoSkin(delayMs = 0): Promise<number> {
    if (isFeatureBlocked('build')) return 0;
    try {
        await waitOwnDelay(delayMs);
        const result = await execute('autoEquipBestSkins');
        const count = toNum(result?.updatedCount);
        if (count > 0) {
            log('餐厅', `自动装备最高分家具皮肤 ×${count}（+${toNum(result?.scoreGain)} 装修分）`, { module: 'restaurant', event: 'restaurant_skin', result: 'ok' });
        }
        return count;
    } catch (error) {
        if (isLockedError(error)) { blockFeature('build', '装修功能未解锁，暂停自动装修与换肤'); return 0; }
        throw error;
    }
}

async function autoBuild(restaurant: any, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('build')) return 0;
    if (!isFeatureBlocked('place_tables')) {
        try {
            await waitOwnDelay(delayMs);
            const placed = await execute('autoPlaceTables');
            const placedCount = toNum(placed?.placedCount);
            const movedCount = toNum(placed?.movedCount);
            if (placedCount > 0 || movedCount > 0) {
                const parts: string[] = [];
                if (placedCount > 0) parts.push(`自动摆放空闲功能家具 ×${placedCount}`);
                if (movedCount > 0) parts.push(`迁移门口桌椅 ×${movedCount}`);
                log('餐厅', parts.join('，'), { module: 'restaurant', event: 'restaurant_build', result: 'ok' });
                return placedCount + movedCount;
            }
            // 无空闲家具或无合法摆放格时冷却 60 分钟，避免每轮巡查反复试探 10 次 PreviewSaveLayout
            featureBlockedUntil.set('place_tables', Date.now() + 60 * 60_000);
        } catch (error) {
            if (isLockedError(error)) { blockFeature('build', '装修功能未解锁，暂停自动装修与换肤'); return 0; }
            if (isBusyError(error)) throw error;
            featureBlockedUntil.set('place_tables', Date.now() + 30 * 60_000);
        }
    }
    const level = toNum(restaurant?.profile?.level);
    const decorLevel = toNum(restaurant?.score?.decor_level);
    const balance = await getItemBalance(1034);
    const expansion = restaurant?.expansion || {};
    const nextExpansion = cfg.getRestaurantExpansion(toNum(expansion.count) + 1);
    if (nextExpansion && !isFeatureBlocked('expand') && conditionMet(nextExpansion.conds, level, decorLevel)) {
        const cost = cfg.parseRestaurantCosts(nextExpansion.items).find((row: any) => row.id === 1034)?.count || 0;
        if (cost <= balance) {
            const size = Math.max(1, toNum(nextExpansion.size) || 1);
            for (const cells of [{ xCells: size, yCells: 0 }, { xCells: 0, yCells: size }]) {
                try {
                    await waitOwnDelay(delayMs);
                    await spendFoodCoin(`expand:${toNum(expansion.count) + 1}:${size}`, cost, balance,
                        () => execute('expandLayout', cells));
                    featureBlockedUntil.delete('place_tables');
                    log('餐厅', `自动扩建餐厅 ×${size}`, { module: 'restaurant', event: 'restaurant_build', result: 'ok' });
                    return 1;
                } catch (error) {
                    if (isSpendingBlockedError(error)) { noteSpendingBlock('扩建', error); break; }
                    if (isBusyError(error)) throw error;
                    const text = String((error as any)?.message || error || '');
                    if (text.includes('1054429') || text.includes('扩建所需餐厅等级不足') || text.includes('等级不足') || isLockedError(error)) {
                        blockFeature('expand', '餐厅等级不足，暂停自动扩建', 60);
                        break;
                    }
                    if (isNotOpenError(error)) {
                        blockFeature('expand', '餐厅扩建暂未开放，暂停自动扩建', 60);
                        break;
                    }
                }
            }
        }
    }
    const furnitures = Array.isArray(restaurant?.layout?.furnitures) ? restaurant.layout.furnitures : [];
    for (const item of furnitures) {
        const config = cfg.getRestaurantFurniture(toNum(item.item_id));
        if (!config) continue;
        const currentLevel = toNum(item.level) || 1;
        const nextLevel = currentLevel + 1;
        if (!cfg.getRestaurantFurnitureLevel(config.furniture_type, nextLevel)) continue;
        const sameType = furnitures.filter((other: any) => cfg.getRestaurantFurniture(toNum(other.item_id))?.furniture_type === config.furniture_type);
        const upgraded = sameType.filter((other: any) => toNum(other.level) >= nextLevel).length;
        const needs = cfg.getRestaurantFurnitureUpgradeNeeds(config.furniture_type, nextLevel);
        const need = needs.find((row: any) => toNum(row.count) === upgraded + 1) || needs[upgraded] || needs[0];
        if (!need || !conditionMet(need.cond, level, decorLevel)) continue;
        const cost = cfg.parseRestaurantCosts(need.items_need).find((row: any) => row.id === 1034)?.count || 0;
        if (cost > balance) continue;
        try {
            await waitOwnDelay(delayMs);
            await spendFoodCoin(`furniture:${toNum(item.instance_id)}:${nextLevel}`, cost, balance,
                () => execute('upgradeFurniture', { instanceId: toNum(item.instance_id) }));
            log('餐厅', `自动升级家具 ${config.furniture_type} Lv.${currentLevel}→${nextLevel}`, { module: 'restaurant', event: 'restaurant_build', result: 'ok' });
            return 1;
        } catch (error) {
            if (isSpendingBlockedError(error)) { noteSpendingBlock('家具升级', error); return 0; }
            if (isLockedError(error)) { blockFeature('build', '装修功能未解锁，暂停自动装修与换肤'); return 0; }
            if (isBusyError(error)) throw error;
        }
    }
    return 0;
}

function collectOperateAwards(reply: any, subKey: 'task_claim' | 'task_tier_claim' | 'growth_fund_claim' | 'invite_gift_claim_all'): Array<{ id: number; name: string; count: number }> {
    const actionsMod = require('./actions');
    const normalize = typeof actionsMod.normalizeRestaurantRewards === 'function'
        ? actionsMod.normalizeRestaurantRewards
        : (() => []);
    return normalize([
        ...(Array.isArray(reply?.[subKey]?.awards) ? reply[subKey].awards : []),
        ...(Array.isArray(reply?.rewards) ? reply.rewards : []),
        ...(Array.isArray(reply?.items) ? reply.items : []),
    ]);
}

function formatRewardBrief(rewards: Array<{ id: number; name: string; count: number }>): string {
    return rewards.map((item) => `${item.name} ×${item.count.toLocaleString('zh-CN')}`).join('、');
}

async function claimGrowthFunds(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    const reply = await rpcActivity('List', 'ActivityListRequest', 'ActivityListReply', { game_scene_id: 3 });
    const funds = service.growthFundsFromReply(reply);
    let total = 0;
    const rawRewards: Array<{ id: number; name: string; count: number }> = [];
    for (const fund of funds) {
        const id = toNum(fund?.id);
        if (!id) continue;
        const claimedIds = new Set<number>();
        for (const tier of fund.tiers || []) {
            const tierId = toNum(tier?.tierId);
            if (!tierId || claimedIds.has(tierId) || tier?.claimable !== true) continue;
            claimedIds.add(tierId);
            try {
                const opReply = await rpcActivity('Operate', 'OperateRequest', 'OperateReply', {
                    id,
                    cmd: 76,
                    growth_fund_claim: { tier_id: tierId },
                });
                const rewards = collectOperateAwards(opReply, 'growth_fund_claim');
                if (rewards.length) rawRewards.push(...rewards);
                total++;
            } catch (error) {
                noteError('成长基金领奖', error);
            }
        }
    }
    const actionsMod = require('./actions');
    const merged = typeof actionsMod.normalizeRestaurantRewards === 'function' ? actionsMod.normalizeRestaurantRewards(rawRewards) : rawRewards;
    if (total > 0) {
        const text = formatRewardBrief(merged);
        log('餐厅', `领取爆单计划奖励 ×${total}${text ? ` → ${text}` : ''}`, { module: 'restaurant', event: 'restaurant_event', result: 'ok' });
        if (merged.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 领取爆单计划奖励', merged.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
    }
    return { claimed: total, rewards: merged };
}

async function claimInviteGifts(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    const reply = await rpcActivity('List', 'ActivityListRequest', 'ActivityListReply', { game_scene_id: 3 });
    const groups = service.flattenActivityGroups(reply?.activities || []);
    let total = 0;
    const rawRewards: Array<{ id: number; name: string; count: number }> = [];
    for (const group of groups) {
        const gift = group?.invite_gift;
        const id = toNum(group?.activity?.activity_id);
        if (!gift || !id) continue;
        const tierIds = (gift.tiers || [])
            .filter((tier: any) => toNum(tier?.status) === 1)
            .map((tier: any) => toNum(tier.tier_id))
            .filter(Boolean);
        if (!tierIds.length) continue;
        try {
            const opReply = await rpcActivity('Operate', 'OperateRequest', 'OperateReply', {
                id,
                cmd: 110,
                invite_gift_claim_all: { tier_ids: tierIds },
            });
            const rewards = collectOperateAwards(opReply, 'invite_gift_claim_all');
            if (rewards.length) rawRewards.push(...rewards);
            total += tierIds.length;
        } catch (error) {
            noteError('餐厅相聚领奖', error);
        }
    }
    const actionsMod = require('./actions');
    const merged = typeof actionsMod.normalizeRestaurantRewards === 'function' ? actionsMod.normalizeRestaurantRewards(rawRewards) : rawRewards;
    if (total > 0) {
        const text = formatRewardBrief(merged);
        log('餐厅', `领取餐厅相聚奖励 ×${total}${text ? ` → ${text}` : ''}`, { module: 'restaurant', event: 'restaurant_event', result: 'ok' });
        if (merged.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 领取餐厅相聚奖励', merged.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
    }
    return { claimed: total, rewards: merged };
}

async function claimEventsDetailed(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    let total = 0;
    let taskAndTierClaimed = 0;
    const taskAndTierRewards: Array<{ id: number; name: string; count: number }> = [];
    const allRewards: Array<{ id: number; name: string; count: number }> = [];
    const attempted = new Set<string>();
    for (let pass = 0; pass < 5; pass++) {
        const events = await service.getActivityTaskEvents();
        let claimed = 0;
        for (const event of events) {
            if (!event?.id) continue;
            for (const task of event.tasks || []) {
                if (toNum(task.status) !== 2) continue;
                const key = `${event.id}:task:${task.taskId}`;
                if (attempted.has(key)) continue;
                attempted.add(key);
                try {
                    const opReply = await executeActivity('Operate', { id: event.id, cmd: 82, task_claim: { task_id: task.taskId } });
                    const rewards = collectOperateAwards(opReply, 'task_claim');
                    if (rewards.length) {
                        taskAndTierRewards.push(...rewards);
                        allRewards.push(...rewards);
                    }
                    total++;
                    taskAndTierClaimed++;
                    claimed++;
                } catch (error) {
                    noteError('活动任务领奖', error);
                }
            }
            for (const tier of event.tiers || []) {
                if (toNum(tier.status) !== 2) continue;
                const key = `${event.id}:tier:${tier.tierId}`;
                if (attempted.has(key)) continue;
                attempted.add(key);
                try {
                    const opReply = await executeActivity('Operate', { id: event.id, cmd: 83, task_tier_claim: { tier_id: tier.tierId } });
                    const rewards = collectOperateAwards(opReply, 'task_tier_claim');
                    if (rewards.length) {
                        taskAndTierRewards.push(...rewards);
                        allRewards.push(...rewards);
                    }
                    total++;
                    taskAndTierClaimed++;
                    claimed++;
                } catch (error) {
                    noteError('活动档位领奖', error);
                }
            }
        }
        if (!claimed) break;
        await sleep(300);
    }
    const actionsMod = require('./actions');
    const normalize = typeof actionsMod.normalizeRestaurantRewards === 'function'
        ? actionsMod.normalizeRestaurantRewards
        : ((list: any[]) => list);
    if (taskAndTierClaimed > 0) {
        const mergedTaskRewards = normalize(taskAndTierRewards);
        const text = formatRewardBrief(mergedTaskRewards);
        log('餐厅', `领取餐厅活动任务与档位 ×${taskAndTierClaimed}${text ? ` → ${text}` : ''}`, { module: 'restaurant', event: 'restaurant_event', result: 'ok' });
        if (mergedTaskRewards.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 领取餐厅活动任务与档位', mergedTaskRewards.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
    }
    try {
        const gf = await claimGrowthFunds();
        total += gf.claimed;
        if (gf.rewards.length) allRewards.push(...gf.rewards);
    } catch (error) {
        noteError('成长基金领奖', error);
    }
    try {
        const ig = await claimInviteGifts();
        total += ig.claimed;
        if (ig.rewards.length) allRewards.push(...ig.rewards);
    } catch (error) {
        noteError('餐厅相聚领奖', error);
    }
    return { claimed: total, rewards: normalize(allRewards) };
}

async function claimEventsManual(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    try {
        return await claimEventsDetailed();
    } finally {
        const center = require('../activity-center');
        if (center && typeof center.invalidateSceneActivityCache === 'function') {
            center.invalidateSceneActivityCache(3);
        }
    }
}

async function claimEvents(): Promise<number> {
    const res = await claimEventsDetailed();
    return res.claimed;
}

async function run(): Promise<void> {
    const now = Date.now();
    if (busyUntil > now) return;
    const auto: any = getAutomation();
    const plan = getPatrolPlan(auto, now);
    const ownDue = plan.ownWork && now >= plan.ownAt;
    const friendDue = plan.friendWork && now >= plan.friendAt;
    if (!ownDue && !friendDue) return;

    if (ownDue) nextOwnCheckAt = now + getCheckIntervalMs(auto, false);
    if (friendDue) nextFriendCheckAt = now + getCheckIntervalMs(auto, true);
    lastRunAt = now;

    const ownDelayMs = getActionDelayMs(auto);
    const studyDelayMs = getStudyDelayMs(auto);
    const quietNonSpending = isOwnQuietNonSpending(auto, now);

    try {
        await inScene(async (sceneRestaurant) => {
            const sliceDeadline = Date.now() + PATROL_SLICE_MS;
            // 自有经营（上菜/结账、补货等）依赖实时 open_orders / dish_slots：
            // 场景登录快照未必携带实时订单，主动拉一次 GetRestaurant 取权威数据，
            // 避免「有顾客在桌但自动上菜始终识别不到」。
            let restaurant = sceneRestaurant;
            if (ownDue) {
                const fresh = await execute('getRestaurant').then((reply: any) => reply?.restaurant || null).catch(() => null);
                if (fresh) restaurant = fresh;
            } else if (!restaurant) {
                restaurant = await execute('getRestaurant').then((reply: any) => reply?.restaurant || null).catch(() => null);
            }
            if (!service.isRestaurantCreated(restaurant)) return;
            const actions: string[] = [];

            if (ownDue) {
                if (enabled('restaurant_auto_orders')) {
                    try { const n = await autoOrders(restaurant, ownDelayMs); if (n) actions.push(`上菜/结账${n}`); } catch (error) { noteError('上菜', error); }
                }
                if (busyUntil > Date.now()) return;
                if (enabled('restaurant_auto_shelf')) {
                    try { const n = await autoShelf(restaurant, auto, ownDelayMs); if (n) actions.push(`上架${n}`); } catch (error) { noteError('上架', error); }
                }
                if (busyUntil > Date.now()) return;
                if (enabled('restaurant_auto_restock')) {
                    try { const n = await autoRestock(restaurant, Number(auto?.restaurant_restock_threshold_percent) || 20, ownDelayMs); if (n) actions.push(`补货${n}`); } catch (error) { noteError('补货', error); }
                }
                if (enabled('restaurant_auto_clean_trash')) {
                    try { const n = await autoCleanTrash(restaurant, ownDelayMs); if (n) actions.push(`打扫垃圾${n}`); } catch (error) { noteError('打扫餐厅垃圾', error); }
                }
                if (enabled('restaurant_auto_clean_social')) {
                    try { const n = await autoCleanSocial(restaurant, ownDelayMs); if (n) actions.push(`清理社交${n}`); } catch (error) { noteError('清理社交物品', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_research')) {
                    try { const n = await autoResearch(restaurant, ownDelayMs); if (n) actions.push(`研发${n}`); } catch (error) { noteError('研发', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_speed_research')) {
                    try { const n = await autoSpeedResearch(ownDelayMs); if (n) actions.push(`加速研发${n}`); } catch (error) { noteError('研发加速', error); }
                }
                if (enabled('restaurant_auto_staff_claim')) {
                    try { const n = await autoStaffClaim(ownDelayMs); if (n) actions.push(`领工资${n}`); } catch (error) { noteError('员工工资', error); }
                }
                if (enabled('restaurant_auto_trust_check')) {
                    try { const n = await autoTrustCheck(ownDelayMs); if (n) actions.push(`信任应答${n}`); } catch (error) { noteError('信任检查应答', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_hire')) {
                    try { const n = await autoHire(ownDelayMs, restaurant); if (n) actions.push(`雇佣${n}`); } catch (error) { noteError('雇佣', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_rebalance_staff')) {
                    try { const n = await autoRebalanceStaff(ownDelayMs, restaurant); if (n) actions.push(`换岗${n}`); } catch (error) { noteError('员工换岗', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_buy_takeout')) {
                    try { const msg = await autoBuyTakeout(auto, ownDelayMs); if (msg) actions.push(msg); } catch (error) { noteError('购买外卖', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_use_takeout')) {
                    try { const n = await autoUseTakeout(ownDelayMs); if (n) actions.push(`使用外卖${n}`); } catch (error) { noteError('使用外卖', error); }
                }
                if (enabled('restaurant_event_claim')) {
                    try { const n = await claimEvents(); if (n) actions.push(`活动领奖${n}`); } catch (error) { noteError('活动领奖', error); }
                }
                if (enabled('restaurant_auto_tasks')) {
                    try { const n = await tasks.claimAll(); if (n) actions.push(`任务领奖${n}`); } catch (error) { noteError('任务领奖', error); }
                }
                if (enabled('restaurant_auto_daily_gift')) {
                    try { const n = await mall.claimDailyGift(); if (n) actions.push(`每日礼包${n}`); } catch (error) { noteError('每日礼包', error); }
                }
                if (enabled('restaurant_auto_share')) {
                    try { const n = await mall.claimRestaurantShareGift(); if (n) actions.push(`分享礼包${n}`); } catch (error) { noteError('分享礼包', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_build')) {
                    try { const n = await autoBuild(restaurant, ownDelayMs); if (n) actions.push(`装修推进${n}`); } catch (error) { noteError('自动装修', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_skin')) {
                    try { const n = await autoSkin(ownDelayMs); if (n) actions.push(`装备皮肤${n}`); } catch (error) { noteError('自动皮肤', error); }
                }
            }

            if (friendDue && busyUntil <= Date.now()) {
                let friendResumeAt = 0;
                if (Date.now() >= sliceDeadline) {
                    // 自家经营已消耗较多时间，将好友巡查顺延至下一短切片，先释放锁给农牧场与前台
                    friendResumeAt = Date.now() + 5000;
                } else {
                    if (enabled('restaurant_auto_study')) {
                        try {
                            const res = await autoStudy(studyDelayMs, sliceDeadline, enabled('restaurant_fast_study'));
                            if (res.label) actions.push(`偷师${res.label}`);
                            if (res.resumeAt) friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, res.resumeAt) : res.resumeAt;
                        } catch (error) { noteError('偷师', error); }
                    }
                    if (busyUntil <= Date.now() && !quietNonSpending && enabled('restaurant_auto_send_flower')) {
                        if (Date.now() >= sliceDeadline) {
                            const nextAt = Math.max(Date.now() + 5000, lastStudyActionAt + studyDelayMs);
                            friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, nextAt) : nextAt;
                        } else {
                            try {
                                const res = await autoSendFlower(auto, studyDelayMs, sliceDeadline);
                                if (res.count) actions.push(`送花${res.count}`);
                                if (res.resumeAt) friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, res.resumeAt) : res.resumeAt;
                            } catch (error) { noteError('自动送花', error); }
                        }
                    }
                    if (busyUntil <= Date.now() && enabled('restaurant_auto_friend_interact')) {
                        if (Date.now() >= sliceDeadline) {
                            const nextAt = Math.max(Date.now() + 5000, lastStudyActionAt + studyDelayMs);
                            friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, nextAt) : nextAt;
                        } else {
                            try {
                                const res = await autoFriendInteract(studyDelayMs, sliceDeadline);
                                if (res.label) actions.push(`好友互动(${res.label})`);
                                if (res.resumeAt) friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, res.resumeAt) : res.resumeAt;
                            } catch (error) { noteError('好友餐厅互动', error); }
                        }
                    }
                }
                if (friendResumeAt > 0) {
                    nextFriendCheckAt = Math.min(nextFriendCheckAt, friendResumeAt);
                }
            }

            if (actions.length) {
                if (typeof service.invalidateRestaurantCache === 'function') service.invalidateRestaurantCache();
                log('餐厅', `自动处理：${actions.join('，')}`, { module: 'restaurant', event: 'restaurant_auto', result: 'ok' });
            }
        });
    } catch (error: any) {
        if (error?.code === 'RESTAURANT_LOCKED') {
            const backoff = Date.now() + 30 * 60_000;
            if (ownDue) nextOwnCheckAt = backoff;
            if (friendDue) nextFriendCheckAt = backoff;
            return;
        }
        noteError('自动巡查', error);
    }
}

module.exports = {
    getRoutineState,
    resetSchedule,
    getPatrolStatus,
    nextRunAt,
    run,
    claimEvents,
    claimEventsManual,
    getCheckIntervalMs,
    compareStudyCandidate,
    computeFriendInteractCooldownMs,
    computeStudyEmptyCooldownMs,
    hasUnmasteredDishForCuisineLevel,
    countRestaurantStoves,
    orderRecipesForResearch,
    pickHireTierForShift,
    staffGradeOf,
    computeHireRoleTargets,
    planStaffRoleRebalance,
    collectActiveBuffsByType,
    scoreCandidateForJob,
    SWITCH_KEYS,
};
