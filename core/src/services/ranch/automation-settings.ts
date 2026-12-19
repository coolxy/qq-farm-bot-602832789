/**
 * 牧场托管策略的读写接口（对齐 evolution `ranch-service.js` 的
 * `getAutomation()` / `setAutomation(value)`）。
 *
 * 设计要点：
 * - 策略原文（policy + revision + cursor + day + usage）独立存进
 *   `AccountConfig.ranchPolicy`，与本地扁平 `automation.ranch_*` 开关组并列。
 * - 保存时把策略**投影**成扁平开关（`projectPolicyToSwitches`），
 *   本地执行器 `automation.ts` 继续只读扁平开关，不需要知道槽位模型。
 * - 保存后必须 `broadcastConfigToWorkers` 把新开关推给 worker；
 *   worker 与主进程各自缓存配置，不广播会出现「界面改了、执行没变」。
 */
export {};

const store = require('../../models/store');
const policyTools = require('./policy');

const USAGE_KEY = /^(?:mosquito|upgrade:1007|forage:1001|exchange:(?:7002|1007|1008)|(?:buy|place|addGrass|sell):[1-9]\d*|smartFeed:(?:buy:1007|addGrass:7001))$/;

function storageError(message: string): Error {
    return Object.assign(new Error(message), { code: 'RANCH_STORAGE_ERROR' });
}

function invalid(message: string): Error {
    return Object.assign(new Error(message), { code: 'RANCH_INVALID_ARGUMENT' });
}

/** evolution `autoState()` 的本地等价：校验存档里的策略记录并跨日清账。 */
function autoState(accountId?: unknown): any {
    const raw = store.getRanchPolicyState(accountId);
    const state: any = {
        policy: { ...(raw.policy || {}) },
        revision: Number(raw.revision) || 0,
        cursor: Number(raw.cursor) || 0,
        day: String(raw.day || ''),
        usage: { ...(raw.usage || {}) },
    };
    try {
        state.policy = policyTools.normalizePolicy(state.policy, { fromStorage: true });
        if (!Number.isSafeInteger(state.revision) || state.revision < 0
            || !Number.isSafeInteger(state.cursor) || state.cursor < 0
            || !state.usage || typeof state.usage !== 'object' || Array.isArray(state.usage)
            || Object.entries(state.usage).some(([key, value]) =>
                !USAGE_KEY.test(key) || !/^\d{1,19}$/.test(String(value))))
            throw new Error('Invalid automation record');
    }
    catch {
        throw storageError('自动化记录不完整，已暂停执行');
    }
    const day = policyTools.ranchDay();
    if (state.day !== day) {
        state.day = day;
        state.usage = {};
    }
    return state;
}

/** GET /api/ranch/automation 的数据源。 */
function getRanchAutomation(accountId?: unknown): any {
    const state = autoState(accountId);
    // 本地没有 evolution 的 forage / 蚊子占位 / 升级占位账本，
    // 这三个字段按「无待办」下发，前端按可选字段处理。
    return {
        ...state,
        mosquitoPending: false,
        upgradePending: false,
        targetTypes: policyTools.targetTypes,
        friendMaturities: [],
    };
}

/** POST /api/ranch/automation 的数据源（evolution `setAutomation` 的本地等价）。 */
function setRanchAutomation(accountId: unknown, value: any): any {
    const state = autoState(accountId);
    let policy: any;
    try {
        policy = policyTools.normalizePolicy(value, { previous: state.policy });
    }
    catch (failure: any) {
        throw invalid(failure?.message || '牧场自动化设置无效');
    }
    // 与 evolution 一致：从「关」到「开」某些槽位时把游标拨到该槽位，立刻轮到它执行。
    const slotIndex = (key: string) => policyTools.SLOTS.findIndex((slot: any) => slot.key === key);
    const cursor = policy.eggSale && !state.policy.eggSale
        ? slotIndex('eggSale')
        : (policy.smartFeed && !state.policy.smartFeed || policy.growGrass && !state.policy.growGrass)
            ? policyTools.SLOTS.findIndex((slot: any) => slot.feed)
            : policy.sellProducts && !state.policy.sellProducts
                ? slotIndex('sellProducts')
                : state.cursor;
    const next = {
        policy,
        revision: state.revision + 1,
        cursor: cursor >= 0 ? cursor : state.cursor,
        day: state.day,
        usage: state.usage,
    };
    store.setRanchPolicyState(accountId, next);
    // 投影：策略 → 扁平开关，执行器继续读扁平开关。一次 applyConfigSnapshot
    // 提交全部开关，避免 13 次独立落盘与 13 次版本递增。
    const switches = policyTools.projectPolicyToSwitches(policy);
    store.applyConfigSnapshot({ automation: switches }, { accountId });
    return getRanchAutomation(accountId);
}

/**
 * 执行侧的每日额度查询（evolution `policyTools.remaining` 的本地等价）。
 *
 * 本地执行器只读扁平开关，不知道槽位模型；但只要策略在存档里，它每天的
 * 「放养 / 花费 / 牧草 / 升级 / 集市兑换 / 蚊子」占用都必须从这里读，
 * 否则策略里配的每日上限形同虚设。读失败一律按「额度不限制」处理。
 */
function ranchRemaining(action: string, targetId: string | number): bigint {
    try {
        const state = autoState();
        return policyTools.remainingBudget(state.policy, state.usage, action, String(targetId));
    }
    catch {
        return BigInt(Number.MAX_SAFE_INTEGER);
    }
}

/** 执行侧的每日额度记账（evolution `ranch-service.js` 的 `state.usage[key] += cost.count`）。 */
function consumeRanchUsage(action: string, costId: string | number, amount: string | number | bigint, feedSlot = false): void {
    try {
        const state = autoState();
        const key = policyTools.usageKey(action, String(costId), feedSlot);
        if (action === 'placeMosquito') {
            state.usage.mosquito = String(Number(state.usage.mosquito || 0) + 1);
        }
        else {
            state.usage[key] = (BigInt(state.usage[key] || 0) + BigInt(amount)).toString();
        }
        store.setRanchPolicyState(undefined, { ...state, day: state.day, usage: state.usage });
    }
    catch { /* 存档不完整时不阻断操作，由读侧保守处理 */ }
}

module.exports = {
    getRanchAutomation,
    setRanchAutomation,
    autoState,
    ranchRemaining,
    consumeRanchUsage,
    projectPolicyToSwitches: policyTools.projectPolicyToSwitches,
};
