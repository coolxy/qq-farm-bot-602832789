/**
 * 牧场托管策略模型（移植自 qq-farm-evolution `core/src/services/ranch-policy.js`）。
 *
 * evolution 的牧场操作台带一整套「槽位式」策略编辑器：每个动作一个槽位，
 * 槽位下再挂额度 / 目标 / 保留量等参数。本文件把它的策略模型与校验规则原样搬过来，
 * 元数据则从本地游戏配置派生（不引入 evolution 的 RanchManual.json）：
 * - animals   ← `gameConfig/ranch/MCAnimalConfig.json`（含 `cub_item_id` / `husbandry_type`）
 * - goods     ← `gameConfig/Goods.json` 里 `shop_id` 属于 {5,6} 的牧场商店条目
 * - facilities← `gameConfig/ranch/MCFacilityConfig.json` 里 RANCH_COOP / RANCH_SHED 两类设施
 *
 * 与 evolution 的差别只有一处：evolution 的 `facilities` 还含 8 条 `MODULE_TYPE_FEED_MACHINE`
 * （喂食机），本地游戏配置没有这个设施类型，因此 `addGrass`（往喂食机补牧草）
 * 在本地走的是「自己种牧草 / 买牧草种子」这条线，见 `projectPolicyToSwitches`。
 */
import animals from '../../gameConfig/ranch/MCAnimalConfig.json';
import mutations from '../../gameConfig/ranch/MCAnimalMutation.json';
import facilities from '../../gameConfig/ranch/MCFacilityConfig.json';
import goods from '../../gameConfig/Goods.json';

export {};

const MAX_ID = 9223372036854775807n;

/** evolution `market.CURRENCIES`：集市可用货币 → 每日上限字段。 */
export const MARKET_CURRENCIES: Record<string, string> = {
    '7002': 'marketDungLimit',
    '1007': 'marketTicketLimit',
    '1008': 'marketPineLimit',
};

export const STOCK_SHOP = '5';
export const FEED_SHOP = '6';
export const FEED_GOODS = '10001';
export const FEED_ITEM = '7001';
export const STOCK_CURRENCY = '1007';

function fail(message: string): never {
    throw Object.assign(new Error(message), { code: 'INVALID_ARGUMENT' });
}

/** evolution `ranch-model.positiveId`：非负十进制字符串且大于零。 */
export function positiveId(value: unknown, label = 'ID'): string {
    if (typeof value === 'number' && !Number.isSafeInteger(value))
        fail(`${label}必须是安全整数`);
    if (!['number', 'string', 'bigint'].includes(typeof value) || !/^\d+$/.test(String(value)))
        fail(`${label}必须是非负整数`);
    const number = BigInt(value as any);
    if (number > MAX_ID)
        fail(`${label}超出范围`);
    if (number === 0n)
        fail(`${label}必须大于零`);
    return number.toString();
}

/** evolution `ranch-model.ranchDay`：东八区自然日。 */
export function ranchDay(now: number = Date.now()): string {
    return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

// ── 元数据派生 ────────────────────────────────────────────────────────────────
const ranchAnimals = (animals as any[]).filter(row => row?.id);
const ranchFacilities = (facilities as any[]).filter(row =>
    row?.module_type === 'MODULE_TYPE_RANCH_COOP' || row?.module_type === 'MODULE_TYPE_RANCH_SHED');
const ranchGoods = (goods as any[]).filter(row => row?.id && [5, 6].includes(Number(row.shop_id)));

/** 巨型幼崽挂在 `MCAnimalMutation.json` 上，evolution 的 animals 里是内联字段。 */
const giantCubByAnimal = new Map<string, number>((mutations as any[])
    .filter(row => row?.animal_id && row?.giant_cub_item_id)
    .map(row => [String(row.animal_id), Number(row.giant_cub_item_id)]));

const housingType = (row: any): number => (row?.husbandry_type === '窝' ? 1 : 2);

/** evolution `ranch-policy.cubTypes`：幼崽物品 id → 栏舍类型（1=窝 / 2=棚）。 */
export const cubTypes: Record<string, number> = Object.fromEntries(
    ranchAnimals.flatMap((row: any) => {
        const giant = giantCubByAnimal.get(String(row.id));
        return [row.cub_item_id, giant]
            .filter(Boolean)
            .map(id => [String(id), housingType(row)]);
    }),
);

/** evolution `ranch-policy.targetTypes`：幼崽与商店商品的栏舍类型映射。 */
export const targetTypes: Record<string, Record<string, number>> = Object.freeze({
    cubs: Object.freeze({ ...cubTypes }),
    goods: Object.freeze(Object.fromEntries(
        ranchGoods
            .filter((row: any) => cubTypes[String(row.item_id)] !== undefined)
            .map((row: any) => [String(row.id), cubTypes[String(row.item_id)]]),
    )),
});

export const maxUpgradeLevel = Math.max(...ranchFacilities.map((row: any) => Number(row.level) || 0));

// ── 策略模型（逐字移植 evolution）─────────────────────────────────────────────
export const DEFAULT_POLICY = Object.freeze({
    enabled: false,
    harvest: true,
    produce: true,
    clean: true,
    tasks: true,
    growGrass: false,
    grassLow: 100,
    grassTarget: 300,
    grassMaxPlots: 4,
    grassSeedDailyGold: 0,
    smartFeed: false,
    smartFeedThreshold: 0,
    grassEnabled: false,
    grassDailyLimit: 0,
    grassReserve: 0,
    placeEnabled: false,
    cubId: '',
    ranchId: '',
    cubDailyLimit: 0,
    cubReserve: 0,
    buyEnabled: false,
    shopId: '5',
    goodsId: '',
    purchaseCount: 1,
    currencyId: '1007',
    currencyDailyLimit: 0,
    currencyReserve: 0,
    stockCoop: false,
    stockShed: false,
    useGiantCubs: false,
    buyMissingCubs: true,
    stockBudgetMode: 'live',
    eggSale: false,
    sellProducts: false,
    friendSteal: false,
    friendClean: false,
    mallGift: false,
    friendMosquito: false,
    mosquitoTarget: '',
    mosquitoDailyLimit: 0,
    marketEnabled: false,
    marketItemIds: Object.freeze([]) as readonly string[],
    marketPerItem: 1,
    marketDiscount: 80,
    marketDungLimit: 0,
    marketTicketLimit: 0,
    marketPineLimit: 0,
    upgradeEnabled: false,
    upgradeAdditional: Object.freeze([]) as readonly { facilityId: string; targetLevel: number }[],
    upgradeFacilityId: '',
    upgradeTargetLevel: 0,
    upgradeDailyLimit: 0,
    upgradeReserve: 0,
});

const upgradeSlot = { action: 'upgrade', key: 'upgradeEnabled', upgrade: true };

export const SLOTS = [
    { action: 'harvest', key: 'harvest' },
    { action: 'produce', key: 'produce' },
    { action: 'clean', key: 'clean' },
    { action: 'claimTasks', key: 'tasks', view: 'tasks' },
    { action: 'addGrass', key: 'grassEnabled' },
    { action: 'place', key: 'placeEnabled' },
    { action: 'buy', key: 'buyEnabled', view: 'shop' },
    { key: 'stockCoop', type: 1 },
    { key: 'stockShed', type: 2 },
    { key: 'smartFeed', feed: true },
    { action: 'sell', key: 'eggSale', view: 'tasks' },
    { action: 'sell', key: 'sellProducts', view: 'tasks' },
    { action: 'stealFriend', key: 'friendSteal', friend: true },
    { action: 'cleanFriend', key: 'friendClean', friend: true },
    { action: 'claimMallGift', key: 'mallGift', view: 'mallGift' },
    { action: 'placeMosquito', key: 'friendMosquito', friend: true },
    upgradeSlot,
    { action: 'exchange', key: 'marketEnabled', view: 'market' },
];

export const upgradeActions = new Set(['upgrade', 'completeUpgrade']);

const stockEnabled = (policy: any, type: number): boolean => (type === 1 ? policy.stockCoop : policy.stockShed);
const liveStock = (policy: any): boolean => policy.stockBudgetMode === 'live';
const fixedBuysFeed = (policy: any): boolean => policy.shopId === FEED_SHOP && policy.goodsId === FEED_GOODS;

function fixedTarget(policy: any, action: string): string {
    return action === 'place' ? policy.cubId : policy.goodsId;
}

function fixedOwnedByStock(policy: any, action: string): boolean {
    const type = targetTypes[action === 'place' ? 'cubs' : 'goods'][fixedTarget(policy, action)];
    return type !== undefined && stockEnabled(policy, type);
}

function fixedConfigured(policy: any, action: string): boolean {
    return action === 'place'
        ? Boolean(policy.cubId && policy.ranchId && policy.cubDailyLimit)
        : Boolean(policy.goodsId && policy.currencyDailyLimit);
}

/** evolution `ranch-policy.slotEnabled`：槽位是否真正可执行。 */
export function slotEnabled(policy: any, slot: any): boolean {
    if (!slot || (!policy[slot.key] && !(slot.feed && policy.growGrass)))
        return false;
    const { action } = slot;
    if (action === 'exchange')
        return policy.marketItemIds.length > 0 && Object.values(MARKET_CURRENCIES).some(key => policy[key] > 0);
    if (slot.upgrade)
        return Boolean(policy.upgradeFacilityId && policy.upgradeDailyLimit
            && policy.upgradeTargetLevel >= 2 && policy.upgradeTargetLevel <= maxUpgradeLevel);
    if ((policy.smartFeed || policy.growGrass) && (action === 'addGrass' || (action === 'buy' && fixedBuysFeed(policy))))
        return false;
    if (action === 'addGrass')
        return policy.grassDailyLimit > 0;
    return !['place', 'buy'].includes(action) || (!fixedOwnedByStock(policy, action) && fixedConfigured(policy, action));
}

export function actionSlot(action: string, index?: number): any {
    return index === undefined ? SLOTS.find(row => row.action === action) : SLOTS[index];
}

/** evolution `ranch-policy.isAutomaticActionEnabled`。 */
export function isAutomaticActionEnabled(policy: any, action: string, index?: number): boolean {
    const slot = actionSlot(action, index);
    return Boolean(policy.enabled) && slotEnabled(policy, slot)
        && (slot.upgrade ? upgradeActions.has(action)
            : slot.feed ? ['addGrass', 'buy'].includes(action) : slot.type ? ['place', 'buy'].includes(action) : slot.action === action);
}

export function upgradeTargets(policy: any): { facilityId: string; targetLevel: number }[] {
    return [
        { facilityId: policy.upgradeFacilityId, targetLevel: policy.upgradeTargetLevel },
        ...(policy.upgradeAdditional || []),
    ];
}

/**
 * 槽位式策略 → 本地扁平 `ranch_*` 开关的投影器。
 *
 * 本地执行器（`automation.ts`）只认 `RANCH_AUTOMATION_DEFAULTS` 里的扁平布尔开关，
 * 因此策略保存后需要落到这些开关上。映射原则：
 * - `enabled` 是总闸：关闭时把策略管辖的开关全部置 false。
 * - 策略里没有对应物、但本地已有的开关（`ranch_share` / `ranch_illustrated` /
 *   `ranch_stroke` / `ranch_activate_shed` / `ranch_fill_cans`）**不在此处改动**，
 *   保持用户在旧设置页里的选择，避免策略保存把它们悄悄关掉。
 * - 本地没有 `ranch_produce` 开关：游戏里「收获产物」会顺带续产，
 *   策略的 `produce` 因此不单独投影（见交接说明）。
 * - 牧草线：`growGrass` / `grassEnabled` / `smartFeed` 任一开启即 `ranch_grass`；
 *   `smartFeed` 或缺口补购时同样打开 `ranch_grass_buy`（买的还是牧场商店 6 的牧草）。
 * - 集市按货币拆开关：`marketEnabled` + 该货币上限 > 0 才打开对应 `ranch_market_organic_*`。
 */
export function projectPolicyToSwitches(policy: any): Record<string, boolean> {
    const p = { ...DEFAULT_POLICY, ...(policy || {}) } as any;
    const on = Boolean(p.enabled);
    if (!on) {
        return {
            ranch_harvest: false,
            ranch_buy: false,
            ranch_clean: false,
            ranch_task: false,
            ranch_sell: false,
            ranch_upgrade: false,
            ranch_grass: false,
            ranch_grass_buy: false,
            ranch_friend_steal: false,
            ranch_friend_clean: false,
            ranch_friend_mosquito: false,
            ranch_market_organic: false,
            ranch_market_organic_poop: false,
            ranch_market_organic_pinecone: false,
        };
    }
    const grass = Boolean(p.growGrass || p.grassEnabled || p.smartFeed);
    const marketByCurrency: Record<string, boolean> = {
        ranch_market_organic_poop: p.marketEnabled && p.marketDungLimit > 0,
        ranch_market_organic_pinecone: p.marketEnabled && p.marketPineLimit > 0,
    };
    const marketAny = p.marketEnabled && (p.marketDungLimit > 0 || p.marketTicketLimit > 0 || p.marketPineLimit > 0);
    return {
        ranch_harvest: Boolean(p.harvest),
        ranch_buy: Boolean(p.placeEnabled || p.buyEnabled || p.stockCoop || p.stockShed),
        ranch_clean: Boolean(p.clean),
        ranch_task: Boolean(p.tasks),
        ranch_sell: Boolean(p.eggSale || p.sellProducts),
        ranch_upgrade: Boolean(p.upgradeEnabled),
        ranch_grass: grass,
        ranch_grass_buy: Boolean(grass && (p.smartFeed || p.buyMissingCubs)),
        ranch_friend_steal: Boolean(p.friendSteal),
        ranch_friend_clean: Boolean(p.friendClean),
        ranch_friend_mosquito: Boolean(p.friendMosquito),
        ranch_market_organic: marketAny,
        ...marketByCurrency,
    };
}

/**
 * 反投影：扁平 `ranch_*` 开关 → 槽位策略。仅用于「设置页保存扁平开关后，
 * 让牧场页的槽位策略面板同步亮起」。原则：
 * - 只回写由扁平开关一一对应的布尔位，保留所有额度 / 目标 / 保留量等参数不动；
 * - `ranch_grass` 打开时若原本没有牧草来源，则补 `grassEnabled`（额度沿用现有，读档放宽不阻断）；
 * - `ranch_market_organic` 打开但各货币上限都为 0 时，给金券一个默认上限，避免开关亮着却不可执行；
 * - `enabled` 总闸：任一受管开关为 true 即打开，全关则视为关闭。
 * 返回 null 表示本次改动与策略无关（无需写回）。
 */
export function applySwitchesToPolicy(switches: Record<string, any>, current?: any): any | null {
    if (!switches || typeof switches !== 'object')
        return null;
    const managed = ['ranch_harvest', 'ranch_buy', 'ranch_clean', 'ranch_task', 'ranch_sell',
        'ranch_upgrade', 'ranch_grass', 'ranch_grass_buy', 'ranch_friend_steal', 'ranch_friend_clean',
        'ranch_friend_mosquito', 'ranch_market_organic', 'ranch_market_organic_poop',
        'ranch_market_organic_pinecone'];
    if (!managed.some(key => Object.prototype.hasOwnProperty.call(switches, key)))
        return null;
    const policy: any = { ...DEFAULT_POLICY, ...(current || {}) };
    const has = (key: string) => Object.prototype.hasOwnProperty.call(switches, key);
    const val = (key: string) => switches[key] === true;

    if (has('ranch_harvest')) policy.harvest = val('ranch_harvest');
    if (has('ranch_clean')) policy.clean = val('ranch_clean');
    if (has('ranch_task')) policy.tasks = val('ranch_task');
    if (has('ranch_buy')) {
        // 放养 / 购买 / 补栏任一来源；只翻总闸，交给已有的目标与额度参数决定是否可执行。
        if (val('ranch_buy')) {
            policy.placeEnabled = true;
            policy.buyEnabled = true;
        }
        else {
            policy.placeEnabled = false;
            policy.buyEnabled = false;
            policy.stockCoop = false;
            policy.stockShed = false;
        }
    }
    if (has('ranch_sell')) {
        policy.eggSale = val('ranch_sell');
        policy.sellProducts = val('ranch_sell');
    }
    if (has('ranch_upgrade'))
        policy.upgradeEnabled = val('ranch_upgrade');
    if (has('ranch_grass') || has('ranch_grass_buy')) {
        const grassOn = has('ranch_grass') ? val('ranch_grass') : policy.growGrass;
        if (grassOn) {
            if (!policy.growGrass && !policy.grassEnabled) policy.grassEnabled = true;
            if (has('ranch_grass_buy') && val('ranch_grass_buy')) policy.buyMissingCubs = true;
        }
        else {
            policy.growGrass = false;
            policy.grassEnabled = false;
            policy.smartFeed = false;
        }
    }
    if (has('ranch_friend_steal')) policy.friendSteal = val('ranch_friend_steal');
    if (has('ranch_friend_clean')) policy.friendClean = val('ranch_friend_clean');
    if (has('ranch_friend_mosquito')) policy.friendMosquito = val('ranch_friend_mosquito');
    if (has('ranch_market_organic') || has('ranch_market_organic_poop') || has('ranch_market_organic_pinecone')) {
        const anyOn = (has('ranch_market_organic') && val('ranch_market_organic'))
            || (has('ranch_market_organic_poop') && val('ranch_market_organic_poop'))
            || (has('ranch_market_organic_pinecone') && val('ranch_market_organic_pinecone'));
        policy.marketEnabled = anyOn;
        if (has('ranch_market_organic_poop')) policy.marketDungLimit = val('ranch_market_organic_poop') ? (policy.marketDungLimit || 1) : 0;
        if (has('ranch_market_organic_pinecone')) policy.marketPineLimit = val('ranch_market_organic_pinecone') ? (policy.marketPineLimit || 1) : 0;
        if (anyOn && policy.marketDungLimit <= 0 && policy.marketTicketLimit <= 0 && policy.marketPineLimit <= 0)
            policy.marketTicketLimit = 1;
    }
    // 总闸：受管开关里有任何一个亮着就视为开启；全关则关闭。
    policy.enabled = managed.some(key => val(key));
    return policy;
}

/**
 * 自动动作的「今日已用额度」记账键（与 evolution `usage` 键完全一致）。
 * `slot` 为 feed 槽位时前缀 `smartFeed:`。
 */
export function usageKey(action: string, costId: string, feedSlot = false): string {
    return `${feedSlot ? 'smartFeed:' : ''}${action}:${costId}`;
}

/** evolution `ranch-policy.remaining`：按动作读对应日额度的剩余量。 */
export function remainingBudget(policy: any, usage: Record<string, string>, action: string, targetId: string): bigint {
    // 升级 / 蚊子是「每人每天一份」的额度，与放养 / 花费 / 牧草同属 usage 记账体系。
    if (action === 'upgrade')
        return Math.max(0, Number(policy.upgradeDailyLimit || 0) - Number(usage['upgrade:1007'] || 0)) > 0 ? 1n : 0n;
    if (action === 'placeMosquito')
        return Math.max(0, Number(policy.mosquitoDailyLimit || 0) - Number(usage.mosquito || 0)) > 0 ? 1n : 0n;
    if (action === 'exchange') {
        // 集市按货币记额度：usage 键是 `exchange:<currencyId>`，上限是 policy[marketXxxLimit]。
        const limit = BigInt(policy[MARKET_CURRENCIES[String(targetId)] as string] || 0);
        const used = BigInt(usage[`exchange:${targetId}`] || 0);
        return limit > used ? limit - used : 0n;
    }
    const limitKey = ({ addGrass: 'grassDailyLimit', place: 'cubDailyLimit', buy: 'currencyDailyLimit' } as Record<string, string>)[action];
    if (!limitKey)
        return 0n;
    const used = action === 'place' && (policy.stockCoop || policy.stockShed)
        ? Object.entries(usage).filter(([key]) => key.startsWith('place:')).reduce((total, [, count]) => total + BigInt(count), 0n)
        : BigInt(usage[`${action}:${targetId}`] || 0);
    const limit = BigInt(policy[limitKey] || 0);
    return limit > used ? limit - used : 0n;
}

/**
 * evolution `ranch-policy.normalizePolicy`：逐字段校验并补齐默认值。
 * `fromStorage` 为 true 时放宽「必须配好额度」的硬性要求（读档不阻断）。
 */
export function normalizePolicy(value: any, { previous, fromStorage = false }: { previous?: any; fromStorage?: boolean } = {}): any {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        fail('牧场自动化设置无效');
    const result: any = { ...DEFAULT_POLICY };
    for (const key of Object.keys(result)) {
        if (value[key] === undefined)
            continue;
        if (key === 'upgradeAdditional') {
            if (!Array.isArray(value[key]) || value[key].length > 15)
                fail('最多选择 16 座升级设施');
            result[key] = value[key].map((row: any) => {
                if (!Number.isInteger(row?.targetLevel) || row.targetLevel < 2 || row.targetLevel > maxUpgradeLevel)
                    fail('请为每座设施选择有效目标等级');
                return { facilityId: positiveId(row.facilityId), targetLevel: row.targetLevel };
            });
        }
        else if (key === 'marketItemIds') {
            if (!Array.isArray(value[key]) || value[key].length > 50)
                fail('请选择最多 50 种集市物品');
            result[key] = [...new Set(value[key].map((id: any) => positiveId(id)))];
        }
        else if (key === 'stockBudgetMode') {
            if (!['live', 'manual'].includes(value[key]))
                fail('补齐额度模式无效');
            result[key] = value[key];
        }
        else if (typeof result[key] === 'boolean') {
            if (typeof value[key] !== 'boolean')
                fail('自动化开关无效');
            result[key] = value[key];
        }
        else if (typeof result[key] === 'number') {
            if (key === 'smartFeedThreshold' && !Number.isSafeInteger(value[key]))
                fail('智能供草的补草阈值必须为非负整数');
            const n = Number(value[key]);
            if (!Number.isSafeInteger(n) || n < 0 || n > 1000000000)
                fail('自动化数量或额度无效');
            result[key] = n;
        }
        else {
            result[key] = value[key] === '' ? '' : positiveId(value[key]);
        }
    }
    if (result.friendMosquito && (!result.mosquitoTarget || !Number.isInteger(value.mosquitoDailyLimit)
        || result.mosquitoDailyLimit < 1 || result.mosquitoDailyLimit > 3))
        fail('请指定牧场好友，并设置每天放蚊子 1 至 3 次');
    const upgrades = upgradeTargets(result);
    if (new Set(upgrades.map(row => row.facilityId)).size !== upgrades.length)
        fail('同一设施只能选择一次');
    if (result.upgradeEnabled && (!slotEnabled(result, upgradeSlot)
        || !['upgradeTargetLevel', 'upgradeDailyLimit', 'upgradeReserve'].every(key => Number.isInteger(value[key])))) {
        if (!fromStorage)
            fail('请指定已建设施、目标等级、每日升级金券上限和金券保留量');
        result.upgradeEnabled = false;
    }
    if (result.growGrass && (result.grassLow < 1 || result.grassTarget <= result.grassLow
        || result.grassMaxPlots < 1 || result.grassMaxPlots > 99))
        fail('自种牧草需要正数起种量、较高的停止量，以及 1 至 99 块的在田上限');
    if (result.marketDiscount < 1 || result.marketDiscount > 100 || result.marketPerItem < 1 || result.marketPerItem > 99)
        fail('集市折扣应在 0.1 至 10 折之间，每种每轮 1 至 99 份');
    if (result.marketEnabled && (!result.marketItemIds.length || !Object.values(MARKET_CURRENCIES).some(key => result[key] > 0)))
        fail('请选择集市物品，并设置至少一种货币的每日上限');
    if (result.purchaseCount < 1 || result.purchaseCount > 99)
        fail('购买数量应为1至99');
    if (!['5', '6'].includes(result.shopId) || !['1007', '1002', '1005', '1008', '7002'].includes(result.currencyId))
        fail('牧场商店或货币无效');
    const parkedGrass = previous?.grassEnabled && !previous.grassDailyLimit;
    if (result.grassEnabled && !result.smartFeed && !result.growGrass && !result.grassDailyLimit && !parkedGrass && !fromStorage)
        fail('请设置每日补草上限');
    if (!fromStorage) {
        for (const [action, enabled, message] of [
            ['place', 'placeEnabled', '请设置放养目标和每日上限'],
            ['buy', 'buyEnabled', '请设置购买商品和每日费用上限'],
        ] as const) {
            if (!result[enabled] || fixedOwnedByStock(result, action) || fixedConfigured(result, action)
                || ((result.smartFeed || result.growGrass) && action === 'buy' && fixedBuysFeed(result)))
                continue;
            // A saved rule may leave stock ownership before its budget is configured.
            // Preserve the selection but let slotEnabled keep the rule inactive.
            const parked = previous?.[enabled] && !fixedConfigured(previous, action)
                && fixedTarget(previous, action) === fixedTarget(result, action);
            if (!parked)
                fail(message);
        }
    }
    if (result.stockCoop || result.stockShed) {
        // Previously saved stock policies retain their caps and purchase authorization.
        if (value.stockBudgetMode === undefined) {
            result.stockBudgetMode = 'manual';
            if (value.buyMissingCubs === undefined)
                result.buyMissingCubs = false;
        }
        if (!liveStock(result)) {
            if (!result.cubDailyLimit)
                fail('按栏舍补齐需要设置每日放养上限');
            if (result.buyMissingCubs && !result.currencyDailyLimit)
                fail('缺口补购需要设置每日花费上限');
        }
    }
    return result;
}

module.exports = {
    MARKET_CURRENCIES,
    STOCK_SHOP,
    FEED_SHOP,
    FEED_GOODS,
    FEED_ITEM,
    STOCK_CURRENCY,
    DEFAULT_POLICY,
    SLOTS,
    upgradeActions,
    maxUpgradeLevel,
    cubTypes,
    targetTypes,
    positiveId,
    ranchDay,
    slotEnabled,
    actionSlot,
    isAutomaticActionEnabled,
    upgradeTargets,
    normalizePolicy,
    projectPolicyToSwitches,
    applySwitchesToPolicy,
    usageKey,
    remainingBudget,
    ranchAnimals,
    ranchFacilities,
    ranchGoods,
};
