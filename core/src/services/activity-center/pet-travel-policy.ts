/**
 * 宠物游历托管策略（evolution `pet-travel-access.js` + `pet-travel.js` 的 validPolicy / authorize / configure 等价物）。
 *
 * 职责：
 * 1. 策略字段的形状校验（validPolicy）与列表/布尔开关的授权确认（authorize）。
 * 2. 把 evolution 策略**投影**为本地扁平自动化开关（`travel_auto_*`），
 *    让本地 `travel-auto.ts` 执行器继续只读扁平开关就能按托管策略运行。
 *
 * 不走 worker：策略原文存在账号配置 `AccountConfig.petTravelPolicy`，
 * 与扁平开关组并列（与牧场 `ranchPolicy` 范式一致）。
 */
export {};

const crypto = require('node:crypto');

export interface PetTravelCatalog {
    foods?: Array<{ food_id?: unknown }>;
    toys?: Array<{ toy_id?: unknown }>;
    cities?: Array<{ city_id?: unknown; name?: unknown; food_list?: unknown }>;
    collections?: any[];
    collection_rewards?: any[];
    levels?: any[];
    skills?: any[];
    cards?: any[];
    item_names?: Record<string, string>;
    card_chip?: any;
    [key: string]: any;
}

/** 同游 / 明信片相关的布尔开关（不含 dailyFragments）。 */
const FLAGS = ['autoInvite', 'autoJoin', 'buyJoinFood', 'autoReceive', 'autoGive', 'autoAsk', 'autoDecline', 'autoMark'] as const;
/** `null` 代表不限制（沿用 evolution 原语义）；空数组代表谁都不处理。 */
const LISTS = ['inviteList', 'joinList'] as const;

const ACCESS_DEFAULTS: Record<string, any> = {
    autoInvite: false,
    autoJoin: false,
    buyJoinFood: false,
    autoReceive: false,
    autoGive: false,
    autoAsk: false,
    autoDecline: false,
    autoMark: false,
    dailyFragments: 0,
};

export const DEFAULT_PET_TRAVEL_POLICY: Record<string, any> = {
    ...ACCESS_DEFAULTS,
    smart: false,
    dailyGold: 60000,
    autoClaim: false,
    autoRewards: false,
    autoDepart: false,
    dogId: 0,
    foodId: 0,
    toyId: 0,
    count: 1,
};

function isInt(value: unknown, min: number = -Number.MAX_SAFE_INTEGER, max: number = Number.MAX_SAFE_INTEGER): boolean {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function validList(list: unknown): boolean {
    if (list == null) return true;
    if (!Array.isArray(list) || list.length > 1000) return false;
    if (new Set(list).size !== list.length) return false;
    return list.every(key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key));
}

/** evolution `access.valid`：列表 / 开关 / 碎片上限的形状校验。 */
export function validAccessPolicy(p: any): boolean {
    if (!p || typeof p !== 'object') return false;
    if (!LISTS.every(key => validList(p[key]))) return false;
    if (!FLAGS.every(key => p[key] === undefined || typeof p[key] === 'boolean')) return false;
    if (p.dailyFragments !== undefined && !isInt(p.dailyFragments, 0, 1_000_000)) return false;
    return true;
}

/** evolution `pet-travel.js` 的 validPolicy：整份策略的完整校验。 */
export function validPolicy(p: any, catalog?: PetTravelCatalog): boolean {
    if (!p || typeof p !== 'object') return false;
    if (typeof p.smart !== 'boolean' || !isInt(p.dailyGold, 0, 1_000_000)) return false;
    if (!validAccessPolicy(p)) return false;
    if (p.autoRewards !== undefined && typeof p.autoRewards !== 'boolean') return false;
    if (typeof p.autoDepart !== 'boolean' || typeof p.autoClaim !== 'boolean') return false;
    if (!isInt(p.dogId)) return false;
    const foods = Array.isArray(catalog?.foods) ? catalog!.foods : [];
    const toys = Array.isArray(catalog?.toys) ? catalog!.toys : [];
    if (p.foodId !== 0 && !foods.some((row: any) => Number(row?.food_id) === Number(p.foodId))) return false;
    if (p.toyId !== 0 && !toys.some((row: any) => Number(row?.toy_id) === Number(p.toyId))) return false;
    if (!isInt(p.count, 1, 9)) return false;
    return true;
}

export function cardsEnabled(p: any): boolean {
    return Boolean(p.autoReceive || p.autoGive || p.autoAsk || p.autoDecline || p.autoMark || p.dailyFragments > 0);
}

/** 旧版「只接受同游」设置不会自动获得智能托管预算的消费权限。 */
export function canFundJoin(p: any): boolean {
    return Boolean(p.autoJoin && (p.smart || (!p.autoDepart && p.buyJoinFood)) && p.dailyGold > 0);
}

export function isActive(p: any): boolean {
    return Boolean(cardsEnabled(p) || p.autoInvite || p.autoJoin);
}

export function hasAutomation(p: any): boolean {
    return Boolean(isActive(p) || p.smart || p.autoClaim || p.autoDepart || p.autoRewards === true);
}

function fingerprint(data: unknown): string {
    return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

/** 好友隐私键：`sha256(JSON.stringify(['party', owner, gid]))`。 */
export function contactKey(owner: unknown, gid: unknown): string {
    return fingerprint(['party', String(owner ?? ''), String(gid ?? '')]);
}

/** evolution `access.authorize`：启用同游 / 明信片 / 碎片消耗前要求面板显式确认。 */
export function authorize(before: any, policy: any, request: any): void {
    const prev = before && typeof before === 'object' ? before : {};
    const next = policy && typeof policy === 'object' ? policy : {};
    const targetsChanged = LISTS.some((key, index) => {
        const flag = index ? 'autoJoin' : 'autoInvite';
        return Boolean(next[flag]) && next[key] !== undefined
            && JSON.stringify(prev[key] ?? null) !== JSON.stringify(next[key]);
    });
    const newFlags = FLAGS.some(key => Boolean(next[key]) && !prev[key]);
    if ((targetsChanged || newFlags) && request?.acceptSocial !== true)
        throw invalid('请先确认本次启用的同游、明信片操作');
    if (Number(next.dailyFragments || 0) > Number(prev.dailyFragments || 0) && request?.acceptFragments !== true)
        throw invalid('请确认每天可自动消耗的碎片上限');
}

export function invalid(message: string): Error {
    return Object.assign(new Error(message), { code: 'PET_TRAVEL_INVALID' });
}

/**
 * 把面板提交的 policy 归一成存档策略（对应 evolution `configure` 里的字段折叠）：
 * 缺省值用 defaultPolicy 补齐，列表沿用旧值，autoRewards 只认布尔 true，
 * smart 为 true 时强制打开 autoClaim / autoDepart。
 *
 * 列表沿用规则：`null` 必须显式给出或从旧策略继承；旧策略为 `undefined` 时保持不写键。
 */
export function normalizePolicyInput(input: any, before: any): Record<string, any> {
    const prev = before && typeof before === 'object' ? before : {};
    const src = input && typeof input === 'object' ? input : {};
    const policy: Record<string, any> = {};
    for (const key of Object.keys(DEFAULT_PET_TRAVEL_POLICY)) {
        const value = src[key];
        policy[key] = value === undefined || value === null
            ? (DEFAULT_PET_TRAVEL_POLICY[key] ?? (key === 'count' ? 1 : 0))
            : value;
    }
    for (const key of LISTS) {
        if (src[key] !== undefined || prev[key] !== undefined)
            policy[key] = src[key] === undefined ? prev[key] : src[key];
    }
    // 布尔开关一律是布尔：字符串 "false" 之类不能当作开启。
    for (const key of FLAGS) policy[key] = policy[key] === true;
    policy.autoRewards = src.autoRewards === true;
    policy.smart = policy.smart === true;
    policy.autoClaim = policy.autoClaim === true;
    policy.autoDepart = policy.autoDepart === true;
    policy.dailyGold = isInt(policy.dailyGold, 0, 1_000_000) ? policy.dailyGold : DEFAULT_PET_TRAVEL_POLICY.dailyGold;
    policy.dailyFragments = isInt(policy.dailyFragments, 0, 1_000_000) ? policy.dailyFragments : 0;
    policy.dogId = isInt(policy.dogId) ? policy.dogId : 0;
    policy.foodId = isInt(policy.foodId) ? policy.foodId : 0;
    policy.toyId = isInt(policy.toyId) ? policy.toyId : 0;
    policy.count = isInt(policy.count, 1, 9) ? policy.count : 1;
    if (policy.smart) Object.assign(policy, { autoClaim: true, autoDepart: true });
    return policy;
}

/** 策略里的列表（联系人键数组）→ 本地白名单 uid 数组。返回 `null` 表示不覆盖该键。 */
export function listToUids(list: unknown, uids: Record<string, string> | undefined, _field?: 'inviteList' | 'joinList'): string[] | null {
    if (list == null) return null;
    if (!Array.isArray(list)) return [];
    const out: string[] = [];
    for (const key of list) {
        const uid = String((uids || {})[key] || '').trim();
        if (/^[1-9]\d{4,19}$/.test(uid) && !out.includes(uid)) out.push(uid);
    }
    return out;
}

/**
 * 把 evolution 托管策略投影为本地扁平开关（`travel_auto_*`）。
 *
 * 只写由 policy 决定的键；`travel_auto_guard_swap` / `travel_auto_activate_collection` /
 * `chuanshu_auto_claim_pass` / `travel_auto_start_trip` 等本地既有功能保持原值不动，
 * 避免保存托管设置把旧设置页里的选择悄悄关掉。
 *
 * 返回 `{ switches, uids }`：
 *   - switches：可直接并入 `store.applyConfigSnapshot({ automation })` 的布尔/数组开关；
 *   - uids：需要写回存档的 uid 映射（key→uid），仅当策略里保留了列表键时才有内容。
 */
export function projectPetTravelPolicyToSwitches(policy: any, uids?: Record<string, string>): Record<string, any> {
    const p = { ...DEFAULT_PET_TRAVEL_POLICY, ...(policy || {}) };
    const switches: Record<string, any> = {};
    if (p.smart === true) {
        switches.travel_auto_enabled = true;
        switches.travel_auto_claim_initial = true;
        switches.travel_auto_claim_letter = true;
        switches.travel_auto_claim_settle = true;
        switches.travel_auto_claim_card = true;
        switches.travel_auto_claim_book_progress = true;
        switches.travel_auto_buy_food = true;
        switches.travel_auto_buy_allow_gold = Number(p.dailyGold) > 0;
        switches.travel_auto_buy_allow_coupon = false;
        switches.travel_auto_buy_allow_diamond = false;
        switches.travel_auto_invite = p.autoInvite === true;
        switches.travel_auto_accept_invite = p.autoJoin === true;
    }
    else if (!hasAutomation(p)) {
        switches.travel_auto_enabled = false;
        switches.travel_auto_claim_initial = false;
        switches.travel_auto_claim_letter = false;
        switches.travel_auto_claim_settle = false;
        switches.travel_auto_claim_card = false;
        switches.travel_auto_claim_book_progress = false;
        switches.travel_auto_buy_food = false;
        switches.travel_auto_buy_allow_gold = false;
        switches.travel_auto_buy_allow_coupon = false;
        switches.travel_auto_buy_allow_diamond = false;
        switches.travel_auto_invite = false;
        switches.travel_auto_accept_invite = false;
    }
    else {
        const claim = p.autoClaim === true || p.autoDepart === true;
        switches.travel_auto_enabled = true;
        switches.travel_auto_claim_initial = claim;
        switches.travel_auto_claim_letter = claim;
        switches.travel_auto_claim_settle = claim;
        switches.travel_auto_claim_card = p.autoReceive === true;
        switches.travel_auto_claim_book_progress = p.autoRewards === true;
        switches.travel_auto_buy_food = canFundJoin(p);
        switches.travel_auto_buy_allow_gold = Number(p.dailyGold) > 0;
        switches.travel_auto_buy_allow_coupon = false;
        switches.travel_auto_buy_allow_diamond = false;
        switches.travel_auto_invite = p.autoInvite === true;
        switches.travel_auto_accept_invite = p.autoJoin === true;
    }
    const inviteUids = listToUids(p.inviteList, uids, 'inviteList');
    const acceptUids = listToUids(p.joinList, uids, 'joinList');
    if (inviteUids !== null) switches.travel_auto_invite_uids = inviteUids;
    if (acceptUids !== null) switches.travel_auto_accept_uids = acceptUids;
    return switches;
}

/**
 * 把策略里的列表键（contactKey，sha256）映射为可持久化 uid 表：
 * 仅保留本次面板确实带进来的「键 → uid」对（来自 `/friends` 下发的 friends[].key/ref）。
 */
export function mergePolicyUids(policy: any, incoming: Record<string, string> | undefined, previous: Record<string, string> | undefined): Record<string, string> {
    const next: Record<string, string> = {};
    for (const key of ['inviteList', 'joinList'] as const) {
        const list = policy?.[key];
        if (!Array.isArray(list)) continue;
        for (const contact of list) {
            const k = String(contact || '');
            if (!/^[a-f0-9]{64}$/.test(k)) continue;
            const uid = String(incoming?.[k] || previous?.[k] || '').trim();
            if (/^[1-9]\d{4,19}$/.test(uid)) next[k] = uid;
        }
    }
    return next;
}

/** 面板策略自动触达的扁平开关集合（只要面板投影里有一项为真，面板就会显示为“已开启/托管”）。 */
const PANEL_TOUCHED_SWITCHES = [
    'travel_auto_enabled', 'travel_auto_claim_initial', 'travel_auto_claim_letter',
    'travel_auto_claim_settle', 'travel_auto_claim_card', 'travel_auto_claim_book_progress',
    'travel_auto_buy_food', 'travel_auto_invite', 'travel_auto_accept_invite',
];

/**
 * 反投影（保守版）：设置页保存扁平 `travel_auto_*` 后，回写托管策略，让宠物游历面板同步。
 *
 * 约束：设置页的扁平开关**不表达「自动出发 / 智能托管」**——那是面板里会花金币的操作。
 * 因此本函数只在原有 `smart/autoDepart` 为真时，才据开关更新领奖类布尔位；若原本就没开
 * 托管/出发，则**绝不自行打开**，只按面板能展示的领奖位对齐，避免设置页无关开关把面板
 * 拉成“托管中”而去花钱。
 *
 * 返回 null 表示本次改动与游历无关（无需写回）。
 */
export function applySwitchesToPetTravelPolicy(switches: Record<string, any>, current?: any): any | null {
    if (!switches || typeof switches !== 'object')
        return null;
    if (!PANEL_TOUCHED_SWITCHES.some(key => Object.prototype.hasOwnProperty.call(switches, key)))
        return null;
    const p: any = { ...DEFAULT_PET_TRAVEL_POLICY, ...(current || {}) };
    const val = (key: string) => switches[key] === true;
    const has = (key: string) => Object.prototype.hasOwnProperty.call(switches, key);
    // 面板展示为“已开启/托管”的充要条件：smart/autoClaim/autoDepart/autoRewards/社交任一为真。
    const wasActive = Boolean(p.smart || p.autoClaim || p.autoDepart || p.autoRewards === true || isActive(p));
    const anyOn = ['travel_auto_enabled', 'travel_auto_claim_initial', 'travel_auto_claim_letter',
        'travel_auto_claim_settle', 'travel_auto_claim_card', 'travel_auto_claim_book_progress']
        .some(key => val(key));
    if (!wasActive && !anyOn)
        return null; // 双方都“没开”，不用动
    // autoDepart/smart 由面板维护，这里只在原有基础上更新领奖位，绝不新开出发/托管。
    p.autoClaim = anyOn;
    if (has('travel_auto_claim_card')) p.autoReceive = val('travel_auto_claim_card');
    if (has('travel_auto_claim_book_progress')) p.autoRewards = val('travel_auto_claim_book_progress');
    if (has('travel_auto_invite')) p.autoInvite = val('travel_auto_invite');
    if (has('travel_auto_accept_invite')) p.autoJoin = val('travel_auto_accept_invite');
    // 若原本没开托管/出发，这里也绝不置 true；只有原本为 true 的字段保持不变。
    return p;
}

module.exports = {
    FLAGS,
    LISTS,
    ACCESS_DEFAULTS,
    DEFAULT_PET_TRAVEL_POLICY,
    validAccessPolicy,
    validPolicy,
    cardsEnabled,
    canFundJoin,
    isActive,
    hasAutomation,
    contactKey,
    authorize,
    invalid,
    normalizePolicyInput,
    listToUids,
    projectPetTravelPolicyToSwitches,
    applySwitchesToPetTravelPolicy,
    mergePolicyUids,
};
