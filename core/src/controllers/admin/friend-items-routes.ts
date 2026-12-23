import type { Application } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 好友农场互动道具（自动互动策略）——对齐 E 版 `FriendItems.vue` / `/api/friend-items`。
 * 复用本地已有的好友互动写入原语（provider.useFriendFarmInteractionItem / getFriendInteractionItems / getFriends），
 * 在主进程维护“单好友 + 单道具 + 每日上限 + 保留量 + 间隔”的自动放置策略，每 5 分钟扫描一次。
 * 默认关闭；只有用户在面板显式开启并确认后，才会对指定好友的农场放道具（真实写入）。
 */
const fs = require('node:fs');
const path = require('node:path');
const { getAccId } = require('./middleware');
const { getDataDir } = require('../../config/runtime-paths');

const ITEM_INTERVAL_HOURS: Record<string, number> = { '6001': 1, '6002': 1, '6011': 1, '6012': 4 };
const DEFAULT_POLICY = { enabled: false, itemId: 6011, peer: '', reserve: 0, limit: 1 };
const TICK_MS = 5 * 60 * 1000;

function big(value: unknown): bigint {
    try { return BigInt(String(value)); } catch { return 0n; }
}
function todayKey(): string {
    const { getServerTimeSec } = require('../../utils/utils');
    return new Date((getServerTimeSec() + 8 * 3600) * 1000).toISOString().slice(0, 10);
}
function dir(): string {
    const d = path.join(getDataDir(), 'friend-items-auto');
    fs.mkdirSync(d, { recursive: true });
    return d;
}
function fileOf(accountId: string): string {
    return path.join(dir(), `${String(accountId).replace(/[^0-9A-Za-z_-]/g, '_')}.json`);
}
function normalizeState(raw: any, accountId: string): any {
    const r = raw && typeof raw === 'object' ? raw : {};
    const p = r.policy && typeof r.policy === 'object' ? r.policy : {};
    const policy = {
        enabled: p.enabled === true,
        itemId: Number.isSafeInteger(Number(p.itemId)) ? Number(p.itemId) : DEFAULT_POLICY.itemId,
        peer: typeof p.peer === 'string' ? p.peer : '',
        reserve: Number.isSafeInteger(Number(p.reserve)) && Number(p.reserve) >= 0 ? Number(p.reserve) : 0,
        limit: Number.isSafeInteger(Number(p.limit)) && Number(p.limit) >= 1 && Number(p.limit) <= 20 ? Number(p.limit) : 1,
    };
    return {
        accountId: String(accountId),
        policy,
        revision: Number.isSafeInteger(Number(r.revision)) ? Number(r.revision) : 0,
        spent: Number.isSafeInteger(Number(r.spent)) ? Number(r.spent) : 0,
        day: typeof r.day === 'string' ? r.day : '',
        nextAt: Number(r.nextAt) || 0,
        status: typeof r.status === 'string' ? r.status : '',
    };
}
function load(accountId: string): any {
    try { return normalizeState(JSON.parse(fs.readFileSync(fileOf(accountId), 'utf8')), accountId); }
    catch { return normalizeState(null, accountId); }
}
function save(accountId: string, state: any): void {
    state.accountId = String(accountId);
    const file = fileOf(accountId);
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state));
    fs.renameSync(temp, file);
}

async function loadFarmItems(provider: any, accountId: string): Promise<any[]> {
    const res = await provider.getFriendInteractionItems(accountId);
    const items = Array.isArray(res && res.items) ? res.items : [];
    return items
        .filter((it: any) => String(it && it.targetKind) === 'farm')
        .map((it: any) => {
            const id = Number(it.itemId);
            return {
                id,
                name: String(it.name || `道具${id}`),
                count: String(it.count ?? '0'),
                stock: null,
                locked: '0',
                expired: '0',
                incomplete: Boolean(it.incomplete),
                intervalHours: ITEM_INTERVAL_HOURS[String(id)] || 1,
                placement: true,
            };
        })
        .filter((it: any) => Number.isSafeInteger(it.id) && it.id > 0);
}
async function loadFriends(provider: any, accountId: string): Promise<any[]> {
    let rows: any = [];
    try { rows = await provider.getFriends(accountId); } catch { rows = []; }
    const list = Array.isArray(rows) ? rows : (Array.isArray(rows && rows.friends) ? rows.friends : []);
    const out: any[] = [];
    const seen = new Set<string>();
    for (const row of list) {
        const gid = String((row && (row.gid ?? row.uin ?? row.friendGid ?? row.id)) ?? '').trim();
        if (!/^[1-9]\d*$/.test(gid) || seen.has(gid)) continue;
        seen.add(gid);
        const rawName = String((row && (row.remark || row.name || row.nick)) || '').trim();
        // 名称里若只有控制字符/空白（服务端偶发脏字段），回退到 GID，避免下拉出现乱码。
        const name = /[\u4e00-\u9fa5A-Za-z0-9]/.test(rawName) ? rawName : `GID:${gid}`;
        out.push({ key: gid, name });
    }
    return out;
}
async function buildPanel(ctx: any, accountId: string): Promise<any> {
    const state = load(accountId);
    let items: any[] = [];
    let friends: any[] = [];
    let status = state.status;
    try { items = await loadFarmItems(ctx.provider, accountId); }
    catch (e: any) { status = `读取互动道具失败：${e?.message || e}`; }
    try { friends = await loadFriends(ctx.provider, accountId); }
    catch (e: any) { status = status || `读取好友失败：${e?.message || e}`; }
    return {
        policy: state.policy,
        revision: String(state.revision),
        friends,
        items,
        spent: state.day === todayKey() ? state.spent : 0,
        pending: false,
        quiet: false,
        status,
        weekly: null,
    };
}
function policyError(policy: any, items: any[], friends: any[]): string {
    if (!policy || typeof policy.enabled !== 'boolean') return '策略格式错误';
    if (!items.some((it: any) => it.id === Number(policy.itemId))) return '该互动道具当前不可用';
    if (!(Number.isInteger(policy.limit) && policy.limit >= 1 && policy.limit <= 20)) return '每日上限需为 1-20 的整数';
    if (!(Number.isInteger(policy.reserve) && policy.reserve >= 0 && policy.reserve <= 999999)) return '保留数量需为 0-999999 的整数';
    if (policy.enabled && !friends.some((f: any) => f.key === String(policy.peer))) return '请选择一位可用的目标好友';
    return '';
}
async function runAuto(ctx: any, accountId: string): Promise<void> {
    const state = load(accountId);
    if (!state.policy.enabled || !state.policy.peer) return;
    const now = Date.now();
    if (now < state.nextAt) return;
    if ((state.day === todayKey() ? state.spent : 0) >= state.policy.limit) return;
    let items: any[] = [];
    try { items = await loadFarmItems(ctx.provider, accountId); } catch { return; }
    const item = items.find((it: any) => it.id === state.policy.itemId);
    if (!item || big(item.count) <= big(state.policy.reserve)) {
        state.status = '库存不足或已达保留量，等待补货';
        state.nextAt = now + 10 * 60 * 1000;
        save(accountId, state);
        return;
    }
    try {
        const result = await ctx.provider.useFriendFarmInteractionItem(accountId, state.policy.peer, state.policy.itemId);
        state.spent = (state.day === todayKey() ? state.spent : 0) + 1;
        state.day = todayKey();
        state.nextAt = now + (item.intervalHours || 1) * 3600 * 1000;
        state.status = `已自动放置 ${item.name} × 1`;
        state.revision += 1;
        save(accountId, state);
        try { require('../../utils/utils').log('好友', state.status, { module: 'friend', event: 'friend_item_used', result: 'ok', source: 'automatic', itemId: state.policy.itemId }); } catch { /* ignore */ }
    }
    catch (e: any) {
        state.status = `自动放置失败：${e?.message || e}`;
        state.nextAt = now + (item.intervalHours || 1) * 3600 * 1000;
        save(accountId, state);
    }
}

function mountFriendItemsRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/friend-items', async (req: any, res: any) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try { res.json({ ok: true, data: await buildPanel(ctx, id) }); }
        catch (e: any) { res.status(500).json({ ok: false, error: e?.message || '读取失败' }); }
    });
    app.post('/api/friend-items/policy', async (req: any, res: any) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const body = req.body || {};
            const policy = body.policy || {};
            const [items, friends] = await Promise.all([loadFarmItems(ctx.provider, id), loadFriends(ctx.provider, id)]);
            const message = policyError(policy, items, friends);
            if (message) return res.status(400).json({ ok: false, error: message });
            if (policy.enabled && body.confirm !== true) return res.status(400).json({ ok: false, error: '请确认开启对指定好友的自动互动' });
            const state = load(id);
            state.policy = {
                enabled: policy.enabled === true,
                itemId: Number(policy.itemId),
                peer: String(policy.peer || ''),
                reserve: Number(policy.reserve) || 0,
                limit: Number(policy.limit) || 1,
            };
            state.revision += 1;
            save(id, state);
            res.json({ ok: true, data: { message: policy.enabled ? '已开启指定好友自动互动' : '已保存，自动互动关闭' } });
        }
        catch (e: any) { res.status(500).json({ ok: false, error: e?.message || '保存失败' }); }
    });
    app.post('/api/friend-items/use', async (req: any, res: any) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const body = req.body || {};
            const state = load(id);
            const itemId = Number(body.itemId ?? state.policy.itemId);
            const peer = String(body.peer ?? state.policy.peer);
            if (!Number.isSafeInteger(itemId) || !/^[1-9]\d*$/.test(peer)) return res.status(400).json({ ok: false, error: '请选择互动道具与目标好友' });
            const result = await ctx.provider.useFriendFarmInteractionItem(id, peer, itemId);
            state.status = String((result && (result.message || result.status)) || '已放置 1 个');
            save(id, state);
            res.json({ ok: true, data: { message: state.status } });
        }
        catch (e: any) { res.status(500).json({ ok: false, error: e?.message || '使用失败' }); }
    });

    const timer = setInterval(() => {
        let files: string[] = [];
        try { files = fs.readdirSync(dir()).filter((f: string) => f.endsWith('.json')); }
        catch { files = []; }
        for (const file of files) {
            try {
                const state = JSON.parse(fs.readFileSync(path.join(dir(), file), 'utf8'));
                const accountId = String((state && state.accountId) || file.replace(/\.json$/, ''));
                if (accountId) runAuto(ctx, accountId).catch(() => {});
            }
            catch { /* skip corrupt */ }
        }
    }, TICK_MS);
    if (typeof (timer as any).unref === 'function') (timer as any).unref();
}

module.exports = { mountFriendItemsRoutes };
