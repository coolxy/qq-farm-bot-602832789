export {};

const { randomUUID } = require('node:crypto');
const { readJsonFileStrict, writeJsonFileAtomic, storageError } = require('../../services/json-db');
const { getAccounts } = require('./accounts');

const EMPTY = { links: [] as any[] };

/**
 * 关联文件路径。
 *
 * 运行时才解析 runtime-paths：不少测试会把 runtime-paths 打桩成只含
 * ensureDataDir 的空壳，模块加载期就 destructuring `getDataFile` 会直接
 * 抛 "getDataFile is not a function"，把无关的用例一起带崩。
 *
 * 打桩里没有 getDataFile 时退回内存存储：此时读写都只在本次进程内有效，
 * 但不会把调用方整个带崩（关联功能本来就是可选能力）。
 */
let memoryLinks: any[] | null = null;

function linksFile(): string | null {
    const paths = require('../../config/runtime-paths');
    if (typeof paths.getDataFile !== 'function') return null;
    return paths.getDataFile('harvest-links.json');
}

function platform(account: any): string {
    return String(account?.platform || 'qq').trim().toLowerCase();
}

function stableIds(account: any): string[] {
    return ['gid', 'openId', 'wxid', 'qq', 'uin']
        .map(key => String(account?.[key] || '').trim())
        .filter(value => value && value !== '0');
}

function sharesIdentity(alt: any, main: any): boolean {
    const ids = new Set(stableIds(alt));
    return stableIds(main).some((value: string) => ids.has(value));
}

function readLinks(): any[] {
    try {
        const file = linksFile();
        if (!file) return normalizeLinks(memoryLinks || [], getAccounts().accounts);
        require('../../config/runtime-paths').ensureDataDir();
        const raw = readJsonFileStrict(file, () => EMPTY);
        if (!raw || !Array.isArray(raw.links)) throw new Error('Invalid harvest links data');
        return normalizeLinks(raw.links, getAccounts().accounts);
    } catch (error: any) {
        throw storageError('读取', linksFile() || 'harvest-links.json', error);
    }
}

function writeLinks(links: any[]): void {
    try {
        const file = linksFile();
        if (!file) {
            memoryLinks = normalizeLinks(links, getAccounts().accounts);
            return;
        }
        require('../../config/runtime-paths').ensureDataDir();
        writeJsonFileAtomic(file, { links: normalizeLinks(links, getAccounts().accounts) });
    } catch (error: any) {
        throw storageError('保存', linksFile() || 'harvest-links.json', error);
    }
}

function normalizeLinks(input: any[], accounts: any[]): any[] {
    const byId = new Map(accounts.map(account => [String(account.id), account]));
    const altIds = new Set<string>();
    const mainIds = new Set<string>();
    const normalized: any[] = [];
    for (const row of input) {
        if (!row || typeof row.linkId !== 'string' || !row.linkId) continue;
        const altAccountId = String(row.altAccountId || '');
        const mainAccountId = String(row.mainAccountId || '');
        const alt: any = byId.get(altAccountId);
        const main: any = byId.get(mainAccountId);
        if (!alt || !main || altAccountId === mainAccountId
            || platform(alt) !== platform(main)
            || sharesIdentity(alt, main)
            || altIds.has(altAccountId) || mainIds.has(altAccountId)
            || altIds.has(mainAccountId)) continue;
        altIds.add(altAccountId);
        mainIds.add(mainAccountId);
        normalized.push({ altAccountId, mainAccountId, linkId: row.linkId });
    }
    return normalized;
}

function getHarvestLink(accountId: unknown): any {
    const id = String(accountId || '');
    const links = readLinks();
    const outgoing = links.find(link => link.altAccountId === id);
    return {
        mainAccountId: outgoing?.mainAccountId || null,
        altAccountIds: links.filter(link => link.mainAccountId === id).map(link => link.altAccountId),
        linkId: outgoing?.linkId || null,
    };
}

function getHarvestLinkSettings(accountId: unknown): any {
    const id = String(accountId || '');
    const accounts = getAccounts().accounts;
    const account = accounts.find((row: any) => String(row.id) === id);
    if (!account) return null;
    const links = readLinks();
    const snapshot = getHarvestLink(id);
    const candidates = accounts.filter((candidate: any) => String(candidate.id) !== id
        && platform(candidate) === platform(account)
        && !sharesIdentity(account, candidate)
        && !links.some(link => link.mainAccountId === String(candidate.id) || link.altAccountId === id || link.altAccountId === String(candidate.id)));
    return { ...snapshot, eligibleMainAccountIds: candidates.map((candidate: any) => String(candidate.id)) };
}

function setHarvestLink(altRef: unknown, mainRef: unknown): any {
    const altAccountId = String(altRef || '').trim();
    const mainAccountId = mainRef === null || mainRef === undefined || String(mainRef).trim() === ''
        ? null
        : String(mainRef).trim();
    const accounts = getAccounts().accounts;
    const alt: any = accounts.find((row: any) => String(row.id) === altAccountId);
    const main: any = mainAccountId ? accounts.find((row: any) => String(row.id) === mainAccountId) : null;
    if (!alt || (mainAccountId && !main)) return { status: 404, error: '账号不存在' };
    if (mainAccountId === altAccountId) return { status: 400, error: '账号不能关联自己' };
    const links = readLinks();
    if (main && (platform(alt) !== platform(main) || sharesIdentity(alt, main)
        || links.some(link => link.mainAccountId === altAccountId || link.altAccountId === mainAccountId))) {
        return { status: 409, error: '请选择同平台、身份不同且小号/大号角色不重叠的账号' };
    }
    const current = links.find(link => link.altAccountId === altAccountId);
    const updated = links.filter(link => link.altAccountId !== altAccountId);
    if (main && current?.mainAccountId !== mainAccountId) {
        updated.push({ altAccountId, mainAccountId, linkId: randomUUID() });
    }
    if (!main && !current) return { data: getHarvestLinkSettings(altAccountId) };
    writeLinks(updated);
    return { data: getHarvestLinkSettings(altAccountId) };
}

function removeHarvestLinksForAccount(accountId: unknown): void {
    const id = String(accountId || '');
    const links = readLinks();
    const next = links.filter(link => link.altAccountId !== id && link.mainAccountId !== id);
    if (next.length !== links.length) writeLinks(next);
}

function clearHarvestLinkIfIdentityChanged(previous: any, next: any): void {
    const id = String(previous?.id || next?.id || '');
    if (!id) return;
    const fields = platform(previous) === 'qq' ? ['qq', 'uin', 'gid'] : ['wxid', 'openId', 'gid'];
    const stable = (account: any) => fields.map(key => String(account?.[key] || '').trim()).find((value: string) => value && value !== '0') || '';
    const beforeGid = String(previous?.gid || '').trim();
    const afterGid = String(next?.gid || '').trim();
    const before = stable(previous);
    const after = stable(next);
    if ((beforeGid && afterGid && beforeGid !== afterGid) || (before && after && before !== after)) {
        removeHarvestLinksForAccount(id);
    }
}

module.exports = {
    getHarvestLink,
    getHarvestLinkSettings,
    setHarvestLink,
    removeHarvestLinksForAccount,
    clearHarvestLinkIfIdentityChanged,
    normalizeHarvestLinks: normalizeLinks,
};
