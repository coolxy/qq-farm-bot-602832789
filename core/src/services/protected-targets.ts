export {};

const { toNum } = require('../utils/utils');
const store = require('../models/store');
const { ADMIN_OWNER_ID } = require('../models/panel-users');

function currentAccountId(): string {
    return String(process.env.FARM_ACCOUNT_ID || '');
}

/**
 * 豁免判定：管理员名下的账号不受全局受保护名单限制（便于管理员自检与运营）。
 */
function isExemptAccount(accountId?: string): boolean {
    const id = String(accountId || currentAccountId() || '');
    if (!id) return false;
    let account: any = null;
    try {
        const accounts = store.getAccounts?.()?.accounts || [];
        account = accounts.find((row: any) => String(row?.id) === id) || null;
    } catch {
        account = null;
    }
    return String(account?.ownerId || '') === String(ADMIN_OWNER_ID);
}

function getGlobalProtectedGids(): number[] {
    try {
        return (store.getProtectedGids?.() || []) as number[];
    } catch {
        return [];
    }
}

/**
 * 全局受保护 GID：命中名单的目标禁止偷取与捣乱（帮忙类操作不受影响）。
 * 管理员名下账号自动豁免。
 */
function isProtectedTarget(rawGid: unknown, accountId?: string): boolean {
    const gid = toNum(rawGid);
    if (!gid) return false;
    const list = getGlobalProtectedGids();
    if (!list.includes(gid)) return false;
    return !isExemptAccount(accountId);
}

function protectedTargetError(action: string): Error {
    return Object.assign(new Error('该好友在受保护名单中，已停止' + action), { code: 'PROTECTED_TARGET' });
}

module.exports = {
    isProtectedTarget,
    protectedTargetError,
    isExemptAccount,
    getGlobalProtectedGids,
};
